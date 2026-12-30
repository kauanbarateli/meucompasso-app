/** Limpeza oportunista: a chave nunca fica no armazenamento do navegador. */
import {
  avancarGeracaoDeRascunhos,
  capturarGeracaoDeRascunhos,
  criarDepositoDeRascunhos,
  limparRascunhosDoNavegador,
  type TravaDeRascunhos,
} from "@app/cliente/rascunho";

function ambiente() {
  if (!globalThis.crypto?.subtle || !navigator.locks) return null;
  const trava: TravaDeRascunhos = {
    request: (nome, trabalho) =>
      navigator.locks.request(nome, { signal: AbortSignal.timeout(1000) }, trabalho),
  };
  return { armazenamento: localStorage, trava, cifra: crypto };
}

/** Reserva antes da rede para não apagar o conteúdo assumido por outra entrada. */
export async function limparNaEntrada(conta: string, novaEntrada: boolean): Promise<void> {
  try {
    const fontes = ambiente();
    if (!fontes) return;
    const geracao = novaEntrada
      ? await avancarGeracaoDeRascunhos(fontes)
      : await capturarGeracaoDeRascunhos(fontes);
    if (!geracao) return;
    if (novaEntrada) {
      // A geração mudou: outras abas precisam renovar a chave antes de escrever.
      try {
        const canal = new BroadcastChannel("rascunhos-chave");
        canal.postMessage("entrada-confirmada");
        canal.close();
      } catch {
        /* A próxima retomada também confere a geração. */
      }
    }
    const resposta = await fetch("/api/v1/rascunhos/chave", {
      method: "POST",
      headers: { "x-app-account": conta },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    // Sem resposta ou com aceite pendente, ainda não sabemos se o texto é recuperável.
    if (!resposta.ok) return;
    const corpo: unknown = await resposta.json();
    if (!corpo || typeof corpo !== "object" || !("data" in corpo)) return;
    const dados = corpo.data;
    if (!dados || typeof dados !== "object" || !("autorizado" in dados)) return;
    if (dados.autorizado === false) {
      await limparRascunhosDoNavegador({ ...fontes, geracaoEsperada: geracao });
      return;
    }
    if (dados.autorizado !== true || !("chave" in dados) || typeof dados.chave !== "string") return;
    const bytes = Uint8Array.from(atob(dados.chave), (caractere) => caractere.charCodeAt(0));
    if (bytes.length !== 32) return;
    let chave: CryptoKey;
    try {
      chave = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
    } finally {
      bytes.fill(0);
    }
    const deposito = criarDepositoDeRascunhos({
      ...fontes,
      chave,
      autorizado: true,
      geracaoEsperada: geracao,
      agora: Date.now,
    });
    await deposito.limparIlegivel();
  } catch {
    // Uma falha de leitura não autoriza apagar um texto nem impede a entrada.
  }
}

/** Guarda só a geração, nunca a identidade da conta, antes de pedir a saída. */
export async function prepararLimpezaDaSaida(): Promise<
  { fontes: NonNullable<ReturnType<typeof ambiente>>; geracao: string | null } | undefined
> {
  try {
    const fontes = ambiente();
    if (!fontes) return;
    return { fontes, geracao: await capturarGeracaoDeRascunhos(fontes) };
  } catch {
    return;
  }
}

export async function limparNaSaida(preparo: Awaited<ReturnType<typeof prepararLimpezaDaSaida>>) {
  if (!preparo) return;
  try {
    await limparRascunhosDoNavegador({ ...preparo.fontes, geracaoEsperada: preparo.geracao });
  } catch {
    // O serviço já revogou a chave; uma falha local não deve impedir a saída confirmada.
  }
}
