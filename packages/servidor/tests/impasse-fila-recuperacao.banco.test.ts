/** A ordem de exclusão da fila e dos links de recuperação, com duas conexões reais. */
import { instante } from "@app/base/tempo";
import { simularProvedorDeEmail } from "@app/conectores/simulador-email";
import pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
import { criarCorreio } from "../email.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

it("a exclusão espera a fila sem travar o link que a fila precisa soltar", {
  timeout: 15_000,
}, async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const correio = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: `1:${"s".repeat(43)}`,
    provedor: simularProvedorDeEmail(),
    remetente: "nao-responda@exemplo.invalid",
    agora: () => instante(new Date().toISOString()),
    registrar: () => {},
  });
  for (const pessoa of [a, b]) {
    const [perfil] = await ambiente.comoAdmin<{ email: string }>(
      'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
      [pessoa.titular],
    );
    if (!perfil) throw new Error("Conta sintética ausente.");
    const token = await ambiente.identidade.senhas.emitirRecuperacao(
      perfil.email,
      instante(new Date().toISOString()),
      3600,
    );
    if (!token) throw new Error("Link sintético ausente.");
    await correio.enfileirar({
      tipo: "recuperacao",
      para: perfil.email,
      assunto: "",
      texto: "",
      link: `https://exemplo.invalid/nova-senha#${token}`,
    });
  }
  const fila = new pg.Client(ambiente.configuracao("app_migrator"));
  const exclusao = new pg.Client(ambiente.configuracao("app_service"));
  await Promise.all([fila.connect(), exclusao.connect()]);
  let apagar: Promise<unknown> | undefined;
  try {
    await fila.query("BEGIN");
    await fila.query("SELECT id FROM identity.email_outbox WHERE owner_id = $1 FOR UPDATE", [
      a.titular,
    ]);
    const {
      rows: [daFila],
    } = await fila.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    if (!daFila) throw new Error("Processo sintético ausente.");
    await exclusao.query("BEGIN");
    // O serviço abre como executor e assume a exclusão com o titular, como no produto.
    await exclusao.query("SET LOCAL ROLE app_worker");
    await exclusao.query(
      "SELECT set_config('role', 'app_eraser', true), set_config('app.owner_id', $1, true)",
      [a.titular],
    );
    await exclusao.query("SELECT 1 FROM accounts WHERE owner_id = $1 FOR UPDATE", [a.titular]);
    const {
      rows: [daExclusao],
    } = await exclusao.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    if (!daExclusao) throw new Error("Processo sintético ausente.");
    apagar = exclusao.query("SELECT public.delete_current_account()").then(
      () => null,
      (erro: unknown) => erro,
    );
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ esperando: boolean }>(
          "SELECT $1 = ANY(pg_blocking_pids($2)) AS esperando",
          [daFila.pid, daExclusao.pid],
        );
        expect(linha?.esperando).toBe(true);
      },
      { timeout: 5_000 },
    );
    // NOWAIT mostra o ciclo sem esperar o detector de impasse do Postgres.
    try {
      await fila.query(
        "SELECT token_hash FROM identity.password_recovery WHERE owner_id = $1 FOR UPDATE NOWAIT",
        [a.titular],
      );
    } catch (erro) {
      const codigo = (erro as { code?: string }).code ?? "ausente";
      throw new Error(`Trava do link recusada: SQLSTATE ${codigo}`, { cause: erro });
    }
    await fila.query("DELETE FROM identity.email_outbox WHERE owner_id = $1", [a.titular]);
    await fila.query("COMMIT");
    expect(await apagar).toBeNull();
    await exclusao.query("COMMIT");
    expect(
      await ambiente.comoAdmin("SELECT owner_id FROM accounts WHERE owner_id = $1", [a.titular]),
    ).toEqual([]);
    expect(
      await ambiente.comoAdmin(
        "SELECT owner_id FROM identity.password_recovery WHERE owner_id = $1",
        [b.titular],
      ),
    ).toHaveLength(1);
    expect(
      await ambiente.comoAdmin("SELECT owner_id FROM identity.email_outbox WHERE owner_id = $1", [
        b.titular,
      ]),
    ).toHaveLength(1);
  } finally {
    await fila.query("ROLLBACK").catch(() => {});
    await apagar;
    await exclusao.query("ROLLBACK").catch(() => {});
    await Promise.all([fila.end(), exclusao.end()]);
  }
});

