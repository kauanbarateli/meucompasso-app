import { instante } from "@app/base/tempo";
import type { ComandoComImpedimento, Consulta, Contexto, Entidade } from "@app/servidor/modulo";
import { z } from "zod";

/** O vínculo sobrevive à desconexão: a anotação particular também. */
async function ler({ banco, titular }: Contexto, id: string) {
  const vinculo = await banco
    .selectFrom("clickup_task_links")
    .select("id")
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .executeTakeFirst();
  if (!vinculo) return null;
  const anotacao = await banco
    .selectFrom("clickup_private_notes")
    .select(["version", "text", "changed_at", "changed_channel"])
    .where("owner_id", "=", titular)
    .where("task_id", "=", id)
    .executeTakeFirst();
  return {
    id,
    version: (anotacao?.version as number | undefined) ?? 1,
    text: (anotacao?.text as string | undefined) ?? "",
    anotacao,
  };
}

const entidade: Entidade = {
  tipo: "anotacaoClickUp",
  async ler(contexto, id) {
    const atual = await ler(contexto, id);
    return atual
      ? {
          versao: atual.version,
          campos: { text: atual.text },
          alteradoEm: atual.anotacao
            ? instante(new Date(atual.anotacao.changed_at).toISOString())
            : contexto.agora,
          canal: atual.anotacao?.changed_channel ?? "trabalho",
        }
      : null;
  },
  async atualizar({ banco, titular }, id, { versao, campos, agora, canal }) {
    await banco
      .insertInto("clickup_private_notes")
      .values({
        owner_id: titular,
        task_id: id,
        version: versao,
        text: campos.text,
        changed_at: agora,
        changed_channel: canal,
      })
      .onConflict((conflito) =>
        conflito.columns(["owner_id", "task_id"]).doUpdateSet({
          version: versao,
          text: campos.text,
          changed_at: agora,
          changed_channel: canal,
        }),
      )
      .execute();
  },
  async inserir() {
    throw new Error("O vínculo da tarefa já existe.");
  },
  async remover() {
    throw new Error("A anotação sai com a conta.");
  },
};

export const salvarAnotacaoClickUp: ComandoComImpedimento = {
  operacao: "editar",
  soNoAplicativo: true,
  capacidadeDoAplicativo: "clickup.anotacoes",
  entidade,
  campos: z.strictObject({ text: z.string().max(50_000) }),
  sigilosos: ["text"],
};

export const anotacaoClickUp: Consulta<{ tarefa: string }, object | null> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "clickup.anotacoes",
  entrada: z.strictObject({ tarefa: z.uuid() }),
  async carregar(contexto, { tarefa }) {
    const resultado = await ler(contexto, tarefa);
    return resultado
      ? { id: resultado.id, version: resultado.version, text: resultado.text, fuso: contexto.fuso }
      : null;
  },
  montar: (resultado) => resultado,
};
