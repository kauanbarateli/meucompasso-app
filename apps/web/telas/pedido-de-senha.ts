/** Sem resposta, ou com o serviço caído no meio: a troca pode ter entrado. */
const incerta = (caminho: string) => ({
  ok: false as const,
  semResposta: true,
  mensagem:
    caminho === "/api/trocar-senha"
      ? "A senha pode já ter sido trocada. Se precisar entrar, use a nova."
      : "Sem resposta. Confira a conexão e tente de novo.",
});

type Resultado =
  | { ok: true }
  | {
      ok: false;
      codigo?: string;
      mensagem: string;
      semResposta?: boolean;
      desafio?: { token: string; pergunta: string };
    };

export async function pedirSobreSenha(
  caminho: string,
  dados: Record<string, string | { token: string; resposta: string }>,
  conta?: string,
  sinal?: AbortSignal,
): Promise<Resultado> {
  try {
    const resposta = await fetch(caminho, {
      method: "POST",
      headers: { "content-type": "application/json", ...(conta && { "x-app-account": conta }) },
      body: JSON.stringify(dados),
      signal: sinal
        ? AbortSignal.any([sinal, AbortSignal.timeout(15_000)])
        : AbortSignal.timeout(15_000),
    });
    if (resposta.ok) return { ok: true };
    if (resposta.status >= 500 && caminho === "/api/trocar-senha") return incerta(caminho);
    const corpo = (await resposta.json().catch(() => null)) as {
      error?: {
        code?: string;
        message?: string;
        desafio?: { token?: unknown; pergunta?: unknown };
      };
    } | null;
    return {
      ok: false,
      ...(corpo?.error?.code && { codigo: corpo.error.code }),
      mensagem: corpo?.error?.message ?? "Não foi possível concluir. Tente de novo.",
      ...(typeof corpo?.error?.desafio?.token === "string" &&
        typeof corpo.error.desafio.pergunta === "string" && {
          desafio: { token: corpo.error.desafio.token, pergunta: corpo.error.desafio.pergunta },
        }),
    };
  } catch {
    return incerta(caminho);
  }
}
