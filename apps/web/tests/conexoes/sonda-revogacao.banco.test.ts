/** COR3-FN-07: o retorno e a fila preservam a decisão da pessoa de desconectar. */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { sql } from "kysely";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

let bancada: Bancada;
beforeEach(async () => {
  bancada = await montarBancada();
});
afterEach(() => bancada?.fechar());

const admin = <T = Record<string, unknown>>(texto: string, valores?: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);

function marcarParaExcluir(a: Pessoa) {
  return bancada.ambiente.banco.comoPessoa(a.titular, (banco) =>
    bancada.conexoes.prepararExclusao({
      banco,
      titular: a.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
}

async function desligar(a: Pessoa, id: Id, versao = 1) {
  const resposta = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: a.cookie,
        "x-app-account": a.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        command: "desconectarServico",
        operation_id: bancada.ambiente.novoId(),
        entity_id: id,
        observed_version: versao,
        after: null,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { connected: { seen: true, next: false } },
      }),
    }),
  );
  expect((await resposta.json()).receipt).toMatchObject({ result: "applied" });
}

async function trabalhoVivo(id: Id, tipo: string) {
  return admin<{ id: Id }>(
    "SELECT id FROM jobs WHERE connection_id=$1 AND entity_type=$2 AND status IN ('pending', 'running')",
    [id, tipo],
  );
}

async function retorno(a: Pessoa, identidade = "conta-1", reconectar?: Id) {
  return bancada.agenda.decidir(await bancada.abrir(a, AGENDA, reconectar), {
    conta: conta(identidade),
  });
}

const executar = () => bancada.executor.executar();
const acessoMaisRecente = () => bancada.agenda.emitidas.at(-2) as string;

it("desconectar antes do retorno revoga o acesso emitido depois da desconexão", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const volta = await retorno(a);
  await desligar(a, id);
  await executar();
  expect((await bancada.concluir(a, AGENDA, volta)).resultado).toBe("descartado");
  const acesso = acessoMaisRecente();
  expect(bancada.agenda.aceita(acesso)).toBe(true);
  expect((await bancada.contas(a)).conexoes).toEqual([]);
  await executar();
  expect(bancada.agenda.aceita(acesso)).toBe(false);
});

it("reautorizações da conta existente deixam só uma renovação agendada", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const voltas = [await retorno(a, "conta-1", id), await retorno(a, "conta-1", id)];
  const fins = await Promise.all(voltas.map((volta) => bancada.concluir(a, AGENDA, volta)));
  expect(fins.map((fim) => fim.conexao)).toEqual([id, id]);
  expect(await trabalhoVivo(id, "renovarConexao")).toHaveLength(1);
});

it("posse vencida continua contando até a fila recuperar a revogação", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  await desligar(a, id);
  const antes = await trabalhoVivo(id, "revogarConexao");
  expect(antes).toHaveLength(1);
  await admin("UPDATE jobs SET status='running', attempts=1, lease_until=$1 WHERE id=$2", [
    "2026-03-16T13:59:00Z",
    antes[0]?.id,
  ]);
  await desligar(a, id, 2);
  expect(await trabalhoVivo(id, "revogarConexao")).toEqual(antes);
  await executar();
  expect((await bancada.contas(a)).conexoes).toEqual([]);
});

it("desconectar durante a troca revoga a concessão quando ela chega", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const volta = await retorno(a, "conta-1", id);
  const liberar = Promise.withResolvers<void>();
  bancada.agenda.programar("trocar", { esperar: liberar.promise });
  const concluindo = bancada.concluir(a, AGENDA, volta);
  try {
    await vi.waitFor(() => expect(bancada.agenda.chamadas.trocar).toBe(2));
    await desligar(a, id);
    await executar();
  } finally {
    liberar.resolve();
  }
  expect((await concluindo).resultado).toBe("descartado");
  const acesso = acessoMaisRecente();
  await executar();
  expect(bancada.agenda.aceita(acesso)).toBe(false);
});

it("desconectar depois de concluir revoga a credencial da nova geração", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  await bancada.concluir(a, AGENDA, await retorno(a, "conta-1", id));
  const acesso = acessoMaisRecente();
  await desligar(a, id, 2);
  await executar();
  expect(bancada.agenda.aceita(acesso)).toBe(false);
});

