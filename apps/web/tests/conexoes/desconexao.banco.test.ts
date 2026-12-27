import type { Id } from "@app/base/identificadores";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa, TAREFAS } from "./apoio.ts";

let bancada: Bancada;
beforeEach(async () => {
  bancada = await montarBancada();
});
afterEach(() => bancada?.fechar());

async function desligar(pessoa: Pessoa, id: Id, versao = 1) {
  const resposta = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: id,
        command: "desconectarServico",
        after: null,
        observed_version: versao,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { connected: { seen: true, next: false } },
      }),
    }),
  );
  expect(resposta.status).toBe(200);
  return (await resposta.json()).receipt;
}

describe.each([AGENDA, TAREFAS])("desconexão %s", (servico) => {
  it("some só depois de confirmar a revogação e respeita a conta da sessão", async () => {
    const a = await bancada.pessoa();
    const b = await bancada.pessoa();
    const outro = servico === AGENDA ? TAREFAS : AGENDA;
    const provedor = servico === AGENDA ? bancada.agenda : bancada.tarefas;
    const id = (await bancada.conectar(a, servico)).conexao as Id;
    const acesso = provedor.emitidas.at(-2) as string;
    const outraConexao = (await bancada.conectar(a, outro)).conexao as Id;
    const alheia = (await bancada.conectar(b, servico)).conexao as Id;
    provedor.programar("revogar", "resposta_perdida");

    expect(await desligar(b, id)).toMatchObject({ result: "rejected", code: "nao_encontrado" });
    const recibo = await desligar(a, id);
    expect(recibo).toMatchObject({ result: "applied", version: 2 });
    expect((await bancada.contas(a)).conexoes.find((conexao) => conexao.id === id)).toMatchObject({
      situacao: "desconectando",
    });
    expect(bancada.apagamentos).toEqual([{ titular: a.titular, conexao: id, permissoes: null }]);

    await bancada.executor.executar();

    expect(provedor.aceita(acesso)).toBe(false);
    expect((await bancada.contas(a)).conexoes.find((c) => c.id === id)?.situacao).toBe(
      "desconectando",
    );
    expect(await bancada.conectar(a, servico)).toMatchObject({ resultado: "descartado" });
    const observavel = JSON.stringify([recibo, bancada.registros, bancada.ambiente.diagnosticos]);
    for (const credencial of provedor.emitidas) expect(observavel).not.toContain(credencial);

    bancada.ambiente.relogio.avancar(60_000);
    await bancada.executor.executar();

    expect((await bancada.contas(a)).conexoes.map((c) => c.id)).toEqual([outraConexao]);
    expect((await bancada.contas(b)).conexoes.map((c) => c.id)).toEqual([alheia]);
    expect(
      await bancada.ambiente.comoAdmin(
        "SELECT 1 FROM connection_private.connection_secrets WHERE owner_id = $1 AND id = $2",
        [a.titular, id],
      ),
    ).toEqual([]);
  });
});

it("duas desconexões simultâneas retiram permissões apenas das conexões removidas", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const { conexao: agenda } = await bancada.conectar(a, AGENDA);
  const { conexao: tarefas } = await bancada.conectar(a, TAREFAS);
  const { conexao: alheia } = await bancada.conectar(b, AGENDA, { conta: "agenda-da-conta-b" });
  if (!agenda || !tarefas || !alheia)
    throw new Error("As três conexões do ensaio precisam existir.");
  const permissoes = (titular: Id) =>
    bancada.ambiente.comoAdmin(
      "SELECT connection_id, permission FROM connection_permissions WHERE owner_id = $1 ORDER BY 1, 2",
      [titular],
    );
  const permissoesDeB = await permissoes(b.titular);
  expect(permissoesDeB).toHaveLength(2);
  expect(await permissoes(a.titular)).toHaveLength(4);

  const resultados = await Promise.all([desligar(a, agenda), desligar(a, tarefas)]);
  expect(resultados).toMatchObject([{ result: "applied" }, { result: "applied" }]);
  await Promise.all([bancada.executor.executar(), bancada.executor.executar()]);

  expect((await bancada.contas(a)).conexoes).toEqual([]);
  expect(await permissoes(a.titular)).toEqual([]);
  expect((await bancada.contas(b)).conexoes.map(({ id }) => id)).toEqual([alheia]);
  expect(await permissoes(b.titular)).toEqual(permissoesDeB);
});

it("desconectar invalida o retorno que já estava trocando o código", async () => {
  const pessoa = await bancada.pessoa();
  const id = (await bancada.conectar(pessoa, AGENDA)).conexao as Id;
  const espera = Promise.withResolvers<void>();
  bancada.agenda.programar("trocar", { esperar: espera.promise });
  const chamadas = bancada.agenda.chamadas.trocar;
  const inicio = await bancada.abrir(pessoa, AGENDA, id);
  const volta = bancada.agenda.decidir(inicio, { conta: conta() });
  const fim = bancada.concluir(pessoa, AGENDA, volta);

  try {
    await vi.waitFor(() => expect(bancada.agenda.chamadas.trocar).toBe(chamadas + 1));
    expect(await desligar(pessoa, id)).toMatchObject({ result: "applied" });
    await bancada.executor.executar();
    expect((await bancada.contas(pessoa)).conexoes).toEqual([]);
    expect(
      await bancada.ambiente.comoAdmin(
        "SELECT connection_id FROM connection_requests WHERE owner_id = $1 AND consumed_at IS NOT NULL",
        [pessoa.titular],
      ),
    ).toEqual([{ connection_id: null }]);
  } finally {
    espera.resolve();
  }

  expect(await fim).toMatchObject({ resultado: "descartado" });
  await bancada.executor.executar();
  expect((await bancada.contas(pessoa)).conexoes).toEqual([]);
});

it("desconectar descarta a renovação que já saiu para o provedor", async () => {
  const pessoa = await bancada.pessoa();
  const id = (await bancada.conectar(pessoa, TAREFAS)).conexao as Id;
  const espera = Promise.withResolvers<void>();
  bancada.tarefas.programar("renovar", { esperar: espera.promise });
  bancada.ambiente.relogio.avancar(59 * 60_000);
  const execucao = bancada.executor.executar();

  try {
    await vi.waitFor(() => expect(bancada.tarefas.chamadas.renovar).toBe(1));
    expect(await desligar(pessoa, id)).toMatchObject({ result: "applied" });
    await bancada.executor.executar();
    expect(bancada.tarefas.chamadas.revogar).toBe(0);
  } finally {
    espera.resolve();
    await execucao;
  }

  await bancada.executor.executar();
  expect((await bancada.contas(pessoa)).conexoes).toEqual([]);
  const acessos = bancada.tarefas.emitidas.filter((valor) => valor.includes("-acesso-"));
  expect(acessos).toHaveLength(2);
  expect(acessos.every((acesso) => !bancada.tarefas.aceita(acesso))).toBe(true);
});
