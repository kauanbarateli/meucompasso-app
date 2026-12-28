import { expect, it } from "vitest";
import {
  antesDe,
  aoAvancar,
  aoPular,
  convidaAVoltar,
  depoisDe,
  etapasDaConta,
  type Progresso,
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
  expect(telaDeEntrada(novo, tudo, "nova")).toBe("boas_vindas");
  expect(telaDeEntrada({ ...novo, finished: true }, tudo, "nova")).toBe("fim");
});

it("quem parou no meio é convidado a voltar uma vez, e não no mesmo uso", () => {
  expect(telaDeEntrada(noMeio, tudo, "nova")).toBe("retomar");
  expect(telaDeEntrada({ ...noMeio, resume_seen: true }, tudo, "nova")).toBe("painel");
  expect(telaDeEntrada({ ...noMeio, resume_seen: true }, tudo, "convidada")).toBe("retomar");
  // Voltando do Cofre ou das contas, na mesma janela.
  expect(telaDeEntrada(noMeio, tudo, "dentro")).toBe("painel");
});

it("a etapa que deixou de existir leva à seguinte", () => {
  const semCofre = etapasDaConta({ cofre: false, contas: true });
  const parado = { ...noMeio, current_step: "cofre" as const };

  expect(telaDeEntrada(parado, semCofre, "dentro")).toBe("contas");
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
  expect(convidaAVoltar(noMeio, "nova")).toBe(true);
  expect(convidaAVoltar(novo, "nova")).toBe(false);
  expect(convidaAVoltar(noMeio, "dentro")).toBe(false);
  expect(convidaAVoltar({ ...noMeio, resume_seen: true }, "nova")).toBe(false);
  expect(convidaAVoltar({ ...noMeio, finished: true }, "nova")).toBe(false);
});
