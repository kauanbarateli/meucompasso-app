/**
 * A frase de produto.json promete dia, projetos e dinheiro. Só vai para a tela com os módulos
 * projetos e finanças registrados: a entrada, o cadastro, a página pública e a descrição do site
 * perguntam aqui.
 */
import { lerProduto } from "@app/base/produto";

export const mostraFraseAmpla = (modulos: readonly string[]): boolean =>
  modulos.includes("projetos") && modulos.includes("financas");

/** O que o produto faz com os módulos registrados, sem prometer o que ainda não existe. */
export const descricaoDeHoje = (modulos: readonly string[]): string =>
  modulos.includes("tarefas")
    ? "As tarefas de hoje e as que ficaram para trás aparecem juntas no Painel."
    : "Organização pessoal no computador.";

export const descricaoDoSite = (modulos: readonly string[]): string =>
  mostraFraseAmpla(modulos) ? lerProduto().frase : descricaoDeHoje(modulos);
