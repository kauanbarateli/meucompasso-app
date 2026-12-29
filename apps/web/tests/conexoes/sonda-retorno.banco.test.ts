/** REV-FN-07 · retorno forjado, repetido e trocado; vazamento; isolamento por linha. */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { aceitar } from "@app/conta/servidor";
import type { Transacao } from "@app/servidor/modulo";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../../legal/textos.ts";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa, TAREFAS } from "./apoio.ts";

let bancada: Bancada;
const impresso: string[] = [];
beforeAll(async () => {
  bancada = await montarBancada();
});
afterAll(() => bancada?.fechar());
const admin = <T = Record<string, unknown>>(texto: string, valores?: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);
const conexoesDe = (p: Pessoa) =>
  admin("SELECT id FROM connections WHERE owner_id=$1", [p.titular]);

it("R1 · o mesmo retorno, cinco vezes ao mesmo tempo: uma troca, uma conexão", async () => {
  const a = await bancada.pessoa();
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta() });
  const antes = bancada.agenda.chamadas.trocar;
  const fins = await Promise.all(
    Array.from({ length: 5 }, () => bancada.concluir(a, AGENDA, volta)),
  );
  expect(fins.map((f) => f.resultado).sort()).toEqual([
    "conectado",
    ...Array(4).fill("pedido_invalido"),
  ]);
  expect(bancada.agenda.chamadas.trocar).toBe(antes + 1);
  expect(await conexoesDe(a)).toHaveLength(1);
});

it("R2 · código de B com o estado de A (injeção de código): o PKCE recusa", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  const voltaA = new URL(
    bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("conta-a") }),
  );
  const voltaB = new URL(
    bancada.agenda.decidir(await bancada.abrir(b, AGENDA), { conta: conta("conta-b") }),
  );
  voltaA.searchParams.set("code", voltaB.searchParams.get("code") as string);
  const fim = await bancada.concluir(a, AGENDA, voltaA.href);
  expect(fim.resultado).toBe("recusado");
  expect(await conexoesDe(a)).toEqual([]);
  expect(await conexoesDe(b)).toEqual([]);
});

it("R3 · verificador trocado no banco por outro: não abre, e nada conecta", async () => {
  const a = await bancada.pessoa();
  const v1 = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("x1") });
  const v2 = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("x2") });
  const linhas = await admin<{ id: string; sealed: Buffer }>(
    "SELECT id, sealed FROM connection_private.connection_secrets WHERE owner_id=$1 ORDER BY id",
    [a.titular],
  );
  expect(linhas).toHaveLength(2);
  await admin("UPDATE connection_private.connection_secrets SET sealed=$1 WHERE id=$2", [
    linhas[1]?.sealed,
    linhas[0]?.id,
  ]);
  const fins = [await bancada.concluir(a, AGENDA, v1), await bancada.concluir(a, AGENDA, v2)];
  expect(fins.map((f) => f.resultado).sort()).toEqual(["conectado", "indisponivel"]);
});

it("R4 · a credencial de A copiada para a linha de B, com o mesmo identificador, não abre", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  const deA = (await bancada.conectar(a, TAREFAS, { conta: "r4-a" })).conexao as Id;
  const deB = (await bancada.conectar(b, TAREFAS, { conta: "r4-b" })).conexao as Id;
  await admin(
    `UPDATE connection_private.connection_secrets SET sealed =
       (SELECT sealed FROM connection_private.connection_secrets WHERE id=$1) WHERE id=$2`,
    [deA, deB],
  );
  const antes = bancada.tarefas.chamadas.renovar;
  bancada.ambiente.relogio.avancar(59 * 60_000);
  await bancada.executor.executar();
  // Só a de A chega ao provedor.
  expect(bancada.tarefas.chamadas.renovar - antes).toBe(1);
  const [linha] = await admin<{ status: string }>("SELECT status FROM connections WHERE id=$1", [
    deB,
  ]);
  expect(linha?.status).toBe("active");
});

it("R5 · o endereço de volta não segue o Host nem parâmetros do pedido", async () => {
  const a = await bancada.pessoa();
  const volta = new URL(
    bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("r5") }),
  );
  volta.host = "fora.invalid";
  volta.searchParams.set("conexao", "https://fora.invalid");
  volta.searchParams.set("resultado", "x");
  volta.searchParams.set("redirect_uri", "https://fora.invalid");
  const resposta = await bancada.voltarNaApi(a, AGENDA, volta.href);
  expect(new URL(resposta.headers.get("location") as string).origin).toBe("http://localhost:3000");
});

