/** O que a tela diz quando não dá para mostrar. Sem internet, nenhum valor guardado aparece. */
import { FalhaDeDados } from "@app/cliente/dados";

export const semInternet = (erro: unknown) =>
  erro instanceof FalhaDeDados && erro.codigo === "sem_resposta";

export function motivoDaFalha(erro: unknown): string {
  if (semInternet(erro)) return "Finanças precisa de internet.";
  if (erro instanceof FalhaDeDados && erro.codigo === "nao_encontrado") {
    return "Esta conta a pagar não está mais disponível.";
  }
  if (erro instanceof FalhaDeDados && erro.codigo === "sem_permissao") {
    return "Você não tem permissão para ver as contas a pagar.";
  }
  return "Não foi possível carregar as contas a pagar.";
}

export function validar<Saida>(formato: {
  safeParse(valor: unknown): { success: boolean; data?: Saida };
}) {
  return (valor: unknown): Saida => {
    const lido = formato.safeParse(valor);
    if (!lido.success) {
      throw new FalhaDeDados("formato_invalido", "Não foi possível ler as contas a pagar.");
    }
    return lido.data as Saida;
  };
}
