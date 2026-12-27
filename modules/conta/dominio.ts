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
  aparencia: {
    theme: "sistema" | "claro" | "grafite";
    transparency: boolean;
    reduce_motion: boolean;
    version: number;
  };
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

/** Escolhas da conta, independentes das restrições do aparelho. */
export interface Aparencia {
  tema: "sistema" | "claro" | "grafite";
  transparencia: boolean;
  reduzirMovimento: boolean;
}

export const APARENCIA_INICIAL: Readonly<Aparencia> = {
  tema: "sistema",
  transparencia: true,
  reduzirMovimento: false,
};

/** Uma restrição do sistema sempre prevalece sobre a escolha da conta. */
export function movimentoReduzido(escolha: Aparencia, sistemaReduz: boolean): boolean {
  return escolha.reduzirMovimento || sistemaReduz;
}
