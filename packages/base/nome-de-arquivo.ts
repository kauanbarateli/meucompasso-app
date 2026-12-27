/** O nome fica no banco; não deve alterar caminhos nem a direção do texto exibido. */
export function limparNomeDeArquivo(nome: string): string {
  const limpo = nome
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}/\\]/gu, (caractere) => (caractere === "\u200d" ? caractere : ""))
    .trim();
  // O braille em branco não é "ignorável" para o Unicode, mas também não desenha nada.
  return limpo.replace(/[\p{Default_Ignorable_Code_Point}\u2800]/gu, "").trim() ? limpo : "";
}
