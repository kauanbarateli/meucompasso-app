/** Operações privadas na mesma origem; valores sensíveis só seguem no corpo. */
import { FalhaDeDados } from "./dados.ts";

const SEM_RESPOSTA = "Sem resposta. Confira a conexão e tente de novo.";

export function criarOperacoesPrivadasHttp(
  conta: string,
  buscar: typeof fetch = (entrada, opcoes) => fetch(entrada, opcoes),
) {
  return {
    async executar(
      nome: string,
      entrada: unknown,
    ): Promise<{ data: unknown; authorization?: string }> {
      if (!/^[a-z][A-Za-z]{0,63}$/.test(nome))
        throw new FalhaDeDados("invalido", "Operação inválida.");
      let resposta: Response;
      let corpo: {
        data?: unknown;
        authorization?: string;
        error?: { code?: string; message?: string };
      };
      try {
        resposta = await buscar(`/api/v1/privadas/${nome}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-app-account": conta },
          body: JSON.stringify(entrada),
          signal: AbortSignal.timeout(15_000),
        });
        corpo = (await resposta.json()) as typeof corpo;
      } catch {
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      }
      if (!resposta.ok)
        throw new FalhaDeDados(
          corpo.error?.code ?? "indisponivel",
          corpo.error?.message ?? SEM_RESPOSTA,
        );
      return {
        data: corpo.data,
        ...(corpo.authorization && { authorization: corpo.authorization }),
      };
    },
  };
}
