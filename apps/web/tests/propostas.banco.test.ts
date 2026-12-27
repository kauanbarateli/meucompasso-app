import { randomFillSync } from "node:crypto";
import { criarPropostas, moduloDoAssistente } from "@app/assistente/servidor";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso } from "@app/base/tempo";
import { contaNoServidor } from "@app/conta/servidor";
import { criarFinancasNoServidor } from "@app/financas/servidor";
import { criarApi } from "@app/servidor/api";
import type { ModuloDeclarado } from "@app/servidor/modulo";
import { criarTarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { z } from "zod";

let ambiente: Ambiente;
let modulos: ModuloDeclarado[];
let propostas: ReturnType<typeof criarPropostas>;
const desligados = new Set<string>();

beforeAll(async () => {
  const relogio = { agora: () => ambiente.relogio.agora() };
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const tarefas = criarTarefasNoServidor();
  const financas = criarFinancasNoServidor({ ids });
  const opcoes = {
    modulos: [tarefas, financas],
    ids,
    desligado: async (modulo: string) => desligados.has(modulo),
  };
  propostas = criarPropostas(opcoes);
  modulos = [
    contaNoServidor,
    tarefas,
    financas,
    moduloDoAssistente({ fontes: [], conexoes: [] }, opcoes),
  ];
  ambiente = await abrirAmbiente({ modulos, conta: contaNoServidor });
});
afterAll(() => ambiente?.fechar());

/** A porta, como o assistente e os agentes a chamam: na transação da pessoa. */
function comoPorta<T>(
  p: Pessoa,
  fazer: (contexto: Parameters<typeof propostas.propor>[0]) => Promise<T>,
  capacidades: readonly string[] = [],
) {
  return ambiente.banco.comoPessoa(p.titular, (banco) =>
    fazer({
      banco,
      titular: p.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: ambiente.relogio.agora(),
      temCapacidade: (capacidade: string) => capacidades.includes(capacidade),
    }),
  );
}

const DO_ASSISTENTE = { tipo: "assistente" as const };
const agente = (acesso: string) => ({
  tipo: "agente" as const,
  acesso,
  cliente: "agente-codex" as const,
});
const ACESSO = "a".repeat(43);

const propor = (p: Pessoa, acao: string, entrada: Record<string, unknown>) =>
  comoPorta(p, (contexto) =>
    propostas.propor(contexto, {
      id: ambiente.novoId(),
      origem: DO_ASSISTENTE,
      acao,
      entrada,
    }),
  );

async function proposta(p: Pessoa, id: string, parametros: Record<string, string> = {}) {
  const { corpo } = await p.consulta("propostasDoAssistente", parametros);
  return corpo.data.proposals.find((item: { id: string }) => item.id === id);
}

async function decidir(
  p: Pessoa,
  comando: string,
  id: string,
  changes: Record<string, { seen?: unknown; next: unknown }>,
) {
  const { version } = await proposta(p, id);
  const resposta = await p.comando(comando, {
    entity_id: id,
    observed_version: version,
    changes,
  });
  return resposta.corpo.receipt;
}

const confirmar = (p: Pessoa, id: string, seal: unknown) =>
  decidir(p, "confirmarProposta", id, {
    status: { seen: "pendente", next: "confirmada" },
    seal: { seen: null, next: seal },
  });

const titulos = async (p: Pessoa) =>
  (await p.consulta("listaDeTarefas")).corpo.data.tarefas.map((t: { title: string }) => t.title);

async function contaAPagar(p: Pessoa) {
  const id = ambiente.novoId();
  const resposta = await p.comando("criarContaAPagar", {
    entity_id: id,
    changes: {
      name: { next: "Internet" },
      amount_cents: { next: 12_990 },
      due_on: { next: "2026-03-20" },
      alert_time: { next: null },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  return id;
}

it("recusar uma proposta não altera nada", async () => {
  const p = await ambiente.pessoa();
  const { id } = (await propor(p, "tarefas.criar", { titulo: "Ligar para o banco" })) as {
    id: string;
  };
  expect((await proposta(p, id)).state).toBe("pendente");
  expect(await titulos(p)).toEqual([]);

  expect(
    (await decidir(p, "recusarProposta", id, { status: { seen: "pendente", next: "recusada" } }))
      .result,
  ).toBe("applied");
  expect((await proposta(p, id)).state).toBe("recusada");
  expect(await titulos(p)).toEqual([]);
});

it("confirmada, a tarefa nasce, entra no histórico com data e origem e se desfaz", async () => {
  const p = await ambiente.pessoa();
  const { id } = (await propor(p, "tarefas.criar", { titulo: "Revisar o orçamento" })) as {
    id: string;
  };
  const vista = await proposta(p, id);
  expect((await confirmar(p, id, vista.seal)).result).toBe("applied");
  expect(await titulos(p)).toEqual(["Revisar o orçamento"]);
  expect(await proposta(p, id)).toMatchObject({
    state: "confirmada",
    origin: "assistente",
    decided_at: expect.any(String),
  });

  await decidir(p, "desfazerProposta", id, {
    status: { seen: "confirmada", next: "desfeita" },
  });
  expect(await titulos(p)).toEqual([]);
  expect((await proposta(p, id)).state).toBe("desfeita");
});

it("pedir a mesma criação duas vezes avisa que já existe", async () => {
  const p = await ambiente.pessoa();
  const entrada = { titulo: "Enviar o relatório" };
  expect(await propor(p, "tarefas.criar", entrada)).toMatchObject({ estado: "pendente" });
  expect(await propor(p, "tarefas.criar", entrada)).toMatchObject({
    recusa: { code: "proposta_repetida" },
  });
});

it("o pagamento mostra nome, valor e data, e mudar o valor invalida a confirmação", async () => {
  const p = await ambiente.pessoa();
  const conta = await contaAPagar(p);
  const { id } = (await propor(p, "financas.registrar_pagamento", {
    conta,
    pago_em: "2026-03-15",
  })) as { id: string };
  const vista = await proposta(p, id);
  expect(vista.summary.campos).toEqual([
    { rotulo: "Nome", texto: "Internet" },
    { rotulo: "Vencimento", dia: "2026-03-20" },
    { rotulo: "Valor", centavos: 12_990 },
    { rotulo: "Data do pagamento", dia: "2026-03-15" },
  ]);

  const { version } = (await p.consulta("contasDoMes", { mes: "2026-03" })).corpo.data.contas[0];
  await p.comando("editarContaAPagar", {
    entity_id: conta,
    observed_version: version,
    changes: { amount_cents: { seen: 12_990, next: 13_990 } },
  });

  expect(await confirmar(p, id, vista.seal)).toMatchObject({
    result: "rejected",
    code: "proposta_mudou",
  });
  const nova = await proposta(p, id);
  expect((await confirmar(p, id, nova.seal)).result).toBe("applied");
});

it("com os valores ocultos, o número não sai nem se confirma sem a pessoa pedir para ver", async () => {
  const p = await ambiente.pessoa();
  const conta = await contaAPagar(p);
  const { versaoDaPreferencia } = (await p.consulta("contasDoMes", { mes: "2026-03" })).corpo.data;
  await p.comando("mudarValoresOcultos", {
    entity_id: p.titular,
    observed_version: versaoDaPreferencia,
    changes: { hidden: { seen: false, next: true } },
  });
  const { id } = (await propor(p, "financas.registrar_pagamento", {
    conta,
    pago_em: "2026-03-15",
  })) as { id: string };

  const escondida = await proposta(p, id);
  expect(escondida.summary.campos[2]).toEqual({ rotulo: "Valor", oculto: true });
  expect(escondida.seal).toBeNull();
  expect(JSON.stringify(escondida)).not.toContain("12990");

  const revelada = await proposta(p, id, { revelar: id });
  expect(revelada.summary.campos[2]).toEqual({ rotulo: "Valor", centavos: 12_990 });
  expect((await confirmar(p, id, revelada.seal)).result).toBe("applied");
});

it("um módulo desligado não oferece ações", async () => {
  const p = await ambiente.pessoa();
  const nomes = async () =>
    (await comoPorta(p, (contexto) => propostas.acoesDisponiveis(contexto))).map(
      (acao) => acao.nome,
    );
  expect(await nomes()).toEqual(["financas.registrar_pagamento", "tarefas.criar"]);
  desligados.add("financas");
  try {
    expect(await nomes()).toEqual(["tarefas.criar"]);
    expect(
      await propor(p, "financas.registrar_pagamento", {
        conta: ambiente.novoId(),
        pago_em: "2026-03-15",
      }),
    ).toMatchObject({ recusa: { code: "acao_indisponivel" } });
  } finally {
    desligados.delete("financas");
  }
});

it("o agente só propõe com a permissão, e nunca o que é de dinheiro", async () => {
  const p = await ambiente.pessoa();
  const conta = await contaAPagar(p);
  const pedir = (acao: string, entrada: Record<string, unknown>, capacidades: string[]) =>
    comoPorta(
      p,
      (contexto) =>
        propostas.propor(contexto, {
          id: ambiente.novoId(),
          origem: agente(ACESSO),
          acao,
          entrada,
        }),
      capacidades,
    );
  expect(await pedir("tarefas.criar", { titulo: "Sem permissão" }, [])).toMatchObject({
    recusa: { code: "sem_permissao" },
  });
  expect(
    await pedir("financas.registrar_pagamento", { conta, pago_em: "2026-03-15" }, [
      "tarefas.propor",
      "externo.propor",
    ]),
  ).toMatchObject({ recusa: { code: "sem_permissao" } });
});

it("revogar o agente cancela o que ele deixou esperando, e nada é executado", async () => {
  const p = await ambiente.pessoa();
  // Só o aparelho vivo propõe: o agente precisa estar conectado.
  await ambiente.comoAdmin(
    `INSERT INTO identity.device (owner_id, client_id, id, name, app_version, last_contact_at)
     VALUES ($1, 'agente-codex', $2, 'Codex', 'mcp', $3)`,
    [p.titular, ACESSO, ambiente.relogio.agora()],
  );
  const feita = await comoPorta(
    p,
    (contexto) =>
      propostas.propor(contexto, {
        id: ambiente.novoId(),
        origem: agente(ACESSO),
        acao: "tarefas.criar",
        entrada: { titulo: "Pedida pelo agente" },
      }),
    ["tarefas.propor"],
  );
  expect(feita).toMatchObject({ estado: "pendente" });
  const { id } = feita as { id: string };

  const canceladas = await comoPorta(p, async (contexto) => {
    // Como na revogação: o acesso cai e, na mesma transação, sai o que esperava.
    await sql`SELECT public.end_current_device('agente-codex', ${ACESSO})`.execute(contexto.banco);
    return propostas.cancelarPropostasDoCliente(contexto, ACESSO);
  });
  expect(canceladas).toBe(1);
  // O gravado, e não a leitura: ela já diria cancelada só pelo aparelho encerrado.
  expect(
    await ambiente.comoAdmin("SELECT state FROM assistant_proposals WHERE owner_id = $1", [
      p.titular,
    ]),
  ).toEqual([{ state: "cancelada" }]);
  expect((await proposta(p, id)).state).toBe("cancelada");
  expect(await titulos(p)).toEqual([]);
});

it.each(["assistente", "agente", "timbro"] as const)(
  "o canal %s não confirma em nome da pessoa",
  async (canal) => {
    const p = await ambiente.pessoa();
    const { id } = (await propor(p, "tarefas.criar", { titulo: "Só com o clique" })) as {
      id: string;
    };
    const vista = await proposta(p, id);
    const api = criarApi({
      ...ambiente.fontes,
      sessoes: {
        sessaoDe: async () => ({
          titular: p.titular,
          canal,
          cliente: "c",
          doAplicativo: false,
          capacidades: "todas",
        }),
      },
    });

    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          p.envelope("confirmarProposta", {
            entity_id: id,
            observed_version: vista.version,
            changes: {
              status: { seen: "pendente", next: "confirmada" },
              seal: { seen: null, next: vista.seal },
            },
          }),
        ),
      }),
    );

    expect(resposta.status).toBe(403);
    expect(await titulos(p)).toEqual([]);
  },
);

