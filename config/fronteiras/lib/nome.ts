import { ler, lerJson } from "./arquivos.ts";

const semAcento = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "");
const palavrasDe = (nome: string) =>
  semAcento(nome)
    // O próprio nome cadastrado pode juntar palavras com uma maiúscula.
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
const SEPARADOR = "[\\s\\-_.]*";

/** Em qualquer grafia: "nomeDeTeste", "nome-de-teste" e "NOME_DE_TESTE". */
function nomeCompleto(nome: string): RegExp {
  return new RegExp(palavrasDe(nome).join(SEPARADOR), "i");
}

/**
 * O nome curto pode ser palavra comum. Só a inicial maiúscula é a marca; o
 * resto aceita qualquer caixa.
 */
function nomeCurto(nome: string): RegExp {
  const junto = palavrasDe(nome).join(SEPARADOR);
  return new RegExp(`${junto.slice(0, 1).toUpperCase()}(?i:${junto.slice(1)})`);
}

export function conferirNome(raiz: string, arquivos: string[]) {
  const produto = lerJson<{ name?: string; short_name?: string } | null>(
    raiz,
    "produto.json",
    null,
  );
  const padroes = [
    ...(produto?.name?.trim() ? [nomeCompleto(produto.name)] : []),
    ...(produto?.short_name?.trim() ? [nomeCurto(produto.short_name)] : []),
  ];

  return arquivos
    .filter((arquivo) => arquivo !== "produto.json")
    .flatMap((arquivo) => {
      for (const texto of [semAcento(arquivo), semAcento(ler(raiz, arquivo))]) {
        for (const padrao of padroes) {
          const achado = padrao.exec(texto)?.[0];
          if (achado) return [{ regra: "nome-do-produto", arquivo, alvo: achado }];
        }
      }
      return [];
    });
}
