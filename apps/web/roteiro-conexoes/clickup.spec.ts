import { expect, test } from "@playwright/test";
import { criarConta, entrar } from "../roteiro/casca.ts";

test("conecta o simulador, escolhe o espaço e traz a tarefa atribuída", async ({ page }) => {
  await entrar(page, await criarConta());
  await page.goto("/ajustes/conexoes");
  await page.getByRole("button", { name: "Conectar serviço", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "ClickUp", exact: true }).click();
  await expect(page.getByRole("heading", { name: "ClickUp", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Conceder tudo", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
  const linha = page.getByRole("button", { name: /ClickUp · Conta 1/ });
  await expect(linha).toBeFocused();
  await linha.press("Enter");
  const detalhe = page.getByRole("dialog", { name: "ClickUp" });
  await detalhe.getByRole("button", { name: "Atualizar espaços" }).click();
  const espaco = detalhe.getByRole("checkbox", { name: "Espaço de exemplo" });
  await expect(espaco).toBeVisible();
  await espaco.focus();
  await espaco.press("Space");
  await expect(detalhe.getByRole("checkbox", { name: "Lista de exemplo" })).toBeChecked();
  await detalhe.getByRole("button", { name: "Trazer minhas tarefas" }).click();
  await expect(detalhe.getByRole("button", { name: "Atualizar agora" })).toBeVisible();
  const agrupamento = detalhe.getByRole("combobox", { name: "Aberta" });
  await expect(agrupamento).toHaveValue("open");
  await agrupamento.selectOption("in_progress");
  await expect(agrupamento).toHaveValue("in_progress");
  await detalhe.getByRole("button", { name: "Voltar", exact: true }).click();
  await expect(linha).toBeFocused();
  await page.goto("/tarefas");
  await page.getByText("Tarefa de exemplo", { exact: true }).first().click();
  const tarefa = page.getByRole("dialog", { name: "Tarefa de ClickUp" });
  await expect(tarefa.getByText("ClickUp / Espaço de exemplo / Lista de exemplo")).toBeVisible();
  await expect(tarefa.getByRole("link", { name: "Abrir no ClickUp" })).toHaveAttribute(
    "href",
    "https://app.clickup.com/t/sintetica",
  );
});
