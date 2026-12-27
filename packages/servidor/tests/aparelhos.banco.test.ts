/**
 * O app do Mac como aparelho: registro na troca do código, vida própria sem a sessão do
 * navegador e encerramento (ADR 0029).
 */
import { createHash } from "node:crypto";
import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { instalacaoNova, mac } from "./aparelhos-apoio.ts";
import { abrirAnotacoes } from "./apoio.ts";
import { confirmarAceite } from "./autorizacao-apoio.ts";

let ambiente: Ambiente;
let app: ReturnType<typeof mac>;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
  app = mac(ambiente);
});
afterAll(() => ambiente?.fechar());

const DIA = 24 * 60 * 60_000;

const aparelhos = (titular: string) =>
  ambiente.comoAdmin<{
    id: string;
    name: string;
    app_version: string;
    generation: number;
    ended_at: Date | null;
    last_contact_at: Date;
  }>("SELECT * FROM identity.device WHERE owner_id = $1 ORDER BY created_at, id", [titular]);

/** A conta da conta: o que o Mac e o serviço calculam, fora do código de um e de outro. */
const identificadorEsperado = (conta: string, instalacao: string) =>
  createHash("sha256").update(`aparelho/v1\n${conta}\n${instalacao}`).digest("base64url");

/** Sai, e confere que os tokens dos aplicativos ficaram sem sessão nenhuma a que se prender. */
const sairDoNavegador = async (pessoa: Pessoa) => {
  const resposta = await ambiente.identidade.tratarAutorizacao(
    new Request(`${ORIGEM}/oauth/sign-out`, {
      method: "POST",
      headers: { cookie: pessoa.cookie, origin: ORIGEM },
    }),
    ambiente.relogio.agora(),
  );
  expect(resposta.status).toBe(200);
  const [presos] = await ambiente.comoAdmin<{ total: number }>(
    `SELECT count(*)::int AS total FROM identity."oauthRefreshToken"
      WHERE "userId" = $1 AND "sessionId" IS NOT NULL`,
    [pessoa.titular],
  );
  expect(presos?.total).toBe(0);
};

it("a primeira entrada autoriza o app, registra o aparelho e devolve conta e identificador", async () => {
  const pessoa = await ambiente.pessoa();
  const instalacao = instalacaoNova();

  const entrada = await app.entrar(pessoa, instalacao, "Mac da mesa");

  expect(entrada.conta).toBe(pessoa.titular);
  expect(entrada.aparelho).toBe(identificadorEsperado(pessoa.titular, instalacao));
  expect(await aparelhos(pessoa.titular)).toMatchObject([
    { id: entrada.aparelho, name: "Mac da mesa", app_version: "0.1.0", ended_at: null },
  ]);
  expect(await app.consultar(entrada.acesso)).toBe(200);
});

it("as capacidades são conferidas no serviço a cada pedido", async () => {
  const pessoa = await ambiente.pessoa();
  const entrada = await app.entrar(pessoa);
  expect(await app.consultar(entrada.acesso)).toBe(200);

  await ambiente.comoAdmin("DELETE FROM identity.approved_client_capability WHERE owner_id = $1", [
    pessoa.titular,
  ]);

  expect(await app.consultar(entrada.acesso)).toBe(403);
});

it("a tela de aceite mostra o tipo do app e as capacidades, e não o nome que o cliente informa", async () => {
  const pessoa = await ambiente.pessoa();
  await ambiente.comoAdmin(
    `UPDATE identity."oauthClient" SET name = 'Nome trocado' WHERE "clientId" = 'app-mac'`,
  );

  const pagina = await app.autorizar(pessoa);
  const tela = await ambiente.identidade.tratarAceite(
    new Request(pagina, { headers: { cookie: pessoa.cookie } }),
  );
  const html = await tela.text();

  expect(tela.status).toBe(200);
  expect(html).toContain("Aplicativo para Mac");
  expect(html).toContain("Ver anotações");
  expect(html).toContain("Ele também abre o Cofre quando a conta tiver acesso a ele.");
  expect(html).not.toContain("Nome trocado");
  expect(html).not.toContain("anotacoes.ler");
});

