import type { Contexto } from "@app/servidor/modulo";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { tarefasNoServidor } from "../servidor.ts";
import { abrirTarefas, criacao, criar } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const lista = async (pessoa: Pessoa) =>
  (await pessoa.consulta("listaDeTarefas")).corpo.data.tarefas;
const detalhe = async (pessoa: Pessoa, id: string) =>
  (await pessoa.consulta("detalheDaTarefa", { id })).corpo.data;
/** Quantas linhas o titular tem em cada registro do caminho. */
async function gravado(pessoa: Pessoa) {
  const [linha] = await ambiente.comoAdmin(
    `SELECT (SELECT count(*)::int FROM tasks WHERE owner_id = $1) AS tarefas,
            (SELECT count(*)::int FROM operation_receipts WHERE owner_id = $1) AS recibos,
            (SELECT count(*)::int FROM change_log WHERE owner_id = $1) AS mudancas`,
    [pessoa.titular],
  );
  return linha;
}

describe("criar, editar e excluir", () => {
  it("cria a tarefa com o identificador do cliente e devolve o recibo", async () => {
    const id = ambiente.novoId();
    const resposta = await a.comando("criarTarefa", {
      entity_id: id,
      changes: criacao({ title: "Enviar proposta", due_on: "2026-03-20" }),
    });

    expect(resposta.status).toBe(200);
    expect(resposta.corpo.receipt).toEqual({
      contract: "sync/v1",
      operation_id: expect.any(String),
      entity_id: id,
      result: "applied",
      code: null,
      message: null,
      version: 1,
      change_number: 1,
      recorded_at: "2026-03-16T14:00:00.000Z",
      conflicts: [],
      last_change: null,
    });
    expect(await detalhe(a, id)).toEqual({
      id,
      version: 1,
      title: "Enviar proposta",
      description: "",
      due_on: "2026-03-20",
      due_time: null,
      status: "open",
    });
  });

  it("edita só o campo enviado e sobe a versão", async () => {
    const id = await criar(ambiente, a, { title: "Enviar proposta", due_on: "2026-03-20" });

    const resposta = await a.comando("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { title: { seen: "Enviar proposta", next: "Enviar a proposta" } },
    });

    expect(resposta.corpo.receipt).toMatchObject({
      result: "applied",
      version: 2,
      change_number: 2,
    });
    expect(await detalhe(a, id)).toMatchObject({
      version: 2,
      title: "Enviar a proposta",
      due_on: "2026-03-20",
    });
  });

  it("exclui a tarefa na versão vista, com número de mudança", async () => {
    const id = await criar(ambiente, a, { title: "Apagar depois" });

    const resposta = await a.comando("excluirTarefa", { entity_id: id, observed_version: 1 });

    expect(resposta.corpo.receipt).toMatchObject({
      result: "applied",
      version: 2,
      change_number: 2,
    });
    expect((await a.consulta("detalheDaTarefa", { id })).status).toBe(404);
    const edicao = await a.comando("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { title: { seen: "Apagar depois", next: "Voltar" } },
    });
    expect(edicao.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
  });

  it("data cada recibo e cada número de mudança com o relógio do serviço", async () => {
    ambiente.relogio.avancar(60_000);
    const agora = ambiente.relogio.agora();
    await criar(ambiente, a, { title: "Com data" });

    const [linha] = await ambiente.comoAdmin<{ recibo: Date; mudanca: Date }>(
      `SELECT r.recorded_at AS recibo, c.changed_at AS mudanca
       FROM operation_receipts r JOIN change_log c USING (owner_id, operation_id)
       WHERE r.owner_id = $1`,
      [a.titular],
    );
    expect(linha?.recibo.toISOString()).toBe(agora);
    expect(linha?.mudanca.toISOString()).toBe(agora);
  });

  it.each([
    ["título em branco", { title: { next: "   " } }],
    ["título com mais de 200 caracteres", { title: { next: "a".repeat(201) } }],
    [
      "descrição com mais de 10 mil",
      { title: { next: "ok" }, description: { next: "a".repeat(10_001) } },
    ],
    ["dia que não existe", { title: { next: "ok" }, due_on: { next: "2026-02-30" } }],
    ["caractere nulo", { title: { next: "a\u0000b" } }],
    ["campo que não existe", { title: { next: "ok" }, owner_id: { next: "x" } }],
    ["sem título", {}],
  ])("recusa com recibo: %s", async (_caso, changes) => {
    const completas = Object.keys(changes).length ? { ...criacao(), ...changes } : changes;
    const envelope = a.envelope("criarTarefa", { changes: completas });

    const resposta = await a.enviar(envelope);

    expect(resposta.status).toBe(200);
    expect(resposta.corpo.receipt).toMatchObject({
      result: "rejected",
      code: "invalido",
      change_number: null,
    });
    expect((await a.enviar(envelope)).corpo.receipt).toEqual(resposta.corpo.receipt);
    expect(await gravado(a)).toEqual({ tarefas: 0, recibos: 1, mudancas: 0 });
  });

  it("aceita 200 caracteres que ocupam mais unidades, como emoji", async () => {
    const id = await criar(ambiente, a, { title: "🧭".repeat(200) });
    expect((await detalhe(a, id)).title).toHaveLength(400);
  });

  it.each([
    ["titular", { owner_id: "01970000-0000-7000-8000-000000000009" }],
    ["canal", { channel: "mac" }],
    ["cliente", { client_id: "outro" }],
  ])("recusa o envelope que tenta informar o %s", async (_campo, extra) => {
    const envelope = a.envelope("criarTarefa", { changes: criacao(), ...extra });

    const resposta = await a.enviar(envelope);

    expect(resposta.status).toBe(400);
    expect(resposta.corpo.error.code).toBe("invalido");
    expect(await gravado(a)).toEqual({ tarefas: 0, recibos: 0, mudancas: 0 });
  });
});

