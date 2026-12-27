import type { FiltroDoGmail, MensagemDoGmail, TransporteDoGmail } from "./gmail.ts";

/** Só dados sintéticos; cada credencial tem uma caixa isolada e pode falhar separadamente. */
export function criarGmailSimulado() {
  const caixas = new Map<string, readonly MensagemDoGmail[]>();
  const falhas = new Set<string>();
  function caixa(acesso: string, sinal: AbortSignal) {
    sinal.throwIfAborted();
    const mensagens = caixas.get(acesso);
    if (!mensagens || falhas.has(acesso)) throw new Error("Conta indisponível.");
    return mensagens;
  }
  const transporte: TransporteDoGmail = {
    async procurar(acesso, filtro: FiltroDoGmail, sinal) {
      const normalizar = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      const termo = normalizar(filtro.texto);
      const remetente = normalizar(filtro.remetente);
      return caixa(acesso, sinal)
        .filter(
          (m) =>
            (!termo || normalizar(`${m.assunto} ${m.texto || m.html || ""}`).includes(termo)) &&
            (!remetente || normalizar(m.remetente).includes(remetente)) &&
            (!filtro.depois || m.data.slice(0, 10) >= filtro.depois) &&
            (!filtro.antes || m.data.slice(0, 10) <= filtro.antes) &&
            (!filtro.comAnexo || m.anexos.length > 0),
        )
        .map(({ texto: _texto, html: _html, resposta: _resposta, ...resumo }) =>
          structuredClone(resumo),
        );
    },
    async abrir(acesso, id, sinal) {
      const mensagem = caixa(acesso, sinal).find((m) => m.id === id);
      return mensagem ? structuredClone(mensagem) : null;
    },
  };
  return {
    transporte,
    registrar: (acesso: string, mensagens: readonly MensagemDoGmail[]) =>
      caixas.set(acesso, structuredClone(mensagens)),
    falhar: (acesso: string, falha = true) => (falha ? falhas.add(acesso) : falhas.delete(acesso)),
  };
}