it("o pedido de aceite vale uma resposta: a segunda é recusada e não gera código", async () => {
  const pessoa = await ambiente.pessoa();
  const pagina = await app.autorizar(pessoa);
  expect((await confirmarAceite(ambiente, pagina, pessoa.cookie)).status).toBe(303);

  const repetida = await confirmarAceite(ambiente, pagina, pessoa.cookie);

  expect(repetida.status).toBe(409);
  expect(repetida.headers.get("location")).toBeNull();
  const [codigos] = await ambiente.comoAdmin<{ total: number }>(
    "SELECT count(*)::int AS total FROM identity.authorization_code_grant WHERE owner_id = $1",
    [pessoa.titular],
  );
  expect(codigos?.total).toBe(1);
});

it.each([
  ["sem valor de instalação", { installation_id: "" }],
  ["com valor curto", { installation_id: "a".repeat(42) }],
  ["com valor comprido", { installation_id: "a".repeat(44) }],
  ["com letra fora do alfabeto", { installation_id: `${"a".repeat(42)}=` }],
  ["sem nome", { device_name: "   " }],
  ["com nome comprido demais", { device_name: "n".repeat(101) }],
  ["com quebra de linha no nome", { device_name: "Mac\nfalso" }],
  ["sem versão", { app_version: "" }],
  ["com versão fora do formato", { app_version: "0.1.0 <b>" }],
])("a troca %s é recusada antes de consumir o código", async (_, errado) => {
  const pessoa = await ambiente.pessoa();
  const codigo = await app.codigoDe(pessoa);
  const instalacao = instalacaoNova();

  const recusada = await app.trocar(codigo, { ...app.dados(instalacao), ...errado });

  expect(recusada.status).toBe(400);
  expect(await recusada.json()).toEqual({ error: "invalid_request" });
  expect(await aparelhos(pessoa.titular)).toEqual([]);
  expect((await app.trocar(codigo, app.dados(instalacao))).status).toBe(200);
});

it("o valor de instalação não fica no banco nem nos registros", async () => {
  const pessoa = await ambiente.pessoa();
  const instalacao = instalacaoNova();
  const escritas: unknown[] = [];
  const espioes = (["log", "warn", "error", "info", "debug"] as const).map((nivel) =>
    vi.spyOn(console, nivel).mockImplementation((...args: unknown[]) => {
      escritas.push(args);
    }),
  );
  try {
    const entrada = await app.entrar(pessoa, instalacao);
    const renovada = await app.renovar(entrada.renovacao);
    expect(renovada.status).toBe(200);
    // E quando dá errado: o código já gasto.
    await app.trocar("codigo-que-nao-existe", app.dados(instalacao));
  } finally {
    for (const espiao of espioes) espiao.mockRestore();
  }

  const tabelas = await ambiente.comoAdmin<{ nome: string }>(
    `SELECT format('%I.%I', schemaname, tablename) AS nome FROM pg_tables
      WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`,
  );
  expect(tabelas.length).toBeGreaterThan(10);
  for (const { nome } of tabelas) {
    const [achadas] = await ambiente.comoAdmin<{ total: number }>(
      `SELECT count(*)::int AS total FROM ${nome} t WHERE strpos(t::text, $1) > 0`,
      [instalacao],
    );
    expect(achadas?.total, nome).toBe(0);
  }
  expect(JSON.stringify([escritas, ambiente.diagnosticos])).not.toContain(instalacao);
});

it("a mesma instalação é o mesmo aparelho; outra instalação e outra conta são outros", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const instalacao = instalacaoNova();

  const primeira = await app.entrar(ana, instalacao, "Primeiro nome");
  const repetida = await app.entrar(ana, instalacao, "Outro nome");

  expect(repetida.aparelho).toBe(primeira.aparelho);
  // O nome é de quem o edita em Dispositivos: entrar de novo não o troca.
  expect(await aparelhos(ana.titular)).toMatchObject([{ name: "Primeiro nome" }]);
  expect((await app.entrar(ana)).aparelho).not.toBe(primeira.aparelho);
  expect((await app.entrar(beto, instalacao)).aparelho).not.toBe(primeira.aparelho);
  expect(await aparelhos(beto.titular)).toHaveLength(1);
});

