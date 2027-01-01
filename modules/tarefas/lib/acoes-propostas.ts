/** O que se propõe nas Tarefas: criar uma, pelo mesmo comando da tela (ADR 0127). */
import type { AcaoProponivel } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { LIMITES } from "../contrato.ts";

const texto = (maximo: number) =>
  z
    .string()
    .max(maximo)
    .refine((valor) => !valor.includes("\u0000"));
const entrada = z.strictObject({
  titulo: texto(LIMITES.titulo).refine((valor) => valor.trim().length > 0),
  descricao: texto(LIMITES.descricao).optional(),
  prazo: z.iso.date().optional(),
});

export const criarTarefaProposta: AcaoProponivel = {
  nome: "tarefas.criar",
  risco: "reversivel",
  capacidadeDeAgente: "tarefas.propor",
  descricao: "Criar uma tarefa pessoal, com título e, se houver, descrição e prazo.",
  entrada,
  async conferir(contexto, recebida) {
    const { titulo, descricao, prazo } = entrada.parse(recebida);
    const nome = titulo.trim();
    const { rows } = await sql`
      SELECT 1 FROM tasks WHERE owner_id = ${contexto.titular} AND deleted_at IS NULL
        AND status IN ('open', 'in_progress', 'paused') AND lower(title) = lower(${nome})
        AND due_on IS NOT DISTINCT FROM ${prazo ?? null}::date
      LIMIT 1`.execute(contexto.banco);
    if (rows.length)
      return {
        recusa: {
          code: "tarefa_repetida",
          message: "Já há uma tarefa aberta com esse título e esse prazo.",
        },
      };
    return {
      chave: `tarefas.criar:${nome.toLocaleLowerCase("pt-BR")}|${prazo ?? ""}`,
      resumo: {
        titulo: nome,
        destino: "Tarefas",
        consequencia: "Cria uma tarefa sua. Dá para desfazer enquanto ela estiver como nasceu.",
        campos: [
          ...(descricao ? [{ rotulo: "Descrição", texto: descricao }] : []),
          prazo ? { rotulo: "Prazo", dia: prazo } : { rotulo: "Prazo", texto: "Sem prazo" },
        ],
      },
    };
  },
  async comando(_contexto, id, recebida) {
    const { titulo, descricao, prazo } = entrada.parse(recebida);
    return {
      comando: "criarTarefa",
      entityId: id,
      changes: {
        title: { next: titulo.trim() },
        description: { next: descricao ?? "" },
        due_on: { next: prazo ?? null },
      },
    };
  },
  desfazer: (id) => ({ comando: "excluirTarefa", entityId: id, observedVersion: 1 }),
};
