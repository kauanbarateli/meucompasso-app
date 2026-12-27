import { fuso } from "@app/base/tempo";
import { expect, it } from "vitest";
import {
  comPessoasMudadas,
  consequenciaDe,
  formatada,
  mudancasDe,
  type Operacional,
  resumoDosAvisados,
  resumoDosCampos,
  situacaoDe,
} from "../lib/apresentacao.ts";

const SAO_PAULO = fuso("America/Sao_Paulo");
const acoes = {
  ocupado: false,
  fuso: SAO_PAULO,
  confirmar: () => {},
  cancelar: () => {},
  conferirDeNovo: () => {},
  encerrar: () => {},
  repropor: () => {},
};

function operacao(outros: Partial<Operacional> = {}): Operacional {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    version: 1,
    status: "proposed",
    reason: null,
    content: {
      title: "Revisar os custos da campanha",
      action: "Concluir nos dois",
      account: "Conta sintética",
      destination: "Aurora / Campanha",
      consequence: "A mudança é feita no ClickUp e aparece aqui.",
      changes: [{ field: "situacao", before: "in progress", after: "complete" }],
    },
    seal: "resumo",
    expired: false,
    checking: false,
    can_repropose: false,
    repropose_from: null,
    ...outros,
  };
}

it("antes de o ClickUp confirmar é pendente, e nunca aparece como feita", () => {
  for (const status of ["confirmed", "executing"] as const) {
    const vista = operacao({ status });
    expect(situacaoDe(vista, acoes)).toMatchObject({ tipo: "proposta", enviando: true });
    expect(consequenciaDe(vista)).toBe("Pendente: esperando o ClickUp confirmar.");
  }
  expect(situacaoDe(operacao({ status: "uncertain" }), acoes)).toMatchObject({ tipo: "incerta" });
});

it("concluída por outra pessoa: avisa que mudou e que nada será enviado", () => {
  const vista = operacao({
    reason: "version_changed",
    content: {
      ...(operacao().content as NonNullable<Operacional["content"]>),
      changes: [
        { field: "situacao", before: "complete", after: "complete", previous: "in progress" },
      ],
    },
  });

  expect(situacaoDe(vista, acoes)).toMatchObject({ tipo: "proposta", motivo: "versao_mudou" });
  expect(consequenciaDe(vista)).toBe("A tarefa já está assim no ClickUp: nada será enviado.");
});

it("sem a permissão a recusa diz o motivo", () => {
  expect(situacaoDe(operacao({ status: "refused", reason: "no_permission" }), acoes)).toMatchObject(
    { tipo: "recusada", motivo: "A conexão não permite mais alterar." },
  );
});

it("desconexão mostra a pendência sem dizer que foi feita", () => {
  const duvida = operacao({
    status: "manual_review",
    reason: "account_disconnected",
    content: null,
    can_repropose: true,
  });
  expect(consequenciaDe(duvida)).toBe("A conta foi desligada antes de confirmarmos.");
  expect(situacaoDe(duvida, acoes)).toMatchObject({
    tipo: "a_conferir",
    aoEncerrar: acoes.encerrar,
    aoProporDeNovo: undefined,
  });
  expect(situacaoDe(operacao({ status: "canceled", content: null }), acoes)).toEqual({
    tipo: "cancelada",
  });
});

it("encerrar à mão não diz que o ClickUp fez", () => {
  expect(situacaoDe(operacao({ status: "done", reason: "closed_by_person" }), acoes)).toEqual({
    tipo: "encerrada",
  });
  expect(situacaoDe(operacao({ status: "done" }), acoes)).toEqual({ tipo: "feita" });
});

it("a lista que mudou e o envio não aceito dizem o motivo, com volta ao texto", () => {
  const corrigir = () => {};
  for (const [reason, motivo] of [
    ["list_changed", "A lista mudou no ClickUp. Confira os campos e os responsáveis."],
    ["rejected", "O que foi enviado não foi aceito. Confira o texto e os campos."],
  ] as const) {
    const vista = situacaoDe(operacao({ status: "refused", reason }), { ...acoes, corrigir });
    expect(vista).toEqual({ tipo: "recusada", motivo, aoCorrigir: corrigir });
  }
});

const PESSOAS = JSON.stringify({ responsaveis: ["Pessoa nova"], acompanhantes: [] });

function comNomesMudados(outros: Partial<Operacional> = {}) {
  return operacao({
    reason: "version_changed",
    content: {
      ...(operacao().content as NonNullable<Operacional["content"]>),
      changes: [
        {
          field: "avisados",
          before: null,
          after: PESSOAS,
          previous: JSON.stringify({ responsaveis: ["Pessoa antiga"], acompanhantes: [] }),
        },
      ],
    },
    ...outros,
  });
}