it("o Mac renova depois de a pessoa sair do navegador, e encerrar o aparelho o recusa na hora", async () => {
  const pessoa = await ambiente.pessoa();
  const entrada = await app.entrar(pessoa);

  await sairDoNavegador(pessoa);
  // A biblioteca revoga, na saída, o acesso preso àquela sessão; o de renovação fica.
  expect(await app.consultar(entrada.acesso)).toBe(401);
  const renovada = await app.renovar(entrada.renovacao);
  expect(renovada.status).toBe(200);
  expect(await app.consultar(renovada.acesso)).toBe(200);

  expect(
    await ambiente.identidade.aparelhos.encerrar(pessoa.titular, "app-mac", entrada.aparelho),
  ).toBe(true);

  expect(await app.consultar(renovada.acesso)).toBe(401);
  expect(await app.renovar(renovada.renovacao)).toMatchObject({
    status: 400,
    erro: "invalid_grant",
  });
});

it("a sessão do navegador apagada sem saída, como na limpeza, não toca o Mac", async () => {
  const pessoa = await ambiente.pessoa();
  const entrada = await app.entrar(pessoa);

  await ambiente.comoAdmin('DELETE FROM identity."session" WHERE "userId" = $1', [pessoa.titular]);

  expect(await app.consultar(entrada.acesso)).toBe(200);
  expect((await app.renovar(entrada.renovacao)).status).toBe(200);
});

it("encerrar um aparelho não toca o outro da mesma pessoa, nem o de outra conta", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const mesa = await app.entrar(ana);
  const mochila = await app.entrar(ana);
  const deBeto = await app.entrar(beto);

  // O identificador de outra conta não encerra nada.
  expect(await ambiente.identidade.aparelhos.encerrar(beto.titular, "app-mac", mesa.aparelho)).toBe(
    false,
  );
  expect(await app.consultar(mesa.acesso)).toBe(200);

  await ambiente.identidade.aparelhos.encerrar(ana.titular, "app-mac", mesa.aparelho);

  expect(await app.consultar(mesa.acesso)).toBe(401);
  expect(await app.consultar(mochila.acesso)).toBe(200);
  expect((await app.renovar(mochila.renovacao)).status).toBe(200);
  expect(await app.consultar(deBeto.acesso)).toBe(200);
});

it("entrar de novo depois de encerrado abre concessão nova, sem reviver o token antigo", async () => {
  const pessoa = await ambiente.pessoa();
  const instalacao = instalacaoNova();
  const antiga = await app.entrar(pessoa, instalacao);
  await ambiente.identidade.aparelhos.encerrar(pessoa.titular, "app-mac", antiga.aparelho);

  const nova = await app.entrar(pessoa, instalacao);

  expect(nova.aparelho).toBe(antiga.aparelho);
  expect(await app.consultar(nova.acesso)).toBe(200);
  expect(await app.consultar(antiga.acesso)).toBe(401);
  expect((await app.renovar(antiga.renovacao)).status).toBe(400);
});

it("um código aceito antes do encerramento não traz o aparelho de volta", async () => {
  const pessoa = await ambiente.pessoa();
  const instalacao = instalacaoNova();
  const entrada = await app.entrar(pessoa, instalacao);
  const codigoGuardado = await app.codigoDe(pessoa);
  await ambiente.identidade.aparelhos.encerrar(pessoa.titular, "app-mac", entrada.aparelho);

  const troca = await app.trocar(codigoGuardado, app.dados(instalacao));

  expect(troca.status).toBe(400);
  expect(await troca.json()).toEqual({ error: "invalid_grant" });
  expect((await aparelhos(pessoa.titular))[0]?.ended_at).not.toBeNull();
});

