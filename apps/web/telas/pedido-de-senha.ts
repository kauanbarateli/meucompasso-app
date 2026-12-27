type Resultado = { ok: true } | { ok: false; codigo?: string; mensagem: string };

export async function pedirSobreSenha(
  caminho: string,
  dados: Record<string, string>,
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
    const corpo = (await resposta.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    return {
      ok: false,
      ...(corpo?.error?.code && { codigo: corpo.error.code }),
      mensagem: corpo?.error?.message ?? "Não foi possível concluir. Tente de novo.",
    };
  } catch {
    return {
      ok: false,
      mensagem:
        caminho === "/api/trocar-senha"
          ? "A senha pode já ter sido trocada. Se precisar entrar, use a nova."
          : "Sem resposta. Confira a conexão e tente de novo.",
    };
  }
}
