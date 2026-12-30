/**
 * O mesmo roteiro no servidor de verdade, contra o Postgres, e no servidor em memória de
 * `packages/sync`, que é o par do motor nas provas de sincronização. Se um mudar de resposta e o
 * outro não, a prova da sincronização deixa de valer, e este teste avisa.
 */
import type { Campos, Comando, RespostaDeEnvio } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { conclusaoDeTarefa, edicaoDeTarefa, novaTarefa, reaberturaDeTarefa } from "../contrato.ts";
import { recusaDaTarefa } from "../dominio.ts";
import { abrirTarefas, criacao } from "./apoio.ts";

const CATALOGO = {
  criarTarefa: { type: "tarefa", acao: "criar", campos: ["title", "description", "due_on"] },
  editarTarefa: { type: "tarefa", acao: "editar" },
  concluirTarefa: { type: "tarefa", acao: "editar" },
  reabrirTarefa: { type: "tarefa", acao: "editar" },
  excluirTarefa: { type: "tarefa", acao: "excluir" },
} as const;

const FORMATOS = {
  criarTarefa: novaTarefa,
  editarTarefa: edicaoDeTarefa,
  concluirTarefa: conclusaoDeTarefa,
  reabrirTarefa: reaberturaDeTarefa,
};

/** A mesma leitura que o caminho de comandos faz, com o formato e a regra do módulo. */
function ler(command: string, valores: Campos): Campos | null {
  const lido = FORMATOS[command as keyof typeof FORMATOS].safeParse(valores);
  if (!lido.success || Object.keys(valores).some((nome) => !Object.hasOwn(lido.data, nome))) {
    return null;
  }
  const campos = lido.data as Campos;
  if (command === "concluirTarefa" || command === "reabrirTarefa") return campos;
  if (recusaDaTarefa(campos as Parameters<typeof recusaDaTarefa>[0]) !== null) return null;
  // A situação é o padrão que o módulo dá a quem nasce.
  return command === "criarTarefa" ? { ...campos, status: "open" } : campos;
}

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirTarefas();
});
afterAll(() => ambiente?.fechar());

type Envelope = Record<string, unknown>;
type Resposta = Record<string, unknown>;

/** O que o cliente lê de uma resposta. O texto para a pessoa é de cada lado. */
function lida(resposta: Resposta) {
  const { message: _texto, request_id: _pedido, ...resto } = resposta;
  return resto;
}

function ladoALado(pessoa: Pessoa) {
  const memoria = criarServidorEmMemoria({ relogio: ambiente.relogio, catalogo: CATALOGO, ler });
  const token = memoria.abrirSessao("a", "web");
  return async (envelope: Envelope) => {
    const { corpo } = await pessoa.enviar(envelope);
    const resposta: RespostaDeEnvio = memoria.enviar(token, {
      contract: "sync/v1",
      request_id: "r",
      epoch: "1",
      commands: [envelope as unknown as Comando],
    });
    const item = "results" in resposta ? resposta.results[0] : undefined;
    const naMemoria = item && ("receipt" in item ? item.receipt : item.error);
    return {
      real: lida(corpo.receipt ?? corpo.error),
      memoria: lida({ ...(naMemoria as unknown as Resposta) }),
    };
  };
}

type Roteiro = (pessoa: Pessoa) => Envelope[];

/** As criações que preparam um roteiro. Têm de ser aplicadas, senão ele não compara nada. */
const preparo = new WeakSet<Envelope>();

const criarInteira = (pessoa: Pessoa) => {
  const criar = pessoa.envelope("criarTarefa", { changes: criacao({ title: "T" }) });
  preparo.add(criar);
  return criar;
};

/** Uma tarefa com título "T", na versão 1, e os comandos que vêm depois dela. */
const depoisDeCriar =
  (depois: (criar: Envelope, pessoa: Pessoa) => Envelope[]): Roteiro =>
  (pessoa) => {
    const criar = criarInteira(pessoa);
    return [criar, ...depois(criar, pessoa)];
  };