it("trinta dias sem contato encerram o acesso; o uso renova o prazo", async () => {
  const pessoa = await ambiente.pessoa();
  const parado = await app.entrar(pessoa);
  const usado = await app.entrar(pessoa);

  ambiente.relogio.avancar(29 * DIA);
  expect(await app.consultar(usado.acesso)).toBe(200);
  ambiente.relogio.avancar(2 * DIA);

  expect(await app.consultar(usado.acesso)).toBe(200);
  expect(await app.consultar(parado.acesso)).toBe(401);
  expect((await app.renovar(parado.renovacao)).status).toBe(400);
});

it("o último uso é gravado no máximo de hora em hora", async () => {
  const pessoa = await ambiente.pessoa();
  const entrada = await app.entrar(pessoa);
  const contato = async () => (await aparelhos(pessoa.titular))[0]?.last_contact_at.toISOString();
  const naEntrada = await contato();

  ambiente.relogio.avancar(59 * 60_000);
  await app.consultar(entrada.acesso);
  expect(await contato()).toBe(naEntrada);

  ambiente.relogio.avancar(2 * 60_000);
  await app.consultar(entrada.acesso);
  expect(await contato()).toBe(ambiente.relogio.agora());
});

it.each(["troca", "recuperacao", "oauth"])(
  "%s encerra todos os aparelhos, e o código ainda não trocado",
  async (via) => {
    const email = `senha-${via}@exemplo.invalid`;
    const senha = "uma frase longa e inventada";
    await ambiente.identidade.criarAcesso({ nome: "Pessoa Sintética", email, senha });
    const cookie = await ambiente.identidade.entrar({ email, senha });
    const sessao = await ambiente.identidade.sessaoDe(
      new Request(ORIGEM, { headers: { cookie } }),
      ambiente.relogio.agora(),
    );
    const pessoa = { titular: sessao?.titular, cookie } as Pessoa;
    await ambiente.banco.comoPessoa(pessoa.titular, (transacao) =>
      sql`INSERT INTO accounts (owner_id, timezone, created_at)
        VALUES (${pessoa.titular}, 'America/Sao_Paulo', now())`.execute(transacao),
    );
    const instalacaoDaMesa = instalacaoNova();
    const mesa = await app.entrar(pessoa, instalacaoDaMesa);
    const mochila = await app.entrar(pessoa);
    const instalacao = instalacaoNova();
    const codigoGuardado = await app.codigoDe(pessoa);
    const pessoaB = await ambiente.pessoa();
    const outroMac = await app.entrar(pessoaB);
    const agente = `agente-no-encerramento-${via}`;
    await ambiente.banco.conexoes.query(
      `INSERT INTO identity."oauthClient" ("clientId", "redirectUris")
        VALUES ($1, '["https://agente.exemplo.invalid/retorno"]'::jsonb)`,
      [agente],
    );
    await ambiente.banco.conexoes.query(
      `INSERT INTO identity.authorized_client (owner_id, client_id, channel)
        VALUES ($1, $3, 'agente'), ($2, $3, 'agente')`,
      [pessoa.titular, pessoaB.titular, agente],
    );

    const agora = instante(new Date().toISOString());
    if (via === "troca") {
      const troca = await ambiente.identidade.senhas.trocarSenha(
        new Request(ORIGEM, { headers: { cookie, "x-app-account": pessoa.titular } }),
        { senhaAtual: senha, senha: "outra frase longa", agora },
        () => null,
      );
      expect(troca.situacao).toBe("trocada");
    } else if (via === "recuperacao") {
      await ambiente.comoAdmin('UPDATE identity."user" SET "emailVerified" = true WHERE id = $1', [
        pessoa.titular,
      ]);
      const token = await ambiente.identidade.senhas.emitirRecuperacao(email, agora, 3600);
      if (!token) throw new Error("Link ausente na recuperação sintética.");
      const troca = await ambiente.identidade.senhas.redefinirSenha(
        { token, senha: "outra frase longa", agora },
        () => null,
      );
      expect(troca.situacao).toBe("trocada");
    } else {
      const troca = await ambiente.identidade.tratarAutorizacao(
        new Request(`${ORIGEM}/oauth/change-password`, {
          method: "POST",
          headers: { cookie, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({ currentPassword: senha, newPassword: "outra frase longa" }),
        }),
        ambiente.relogio.agora(),
      );
      expect(troca.status).toBe(200);
    }

    for (const aparelho of [mesa, mochila]) {
      expect(await app.consultar(aparelho.acesso)).toBe(401);
      expect((await app.renovar(aparelho.renovacao)).status).toBe(400);
    }
    expect((await app.trocar(codigoGuardado, app.dados(instalacao))).status).toBe(400);
    expect(await aparelhos(pessoa.titular)).toHaveLength(2);
    expect(await app.consultar(outroMac.acesso)).toBe(200);
    if (via === "oauth") return;
    const concessoes = await ambiente.comoAdmin<{ encerrada: boolean }>(
      "SELECT revoked_at IS NOT NULL AS encerrada FROM identity.authorized_client WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(concessoes.map(({ encerrada }) => encerrada)).toEqual([true, true]);
    const [deB] = await ambiente.comoAdmin<{ encerrada: boolean }>(
      "SELECT revoked_at IS NOT NULL AS encerrada FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2",
      [pessoaB.titular, agente],
    );
    expect(deB?.encerrada).toBe(false);
    const cookieNovo = await ambiente.identidade.entrar({ email, senha: "outra frase longa" });
    const nova = await app.entrar({ ...pessoa, cookie: cookieNovo }, instalacaoDaMesa);
    expect(await app.consultar(nova.acesso)).toBe(200);
    expect(await app.consultar(mesa.acesso)).toBe(401);
  },
);

it("a operação encerra todos os aparelhos de uma conta, e só dela", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const mesa = await app.entrar(ana);
  const mochila = await app.entrar(ana);
  const deBeto = await app.entrar(beto);

  expect(await ambiente.identidade.aparelhos.encerrarTodos(ana.titular)).toBe(2);

  expect(await app.consultar(mesa.acesso)).toBe(401);
  expect(await app.consultar(mochila.acesso)).toBe(401);
  expect(await app.consultar(deBeto.acesso)).toBe(200);
  expect(await ambiente.identidade.aparelhos.encerrarTodos(ana.titular)).toBe(0);
});

it("excluir a conta apaga os aparelhos e o acesso deles, só os daquela conta", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  const deAna = await app.entrar(ana);
  const deBeto = await app.entrar(beto);

  await ambiente.banco.comoPessoa(ana.titular, (transacao) =>
    sql`SELECT delete_current_account()`.execute(transacao),
  );

  expect(await aparelhos(ana.titular)).toEqual([]);
  expect(await app.consultar(deAna.acesso)).toBe(401);
  expect((await app.renovar(deAna.renovacao)).status).toBe(400);
  expect(await app.consultar(deBeto.acesso)).toBe(200);
});

