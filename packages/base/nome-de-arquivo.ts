/** O nome fica no banco; não deve alterar caminhos nem a direção do texto exibido. */
export function limparNomeDeArquivo(nome: string): string {
  const limpo = nome
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}/\\]/gu, (caractere) => (caractere === "\u200d" ? caractere : ""))
    .trim();
  return limpo.replace(/\u200d/g, "").trim() ? limpo : "";
}
