import type { Contas } from "@app/conexoes/contrato";
import { expect, type Page } from "@playwright/test";

export async function provarFechamentoAtrasado(page: Page) {
  const item: Contas["conexoes"][number] = {
    id: "00000000-0000-4000-8000-000000000021",
    version: 1,
    servico: "agenda-simulada",
    nome: "Agenda de teste",
    descricao: "Calendários e eventos",
    rotulo: "Conta sintética A",
    situacao: "conectado",
    motivo: null,
    acesso: "consultar",
    permissoes: [{ id: "ver", nome: "Ver agenda", concedida: true }],
    conectadaEm: "2026-12-26T11:00:00.000Z",
    atualizadaEm: null,
  };
  const outra: Contas["conexoes"][number] = {
    ...item,
    id: "00000000-0000-4000-8000-000000000022",
    servico: "tarefas-simuladas",
    nome: "Tarefas de teste",
    descricao: "Espaços e tarefas",
    rotulo: "Conta sintética B",
    permissoes: [{ id: "ver", nome: "Ver tarefas", concedida: true }],
  };
  await page.route("**/api/v1/consultas/contasConectadas", (rota) =>
    rota.fulfill({
      json: { data: { servicos: [item, outra], conexoes: [item, outra], conectando: [] } },
    }),
  );
  await page.goto("/ajustes/conexoes");
  const linhaA = page.getByRole("button", { name: /Conta sintética A/ });
  const linhaB = page.locator("button").filter({ hasText: outra.rotulo });
  await linhaA.click();
  const detalheA = page.getByRole("dialog", { name: item.nome });
  await detalheA.getByRole("button", { name: "Desconectar", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Desconectar serviço" })).toBeVisible();

  await linhaB.evaluate((proximo) => {
    const anterior = document.querySelector("dialog[open]");
    if (!anterior || !(proximo instanceof HTMLButtonElement))
      throw new Error("Faltou a abertura a ser substituída.");
    const atrasar = (evento: Event) => {
      if (evento.target !== anterior) return;
      evento.stopImmediatePropagation();
      document.removeEventListener("close", atrasar, true);
      // A segunda abertura acontece com o diálogo anterior já fechado.
      document.addEventListener(
        "entregar-close-anterior",
        () => {
          anterior.dispatchEvent(new Event("close"));
        },
        { once: true },
      );
      proximo.click();
    };
    document.addEventListener("close", atrasar, true);
  });
  await page.getByRole("dialog").getByRole("button", { name: "Fechar" }).click();

  const detalheB = page.getByRole("dialog", { name: outra.nome });
  await expect(detalheB).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event("entregar-close-anterior")));
  await expect(detalheB.getByText(outra.rotulo, { exact: true })).toBeVisible();
  await expect(detalheB.getByText("Ver tarefas: Sim")).toBeVisible();
  await expect(detalheB.getByText("Ver agenda: Sim")).toHaveCount(0);
  await expect(detalheB.getByRole("button", { name: "Confirmar desconexão" })).toHaveCount(0);
  await detalheB.getByRole("button", { name: "Fechar" }).click();
  await expect(detalheB).toBeHidden();
  await expect(linhaB).toBeFocused();
}