it("exclusão iniciada durante a troca enfileira a concessão mesmo sem conexão visível", async () => {
  const a = await bancada.pessoa();
  const volta = await retorno(a);
  const liberar = Promise.withResolvers<void>();
  bancada.agenda.programar("trocar", { esperar: liberar.promise });
  const concluindo = bancada.concluir(a, AGENDA, volta);
  try {
    await vi.waitFor(() => expect(bancada.agenda.chamadas.trocar).toBe(1));
    await marcarParaExcluir(a);
  } finally {
    liberar.resolve();
  }
  expect((await concluindo).resultado).toBe("descartado");
  const acesso = acessoMaisRecente();
  await executar();
  expect(bancada.agenda.aceita(acesso)).toBe(false);
});

it.each([
  {
    causa: "sair da sessão",
    caminho: "/entrar",
    interromper: (a: Pessoa) =>
      bancada.ambiente.identidade.sair(
        new Request("http://localhost:3000/api/sair", { headers: { cookie: a.cookie } }),
      ),
  },
  {
    causa: "voltar a ter aceite pendente",
    caminho: "/aceite",
    interromper: (a: Pessoa) =>
      admin("DELETE FROM policy_acceptances WHERE owner_id=$1", [a.titular]),
  },
])(
  "$causa durante a troca encaminha a concessão para revogar",
  async ({ caminho, interromper }) => {
    const a = await bancada.pessoa();
    const volta = await retorno(a);
    const liberar = Promise.withResolvers<void>();
    bancada.agenda.programar("trocar", { esperar: liberar.promise });
    const concluindo = bancada.voltarNaApi(a, AGENDA, volta);
    try {
      await vi.waitFor(() => expect(bancada.agenda.chamadas.trocar).toBe(1));
      await interromper(a);
    } finally {
      liberar.resolve();
    }
    const resposta = await concluindo;
    expect(resposta.status).toBe(303);
    expect(resposta.headers.get("location")).toBe(`http://localhost:3000${caminho}`);
    const acesso = acessoMaisRecente();
    expect(await admin("SELECT id FROM connections WHERE owner_id=$1", [a.titular])).toEqual([]);
    await executar();
    expect(bancada.agenda.aceita(acesso)).toBe(false);
  },
);

it("revogar outra identidade que já tem conexão espera a desconexão daquela conta", async () => {
  const a = await bancada.pessoa();
  const pessoal = (await bancada.conectar(a, AGENDA, { conta: "pessoal" })).conexao as Id;
  const trabalho = (await bancada.conectar(a, AGENDA, { conta: "trabalho" })).conexao as Id;
  const valida = acessoMaisRecente();
  const volta = await retorno(a, "trabalho", pessoal);
  expect((await bancada.concluir(a, AGENDA, volta)).resultado).toBe("outra_identidade");
  const descartada = acessoMaisRecente();
  const revogar = bancada.agenda.revogar;
  vi.spyOn(bancada.agenda, "revogar").mockImplementation(async (credencial, sinal) => {
    await revogar(credencial, sinal);
    if (credencial.acesso === descartada) bancada.agenda.perder("trabalho", "revogada");
  });

  await executar();
  expect(bancada.agenda.chamadas.revogar).toBe(0);
  expect(bancada.agenda.aceita(valida)).toBe(true);

  await desligar(a, trabalho);
  await executar();
  expect(bancada.agenda.aceita(descartada)).toBe(false);
  expect(bancada.agenda.aceita(valida)).toBe(false);
});

it("o banco recusa dois trabalhos vivos mesmo se quem grava esquecer a consulta", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  await expect(
    bancada.ambiente.banco.comoPessoa(a.titular, (banco) =>
      sql`INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, connection_id, created_at)
        VALUES (${a.titular}, ${bancada.ambiente.novoId()}, 'conexoes', 'renovarConexao',
                ${id}, ${id}, ${bancada.ambiente.relogio.agora()})`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "23P01" });
  expect(await trabalhoVivo(id, "renovarConexao")).toHaveLength(1);
});

it("o prazo de exclusão libera a conta mesmo com mais de uma concessão pendente", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  await bancada.conectar(a, AGENDA, { reconectar: id });
  bancada.agenda.programar("revogar", "falha", "falha");

  expect(await marcarParaExcluir(a)).toBe(false);
  await executar();
  bancada.ambiente.relogio.avancar(7 * 24 * 60 * 60_000);
  await executar();

  expect(await marcarParaExcluir(a)).toBe(true);
  expect(
    await admin("SELECT id FROM connection_revocations WHERE owner_id=$1", [a.titular]),
  ).toEqual([]);
  expect(
    await admin("SELECT id FROM connection_private.connection_secrets WHERE owner_id=$1", [
      a.titular,
    ]),
  ).toEqual([]);
  expect(
    bancada.registros.filter(
      (r) => (r as { codigo: string }).codigo === "revogacao_nao_confirmada",
    ),
  ).toHaveLength(2);
});