describe("prazo nas pontas do calendário", () => {
  it.each(["0001-01-01", "9999-12-31"])("grava %s e devolve igual", async (due_on) => {
    const id = await criar(ambiente, a, { title: "Na ponta", due_on });

    expect((await detalhe(a, id)).due_on).toBe(due_on);
    expect((await lista(a))[0].due_on).toBe(due_on);
  });

  it("recusa o ano zero, ao criar e ao editar, como qualquer dia que não existe", async () => {
    const id = await criar(ambiente, a, { title: "Base" });
    const inexistente = { result: "rejected", code: "invalido", message: "Essa data não existe." };

    const fevereiro = await a.comando("criarTarefa", {
      changes: criacao({ due_on: "2026-02-30" }),
    });
    const anoZero = await a.comando("criarTarefa", {
      changes: criacao({ due_on: "0000-08-19" }),
    });
    const edicao = await a.comando("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { due_on: { seen: null, next: "0000-08-19" } },
    });

    for (const resposta of [fevereiro, anoZero, edicao]) {
      expect(resposta.status).toBe(200);
      expect(resposta.corpo.receipt).toMatchObject(inexistente);
    }
    expect(await gravado(a)).toMatchObject({ tarefas: 1, mudancas: 1 });
  });
});

describe("repetição", () => {
  it("devolve o recibo original a quem perdeu a resposta, com uma tarefa só", async () => {
    const envelope = a.envelope("criarTarefa", { changes: criacao({ title: "Uma vez" }) });
    const primeira = await a.enviar(envelope);
    ambiente.relogio.avancar(3_600_000);

    const segunda = await a.enviar(envelope);

    expect(segunda.corpo.receipt).toEqual(primeira.corpo.receipt);
    expect(segunda.corpo.request_id).not.toBe(primeira.corpo.request_id);
    expect(await gravado(a)).toEqual({ tarefas: 1, recibos: 1, mudancas: 1 });
  });

  it("recusa a mesma operação com outro conteúdo e não muda nada", async () => {
    const envelope = a.envelope("criarTarefa", { changes: criacao({ title: "Original" }) });
    await a.enviar(envelope);

    const outra = await a.enviar({ ...envelope, changes: criacao({ title: "Trocada" }) });

    expect(outra.status).toBe(409);
    expect(outra.corpo.error.code).toBe("conflito_de_recibo");
    expect(outra.corpo.receipt).toBeUndefined();
    expect((await lista(a)).map((tarefa: { title: string }) => tarefa.title)).toEqual(["Original"]);
    expect(await gravado(a)).toEqual({ tarefas: 1, recibos: 1, mudancas: 1 });
  });

  it("cria uma tarefa com vinte envios simultâneos do mesmo comando", async () => {
    for (let rodada = 1; rodada <= 10; rodada++) {
      const envelope = a.envelope("criarTarefa", { changes: criacao({ title: "Junto" }) });

      const respostas = await Promise.all(Array.from({ length: 20 }, () => a.enviar(envelope)));

      expect(
        new Set(respostas.map((resposta) => JSON.stringify(resposta.corpo.receipt))).size,
      ).toBe(1);
      expect(respostas[0]?.corpo.receipt).toMatchObject({
        result: "applied",
        change_number: rodada,
      });
      expect(await gravado(a)).toEqual({ tarefas: rodada, recibos: rodada, mudancas: rodada });
    }
  }, 60_000);
});

