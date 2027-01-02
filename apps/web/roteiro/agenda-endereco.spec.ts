/**
 * A semana escolhida na Agenda fica no endereço, inclusive quando o roteador da casca web reescreve
 * a página. Voltar, avançar e recarregar passam pelas semanas.
 */
import { inicioDaSemana } from "@app/agenda/dominio";
import { type DiaCivil, diaCivil, somarDias } from "@app/base/tempo";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { atualizarRoteador } from "./roteador.ts";

test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });

/** Um horário livre do primeiro dia: só existe quando a grade mostra essa semana. */
function primeiroDiaNaGrade(page: Page, semana: DiaCivil) {
  const porExtenso = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${semana}T00:00:00Z`));
  const dia = porExtenso.charAt(0).toUpperCase() + porExtenso.slice(1);
  return page.getByRole("button", { name: `Criar evento às 08:00, ${dia}`, exact: true });
}

test("a semana escolhida fica no endereço e no histórico", async ({ page, app, casca }) => {
  await app.abrir("America/Sao_Paulo");
  const hoje = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date()),
  );
  const atual = inicioDaSemana(diaCivil(hoje));
  const seguinte = somarDias(atual, 7);
  const depois = somarDias(atual, 14);
  const noEndereco = () => new URL(page.url()).searchParams.get("semana");

  async function conferir(semana: DiaCivil) {
    await expect(primeiroDiaNaGrade(page, semana)).toBeVisible();
    await expect.poll(noEndereco).toBe(semana);
    if (casca !== "next") return;
    await atualizarRoteador(page);
    expect(noEndereco()).toBe(semana);
  }

  await page.getByRole("link", { name: "Agenda", exact: true }).click();
  await conferir(atual);
  await page.getByRole("button", { name: "Próxima semana" }).click();
  await conferir(seguinte);
  await page.getByRole("button", { name: "Próxima semana" }).click();
  await conferir(depois);

  await page.goBack();
  await conferir(seguinte);
  await page.goBack();
  await conferir(atual);
  await page.goForward();
  await conferir(seguinte);

  await page.reload();
  await conferir(seguinte);
});

test("a Agenda lembra só a visão escolhida neste aparelho", async ({ app, page, casca }) => {
  await app.abrir();
  const abrir = () => page.getByRole("link", { name: "Agenda", exact: true }).click();
  const botao = (name: string) => page.getByRole("button", { name, exact: true });
  await abrir();
  await expect(botao("Semana")).toHaveAttribute("aria-pressed", "true");
  for (const nome of ["Mês", "Dia", "Semana"]) {
    await botao(nome).click();
    await page.getByRole("link", { name: "Tarefas", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Tarefas", level: 1 })).toBeVisible();
    await abrir();
    await expect(botao(nome)).toHaveAttribute("aria-pressed", "true");
    if (casca === "next") {
      await page.reload();
      await expect(botao(nome)).toHaveAttribute("aria-pressed", "true");
    }
  }
});
