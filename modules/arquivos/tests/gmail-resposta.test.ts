import { expect, it } from "vitest";
import { prepararResposta } from "../dominio.ts";

const mensagem = {
  conversa: "conversa-1",
  messageId: "<m1@exemplo.invalid>",
  referencias: ["<m0@exemplo.invalid>"],
  replyTo: ["respostas@exemplo.invalid"],
  from: "remetente@exemplo.invalid",
  to: ["eu@exemplo.invalid", "outra@exemplo.invalid"],
  cc: ["OUTRA@exemplo.invalid", "copia@exemplo.invalid", "EU@exemplo.invalid"],
};
it("responde ao Reply-To e inclui os demais uma vez ao responder a todos", () => {
  expect(prepararResposta(mensagem, "eu@exemplo.invalid", false)).toEqual({
    para: ["respostas@exemplo.invalid"],
    cc: [],
    conversa: "conversa-1",
    referencia: "<m1@exemplo.invalid>",
    referencias: ["<m0@exemplo.invalid>"],
  });
  expect(prepararResposta(mensagem, "eu@exemplo.invalid", true)).toEqual({
    para: ["respostas@exemplo.invalid"],
    cc: ["outra@exemplo.invalid", "copia@exemplo.invalid"],
    conversa: "conversa-1",
    referencia: "<m1@exemplo.invalid>",
    referencias: ["<m0@exemplo.invalid>"],
  });
});
it("usa From quando não há Reply-To e não repete a própria conta", () => {
  expect(prepararResposta({ ...mensagem, replyTo: [] }, "eu@exemplo.invalid", false).para).toEqual([
    "remetente@exemplo.invalid",
  ]);
  expect(
    prepararResposta({ ...mensagem, replyTo: ["eu@exemplo.invalid"] }, "eu@exemplo.invalid", true)
      .para,
  ).toEqual([]);
});

it("mensagem própria responde ao destinatário e não presume endereço pelo rótulo", () => {
  expect(
    prepararResposta(
      { ...mensagem, from: "eu@exemplo.invalid", replyTo: [] },
      "eu@exemplo.invalid",
      false,
    ).para,
  ).toEqual(["outra@exemplo.invalid"]);
  expect(prepararResposta(mensagem, null, true).cc).toContain("eu@exemplo.invalid");
});