describe("conflito", () => {
  it("combina campos diferentes alterados em dois lugares", async () => {
    const id = await criar(ambiente, a, { title: "Proposta", due_on: "2026-03-20" });
    const editar = (changes: Record<string, unknown>) =>
      a.comando("editarTarefa", { entity_id: id, observed_version: 1, changes });

    await editar({ title: { seen: "Proposta", next: "Proposta final" } });
    const segunda = await editar({ due_on: { seen: "2026-03-20", next: "2026-03-25" } });

    expect(segunda.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
    expect(await detalhe(a, id)).toMatchObject({ title: "Proposta final", due_on: "2026-03-25" });
  });

  it("não grava nada quando o mesmo campo mudou, e diz o valor atual, por onde e quando", async () => {
    const id = await criar(ambiente, a, { title: "Proposta", due_on: "2026-03-20" });
    ambiente.relogio.avancar(60_000);
    const quando = ambiente.relogio.agora();
    await a.comando("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { title: { seen: "Proposta", next: "Do outro aparelho" } },
    });
    ambiente.relogio.avancar(60_000);

    const resposta = await a.comando("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: {
        title: { seen: "Proposta", next: "Deste aparelho" },
        due_on: { seen: "2026-03-20", next: null },
      },
    });

    expect(resposta.corpo.receipt).toMatchObject({
      result: "conflict",
      code: null,
      version: 2,
      change_number: null,
      conflicts: [{ field: "title", current: "Do outro aparelho" }],
      last_change: { channel: "web", at: quando },
    });
    expect(await detalhe(a, id)).toMatchObject({
      version: 2,
      title: "Do outro aparelho",
      due_on: "2026-03-20",
    });
  });

  it("aplica quando o valor atual já é o novo", async () => {
    const id = await criar(ambiente, a, { title: "Antes" });
    const editar = () =>
      a.comando("editarTarefa", {
        entity_id: id,
        observed_version: 1,
        changes: { title: { seen: "Antes", next: "Depois" } },
      });
    await editar();

    expect((await editar()).corpo.receipt).toMatchObject({ result: "applied", version: 3 });
  });

  it("não exclui o que mudou depois do que a pessoa viu", async () => {
    const id = await criar(ambiente, a, { title: "Antes" });
    await a.comando("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { title: { seen: "Antes", next: "Depois" } },
    });

    const resposta = await a.comando("excluirTarefa", { entity_id: id, observed_version: 1 });

    expect(resposta.corpo.receipt).toMatchObject({ result: "conflict", version: 2 });
    expect((await detalhe(a, id)).title).toBe("Depois");
  });
});

