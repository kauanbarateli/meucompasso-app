/**
 * Sonda MC28-03: cancelamento no formato recomendado, mudança entre o toque e o envio, e o teto
 * por hora com várias contas no mesmo horário.
 *
 * Destino: apps/web/tests/sonda-mc28-03.banco.test.ts
 * Comando:
 *   pnpm vitest run apps/web/tests/sonda-mc28-03.banco.test.ts --project banco --maxWorkers=1 --disableConsoleIntercept
 *
 * Esperado em 837bb2df e em junta/leva-30 (fc605b17):
 *   VERMELHOS, e são achados: "ACHADO 1" e "ACHADO 2".
 *   VERDES: todos os outros. Um vermelho neles é defeito que a leitura não viu.
 */
import { criarCancelamentoDeEmail } from "@app/servidor/email";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/cancelar-avisos/route.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

const SEGREDO = `1:${"s".repeat(43)}`;
const TOQUE = Date.parse("2026-03-16T20:00:00.000Z");
let ambiente: Ambiente;
let inicio: number;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("EMAIL_SEGREDO", SEGREDO);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
});
beforeEach(() => {
  inicio = Date.parse(ambiente.relogio.agora());
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(inicio);
});
afterEach(() => {
  vi.useRealTimers();
  ambiente.relogio.avancar(inicio - Date.parse(ambiente.relogio.agora()));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const irPara = (instante: number) => {
  ambiente.relogio.avancar(instante - Date.parse(ambiente.relogio.agora()));
  vi.setSystemTime(instante);
};
const executar = () =>
  criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "avisos"),
  }).executar();

async function aplicar(pessoa: Pessoa, comando: string, dados: Record<string, unknown>) {
  const resposta = await pessoa.comando(comando, dados);
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}

/** Endereço confirmado, canal ligado e as contas marcadas para a mesma hora. */
async function preparar(quantas: number) {
  const pessoa = await ambiente.pessoa();
  const [usuario] = await ambiente.comoAdmin<{ email: string }>(
    'UPDATE identity."user" SET "emailVerified" = true WHERE id = $1 RETURNING email',
    [pessoa.titular],
  );
  if (!usuario) throw new Error("Conta sintética ausente.");
  await aplicar(pessoa, "criarPreferenciaDeAviso", {
    entity_id: ambiente.novoId(),
    changes: {
      item_type: { next: "contaapagar" },
      enabled: { next: true },
      email_enabled: { next: true },
    },
  });
  const contas: string[] = [];
  for (let n = 0; n < quantas; n++) {
    const id = ambiente.novoId();
    contas.push(id);
    await aplicar(pessoa, "criarContaAPagar", {
      entity_id: id,
      changes: {
        name: { next: `Conta sintética ${n + 1}` },
        amount_cents: { next: 1000 + n },
        due_on: { next: "2026-03-16" },
        alert_time: { next: "17:00" },
      },
    });
  }
  await executar();
  return { pessoa, email: usuario.email, contas };
}

const recebidas = (email: string) => montagem().caixaDeEmail?.retirar(email) ?? [];

it("ACHADO 1: o cancelamento em um clique vale também em multipart/form-data (RFC 8058, 3.2)", async () => {
  const { pessoa } = await preparar(0);
  const codigo = criarCancelamentoDeEmail(SEGREDO).emitir(pessoa.titular, "contaapagar");
  const corpo = new FormData();
  corpo.set("List-Unsubscribe", "One-Click");
  const resposta = await POST(
    new Request(`${ORIGEM}/api/cancelar-avisos?codigo=${codigo}`, { method: "POST", body: corpo }),
  );
  const [linha] = await ambiente.comoAdmin<{ enabled: boolean; email_enabled: boolean }>(
    "SELECT enabled, email_enabled FROM notice_types WHERE owner_id = $1 AND item_type = 'contaapagar'",
    [pessoa.titular],
  );
  expect(linha).toEqual({ enabled: true, email_enabled: false });
  expect(resposta.status).toBe(200);
});

it("ACHADO 2: seis contas na mesma hora dão seis e-mails em até 45 minutos", async () => {
  const { email } = await preparar(6);
  irPara(TOQUE);
  await executar();
  await montagem().despacharEmails();
  const naHora = recebidas(email).length;
  irPara(TOQUE + 45 * 60_000);
  await montagem().despacharEmails();
  expect(naHora + recebidas(email).length).toBe(6);
});

it.each(["excluida", "endereco_trocado", "suprimido", "cancelado_por_clique"] as const)(
  "entre o toque e o envio, não sai: %s",
  async (situacao) => {
    const { pessoa, email, contas } = await preparar(1);
    irPara(TOQUE);
    await executar();
    const outro = `novo-${pessoa.titular}@exemplo.invalid`;
    if (situacao === "excluida") {
      await aplicar(pessoa, "excluirContaAPagar", {
        entity_id: contas[0],
        observed_version: 1,
        changes: {},
      });
    }
    if (situacao === "endereco_trocado") {
      // Trocado e ainda sem confirmar: nem o antigo nem o novo recebem.
      await ambiente.comoAdmin(
        'UPDATE identity."user" SET email = $2, "emailVerified" = false WHERE id = $1',
        [pessoa.titular, outro],
      );
    }
    if (situacao === "suprimido") await montagem().correio?.registrarRetorno(email, "devolvido");
    if (situacao === "cancelado_por_clique") {
      const codigo = criarCancelamentoDeEmail(SEGREDO).emitir(pessoa.titular, "contaapagar");
      const resposta = await POST(
        new Request(`${ORIGEM}/api/cancelar-avisos?codigo=${codigo}`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: "List-Unsubscribe=One-Click",
        }),
      );
      expect(resposta.status).toBe(200);
    }
    await montagem().despacharEmails();
    expect(recebidas(email)).toEqual([]);
    expect(recebidas(outro)).toEqual([]);
  },
);
