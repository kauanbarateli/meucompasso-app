import type { Id } from "@app/base/identificadores";
import type { Contexto, Ler } from "@app/servidor/modulo";
import type { Segredos } from "@app/servidor/segredos";
import { aceitaResultado, passar } from "../dominio.ts";
import { gravarConexao, lerConexao, permissoesDe } from "./linhas.ts";
import { lerCredencial } from "./provedor.ts";

export interface AlvoDoConteudo {
  conexao: Id;
  permissao: string;
}

/**
 * A situação, a permissão e a geração são da mesma leitura, sem trava no preparar. Pede só o
 * banco e o titular, que é o que o veto de publicação tem.
 */
export async function geracaoAtiva(
  { banco, titular }: Pick<Contexto, "banco" | "titular">,
  { conexao, permissao }: AlvoDoConteudo,
) {
  const linha = await banco
    .selectFrom("connections as c")
    .innerJoin("connection_permissions as p", (juntar) =>
      juntar.onRef("p.connection_id", "=", "c.id").onRef("p.owner_id", "=", "c.owner_id"),
    )
    .select("c.generation")
    .where("c.owner_id", "=", titular)
    .where("c.id", "=", conexao)
    .where("c.status", "=", "active")
    .where("p.permission", "=", permissao)
    .where("p.disabled_at", "is", null)
    .where("p.granted", "=", true)
    .executeTakeFirst();
  return (linha?.generation as number | undefined) ?? null;
}

/** A porta pública pede o contexto inteiro: quem a chama declara o tipo a partir dela. */
export const geracaoDoConteudo = (contexto: Contexto, alvo: AlvoDoConteudo) =>
  geracaoAtiva(contexto, alvo);

/** O acesso passa só pela chamada que fala com o serviço. A porta devolve apenas se a chamou. */
export async function comAcessoDoConector(
  segredos: Segredos,
  ler: Ler,
  alvo: AlvoDoConteudo,
  chamar: (acesso: string, geracao: number) => Promise<void>,
  /** Lança quando a operação desligou o serviço (ADR 0076). A credencial nem é usada. */
  exigirConector?: (servico: string) => Promise<void>,
): Promise<boolean> {
  const reservado = await ler(async (contexto) => {
    const geracao = await geracaoDoConteudo(contexto, alvo);
    if (geracao === null) return null;
    const servico = (await lerConexao(contexto, alvo.conexao))?.servico;
    if (!servico) return null;
    const credencial = await lerCredencial(segredos, contexto, alvo.conexao);
    const conferida = await geracaoDoConteudo(contexto, alvo);
    return credencial && conferida === geracao
      ? { acesso: credencial.acesso, geracao, servico }
      : null;
  });
  if (!reservado) return false;
  await exigirConector?.(reservado.servico);
  try {
    await chamar(reservado.acesso, reservado.geracao);
  } catch {
    throw new Error("O conector não concluiu a chamada.");
  }
  return true;
}

/** O conector só aplica a cópia se a mesma geração ainda valer na transação de gravação. */
export async function publicarConteudo(
  contexto: Contexto,
  { conexao, permissao, geracao }: AlvoDoConteudo & { geracao: number },
  gravar: (contexto: Contexto) => Promise<void>,
) {
  const atual = await lerConexao(contexto, conexao, "escrita");
  if (!atual || !aceitaResultado(atual, geracao)) return false;
  if (!(await permissoesDe(contexto, conexao)).includes(permissao)) return false;
  const atualizada = passar(atual, { tipo: "atualizada" }, contexto.agora);
  if (!atualizada) return false;
  await gravar(contexto);
  await gravarConexao(contexto, conexao, atualizada, "trabalho", { content_deleted_at: null });
  return true;
}
