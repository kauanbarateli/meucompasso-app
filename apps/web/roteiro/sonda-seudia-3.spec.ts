import { expect, test } from "./casca.ts";

test("sonda 3: qual clique se perde ao concluir em Tarefas de hoje", async ({ page, app }) => {
  await app.abrir();
  await app.tarefaDeOntem("Única sintética");
  const inicio = Date.now();
  const t = () => Date.now() - inicio;
  const vistos: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/comandos")) vistos.push(`comando +${t()}`);
  });
  await page.reload();
  const hoje = page.locator("section", {
    has: page.getByRole("heading", { name: "Tarefas de hoje" }),
  });
  const caixa = hoje.getByRole("checkbox", { name: "Única sintética" });
  await caixa.scrollIntoViewIfNeeded();
  const rotulo = caixa.locator("xpath=ancestor::label");
  const alvo = await rotulo.boundingBox();
  if (!alvo) throw new Error("Caixa sem área de clique.");
  const x = alvo.x + alvo.width / 2;
  const y = alvo.y + alvo.height / 2;
  const onde = async (passo: string) => {
    const caixaAgora = await rotulo.boundingBox().catch(() => null);
    const sob = await page.evaluate(
      ([px, py]) => {
        const e = document.elementFromPoint(px as number, py as number);
        return e ? `${e.tagName}.${String(e.className).slice(0, 40)}` : "nada";
      },
      [x, y],
    );
    const marcada = await caixa.isChecked().catch(() => null);
    return `${passo} +${t()} y=${caixaAgora ? Math.round(caixaAgora.y) : "?"} sob=${sob} marcada=${marcada} rolagem=${await page.evaluate(() => Math.round(window.scrollY))}`;
  };
  const passos = [`medida y=${Math.round(alvo.y)} alvo=${Math.round(y)} +${t()}`];
  await page.mouse.move(x, y);
  passos.push(await onde("antes1"));
  await page.mouse.click(x, y);
  passos.push(await onde("logo1"));
  await page.waitForTimeout(2_500);
  passos.push(await onde("depois1"));
  await page.mouse.click(x, y);
  passos.push(await onde("logo2"));
  await page.waitForTimeout(2_500);
  passos.push(await onde("depois2"));
  const certo = vistos.length === 2;
  // O resumo do GitHub só mostra o texto de quem cai: cada volta cai, dizendo se deu certo.
  expect(`${certo ? "CERTO" : "PERDEU"} [${vistos.join(", ")}] ${passos.join(" | ")}`).toBe("SONDA");
});