describe("operação anterior (after)", () => {
  it("compara com a versão que a anterior produziu", async () => {
    const nova = a.envelope("criarTarefa", { changes: criacao({ title: "Sem internet" }) });
    await a.enviar(nova);

    const exclusao = await a.comando("excluirTarefa", {
      entity_id: nova.entity_id,
      observed_version: null,
      after: nova.operation_id,
    });

    expect(exclusao.corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  });

  it("sem conhecer a anterior, recusa sem recibo e aceita o reenvio na ordem", async () => {
    const nova = a.envelope("criarTarefa", { changes: criacao({ title: "Primeira" }) });
    const edicao = a.envelope("editarTarefa", {
      entity_id: nova.entity_id,
      observed_version: 1,
      after: nova.operation_id,
      changes: { title: { seen: "Primeira", next: "Segunda" } },
    });

    const foraDeOrdem = await a.enviar(edicao);

    expect(foraDeOrdem.status).toBe(409);
    expect(foraDeOrdem.corpo.error.code).toBe("operacao_anterior_desconhecida");
    expect(foraDeOrdem.corpo.receipt).toBeUndefined();
    expect(await gravado(a)).toEqual({ tarefas: 0, recibos: 0, mudancas: 0 });

    await a.enviar(nova);
    expect((await a.enviar(edicao)).corpo.receipt).toMatchObject({ result: "applied", version: 2 });
  });

  it("responde igual para operação de outro titular e operação inexistente", async () => {
    const b = await ambiente.pessoa();
    const deA = a.envelope("criarTarefa", { changes: criacao({ title: "De A" }) });
    await a.enviar(deA);
    const citando = async (after: unknown) => {
      const resposta = await b.comando("editarTarefa", {
        entity_id: deA.entity_id,
        observed_version: 1,
        after,
        changes: { title: { seen: "De A", next: "De B" } },
      });
      return {
        status: resposta.status,
        erro: resposta.corpo.error,
        recibo: resposta.corpo.receipt,
      };
    };

    expect(await citando(deA.operation_id)).toEqual(await citando(ambiente.novoId()));
    expect(await gravado(b)).toEqual({ tarefas: 0, recibos: 0, mudancas: 0 });
  });

  it("espera a escolha da pessoa quando a anterior não teve efeito", async () => {
    const id = await criar(ambiente, a, { title: "Base" });
    const criadaEm = ambiente.relogio.agora();
    ambiente.relogio.avancar(60_000);
    const recusada = a.envelope("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { title: { seen: "Base", next: " " } },
    });
    await a.enviar(recusada);

    const seguinte = await a.comando("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      after: recusada.operation_id,
      changes: { title: { seen: " ", next: "Outra" } },
    });

    expect(seguinte.corpo.receipt).toMatchObject({
      result: "conflict",
      code: "operacao_anterior_sem_efeito",
      version: 1,
      last_change: { channel: "web", at: criadaEm },
    });
    expect((await detalhe(a, id)).title).toBe("Base");
  });

  it("sem registro, a anterior sem efeito não tem última mudança a mostrar", async () => {
    const recusada = a.envelope("criarTarefa", { changes: criacao({ title: " " }) });
    await a.enviar(recusada);

    const seguinte = await a.comando("editarTarefa", {
      entity_id: recusada.entity_id,
      observed_version: 1,
      after: recusada.operation_id,
      changes: { title: { seen: " ", next: "Outra" } },
    });

    expect(seguinte.corpo.receipt).toMatchObject({
      code: "operacao_anterior_sem_efeito",
      version: null,
      last_change: null,
    });
  });
});

describe("identificador usado não volta", () => {
  const criarCom = (pessoa: Pessoa, id: string, title: string) =>
    pessoa.comando("criarTarefa", { entity_id: id, changes: criacao({ title }) });

  it("não recria o que foi excluído, e a exclusão atrasada não apaga registro novo", async () => {
    const id = await criar(ambiente, a, { title: "Primeira" });
    // Outro aparelho viu a versão 1 e pediu para excluir; o pedido ainda não chegou.
    const atrasada = a.envelope("excluirTarefa", { entity_id: id, observed_version: 1 });
    await a.comando("excluirTarefa", { entity_id: id, observed_version: 1 });

    const recriacao = await criarCom(a, id, "Segunda");
    const depois = await a.enviar(atrasada);

    expect(recriacao.corpo.receipt).toMatchObject({
      result: "rejected",
      code: "invalido",
      change_number: null,
    });
    expect(depois.corpo.receipt).toMatchObject({ result: "rejected", code: "nao_encontrado" });
    expect(await gravado(a)).toMatchObject({ tarefas: 1, mudancas: 2 });
    const [guardada] = await ambiente.comoAdmin<{ deleted_at: Date | null; version: number }>(
      "SELECT deleted_at, version FROM tasks WHERE owner_id = $1 AND id = $2",
      [a.titular, id],
    );
    expect(guardada).toEqual({ deleted_at: expect.any(Date), version: 2 });
  });

  it("não gasta o identificador com uma criação recusada", async () => {
    const id = ambiente.novoId();
    await criarCom(a, id, " ");

    expect((await criarCom(a, id, "Agora vale")).corpo.receipt.result).toBe("applied");
  });

  it("vale por titular: o que A excluiu não impede B", async () => {
    const b = await ambiente.pessoa();
    const id = await criar(ambiente, a, { title: "De A" });
    await a.comando("excluirTarefa", { entity_id: id, observed_version: 1 });

    expect((await criarCom(b, id, "De B")).corpo.receipt.result).toBe("applied");
  });
});