const sobre =
  (comando: string) =>
  (pessoa: Pessoa, criar: Envelope, dados: Envelope = {}) =>
    pessoa.envelope(comando, { entity_id: criar.entity_id, observed_version: 1, ...dados });
const editar = sobre("editarTarefa");
const concluir = sobre("concluirTarefa");
const reabrir = sobre("reabrirTarefa");
const FEITA = { status: { seen: "open", next: "done" } };
const ABERTA = { status: { seen: "done", next: "open" } };

const ROTEIROS: [string, Roteiro][] = [
  [
    "criação incompleta, e a descrição apoiada nela",
    (p) => {
      const criar = p.envelope("criarTarefa", { changes: { title: { next: "T" } } });
      return [
        criar,
        editar(p, criar, {
          observed_version: null,
          after: criar.operation_id,
          changes: { description: { seen: "", next: "Texto" } },
        }),
      ];
    },
  ],
  [
    "escrever a descrição apoiada na criação",
    depoisDeCriar((criar, p) => [
      editar(p, criar, {
        observed_version: null,
        after: criar.operation_id,
        changes: { description: { seen: "", next: "Texto" } },
      }),
    ]),
  ],
  [
    "duas edições seguidas do mesmo título",
    depoisDeCriar((criar, p) => {
      const primeira = editar(p, criar, { changes: { title: { seen: "T", next: "U" } } });
      const segunda = editar(p, criar, {
        after: primeira.operation_id,
        changes: { title: { seen: "U", next: "V" } },
      });
      return [primeira, segunda];
    }),
  ],
  [
    "edição que repete o valor atual",
    depoisDeCriar((criar, p) => [
      editar(p, criar, { changes: { title: { seen: "X", next: "T" } } }),
    ]),
  ],
  [
    "valor que a regra recusa, com o campo em conflito",
    depoisDeCriar((criar, p) => [
      editar(p, criar, { changes: { title: { seen: "X", next: "  " } } }),
    ]),
  ],
  [
    "conflito de campo",
    depoisDeCriar((criar, p) => [
      editar(p, criar, { changes: { title: { seen: "X", next: "Y" } } }),
    ]),
  ],
  [
    "edição sem o visto",
    depoisDeCriar((criar, p) => [
      editar(p, criar, { changes: { due_on: { next: "2026-04-01" } } }),
    ]),
  ],
  ["edição sem campos", depoisDeCriar((criar, p) => [editar(p, criar, {})])],
  [
    "edição sem versão nem after",
    depoisDeCriar((criar, p) => [
      editar(p, criar, { observed_version: null, changes: { title: { seen: "T", next: "U" } } }),
    ]),
  ],
  [
    "exclusão com campos",
    depoisDeCriar((criar, p) => [
      p.envelope("excluirTarefa", {
        entity_id: criar.entity_id,
        observed_version: 1,
        changes: { title: { seen: "T", next: "U" } },
      }),
    ]),
  ],
  [
    "criação com versão vista",
    (p) => [p.envelope("criarTarefa", { observed_version: 3, changes: criacao({ title: "T" }) })],
  ],
  ["comando desconhecido", (p) => [p.envelope("voarTarefa", { changes: {} })]],
  [
    "campo desconhecido",
    depoisDeCriar((criar, p) => [
      editar(p, criar, { changes: { cor: { seen: null, next: "azul" } } }),
    ]),
  ],
  [
    "identificador reutilizado depois de excluir",
    depoisDeCriar((criar, p) => [
      p.envelope("excluirTarefa", { entity_id: criar.entity_id, observed_version: 1 }),
      p.envelope("criarTarefa", { entity_id: criar.entity_id, changes: criar.changes }),
    ]),
  ],
  [
    "mesma operação com outro conteúdo",
    depoisDeCriar((criar) => [{ ...criar, changes: { title: { next: "Outro" } } }]),
  ],
  ["mesma operação repetida", depoisDeCriar((criar) => [criar])],
  [
    "concluir e reabrir",
    depoisDeCriar((criar, p) => {
      const feita = concluir(p, criar, { changes: FEITA });
      return [
        feita,
        reabrir(p, criar, { observed_version: null, after: feita.operation_id, changes: ABERTA }),
      ];
    }),
  ],
  [
    "concluir o que outro aparelho já concluiu",
    depoisDeCriar((criar, p) => [
      concluir(p, criar, { changes: FEITA }),
      concluir(p, criar, { changes: FEITA }),
    ]),
  ],
  [
    "reabrir com o visto velho",
    depoisDeCriar((criar, p) => [reabrir(p, criar, { changes: ABERTA })]),
  ],
  [
    "concluir levando um campo que o comando não tem",
    depoisDeCriar((criar, p) => [
      concluir(p, criar, { changes: { ...FEITA, title: { seen: "T", next: "U" } } }),
    ]),
  ],
  [
    "editar a situação pelo comando de edição",
    depoisDeCriar((criar, p) => [editar(p, criar, { changes: FEITA })]),
  ],
  [
    "after de outro registro",
    depoisDeCriar((criar, p) => {
      const outra = criarInteira(p);
      return [
        outra,
        editar(p, criar, {
          after: outra.operation_id,
          changes: { title: { seen: "T", next: "U" } },
        }),
      ];
    }),
  ],
  [
    "after que não é um UUID",
    depoisDeCriar((criar, p) => [
      editar(p, criar, { after: "a-de-antes", changes: { title: { seen: "T", next: "U" } } }),
    ]),
  ],
  [
    "identificadores que não são UUID",
    (p) => [
      p.envelope("criarTarefa", { entity_id: "tarefa-1", changes: criacao() }),
      p.envelope("criarTarefa", { operation_id: "operacao-1", changes: criacao() }),
    ],
  ],
  [
    "after que o servidor não conhece",
    (p) => [
      p.envelope("editarTarefa", {
        after: ambiente.novoId(),
        changes: { title: { seen: "T", next: "U" } },
      }),
    ],
  ],
  [
    "after de uma operação que virou conflito",
    depoisDeCriar((criar, p) => {
      const emConflito = editar(p, criar, { changes: { title: { seen: "X", next: "Y" } } });
      return [
        emConflito,
        p.envelope("excluirTarefa", {
          entity_id: criar.entity_id,
          observed_version: 1,
          after: emConflito.operation_id,
        }),
      ];
    }),
  ],
  [
    "excluir depois de uma edição própria que se juntou a uma mudança não vista",
    depoisDeCriar((criar, p) => {
      const alheia = editar(p, criar, { changes: { description: { seen: "", next: "alheia" } } });
      const propria = editar(p, criar, { changes: { title: { seen: "T", next: "U" } } });
      return [
        alheia,
        propria,
        p.envelope("excluirTarefa", {
          entity_id: criar.entity_id,
          observed_version: 1,
          after: propria.operation_id,
        }),
      ];
    }),
  ],
  [
    "excluir com a versão antiga",
    depoisDeCriar((criar, p) => [
      editar(p, criar, { changes: { title: { seen: "T", next: "U" } } }),
      p.envelope("excluirTarefa", { entity_id: criar.entity_id, observed_version: 1 }),
    ]),
  ],
  [
    "editar o que não existe",
    (p) => [
      p.envelope("editarTarefa", {
        observed_version: 1,
        changes: { title: { seen: "T", next: "U" } },
      }),
    ],
  ],
];

describe("servidor em memória e servidor de verdade", () => {
  test.each(ROTEIROS)("respondem igual: %s", async (_nome, roteiro) => {
    const pessoa = await ambiente.pessoa();
    const enviar = ladoALado(pessoa);
    for (const envelope of roteiro(pessoa)) {
      const { real, memoria } = await enviar(envelope);
      expect(memoria).toEqual(real);
      if (preparo.has(envelope)) expect(real).toMatchObject({ result: "applied" });
    }
  });
});
