/** O que os roteiros do cadastro e da retomada dividem: ver e programar os envios. */
import type { Recibo } from "@app/cliente/dados";
import type { Page } from "@playwright/test";

export interface Envio {
  command: string;
  entity_id: string;
  operation_id: string;
}

export type DesfechoDoEnvio = "sem_chegar" | "sem_resposta" | "recusada";

export function recusaDeProva({
  operation_id,
  entity_id,
}: Pick<Envio, "operation_id" | "entity_id">): Recibo {
  return {
    operation_id,
    entity_id,
    result: "rejected",
    code: "invalido",
    message: "Gravação recusada para a prova.",
    version: null,
  };
}

export const COMANDOS = "**/api/v1/comandos";

/** Os corpos enviados à API, na ordem. Só há o que ver na casca do Next. */
export function envios(page: Page): Envio[] {
  const corpos: Envio[] = [];
  page.on("request", (pedido) => {
    if (pedido.url().endsWith("/api/v1/comandos")) corpos.push(pedido.postDataJSON());
  });
  return corpos;
}

/**
 * O próximo envio não chega agora. Devolve quem o faz chegar depois, como um pedido atrasado
 * na rede: já sem ninguém esperando a resposta.
 */
export async function atrasarEnvio(page: Page) {
  let pedido: { dados: unknown; cabecalhos: Record<string, string> } | null = null;
  await page.route(
    COMANDOS,
    async (rota) => {
      pedido = { dados: rota.request().postDataJSON(), cabecalhos: rota.request().headers() };
      await rota.abort("connectionfailed");
    },
    { times: 1 },
  );
  return async (): Promise<string> => {
    if (!pedido) throw new Error("Nenhum envio foi segurado.");
    const resposta = await page.request.post("/api/v1/comandos", {
      headers: {
        origin: new URL(page.url()).origin,
        "x-app-account": pedido.cabecalhos["x-app-account"] ?? "",
      },
      data: pedido.dados as object,
    });
    return (await resposta.json()).receipt.result;
  };
}

/** O que o navegador guardou da aba, inteiro. */
export const guardado = (page: Page) =>
  page.evaluate(() => sessionStorage.getItem("tarefas.envio"));