it("a pessoa lê os próprios aparelhos, e não os de outra conta nem a tabela", async () => {
  const [ana, beto] = [await ambiente.pessoa(), await ambiente.pessoa()];
  await app.entrar(ana, instalacaoNova(), "Mac de Ana");
  await app.entrar(beto, instalacaoNova(), "Mac de Beto");

  const lidos = await ambiente.banco.comoPessoa(ana.titular, async (transacao) => {
    const { rows } = await sql<{ name: string }>`SELECT * FROM current_devices()`.execute(
      transacao,
    );
    return rows.map((linha) => linha.name);
  });

  expect(lidos).toEqual(["Mac de Ana"]);
  await expect(
    ambiente.banco.comoPessoa(ana.titular, (transacao) =>
      sql`SELECT 1 FROM identity.device`.execute(transacao),
    ),
  ).rejects.toMatchObject({ code: "42501" });
});

it("a identidade opaca do Mac sobrevive à renovação e muda na nova entrada", async () => {
  const pessoa = await ambiente.pessoa();
  const instalacao = instalacaoNova();
  const primeira = await app.entrar(pessoa, instalacao);
  const sessao = (acesso: string) =>
    ambiente.identidade.sessaoDe(
      new Request(ORIGEM, { headers: { authorization: `Bearer ${acesso}` } }),
      ambiente.relogio.agora(),
    );
  const antes = await sessao(primeira.acesso);
  const renovada = await app.renovar(primeira.renovacao);
  expect(renovada.status).toBe(200);
  const depois = await sessao(renovada.acesso);
  expect(antes?.sessao).toBeTruthy();
  expect(depois?.sessao).toBe(antes?.sessao);
  expect(antes?.sessao).not.toContain(primeira.acesso);
  await ambiente.identidade.aparelhos.encerrar(pessoa.titular, "app-mac", primeira.aparelho);
  const nova = await app.entrar(pessoa, instalacao);
  expect((await sessao(nova.acesso))?.sessao).not.toBe(antes?.sessao);
});

