/** A escolha de atalhos da conta (UX-01): uma linha por titular, como a aparência. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Canal, Comando, Consulta, Contexto, Entidade } from "@app/servidor/modulo";
import { mudancaDosAtalhos, type RespostaDosAtalhos, semEntrada } from "../contrato.ts";
import { tabelas } from "./tabelas.ts";

const DE_FABRICA: RespostaDosAtalhos = { combos: "{}", version: 1 };

export const lerAtalhos = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("shortcut_choices")
    .select(["combos", "version", "changed_at", "changed_channel"])
    .where("owner_id", "=", contexto.titular)
    .executeTakeFirst();

export const atalhos: Consulta<Record<string, never>, RespostaDosAtalhos> = {
  soNoAplicativo: true,
  entrada: semEntrada,
  async carregar(contexto) {
    const linha = await lerAtalhos(contexto);
    return linha ? { combos: linha.combos, version: linha.version } : DE_FABRICA;
  },
  montar: (resposta) => resposta,
};

const entidade: Entidade = {
  tipo: "atalhos_do_teclado",
  async ler(contexto, id: Id) {
    if (id !== contexto.titular) return null;
    const linha = await lerAtalhos(contexto);
    return {
      versao: linha?.version ?? DE_FABRICA.version,
      campos: { combos: linha?.combos ?? DE_FABRICA.combos },
      alteradoEm: linha ? instante(new Date(linha.changed_at).toISOString()) : contexto.agora,
      canal: (linha?.changed_channel as Canal | undefined) ?? "web",
    };
  },
  async inserir() {
    throw new Error("Os atalhos são alterados pelos Ajustes.");
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    if (id !== contexto.titular) throw new Error("Conta diferente.");
    const { combos } = mudancaDosAtalhos.parse(campos);
    const linha = { combos, version: versao, changed_at: agora, changed_channel: canal };
    await tabelas(contexto)
      .insertInto("shortcut_choices")
      .values({ owner_id: contexto.titular, ...linha })
      .onConflict((conflito) => conflito.column("owner_id").doUpdateSet(linha))
      .execute();
  },
  async remover() {
    throw new Error("Os atalhos saem com a conta.");
  },
};

export const salvarAtalhos: Comando = {
  soNoAplicativo: true,
  operacao: "editar",
  campos: mudancaDosAtalhos.partial(),
  entidade,
};
