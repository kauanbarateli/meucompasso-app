import type { Operacao } from "@app/cliente/dados";
import { expect, type Page, test } from "@playwright/test";
import {
  abrirAparelhos,
  comando,
  conferirAparelhos,
  conferirRede,
  consulta,
  foto,
  larguras,
  simularAparelhos,
} from "../../web/roteiro/aparelhos.ts";

/** Só os dois pedidos de aparelhos passam pela conta sintética. */
async function ajustarPonte(page: Page, falhar = false) {
  const conta = simularAparelhos(true);
  const espera = Promise.withResolvers<void>();
  let recusando = falhar;
  let recusas = 0;
  await page.exposeFunction("aparelhosDeProva", async (operacao?: Operacao) => {
    if (operacao) return { receipt: conta.enviar(operacao) };
    if (!recusando) return { data: conta.listar() };
    recusas++;
    await espera.promise;
    return { error: { code: "indisponivel", message: "Indisponível." } };
  });
  await page.goto("/ajustes");
  await expect(page.locator("#abrir-ajustes-aparelhos")).toBeVisible();
  await page.evaluate(
    ({ consulta, comando }) => {
      type Pedido = {
        type: string;
        name?: string;
        operation?: Operacao;
        queries?: { name: string }[];
      };
      type Resposta = { data?: unknown; error?: unknown; receipt?: unknown };
      const janela = window as unknown as {
        aparelhosDeProva(operacao?: Operacao): Promise<Resposta>;
        webkit: { messageHandlers: { ponte: { postMessage(p: Pedido): Promise<Resposta> } } };
      };
      const ponte = janela.webkit.messageHandlers.ponte;
      const mandar = ponte.postMessage.bind(ponte);
      ponte.postMessage = async (pedido) => {
        if (window.ponteSimulada.semInternet) return mandar(pedido);
        if (
          (pedido.type === "consultar" && pedido.name === consulta) ||
          (pedido.type === "enviar" && pedido.operation?.command === comando)
        ) {
          const resposta = await janela.aparelhosDeProva(pedido.operation);
          return { contract: "ponte-mac/v1", ok: !resposta.error, ...resposta };
        }
        const resultado = await mandar(pedido);
        if (pedido.type === "consultarLote" && Array.isArray(resultado.data)) {
          const indice = pedido.queries?.findIndex((item) => item.name === consulta) ?? -1;
          if (indice >= 0) resultado.data[indice] = await janela.aparelhosDeProva();
        }
        return resultado;
      };
    },
    { consulta, comando },
  );
  return {
    conta,
    liberar: espera.resolve,
    restaurar() {
      recusando = false;
      console.log(`MEDIDAS ${JSON.stringify({ recusas })}`);
    },
  };
}

for (const viewport of larguras) {
  for (const colorScheme of ["light", "dark"] as const) {
    const nome = `mac-${colorScheme === "light" ? "claro" : "grafite"}-${viewport.width}`;
    test(`${nome} preserva Este Mac e desconecta só os outros`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.setViewportSize(viewport);
      const { conta } = await ajustarPonte(page);
      await foto(page, `${nome}-ajustes`);
      await conferirAparelhos(page, conta.envios, true, nome);
    });
  }
}

test("mostra a espera, informa a falha e relê a lista", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { liberar, restaurar } = await ajustarPonte(page, true);
  await abrirAparelhos(page);
  await expect(page.getByText("Carregando aparelhos…")).toBeVisible();
  await foto(page, "mac-carregando");
  liberar();
  const secao = page.locator("#ajustes-aparelhos");
  await expect(secao.getByRole("alert")).toBeVisible();
  await foto(page, "mac-falha");
  await expect(secao.getByRole("alert")).toHaveText(
    "Não foi possível carregar agora. Tente de novo.",
  );
  restaurar();
  await secao.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(secao.getByText("Este Mac")).toBeVisible();
});

test("a queda da rede fecha a confirmação sem enfileirar o envio", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { conta } = await ajustarPonte(page);
  await abrirAparelhos(page);
  await conferirRede(page, "mac");
  expect(conta.envios).toHaveLength(0);
});

test("a ponte sem internet não mostra o comando com dados locais", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { conta } = await ajustarPonte(page);
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = true;
  });
  await page.locator("#abrir-ajustes-aparelhos").click();
  const secao = page.locator("#ajustes-aparelhos");
  await expect(secao.getByText("Esta seção precisa de internet.")).toBeVisible();
  await expect(secao.getByRole("button", { name: /^Desconectar/ })).toHaveCount(0);
  await foto(page, "mac-sem-servico");
  await page.evaluate(() => {
    window.ponteSimulada.semInternet = false;
  });
  await secao.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(secao.getByText("Este Mac")).toBeVisible();
  expect(conta.envios).toHaveLength(0);
});
