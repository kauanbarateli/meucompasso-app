/**
 * Quem pode criar conta quando o serviço é de uma pessoa só (`CADASTRO_SO_PARA`).
 *
 * - **Ameaça:** publicado e aberto, qualquer um que ache o endereço cria conta.
 * - **Motivo de ser um resumo:** o e-mail puro não vai para variável, registro nem repositório.
 *   A chave é o `RECIBO_CHAVE` do ambiente, com rótulo próprio.
 * - **Limite:** quem tem as variáveis do ambiente testa um endereço de cada vez contra o resumo.
 *   Só impede conta nova: quem já tem conta continua entrando.
 *
 * Sem dependência do serviço: quem publica calcula o mesmo resumo.
 */
import { createHmac } from "node:crypto";

type Ambiente = Readonly<Record<string, string | undefined>>;

export const resumoDoCadastro = (email: string, chave: string): string =>
  createHmac("sha256", chave)
    .update(`cadastro-so-para:${email.trim().toLowerCase()}`)
    .digest("hex");

/** Sem a variável, todos. Com ela e sem a chave, ninguém. */
export function emailPodeCriarConta(email: string, ambiente: Ambiente = process.env): boolean {
  const so = ambiente.CADASTRO_SO_PARA;
  if (!so) return true;
  const chave = ambiente.RECIBO_CHAVE;
  return Boolean(chave) && resumoDoCadastro(email, chave as string) === so;
}