/**
 * A troca de senha e a de e-mail seguram a credencial e o acesso e depois apagam os links. A fila
 * tem de esperar ali, antes de segurar o link: senão as duas se esperam.
 */
async function pedidoDeRecuperacao() {
  const { titular } = await ambiente.pessoa();
  const [perfil] = await ambiente.comoAdmin<{ email: string }>(
    'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
    [titular],
  );
  if (!perfil) throw new Error("Conta sintética ausente.");
  const agora = () => instante(new Date().toISOString());
  const token = await ambiente.identidade.senhas.emitirRecuperacao(perfil.email, agora(), 3600);
  const correio = criarCorreio({
    conexoes: ambiente.banco.conexoes,
    segredo: `1:${"s".repeat(43)}`,
    provedor: simularProvedorDeEmail(),
    remetente: "nao-responda@exemplo.invalid",
    agora,
    registrar: () => {},
  });
  const mensagem = {
    tipo: "recuperacao" as const,
    para: perfil.email,
    assunto: "",
    texto: "",
    link: `https://exemplo.invalid/nova-senha#${token}`,
  };
  return { titular, correio, mensagem };
}

/** Roda a operação da fila contra uma troca em andamento, que depois apaga os links. */
async function contraATroca(titular: string, daFila: () => Promise<void>) {
  const troca = new pg.Client(ambiente.configuracao("app_migrator"));
  await troca.connect();
  let fila: Promise<unknown> | undefined;
  try {
    await troca.query("BEGIN");
    await troca.query(`SELECT 1 FROM identity.account WHERE "userId" = $1 FOR UPDATE`, [titular]);
    await troca.query(`SELECT 1 FROM identity."user" WHERE id = $1 FOR UPDATE`, [titular]);
    const {
      rows: [quem],
    } = await troca.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    fila = daFila();
    await vi.waitFor(
      async () => {
        const [linha] = await ambiente.comoAdmin<{ esperando: boolean }>(
          "SELECT exists(SELECT FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS esperando",
          [quem?.pid],
        );
        expect(linha?.esperando).toBe(true);
      },
      { timeout: 5_000 },
    );
    const links = await troca.query(
      "SELECT token_hash FROM identity.password_recovery WHERE owner_id = $1 FOR UPDATE NOWAIT",
      [titular],
    );
    expect(links.rowCount).toBe(1);
    await troca.query("DELETE FROM identity.password_recovery WHERE owner_id = $1", [titular]);
    await troca.query("COMMIT");
    await fila;
  } finally {
    await troca.query("ROLLBACK").catch(() => {});
    await fila?.catch(() => {});
    await troca.end();
  }
}

it("guardar o pedido espera a troca sem segurar o link que ela apaga", {
  timeout: 15_000,
}, async () => {
  const { titular, correio, mensagem } = await pedidoDeRecuperacao();
  await contraATroca(titular, () => correio.enfileirar(mensagem));
  // O pedido foi revogado pela troca: nada fica na fila.
  expect(
    await ambiente.comoAdmin("SELECT id FROM identity.email_outbox WHERE owner_id = $1", [titular]),
  ).toEqual([]);
});

it("preparar o link no envio espera a troca sem segurar o que ela apaga", {
  timeout: 15_000,
}, async () => {
  const { titular, correio, mensagem } = await pedidoDeRecuperacao();
  await correio.enfileirar(mensagem);
  // Perto de vencer, o envio troca o link: é quando ele grava um novo.
  await ambiente.comoAdmin(
    "UPDATE identity.password_recovery SET queued = false, expires_at = clock_timestamp() + interval '10 seconds' WHERE owner_id = $1",
    [titular],
  );
  await contraATroca(titular, () => correio.despachar());
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM identity.password_recovery WHERE owner_id = $1",
      [titular],
    ),
  ).toEqual([]);
});
