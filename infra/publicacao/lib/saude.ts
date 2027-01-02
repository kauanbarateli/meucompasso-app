/** A conferência depois de publicar e de voltar: a versão certa no ar e o banco respondendo. */

const pedir = (url: string, cabecalhos: Record<string, string>, segredo?: string) =>
  fetch(url, {
    headers: segredo ? { ...cabecalhos, authorization: `Bearer ${segredo}` } : cabecalhos,
    // Um pedido só ao banco, com tempo de sobra para ele acordar.
    signal: AbortSignal.timeout(30_000),
  });

export async function conferirSaude(
  origem: string,
  versao: string,
  segredo: string,
  /** O que o endereço exige para deixar entrar, quando é o de uma publicação protegida. */
  cabecalhos: Record<string, string> = {},
  /** Dada, o banco tem de ser respondido por esta instalação, e não por outra da mesma versão. */
  implantacao?: string,
) {
  const dePe = await pedir(`${origem}/api/saude`, cabecalhos);
  const corpo = (await dePe.json().catch(() => ({}))) as { versao?: string };
  if (dePe.status !== 200) throw new Error(`O serviço respondeu ${dePe.status}.`);
  if (corpo.versao !== versao) throw new Error("No endereço do ambiente está outra versão.");

  const banco = await pedir(`${origem}/api/saude/banco`, cabecalhos, segredo);
  if (banco.status !== 200) throw new Error(`A conferência do banco respondeu ${banco.status}.`);
  if (implantacao === undefined) return;
  const quem = (await banco.json().catch(() => ({}))) as { implantacao?: string };
  if (quem.implantacao !== implantacao) {
    throw new Error("No endereço do ambiente responde outra implantação.");
  }
}

/** Se algo responde no endereço. Sem poder afirmar que não, responde que sim. */
export async function alguemResponde(origem: string): Promise<boolean> {
  try {
    const { status } = await pedir(`${origem}/api/saude`, {});
    // Sem nada no domínio: 404 na Vercel, 503 no roteador local.
    return status !== 404 && status !== 503;
  } catch (erro) {
    return (erro as { cause?: { code?: string } }).cause?.code !== "ECONNREFUSED";
  }
}
