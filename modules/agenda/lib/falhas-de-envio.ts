import { FalhaDeDados } from "@app/cliente/dados";

// O serviço devolve essas recusas antes de gravar. Uma falha sem essa garantia conserva o pedido.
const RECUSAS_DEFINITIVAS = new Set([
  "invalido",
  "sem_sessao",
  "sem_permissao",
  "aceite_pendente",
  "nao_encontrado",
  "operacao_anterior_desconhecida",
  "app_desatualizado",
]);

export function envioIncerto(erro: unknown) {
  return !(erro instanceof FalhaDeDados && RECUSAS_DEFINITIVAS.has(erro.codigo));
}
