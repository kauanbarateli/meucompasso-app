import { expect, it } from "vitest";
import {
  acessosDaConta,
  antesDe,
  aoAvancar,
  aoPular,
  cofreJaFeito,
  contasProntas,
  convidaAVoltar,
  depoisDe,
  etapasDaConta,
  type Progresso,
  resumoDasContas,
  telaDeEntrada,
} from "../telas/onboarding-regras.ts";

const novo: Progresso = {
  current_step: "boas_vindas",
  completed_steps: [],
  skipped_steps: [],
  finished: false,
  resume_seen: false,
};
const noMeio: Progresso = {
  ...novo,
  current_step: "painel",
  completed_steps: ["boas_vindas", "perfil"],
};
const tudo = etapasDaConta({ cofre: true, contas: true });

it("a etapa que a conta não tem some, e o total se ajusta", () => {
  expect(tudo).toEqual(["perfil", "painel", "cofre", "contas", "revisao"]);
  expect(etapasDaConta({ cofre: false, contas: true })).toEqual([
    "perfil",
    "painel",
    "contas",
    "revisao",
  ]);
  expect(etapasDaConta({ cofre: false, contas: false })).toEqual(["perfil", "painel", "revisao"]);
});

it("avança e volta só pelas etapas que a conta tem", () => {
  const sem = etapasDaConta({ cofre: false, contas: true });

  expect(depoisDe("boas_vindas", tudo)).toBe("perfil");
  expect(depoisDe("painel", sem)).toBe("contas");
  expect(depoisDe("revisao", sem)).toBe("revisao");
  expect(antesDe("contas", sem)).toBe("painel");
  expect(antesDe("perfil", sem)).toBe("boas_vindas");
});

it("conta nova começa nas boas-vindas, e quem já terminou não passa por nada", () => {
  expect(telaDeEntrada(novo, tudo)).toBe("boas_vindas");
  expect(telaDeEntrada(novo, tudo, true)).toBe("boas_vindas");
  expect(telaDeEntrada({ ...noMeio, finished: true }, tudo, true)).toBe("fim");
});

it("o convite leva a Voltar de onde parou; recarregar ou voltar do Cofre fica na etapa", () => {
  expect(telaDeEntrada(noMeio, tudo, true)).toBe("retomar");
  expect(telaDeEntrada(noMeio, tudo)).toBe("painel");
});

it("a etapa que deixou de existir leva à seguinte", () => {
  const semCofre = etapasDaConta({ cofre: false, contas: true });
  const parado = { ...noMeio, current_step: "cofre" as const };

  expect(telaDeEntrada(parado, semCofre)).toBe("contas");
});

it("avançar e pular nunca deixam a etapa nas duas listas", () => {
  const pulado = aoPular(noMeio, "painel", tudo);

  expect(pulado).toEqual({
    current_step: "cofre",
    completed_steps: ["boas_vindas", "perfil"],
    skipped_steps: ["painel"],
  });
  expect(aoAvancar({ ...noMeio, ...pulado }, "painel", tudo)).toEqual({
    current_step: "cofre",
    completed_steps: ["boas_vindas", "perfil", "painel"],
    skipped_steps: [],
  });
});

it("o convite ao abrir o aplicativo só chama quem parou no meio e não foi chamado", () => {
  expect(convidaAVoltar(noMeio)).toBe(true);
  expect(convidaAVoltar(novo)).toBe(false);
  expect(convidaAVoltar({ ...noMeio, resume_seen: true })).toBe(false);
  expect(convidaAVoltar({ ...noMeio, finished: true })).toBe(false);
});

it("chegar à etapa do Cofre com ele pronto a dá por feita, uma vez", () => {
  const noCofre = { ...noMeio, current_step: "cofre" as const };

  expect(cofreJaFeito(noCofre, "cofre", "cofre")).toBe(true);
  // Indo de uma etapa à outra, a tela fica para a pessoa ler.
  expect(cofreJaFeito(noCofre, "cofre", "painel")).toBe(false);
  const feito = { ...noCofre, completed_steps: [...noCofre.completed_steps, "cofre" as const] };
  expect(cofreJaFeito(feito, "cofre", "cofre")).toBe(false);
});

const permissao = (id: string, concedida = true) => ({ id, nome: id, concedida });

it("conta parada, conectando ou desconectando não é contada como conectada", () => {
  const contas = [
    { situacao: "conectado" },
    { situacao: "conectado_em_parte" },
    { situacao: "precisa_reconectar" },
    { situacao: "conectando" },
    { situacao: "desconectando" },
  ];

  expect(contasProntas(contas)).toHaveLength(2);
  expect(resumoDasContas(contas)).toBe("2 contas conectadas");
  expect(resumoDasContas([{ situacao: "precisa_reconectar" }])).toBe("Precisa reconectar");
  expect(resumoDasContas([{ situacao: "conectando" }])).toBe("Conectando…");
  expect(resumoDasContas([{ situacao: "desconectando" }])).toBe("Desconectando…");
  expect(resumoDasContas([])).toBe("Conectar quando quiser");
});

it("a Agenda só diz Consultar com os eventos liberados", () => {
  const soCalendarios = [
    permissao("consultar_calendarios"),
    permissao("consultar_eventos", false),
    permissao("alterar_eventos", false),
  ];

  expect(acessosDaConta(soCalendarios)).toEqual([{ nome: "Agenda", acesso: "Sem acesso" }]);
  expect(acessosDaConta([permissao("consultar_eventos")])).toEqual([
    { nome: "Agenda", acesso: "Consultar" },
  ]);
  // Serviço sem área do Google: a tela lista o que ele libera.
  expect(acessosDaConta([permissao("consultar_tarefas")])).toEqual([]);
});
