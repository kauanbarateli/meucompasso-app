/** A leitura das notas sobre a cópia e a fila do Mac, sem serviço. */
import type { Visao } from "@app/sync/motor";
import { describe, expect, it } from "vitest";
import { respostaCadernos, respostaNota, respostaNotas } from "../contrato.ts";
import { documentoDoTexto } from "../dominio.ts";
import {
  cadernos,
  cadernoVinculavelNoAparelho,
  comAsPorSair,
  nota,
  notas,
  notasDoMotor,
  presasDeNotas,
} from "../local.ts";

const CADERNO = "01990000-0000-7000-8000-000000000001";
const NOTA = "01990000-0000-7000-8000-000000000002";
const NOVA = "01990000-0000-7000-8000-000000000003";
const ONTEM = "2026-03-15T10:00:00.000Z";
const HOJE = "2026-03-16T10:00:00.000Z";

type Registro = Visao["registros"][number];
type Pendencia = Visao["pendencias"][number];

const registro = (type: string, entity_id: string, fields: Record<string, unknown>) =>
  ({
    type,
    entity_id,
    version: 2,
    fields,
    epoca: null,
    apos: null,
    situacao: "em_dia",
  }) as Registro;

const naCopia = [
  registro("caderno", CADERNO, { name: "Trabalho", created_at: ONTEM }),
  registro("nota", NOTA, {
    title: "Roteiro",
    content: documentoDoTexto("Texto da cópia"),
    first_line: "Texto da cópia",
    notebook_id: CADERNO,
    archived: false,
    created_at: ONTEM,
    changed_at: ONTEM,
  }),
];

const pendencia = (
  command: string,
  entityId: string,
  changes: Record<string, unknown>,
  estado = "pendente",
) =>
  ({
    operationId: `op-${command}-${entityId}`,
    entityId,
    command,
    estado,
    criadaEm: HOJE,
    changes: Object.fromEntries(Object.entries(changes).map(([campo, next]) => [campo, { next }])),
    recibo: null,
    recusa: null,
    atual: null,
  }) as Pendencia;

const visao = (pendencias: Pendencia[] = []): Visao => ({ registros: naCopia, pendencias });

const escreveuAqui = [
  pendencia("salvarNota", NOTA, { content: documentoDoTexto("Escrito sem rede") }),
  pendencia("criarNota", NOVA, {
    title: "",
    content: documentoDoTexto("Ideia no avião"),
    notebook_id: null,
  }),
];

describe("sem o serviço", () => {
  it("lê a cópia com o que ainda não saiu, no formato das respostas", () => {
    const linhas = notasDoMotor(visao(escreveuAqui));

    expect(respostaCadernos.parse(cadernos(linhas))).toMatchObject({
      items: [{ id: CADERNO, name: "Trabalho", total: 1 }],
      quick_total: 1,
      total: 2,
    });
    expect(respostaNotas.parse(notas(linhas)).items.map((item) => item.first_line)).toEqual(
      expect.arrayContaining(["Escrito sem rede", "Ideia no avião"]),
    );
    expect(respostaNota.parse(nota(linhas, { id: NOTA }))).toMatchObject({
      version: 3,
      notebook_name: "Trabalho",
      content: documentoDoTexto("Escrito sem rede"),
    });
  });

  it.each([
    ["quick", 1, null],
    ["trash", 0, undefined],
  ])("excluir o caderno aqui, mandando para %s, já vale na lista", (destino, total, caderno) => {
    const linhas = notasDoMotor(
      visao([pendencia("excluirCaderno", CADERNO, { notes_to: destino })]),
    );

    expect(cadernos(linhas).total).toBe(total);
    expect(nota(linhas, { id: NOTA })?.notebook_id).toBe(caderno);
  });
});

describe("com o serviço", () => {
  const doServico = {
    items: [
      {
        id: NOTA,
        version: 2,
        title: "Roteiro",
        first_line: "Texto da cópia",
        notebook_id: CADERNO,
        notebook_name: "Trabalho",
        changed_at: ONTEM,
        archived: false,
      },
    ],
    mais: false,
  };

  it("soma o que está por sair sem repetir a nota que já chegou", () => {
    const somada = respostaNotas.parse(comAsPorSair("notas", doServico, visao(escreveuAqui)));

    expect(somada.items).toHaveLength(2);
    expect(somada.items.find(({ id }) => id === NOTA)).toMatchObject({
      first_line: "Escrito sem rede",
      notebook_name: "Trabalho",
      versoes: 0,
    });
  });

  it("sem nada por sair, a resposta é a do serviço", () => {
    expect(comAsPorSair("notas", doServico, visao())).toBe(doServico);
  });
});

it("o que o serviço recusou fica à vista, com o texto para copiar", () => {
  const recusada = pendencia(
    "salvarNota",
    NOTA,
    { content: documentoDoTexto("Versão deste Mac") },
    "conflito",
  );

  expect(presasDeNotas(visao([recusada]))).toMatchObject([{ id: NOTA, texto: "Versão deste Mac" }]);
});

it("escolha de cadernos usa a criação e desempata por id, não pela última alteração", () => {
  const menor = "01990000-0000-7000-8000-000000000010";
  const maior = "01990000-0000-7000-8000-000000000020";
  const recente = "01990000-0000-7000-8000-000000000030";
  const copia: Visao = {
    registros: [
      registro("caderno", recente, { name: "Novo", created_at: HOJE, changed_at: ONTEM }),
      registro("caderno", maior, { name: "Segundo", created_at: ONTEM, changed_at: HOJE }),
      registro("caderno", menor, { name: "Primeiro", created_at: ONTEM, changed_at: ONTEM }),
    ],
    pendencias: [],
  };
  expect(cadernoVinculavelNoAparelho.listar(copia, 2).map(({ id }) => id)).toEqual([menor, maior]);
  expect(cadernoVinculavelNoAparelho.listar(copia, 3).map(({ id }) => id)).toEqual([
    menor,
    maior,
    recente,
  ]);
});