it("a identidade opaca da web é estável na renovação e muda ao entrar de novo", async () => {
  const email = `${crypto.randomUUID()}@exemplo.invalid`;
  const senha = "frase sintética para a sessão";
  await ambiente.identidade.criarAcesso({ nome: "Sintética", email, senha });
  const primeiro = await ambiente.identidade.entrar({ email, senha });
  const consultar = (cookie: string) =>
    ambiente.identidade.sessaoDe(
      new Request(ORIGEM, { headers: { cookie } }),
      ambiente.relogio.agora(),
    );
  const antes = await consultar(primeiro);
  ambiente.relogio.avancar(2 * DIA);
  const renovada = await consultar(primeiro);
  expect(antes?.sessao).toBeTruthy();
  expect(renovada?.sessao).toBe(antes?.sessao);
  expect(antes?.sessao).not.toContain(primeiro);
  await ambiente.identidade.sair(new Request(ORIGEM, { headers: { cookie: primeiro } }));
  const segundo = await ambiente.identidade.entrar({ email, senha });
  expect((await consultar(segundo))?.sessao).not.toBe(antes?.sessao);
});

it("encerrar aparelho invalida os passes e muda a época apenas da própria conta", async () => {
  const [a, b] = await Promise.all([ambiente.pessoa(), ambiente.pessoa()]);
  const aparelho = await app.entrar(a);
  const recurso = ambiente.novoId();
  const epocas = new Map<string, string>();
  for (const pessoa of [a, b]) {
    await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
      const { rows } = await sql<{
        epoch: string;
      }>`INSERT INTO private_access_epochs (owner_id, scope, resource_id)
        VALUES (${pessoa.titular}, 'sintetico', ${recurso}) RETURNING epoch`.execute(banco);
      const epoca = rows[0]?.epoch;
      if (!epoca) throw new Error("Época sintética ausente.");
      epocas.set(pessoa.titular, epoca);
      await sql`INSERT INTO private_access_passes (owner_id, scope, resource_id, generation, epoch, session_hash, pass_hash, expires_at)
        VALUES (${pessoa.titular}, 'sintetico', ${recurso}, 1, ${epoca}, ${"A".repeat(43)}, ${Buffer.alloc(32)}, now() + interval '5 minutes')`.execute(
        banco,
      );
    });
  }
  await ambiente.identidade.aparelhos.encerrar(a.titular, "app-mac", aparelho.aparelho);
  const lista = await ambiente.comoAdmin<{ owner_id: string; epoch: string }>(
    "SELECT owner_id, epoch FROM private_access_epochs WHERE owner_id = ANY($1::uuid[]) ORDER BY owner_id",
    [[a.titular, b.titular]],
  );
  expect(lista.find((linha) => linha.owner_id === a.titular)?.epoch).not.toBe(
    epocas.get(a.titular),
  );
  expect(lista.find((linha) => linha.owner_id === b.titular)?.epoch).toBe(epocas.get(b.titular));
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM private_access_passes WHERE owner_id = $1", [
      a.titular,
    ]),
  ).toHaveLength(0);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM private_access_passes WHERE owner_id = $1", [
      b.titular,
    ]),
  ).toHaveLength(1);
});
