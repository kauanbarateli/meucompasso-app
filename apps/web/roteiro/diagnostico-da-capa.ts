import { expect, type Locator, type Page, type Response } from "@playwright/test";

type Resumo = { etapa: string; status: number; codigo: string | null };

/** Registra só status e código; corpo, identificadores e nome do arquivo não entram no relatório. */
export function observarCapa(page: Page) {
  const respostas: Promise<Resumo>[] = [];
  page.on("response", (resposta: Response) => {
    const caminho = new URL(resposta.url()).pathname;
    const etapa =
      caminho === "/api/v1/arquivos/pedir"
        ? "pedir"
        : caminho === "/api/v1/arquivos/finalizar"
          ? "finalizar"
          : caminho === "/api/v1/comandos" && resposta.request().method() === "POST"
            ? "comandos"
            : null;
    if (!etapa) return;
    respostas.push(
      (async () => {
        let codigo: string | null = null;
        try {
          const corpo: unknown = await Promise.race([
            resposta.json(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
          ]);
          if (corpo && typeof corpo === "object") {
            const dados = corpo as { error?: { code?: unknown }; receipt?: { code?: unknown } };
            const lido = dados.error?.code ?? dados.receipt?.code;
            if (typeof lido === "string" && /^[a-z_]{1,64}$/.test(lido)) codigo = lido;
          }
        } catch {
          /* O status ainda ajuda quando o corpo não chegou. */
        }
        return { etapa, status: resposta.status(), codigo };
      })(),
    );
  });
  return async (janela: Locator, nomes: readonly string[]) => {
    try {
      await expect(janela).toBeHidden();
    } catch {
      const alertas = await janela
        .locator('[role="alert"]')
        .allTextContents()
        .catch(() => []);
      const textos = alertas.map((original) => {
        let texto = original;
        for (const nome of nomes) if (nome) texto = texto.split(nome).join("[arquivo]");
        return texto.slice(0, 500);
      });
      const obtidas = await Promise.all(respostas);
      const resumo = ["pedir", "finalizar", "comandos"].map((etapa) => ({
        etapa,
        respostas: obtidas
          .filter((item) => item.etapa === etapa)
          .map(({ status, codigo }) => ({ status, codigo })),
      }));
      throw new Error(
        `A janela da capa não fechou. Respostas: ${JSON.stringify(resumo)}. Alertas: ${JSON.stringify(textos)}.`,
      );
    }
  };
}
