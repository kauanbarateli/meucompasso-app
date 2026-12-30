/** Os avisos são lidos pela internet: sem ela, a tela diz isso em vez de falar em falha. */
import { FalhaDeDados } from "@app/cliente/dados";

export const SEM_INTERNET = "Os avisos precisam de internet.";
export const semInternet = (erro: unknown) =>
  erro instanceof FalhaDeDados && erro.codigo === "sem_resposta";
