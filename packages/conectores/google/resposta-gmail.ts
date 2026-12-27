import type { MetadadosDeRespostaGmail } from "./gmail.ts";

/** Só prepara os campos; a pessoa ainda confere e pode editá-los antes de confirmar. */
export function prepararResposta(
  mensagem: MetadadosDeRespostaGmail,
  conta: string,
  todos: boolean,
) {
  const vistos = new Set([conta.trim().toLowerCase()]);
  const unicos = (lista: readonly string[]) =>
    lista.filter((endereco) => {
      const chave = endereco.trim().toLowerCase();
      if (!chave || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    });
  const para = unicos(mensagem.replyTo.length ? mensagem.replyTo : [mensagem.from]);
  const cc = todos ? unicos([...mensagem.to, ...mensagem.cc]) : [];
  return {
    para,
    cc,
    conversa: mensagem.conversa,
    referencia: mensagem.messageId,
    referencias: [...mensagem.referencias],
  };
}
