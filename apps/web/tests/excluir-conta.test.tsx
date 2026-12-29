/** O que a tela de exclusão diz que sobra: não há cópia de segurança nossa. */

import { ExcluirConta } from "@app/conta/interface";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

it("fala do histórico de quem guarda o banco, sem cópia nem prazo que não são nossos", () => {
  const tela = renderToStaticMarkup(<ExcluirConta pedir={async () => null} />);

  expect(tela).toContain(
    "O fornecedor do banco de dados pode manter, por um tempo, um histórico com o que foi apagado.",
  );
  expect(tela).not.toContain("Cópias de recuperação");
  expect(tela).not.toContain("30 dias");
});