it("R6 · sem sessão no retorno: para onde a pessoa vai", async () => {
  const a = await bancada.pessoa();
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("r6") });
  const resposta = await bancada.voltarNaApi({ ...a, cookie: "" }, AGENDA, volta);
  expect(resposta.status).toBe(303);
  expect(resposta.headers.get("location")).toBe("http://localhost:3000/entrar");
  expect(await resposta.text()).toBe("");
});

it("R7 · nada do que o provedor emitiu, nem estado, código ou verificador, aparece fora da cifra", async () => {
  const a = await bancada.pessoa();
  const segredos: string[] = [];
  const espiar = vi
    .spyOn(console, "log")
    .mockImplementation((...x) => void impresso.push(x.join(" ")));
  const erro = vi
    .spyOn(console, "error")
    .mockImplementation((...x) => void impresso.push(x.join(" ")));
  const trocar = bancada.agenda.trocar;
  bancada.agenda.trocar = (p, s) => {
    segredos.push(p.codigo, p.verificador);
    return trocar(p, s);
  };
  const respostas: string[] = [];
  const ida = await bancada.abrir(a, AGENDA);
  segredos.push(new URL(ida).searchParams.get("state") as string);
  const volta = bancada.agenda.decidir(ida, { conta: conta("r7") });
  const r = await bancada.voltarNaApi(a, AGENDA, volta);
  respostas.push(JSON.stringify([...r.headers]), await r.text());
  bancada.agenda.programar("renovar", "falha", "fora_do_contrato", "resposta_perdida");
  bancada.ambiente.relogio.avancar(59 * 60_000);
  await bancada.executor.executar();
  for (const m of [1, 5, 15]) {
    bancada.ambiente.relogio.avancar(m * 60_000);
    await bancada.executor.executar();
  }
  respostas.push(JSON.stringify(await bancada.contas(a)));
  const exportado = await bancada.ambiente.banco.comoPessoa(a.titular, (banco) =>
    bancada.conexoes.modulo.dadosDaConta.exportar({
      banco,
      titular: a.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
  respostas.push(JSON.stringify(exportado));
  const tabelas = await admin<{ s: string; t: string }>(
    `SELECT schemaname s, tablename t FROM pg_tables
     WHERE schemaname NOT IN ('pg_catalog','information_schema')`,
  );
  let banco = "";
  for (const { s, t } of tabelas) {
    const linhas = await admin<{ x: string }>(`SELECT t::text x FROM "${s}"."${t}" t`);
    banco += linhas.map((l) => l.x).join("\n");
  }
  espiar.mockRestore();
  erro.mockRestore();
  bancada.agenda.trocar = trocar;
  segredos.push(...bancada.agenda.emitidas, ...bancada.tarefas.emitidas);
  const tudo = [
    banco,
    ...respostas,
    JSON.stringify(bancada.registros),
    JSON.stringify(bancada.ambiente.diagnosticos),
    ...impresso,
  ].join("\n");
  const achados = segredos.filter(
    (x) =>
      tudo.includes(x) ||
      tudo.includes(Buffer.from(x).toString("hex")) ||
      tudo.includes(Buffer.from(x).toString("base64")),
  );
  expect(achados).toEqual([]);
});

it("R8 · pela política, B não lê nem grava linha de A em nenhuma das quatro tabelas", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  const deA = (await bancada.conectar(a, AGENDA, { conta: "r8" })).conexao as Id;
  await bancada.abrir(a, AGENDA);
  const tentar = (papel: "app_person" | "app_secrets", comando: ReturnType<typeof sql>) =>
    bancada.ambiente.banco.comoPessoa(b.titular, async (banco: Transacao) => {
      if (papel === "app_secrets") await sql`SET LOCAL ROLE app_secrets`.execute(banco);
      const r = await comando.execute(banco);
      return r.rows.length || Number(r.numAffectedRows ?? 0);
    });
  const ler = {
    connections: await tentar("app_person", sql`SELECT * FROM connections`),
    permissions: await tentar("app_person", sql`SELECT * FROM connection_permissions`),
    requests: await tentar("app_person", sql`SELECT * FROM connection_requests`),
    secrets: await tentar("app_secrets", sql`SELECT * FROM connection_private.connection_secrets`),
    muda: await tentar("app_person", sql`UPDATE connections SET label='x'`),
    apaga: await tentar("app_person", sql`DELETE FROM connections`),
    apagaSegredo: await tentar(
      "app_secrets",
      sql`DELETE FROM connection_private.connection_secrets`,
    ),
  };
  expect(Object.values(ler).every((n) => n === 0)).toBe(true);
  await expect(
    tentar(
      "app_person",
      sql`INSERT INTO connection_permissions (owner_id, connection_id, permission)
        VALUES (${a.titular}, ${deA}, 'mudar2')`,
    ),
  ).rejects.toMatchObject({ code: "42501" });
  // Com o próprio titular, apontando para a conexão de A: a chave composta recusa.
  await expect(
    tentar(
      "app_person",
      sql`INSERT INTO connection_permissions (owner_id, connection_id, permission)
        VALUES (${b.titular}, ${deA}, 'mudar2')`,
    ),
  ).rejects.toMatchObject({ code: "23503" });
  for (const tabela of ["connections", "connection_permissions", "connection_requests"]) {
    await expect(
      bancada.ambiente.banco.comoExecutor((banco) =>
        sql`SELECT * FROM ${sql.table(tabela)}`.execute(banco),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  }
});

it("R9 · a consulta e o desligar de B não alcançam a conexão de A, e a exportação de B sai vazia", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  await bancada.conectar(a, AGENDA, { conta: "r9" });
  expect((await bancada.contas(b)).conexoes).toEqual([]);
  const exportado = await bancada.ambiente.banco.comoPessoa(b.titular, (banco) =>
    bancada.conexoes.modulo.dadosDaConta.exportar({
      banco,
      titular: b.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
  expect(exportado).toEqual({ conexoes: [] });
});

it("uma falha inesperada na autorização fica no diagnóstico sem mensagem", async () => {
  const a = await bancada.pessoa();
  const marca = "texto-sintetico-privado-do-provedor";
  const endereco = vi.spyOn(bancada.agenda, "enderecoDeAutorizacao");
  endereco.mockImplementationOnce(() => {
    throw new Error(marca);
  });
  const resposta = await bancada.iniciarNaApi(a, AGENDA);
  expect(resposta.status).toBe(503);
  expect(await resposta.text()).not.toContain(marca);
  expect(bancada.ambiente.diagnosticos).toContainEqual(
    expect.objectContaining({
      nome: "autorizarConexao",
      codigo: "indisponivel",
      falha: { tipo: "Error", sqlstate: null },
    }),
  );
  expect(JSON.stringify(bancada.ambiente.diagnosticos)).not.toContain(marca);
  endereco.mockRestore();
});

it("um pedido de reconexão aberto e abandonado preserva o motivo da perda", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, TAREFAS, { conta: "abandonada" })).conexao as Id;
  await bancada.ambiente.banco.comoPessoa(a.titular, (banco) =>
    bancada.conexoes.informarOcorrencia(
      {
        banco,
        titular: a.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      },
      id,
      1,
      { tipo: "perdeu_autorizacao", motivo: "revogada" },
    ),
  );
  await bancada.abrir(a, TAREFAS, id);
  const conexao = (await bancada.contas(a)).conexoes.find((c) => c.id === id);
  expect(conexao).toMatchObject({ situacao: "precisa_reconectar", motivo: "revogada" });
});

it("aceite pendente não abre pedido nem troca um código com estado válido", async () => {
  const a = await bancada.pessoa();
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("aceite") });
  const pedidos = () =>
    admin("SELECT id, consumed_at FROM connection_requests WHERE owner_id = $1", [a.titular]);
  const antes = await pedidos();
  const trocas = bancada.agenda.chamadas.trocar;
  await admin("DELETE FROM policy_acceptances WHERE owner_id = $1", [a.titular]);

  const inicio = await bancada.iniciarNaApi(a, AGENDA);
  expect(inicio.status).toBe(403);
  expect(await inicio.json()).toMatchObject({ error: { code: "aceite_pendente" } });
  const retorno = await bancada.voltarNaApi(a, AGENDA, volta);
  expect(retorno.status).toBe(303);
  expect(retorno.headers.get("location")).toBe("http://localhost:3000/aceite");
  expect(await retorno.text()).toBe("");
  expect(await pedidos()).toEqual(antes);
  expect(bancada.agenda.chamadas.trocar).toBe(trocas);

  await aceitar(bancada.ambiente.banco, a.titular, textosAtuais());
  const liberado = await bancada.voltarNaApi(a, AGENDA, volta);
  expect(liberado.headers.get("location")).toContain("resultado=conectado");
  expect(bancada.agenda.chamadas.trocar).toBe(trocas + 1);
});
