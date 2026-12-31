/**
 * Senhas que são só um padrão: um caractere ou um bloco curto repetido até o fim, ou uma
 * sequência de números, letras ou teclas vizinhas, para a frente ou para trás. Só quando a senha
 * inteira é isso: um padrão no meio de uma frase não conta.
 */

/** Até este tamanho um bloco é curto: "123456" repetido é padrão, duas palavras iguais não são. */
const BLOCO_CURTO = 6;

/** Cada fileira dá a volta: depois do 9 vem o 0, como no teclado. */
const FILEIRAS = [
  "0123456789",
  "abcdefghijklmnopqrstuvwxyz",
  "qwertyuiop",
  "asdfghjklç",
  "zxcvbnm",
];

const aoContrario = (texto: string) => [...texto].reverse().join("");

function repeteBloco(vistos: readonly string[]): boolean {
  for (let bloco = 1; bloco <= BLOCO_CURTO && bloco * 2 <= vistos.length; bloco++) {
    if (vistos.every((caractere, i) => caractere === vistos[i % bloco])) return true;
  }
  return false;
}

function segueFileira(senha: string): boolean {
  return FILEIRAS.some((fileira) => {
    const voltas = fileira.repeat(Math.ceil(senha.length / fileira.length) + 1);
    return voltas.includes(senha) || aoContrario(voltas).includes(senha);
  });
}

/** `vistos` são os caracteres como a pessoa os vê, em minúsculas. */
export const ehPadrao = (vistos: readonly string[]): boolean =>
  repeteBloco(vistos) || segueFileira(vistos.join(""));