it("pessoas que mudaram pedem olhar de novo, e só depois o botão publica", () => {
  const vista = comNomesMudados();
  expect(comPessoasMudadas(situacaoDe(vista, acoes), vista, null)).toMatchObject({
    tipo: "proposta",
    motivo: "pessoas_mudaram",
    vencida: true,
  });

  const olhada = comPessoasMudadas(situacaoDe(vista, acoes), vista, PESSOAS);
  expect(olhada).toMatchObject({ tipo: "proposta", vencida: false });
  expect(olhada).not.toMatchObject({ motivo: expect.any(String) });
  // Vencida de verdade continua vencida, mesmo com os nomes já olhados.
  const vencida = comNomesMudados({ expired: true });
  expect(comPessoasMudadas(situacaoDe(vencida, acoes), vencida, PESSOAS)).toMatchObject({
    vencida: true,
  });
});

it("enquanto o serviço relê, nada se confirma, e o que se diz é que está conferindo", () => {
  let confirmou = 0;
  let cancelou = 0;
  const vista = comNomesMudados({
    reason: "rechecking",
    checking: true,
    expired: true,
    seal: null,
  });
  const situacao = comPessoasMudadas(
    situacaoDe(vista, { ...acoes, confirmar: () => confirmou++, cancelar: () => cancelou++ }),
    vista,
    null,
  );
  expect(situacao).toMatchObject({
    tipo: "proposta",
    motivo: "conferindo",
    enviando: true,
    vencida: true,
  });
  if (situacao.tipo === "proposta") situacao.aoCancelar();
  expect(cancelou).toBe(1);
  expect(confirmou).toBe(0);
});

it("sem os nomes anteriores, apagados na desconexão, a janela não tenta lê-los", () => {
  const semAnterior = { campo: "avisados", antes: "", depois: PESSOAS, anterior: "" };
  expect(formatada(semAnterior, resumoDosAvisados)).toEqual({
    ...semAnterior,
    depois: "Responsáveis: Pessoa nova. Acompanhantes: Nenhum informado.",
  });
});

it("a escolha aparece pelo rótulo, mesmo sem a configuração da lista", () => {
  const enviados = JSON.stringify([
    { id: "a", value: "opcao-0", name: "Prioridade", label: "Alta" },
    { id: "b", value: ["x", "y"], name: "Áreas", label: ["Casa, jardim", "Trabalho"] },
    { id: "c", value: false, name: "Urgente" },
  ]);
  expect(resumoDosCampos(enviados, [], "America/Sao_Paulo")).toBe(
    "Prioridade: Alta; Áreas: Casa, jardim, Trabalho; Urgente: Não",
  );
  expect(resumoDosCampos("[]", [], "America/Sao_Paulo")).toBe("Nenhum");
});

it("quem a origem não informou é dito, e não vira lista vazia", () => {
  expect(
    resumoDosAvisados(
      JSON.stringify({
        responsaveis: null,
        acompanhantes: [],
        responsaveis_da_lista_conhecidos: false,
      }),
    ),
  ).toBe(
    "Responsáveis: A origem não informou os nomes. A origem não informou os demais responsáveis da lista. Acompanhantes: Nenhum informado.",
  );
});

it("mostra o prazo no fuso da pessoa e a descrição com as quebras de linha", () => {
  const mudancas = mudancasDe(
    {
      ...(operacao().content as NonNullable<Operacional["content"]>),
      changes: [
        { field: "prazo", before: null, after: String(Date.parse("2026-03-20T15:00:00Z")) },
        { field: "descricao", before: "a\nb", after: "a\n**b**" },
      ],
    },
    SAO_PAULO,
  );

  expect(mudancas).toEqual([
    { campo: "Prazo", antes: "", depois: "20/03/2026 12:00" },
    { campo: "Descrição", antes: "a\nb", depois: "a\n**b**" },
  ]);
});

it("na confirmação mostra por nome quem sai, entra e permanece", () => {
  const conteudo = operacao().content;
  if (!conteudo) throw new Error("Conteúdo ausente.");
  conteudo.changes = [{ field: "responsaveis", before: '["1","2"]', after: '["2","3"]' }];
  expect(
    mudancasDe(conteudo, SAO_PAULO, [
      { id: "1", nome: "Pessoa Um" },
      { id: "2", nome: "Pessoa Dois" },
      { id: "3", nome: "Pessoa Três" },
    ]),
  ).toEqual([
    { campo: "Sai", antes: "", depois: "Pessoa Um" },
    { campo: "Entra", antes: "", depois: "Pessoa Três" },
    { campo: "Fica", antes: "", depois: "Pessoa Dois" },
  ]);
});
