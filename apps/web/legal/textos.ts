/**
 * Os textos que a pessoa aceita, em versões. Enquanto `rascunho` for verdadeiro, a versão se
 * reescreve. Revisada, não se edita mais: texto novo é arquivo novo, com o número seguinte, e
 * um teste guarda o resumo. O nome do
 * produto entra na hora de mostrar, por `{produto}`.
 */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";
import type { Fornecedor } from "../servidor/fornecedores.ts";
import privacidade1 from "./privacidade-1.ts";
import privacidade2 from "./privacidade-2.ts";
import privacidade3 from "./privacidade-3.ts";
import termos1 from "./termos-1.ts";
import type { Documento, VersaoDeTexto } from "./versao.ts";

/** Da mais antiga para a atual. */
export const TEXTOS: Record<Documento, readonly VersaoDeTexto[]> = {
  privacidade: [privacidade1, privacidade2, privacidade3],
  termos: [termos1],
};

export const versaoAtual = (documento: Documento): VersaoDeTexto =>
  TEXTOS[documento].at(-1) as VersaoDeTexto;

const APROVACAO: Record<Documento, string> = {
  privacidade: "Aprovação da política de privacidade",
  termos: "Aprovação dos termos de uso",
};

/** O que impede publicar: o texto atual ainda em rascunho e os campos por preencher dele. */
export const pendenciasDePublicacao = (textos = TEXTOS): string[] =>
  Object.values(textos).flatMap((versoes) => {
    const atual = versoes.at(-1);
    if (!atual) return [];
    return [
      ...(atual.rascunho ? [APROVACAO[atual.documento]] : []),
      ...(atual.pendenciasDePublicacao ?? []),
    ];
  });

/** O número atual de cada texto: é o que o cadastro pede que se aceite. */
export const textosAtuais = (): Record<string, number> =>
  Object.fromEntries(
    Object.values(TEXTOS).map((versoes) => {
      const atual = versoes.at(-1) as VersaoDeTexto;
      return [atual.documento, atual.numero];
    }),
  );

/**
 * O que o serviço exige de quem usa: de cada texto, a última versão que pede aceite. Uma
 * versão nova sem o pedido não trava ninguém.
 */
export const exigidos = (
  textos: Record<Documento, readonly VersaoDeTexto[]> = TEXTOS,
): Record<string, number> =>
  Object.fromEntries(
    Object.values(textos).flatMap((versoes) => {
      const ultima = versoes.findLast((versao) => versao.pedeNovoAceite);
      return ultima ? [[ultima.documento, ultima.numero]] : [];
    }),
  );

export const versaoDe = (documento: Documento, numero: string): VersaoDeTexto | undefined =>
  TEXTOS[documento].find((versao) => String(versao.numero) === numero);

/** A entrada de uma tabela com dado pessoal na lista completa, a partir do inventário. */
export const dadoDoInventario = ({
  guarda,
  para,
  prazo,
}: Extract<DeclaracaoDeTabela, { guarda: string }>) => ({ nome: guarda, paraQue: para, prazo });

export const fraseDoFornecedor = ({ id, nome, papel, pais, dados, situacao }: Fornecedor) =>
  `${id === "armazenamento" ? `${nome}. ${papel}` : `${nome}: ${papel.toLowerCase()}`}. País do processamento: ${pais}. Recebe: ${dados}${
    situacao === "previsto" ? " Previsto; ainda não está em uso." : ""
  }`;