it("outra conta não vê nem decide a proposta", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const { id } = (await propor(a, "tarefas.criar", { titulo: "Só de A" })) as { id: string };
  const vista = await proposta(a, id);

  expect(await proposta(b, id)).toBeUndefined();
  const resposta = await b.comando("confirmarProposta", {
    entity_id: id,
    observed_version: vista.version,
    changes: {
      status: { seen: "pendente", next: "confirmada" },
      seal: { seen: null, next: vista.seal },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("rejected");
  expect(await titulos(a)).toEqual([]);
  expect(await titulos(b)).toEqual([]);
});

it("apagar a conversa leva o que esperava e o texto do que já foi decidido", async () => {
  const p = await ambiente.pessoa();
  const conversa = ambiente.novoId();
  const feitas = await comoPorta(p, (contexto) =>
    propostas.registrarPropostas(contexto, {
      conversa,
      propostas: [
        { acao: "tarefas.criar", entrada: { titulo: "Da conversa" } },
        { acao: "tarefas.criar", entrada: { titulo: "Esperando", descricao: "Texto lido" } },
        {
          acao: "financas.registrar_pagamento",
          entrada: { conta: ambiente.novoId(), pago_em: "2026-03-15" },
        },
      ],
      consultados: [],
    }),
  );
  // O registro que não foi consultado é descartado.
  expect(feitas.descartadas).toBe(1);
  const [primeira = "", segunda = ""] = feitas.gravadas;
  await confirmar(p, primeira, (await proposta(p, primeira)).seal);

  await comoPorta(p, (contexto) =>
    propostas.apagarPropostasDaConversa(contexto, conversa as never),
  );

  expect(await proposta(p, segunda)).toBeUndefined();
  expect(await proposta(p, primeira)).toMatchObject({
    state: "confirmada",
    conversation_id: null,
  });
  const linhas = await ambiente.comoAdmin<{ input: unknown }>(
    "SELECT input FROM assistant_proposals WHERE owner_id = $1",
    [p.titular],
  );
  expect(linhas.map((linha) => linha.input)).toEqual([{}]);
});

it("a externa anda com a operação: só a terminada aparece como feita", async () => {
  const p = await ambiente.pessoa();
  // Uma ação externa sem provedor: aqui só interessa o que a operação conta à proposta.
  const externas = criarPropostas({
    modulos: [
      {
        ...contaNoServidor,
        id: "exemplo",
        acoes: [
          {
            nome: "exemplo.avisar",
            risco: "externa",
            descricao: "Avisar um serviço sintético.",
            entrada: z.strictObject({}),
            conferir: async () => ({
              chave: "exemplo.avisar",
              resumo: {
                titulo: "Avisar",
                destino: "Exemplo",
                consequencia: "Nada real.",
                campos: [],
              },
            }),
            comando: async () => {
              throw new Error("Não usado.");
            },
          },
        ],
      },
    ],
  });
  const id = ambiente.novoId();
  const operacao = ambiente.novoId();
  await comoPorta(p, (contexto) =>
    externas.propor(contexto, {
      id,
      origem: DO_ASSISTENTE,
      acao: "exemplo.avisar",
      entrada: {},
    }),
  );
  await ambiente.comoAdmin("UPDATE assistant_proposals SET operation_id = $2 WHERE owner_id = $1", [
    p.titular,
    operacao,
  ]);
  const depoisDe = async (
    situacao: Parameters<typeof externas.registrarDesfecho>[1]["situacao"],
  ) => {
    await comoPorta(p, (c) => externas.registrarDesfecho(c, { id: operacao, situacao }));
    const [linha] = await ambiente.comoAdmin<{ state: string }>(
      "SELECT state FROM assistant_proposals WHERE owner_id = $1",
      [p.titular],
    );
    return linha?.state;
  };
  expect(await depoisDe("confirmed")).toBe("enviando");
  expect(await depoisDe("manual_review")).toBe("a_conferir");
  // Proposta de novo na janela: volta a esperar a pessoa.
  expect(await depoisDe("proposed")).toBe("pendente");
  expect(await depoisDe("canceled")).toBe("pendente");
  expect(await depoisDe("refused")).toBe("nao_feita");
  expect(await depoisDe("done")).toBe("nao_feita");
});
