// capturas: MS-60 --project=next --data-de-hoje
// O serviço comum das capturas com o relógio de hoje: a entrada vale e a tela vê o mesmo dia.
import { capturarParaAprovacao } from "./capturas.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

const PASTA = new URL("../../../test-results/fidelidade/", import.meta.url).pathname;

test("sem data fixa, a captura entra no serviço comum no dia de hoje", async ({ page }) => {
  const antes = Date.now();
  await entrar(page, await criarConta());
  expect(await page.evaluate(() => Date.now())).toBeGreaterThanOrEqual(antes);
  await capturarParaAprovacao(
    page,
    {
      ticket: "MS-60",
      titulo: "Painel com o relógio de hoje",
      tela: "Painel",
      estado: "Data de hoje",
      tema: "claro",
      largura: 1440,
    },
    { diretorio: PASTA },
  );
});
