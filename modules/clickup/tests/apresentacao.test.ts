import { fuso } from "@app/base/tempo";
import { expect, it } from "vitest";
import { consequenciaDe, mudancasDe, type Operacional, situacaoDe } from "../lib/apresentacao.ts";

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
