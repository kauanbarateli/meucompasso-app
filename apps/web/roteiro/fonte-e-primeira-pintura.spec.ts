/** A fonte não desloca um controle depois que ele aparece pela primeira vez. */
import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

const telas = Object.entries(ENDERECOS).map(([nome, endereco]) => ({
  nome,
  endereco,
  seletor: nome === "painel" ? ".tarefas-de-hoje .bloco-acao button" : "main button",
}));

for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 375, 1440]) {
    for (const { nome, endereco, seletor } of telas) {
      test(`a fonte não move o primeiro botão de ${nome} · ${tema} · ${largura}`, async ({
        page,
        app,
      }) => {
        await page.emulateMedia({ colorScheme: tema });
        await page.setViewportSize({ width: largura, height: 900 });
        await app.abrir();
        if (endereco !== "/") await page.goto(endereco);
        let liberar = () => {};
        let pedidos = 0;
        const espera = new Promise<void>((resolver) => {
          liberar = resolver;
        });
        await page.route("**/*.woff2*", async (rota) => {
          pedidos += 1;
          await espera;
          await rota.continue().catch(() => {});
        });
        try {
          await page.reload({ waitUntil: "commit" });
          const botao = page.locator(seletor).first();
          await expect(botao).toBeVisible();
          await expect.poll(() => pedidos).toBeGreaterThan(0);
          expect(await page.evaluate(() => document.fonts.check('16px "DM Sans"'))).toBe(false);
          const antes = await botao.boundingBox();
          if (!antes) throw new Error("O primeiro botão ainda não tem medida.");
          // Observa os 1,5 s seguintes, inclusive o instante em que a fonte termina de chegar.
          const quadros = page.evaluate(
            ({ seletor, x, y }) =>
              new Promise<{ maximo: number; fonteCarregada: boolean }>((resolver, rejeitar) => {
                let inicio: number | undefined;
                let maximo = 0;
                const medir = (agora: number) => {
                  const botao = document.querySelector(seletor);
                  if (!botao) return rejeitar(new Error("O primeiro botão saiu da tela."));
                  const atual = botao.getBoundingClientRect();
                  maximo = Math.max(maximo, Math.abs(atual.x - x), Math.abs(atual.y - y));
                  inicio ??= agora;
                  if (agora - inicio >= 1_500) {
                    resolver({ maximo, fonteCarregada: document.fonts.check('16px "DM Sans"') });
                  } else requestAnimationFrame(medir);
                };
                requestAnimationFrame(medir);
              }),
            { seletor, x: antes.x, y: antes.y },
          );
          const fontePronta = page.evaluate(async () => {
            await document.fonts.ready;
            return document.fonts.check('16px "DM Sans"');
          });
          liberar();
          expect(await fontePronta, "A fonte definitiva deve concluir o carregamento.").toBe(true);
          const medida = await quadros;
          expect(medida.fonteCarregada, "A fonte definitiva precisa ter chegado.").toBe(true);
          expect(
            medida.maximo,
            "O botão mudou de lugar durante a troca da fonte.",
          ).toBeLessThanOrEqual(1);
        } finally {
          liberar();
          await page.unrouteAll({ behavior: "wait" });
        }
      });
    }
  }
}