describe("consulta", () => {
  it("lista por prazo, com as sem prazo no fim", async () => {
    await criar(ambiente, a, { title: "Sem prazo" });
    await criar(ambiente, a, { title: "Depois", due_on: "2026-04-01" });
    await criar(ambiente, a, { title: "Antes", due_on: "2026-03-20" });

    expect((await lista(a)).map((tarefa: { title: string }) => tarefa.title)).toEqual([
      "Antes",
      "Depois",
      "Sem prazo",
    ]);
  });
});

describe("dados da conta", () => {
  it("conta e pagina as ativas e as excluídas recentes do titular", async () => {
    const local = await abrirTarefas();
    try {
      const titular = await local.pessoa();
      const outra = await local.pessoa();
      const dia = 24 * 60 * 60 * 1000;
      const antiga = await criar(local, titular, { title: "Excluída há 31 dias" });
      const apagarAntiga = await titular.comando("excluirTarefa", {
        entity_id: antiga,
        observed_version: 1,
      });
      expect(apagarAntiga.corpo.receipt.result).toBe("applied");
      local.relogio.avancar(2 * dia);
      const recente = await criar(local, titular, { title: "Excluída há 29 dias" });
      const apagarRecente = await titular.comando("excluirTarefa", {
        entity_id: recente,
        observed_version: 1,
      });
      expect(apagarRecente.corpo.receipt.result).toBe("applied");
      local.relogio.avancar(29 * dia);
      const ativa = await criar(local, titular, { title: "Ainda ativa" });
      await criar(local, outra, { title: "Privada de outra conta" });

      await local.banco.comoPessoa(
        titular.titular,
        async (banco) => {
          const contexto = {
            banco,
            titular: titular.titular,
            agora: local.relogio.agora(),
            fuso: "UTC",
          } as Contexto;
          const parte = tarefasNoServidor.dadosDaConta.partesAdicionais?.[0];
          if (!parte) throw new Error("A exportação paginada de Tarefas não foi declarada.");
          expect(await parte.contar(contexto)).toBe(2);
          const primeira = await parte.ler(contexto, null, 1);
          expect(primeira.linhas).toEqual([
            expect.objectContaining({ id: recente, deleted_at: expect.any(Date) }),
          ]);
          expect(primeira.depois).toBe(recente);
          const ultima = await parte.ler(contexto, primeira.depois, 1);
          expect(ultima.linhas).toEqual([expect.objectContaining({ id: ativa, deleted_at: null })]);
          expect(ultima.depois).toBeNull();
        },
        { retrato: true },
      );
    } finally {
      await local.fechar();
    }
  });

  it("exporta e exclui só o que é do titular", async () => {
    const b = await ambiente.pessoa();
    await criar(ambiente, a, { title: "De A" });
    await criar(ambiente, b, { title: "De B" });
    const como = <T>(pessoa: Pessoa, acao: "exportar" | "excluirDoTitular") =>
      ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
        const contexto = {
          banco,
          titular: pessoa.titular,
          fuso: "UTC",
          agora: ambiente.relogio.agora(),
        };
        if (acao === "excluirDoTitular") {
          return (await tarefasNoServidor.dadosDaConta.excluirDoTitular(contexto as Contexto)) as T;
        }
        const parte = tarefasNoServidor.dadosDaConta.partesAdicionais?.find(
          ({ tipo }) => tipo === "tarefas",
        );
        if (!parte) throw new Error("A exportação paginada de Tarefas não foi declarada.");
        const pagina = await parte.ler(contexto as Contexto, null, 100);
        return { tarefas: pagina.linhas } as T;
      });

    expect(await como(b, "exportar")).toEqual({
      tarefas: [expect.objectContaining({ title: "De B" })],
    });
    await como(b, "excluirDoTitular");

    expect(await lista(b)).toEqual([]);
    expect(await lista(a)).toHaveLength(1);
  });
});
