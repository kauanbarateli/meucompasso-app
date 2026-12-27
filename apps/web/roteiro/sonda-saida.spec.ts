import { ENDERECOS } from "../telas/enderecos.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "A sessão é da casca web.");

test("sonda: o que acontece ao sair em Ajustes com a sessão encerrada", async ({ page, baseURL }) => {
  const inicio = Date.now();
  const vistos: string[] = [];
  let encerradaEm = -1;
  page.on("response", (r) => {
    const caminho = new URL(r.url()).pathname;
    if (!caminho.startsWith("/api/")) return;
    if (r.status() === 401 || caminho === "/api/sair")
      vistos.push(`${caminho} ${r.status()} +${Date.now() - inicio}`);
  });
  const pessoa = await criarConta(undefined, { semAceite: false });
  await entrar(page, pessoa);
  await page.goto(ENDERECOS.ajustes);
  await expect(page.locator("html[data-vigia]")).toBeAttached();
  await expect(page.getByText(pessoa.email)).toBeVisible();
  const encerrada = await page.request.post("/api/sair", {
    headers: { origin: baseURL as string },
    form: { conta: pessoa.titular },
  });
  encerradaEm = Date.now() - inicio;
  expect(encerrada.ok()).toBe(true);
  let clique = "clicou";
  await page
    .getByRole("button", { name: "Sair", exact: true })
    .click({ timeout: 5_000 })
    .catch((erro: Error) => {
      clique = `não clicou: ${erro.message.replace(/\s+/g, " ").slice(0, 260)}`;
    });
  await page.waitForTimeout(2_000);
  const aviso = await page.getByText("A sessão acabou").isVisible();
  const coberta = await page.locator("[data-sessao-por-conferir]").count();
  throw new Error(
    `SONDA encerrada=+${encerradaEm} aviso=${aviso} coberta=${coberta} endereco=${new URL(page.url()).pathname} vistos=[${vistos.join("; ")}] ${clique}`,
  );
});
