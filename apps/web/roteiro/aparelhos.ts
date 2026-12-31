import type { Operacao } from "@app/cliente/dados";
import { expect, type Page } from "@playwright/test";

export const tela = "Aparelhos conectados";
export const consulta = "aparelhosDaConta";
export const comando = "desconectarOutrosAparelhos";

export function simularAparelhos(mac: boolean) {
  const envios: Operacao[] = [];
  let conectados = ["MacBook Air", "Mac do escritório", "Mac de casa"].map((name, i) => ({
    id: String(i).repeat(43),
    client_id: "app-mac",
    name,
    app_version: "1.0",
    created_at: "2026-01-01T15:00:00Z",
    last_contact_at: `2026-03-1${8 - i}T15:30:00Z`,
    access_expired: false,
    current: mac && i === 0,
  }));
  return {
    envios,
    listar: () => ({ devices: conectados }),
    enviar(operacao: Operacao) {
      envios.push(operacao);
      conectados = conectados.filter((item) => item.current);
      return {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: "applied",
        version: 1,
        code: null,
        message: null,
      };
    },
  };
}

export async function foto(page: Page, nome: string) {
  if (process.env.CAPTURAS !== "1") return;
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await page.screenshot({
    path: `../../test-results/fidelidade/MS-72/${nome}.png`,
    scale: "css",
    animations: "disabled",
  });
}

export async function abrirAparelhos(page: Page) {
  const link = page.getByRole("link", { name: tela, exact: true });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: tela })).toBeFocused();
  return link;
}

export async function conferirAparelhos(
  page: Page,
  envios: Operacao[],
  mac: boolean,
  nome: string,
) {
  const link = await abrirAparelhos(page);
  const lista = page.getByRole("list", { name: tela });
  const linhas = lista.getByRole("listitem");
  await expect(linhas).toHaveCount(3);
  await expect(linhas.first()).toContainText("MacBook Air");
  await expect(linhas.first()).toContainText(/Último uso 18\/03\/2026.*12:30/);
  await expect(lista.getByText("Este Mac")).toHaveCount(mac ? 1 : 0);
  if (mac) await expect(linhas.first()).toContainText("Este Mac");
  const acao = mac ? "Desconectar os outros" : "Desconectar todos";
  const botao = page.getByRole("button", { name: acao, exact: true });
  await expect(botao).toBeVisible();
  await expect(lista).toBeInViewport({ ratio: 1 });
  await expect(botao).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() => lista.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await foto(page, `${nome}-lista`);

  await botao.focus();
  await page.keyboard.press("Enter");
  const pergunta = mac ? "Desconectar os outros aparelhos?" : "Desconectar todos os aparelhos?";
  const janela = page.getByRole("dialog", { name: pergunta });
  const cancelar = janela.getByRole("button", { name: "Cancelar" });
  await expect(cancelar).toBeFocused();
  await expect(janela).toBeInViewport({ ratio: 1 });
  await foto(page, `${nome}-confirmar`);
  await page.keyboard.press("Escape");
  await expect(botao).toBeFocused();
  await botao.click();
  await cancelar.click();
  await expect(janela).toBeHidden();
  expect(envios).toHaveLength(0);

  await botao.click();
  await expect(cancelar).toBeFocused();
  await page.keyboard.press(mac ? "Alt+Tab" : "Tab");
  await expect(janela.getByRole("button", { name: "Desconectar" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(janela).toBeHidden();
  await expect(botao).toHaveCount(0);
  expect(envios).toHaveLength(1);
  expect(envios[0]).toMatchObject({ command: comando, changes: {}, observed_version: null });
  if (mac) {
    await expect(linhas).toHaveCount(1);
    await expect(linhas.first()).toContainText("Este Mac");
    await expect(page.getByText("Outros aparelhos desconectados.")).toBeVisible();
  } else {
    await expect(lista).toHaveCount(0);
    await expect(page.getByText("Nenhum aparelho conectado.")).toBeVisible();
  }
  await foto(page, `${nome}-depois`);
  await page.getByRole("link", { name: "Voltar aos Ajustes" }).click();
  await expect(link).toBeFocused();
  await abrirAparelhos(page);
  await expect(botao).toHaveCount(0);
  await expect(linhas).toHaveCount(mac ? 1 : 0);
}

export const larguras = [
  { width: 390, height: 844 },
  { width: 900, height: 600 },
];

export async function conferirRede(page: Page, nome: string) {
  const abrir = page.getByRole("button", { name: /^Desconectar (todos|os outros)$/ });
  await abrir.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText(/Sem internet\.|Esta seção precisa de internet\./)).toBeVisible();
  await expect(abrir).toHaveCount(0);
  await foto(page, `${nome}-offline`);
  await page.context().setOffline(false);
  await expect(abrir).toBeVisible();
}
