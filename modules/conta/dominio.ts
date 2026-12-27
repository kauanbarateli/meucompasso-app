/** A conta: quem é, em que região o relógio vale e o que se aceita como senha. */
import type { Id } from "@app/base/identificadores";
import { ehPadrao } from "@app/base/padroes-de-senha";
import type { Fuso } from "@app/base/tempo";

export interface Conta {
  titular: Id;
  fuso: Fuso;
}

/** O que a própria pessoa vê de si: a resposta de `minhaConta`. */
export interface MinhaConta {
  nome: string;
  email: string;
  fuso: Fuso;
}

/** O máximo é o da biblioteca de login, e ela o conta como o JavaScript. */
export const SENHA = { minimo: 8, maximo: 128 } as const;

const caracteres = new Intl.Segmenter("pt-BR", { granularity: "grapheme" });

/**
 * O motivo para recusar a senha, ou nulo. Tudo se mede e se compara na forma NFKC, que é a que a
 * biblioteca de login guarda: acento junto ou solto e largura inteira dão a mesma senha. O mínimo
 * conta caracteres como a pessoa os vê: uma bandeira ou uma família de emojis vale um. A
 * comparação ignora maiúsculas: `recusadas` recebe a senha em minúsculas.
 *
 * Fraca é a que está em `recusadas`, a só de espaços e a que é só repetição ou sequência.
 */
export function recusaDaSenha(
  senha: string,
  email: string,
  recusadas: Pick<ReadonlySet<string>, "has">,
): string | null {
  const forma = senha.normalize("NFKC");
  if ([...caracteres.segment(forma)].length < SENHA.minimo) {
    return `A senha precisa ter ${SENHA.minimo} caracteres ou mais.`;
  }
  if (forma.length > SENHA.maximo) return `A senha pode ter até ${SENHA.maximo} caracteres.`;
  const comparada = forma.toLowerCase();
  const endereco = email.trim().normalize("NFKC").toLowerCase();
  if (comparada === endereco || comparada === endereco.split("@")[0]) {
    return "Não use o seu e-mail como senha.";
  }
  const vistos = Array.from(caracteres.segment(comparada), (parte) => parte.segment);
  if (!forma.trim() || ehPadrao(vistos) || recusadas.has(comparada)) {
    return "Essa senha é fácil de adivinhar ou já vazou. Escolha outra.";
  }
  return null;
}

/** Os três atalhos do perfil têm nomes fixos, mas a ordem é escolhida pela pessoa. */
export const tiposDeAtalho = ["portfolio", "linkedin", "instagram"] as const;
export type TipoDeAtalho = (typeof tiposDeAtalho)[number];

/** Primeira e última palavra, contando caracteres visíveis, inclusive emojis compostos. */
export function iniciaisDoNome(nome: string): string {
  const palavras = nome.trim().split(/\s+/u).filter(Boolean);
  const inicial = (palavra: string | undefined) =>
    palavra ? (caracteres.segment(palavra)[Symbol.iterator]().next().value?.segment ?? "") : "";
  return `${inicial(palavras[0])}${palavras.length > 1 ? inicial(palavras.at(-1)) : ""}`.toUpperCase();
}

/** Retorna o endereço que será mostrado e guardado, ou nulo quando ele não é seguro. */
export function enderecoDoAtalho(entrada: string, tipo: TipoDeAtalho): string | null {
  const texto = entrada.trim();
  if (!texto || texto.length > 2048 || !texto.isWellFormed() || /[\s\\\p{Cc}]/u.test(texto))
    return null;
  const temEsquema = /^[a-z][a-z\d+.-]*:/iu.test(texto);
  const candidato = temEsquema ? texto : `https://${texto}`;
  try {
    const url = new URL(candidato);
    const autoridade = candidato.slice(candidato.indexOf("//") + 2).split(/[/?#]/u, 1)[0] ?? "";
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      autoridade.includes("@") ||
      url.username ||
      url.password
    )
      return null;
    const dominio =
      tipo === "linkedin" ? "linkedin.com" : tipo === "instagram" ? "instagram.com" : null;
    if (dominio && url.hostname !== dominio && !url.hostname.endsWith(`.${dominio}`)) return null;
    return url.href.length <= 2048 ? url.href : null;
  } catch {
    return null;
  }
}
