/** Medida temporária. Não entra no patch. */
import { inicioDaSemana } from "@app/agenda/dominio";
import { type DiaCivil, diaCivil, somarDias } from "@app/base/tempo";
import type { Page } from "@playwright/test";
import { expect, test } from "./casca.ts";
import { atualizarRoteador } from "./roteador.ts";

test.use({ locale: "pt-BR", timezoneId: "America/Sao_Paulo" });

/** natural; rapida (a semana responde na hora); provocada (o roteador é atualizado a cada passo). */
const modo = "provocada" as string;
const tentativas = Number(process.env.MEDIDA_N ?? 40);
const falhas = { feitas: 0, entrada: 0, troca: 0, qualquer: 0 };
const guardadas = new Map<string, { status: number; headers: Record<string, string>; body: Buffer }>();

async function responderNaHora(page: Page) {
  await page.route("**/api/v1/consultas/semanaDaAgenda**", async (rota) => {
    const chave = `${rota.request().url()} ${rota.request().postData() ?? ""}`;
    const guardada = guardadas.get(chave);
    if (guardada) return rota.fulfill(guardada);
    const resposta = await rota.fetch();
    const lida = {
      status: resposta.status(),
      headers: resposta.headers(),
      body: await resposta.body(),
    };
    guardadas.set(chave, lida);
    return rota.fulfill(lida);
  });
}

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

// Cada tentativa tem contexto novo: o roteador começa sem nada guardado.
for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
  test(`medida ${tentativa}: semana no endereço`, async ({ page, app }) => {
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(
      new Date(),
    );
    const atual = inicioDaSemana(diaCivil(hoje));
    const seguinte = somarDias(atual, 7);
    const noEndereco = () => new URL(page.url()).searchParams.get("semana");
    const assentar = async () => {
      await page.waitForTimeout(600);
      if (modo === "provocada") await atualizarRoteador(page);
    };
    if (modo === "rapida") await responderNaHora(page);
    await app.abrir("America/Sao_Paulo");
    await page.getByRole("link", { name: "Agenda", exact: true }).click();
    await expect(primeiroDiaNaGrade(page, atual)).toBeVisible();
    await assentar();
    const entrada = noEndereco() !== atual;
    await page.getByRole("button", { name: "Próxima semana" }).click();
    await expect(primeiroDiaNaGrade(page, seguinte)).toBeVisible();
    await assentar();
    const troca = noEndereco() !== seguinte;
    falhas.feitas++;
    if (entrada) falhas.entrada++;
    if (troca) falhas.troca++;
    if (entrada || troca) falhas.qualquer++;
    expect({ entrada, troca }).toEqual({ entrada: false, troca: false });
  });
}

test.afterAll(({ browserName }) => {
  console.log(`MEDIDA ${browserName} ${modo}: ${JSON.stringify(falhas)}`);
});
