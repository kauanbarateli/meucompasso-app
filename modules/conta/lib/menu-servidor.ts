/**
 * A preferência de menu da conta, numa linha própria: trocar o tema e trocar o menu não disputam
 * a mesma versão (ADR 0142).
 */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Canal, Comando, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { type PreferenciaDoMenuNaTela, preferenciaDoMenuDoServico } from "../contrato.ts";
import { PREFERENCIA_INICIAL_DO_MENU } from "../dominio.ts";

type Linha = Pick<
  PreferenciaDoMenuNaTela,
  "format" | "menu_shortcuts" | "collapsed_groups" | "summaries" | "version"
> & { changed_at: Date; changed_channel: Canal };

/** O que a consulta do menu precisa da linha. */
export type EscolhaGuardada = Pick<
  PreferenciaDoMenuNaTela,
  "format" | "menu_shortcuts" | "collapsed_groups" | "summaries" | "version"
>;

/**
 * A escolha que `minhaConta` já trouxe nesta transação, `undefined` quando não há linha. Na
 * primeira pintura as duas vão juntas, e o menu não custa outra ida ao banco.
 */
export const menuJaLido = new WeakMap<object, EscolhaGuardada | undefined>();

async function lerLinha({ banco, titular }: Pick<Contexto, "banco" | "titular">) {
  const { rows } = await sql<Linha>`SELECT format, menu_shortcuts, collapsed_groups, summaries,
    version, changed_at, changed_channel FROM menu_preferences WHERE owner_id = ${titular}`.execute(
    banco,
  );
  return rows[0];
}

/** Sem linha, vale o padrão na versão 1: é a partir dela que a primeira escolha grava. */
export async function lerPreferenciaDoMenu(contexto: Pick<Contexto, "banco" | "titular">) {
  const linha: EscolhaGuardada | undefined = menuJaLido.has(contexto)
    ? menuJaLido.get(contexto)
    : await lerLinha(contexto);
  return { id: contexto.titular, linha };
}

export function montarPreferenciaDoMenu({
  id,
  linha,
}: Awaited<ReturnType<typeof lerPreferenciaDoMenu>>) {
  const atual = linha ?? { ...PREFERENCIA_INICIAL_DO_MENU, version: 1 };
  return {
    id,
    version: atual.version,
    format: atual.format,
    menu_shortcuts: atual.menu_shortcuts,
    collapsed_groups: atual.collapsed_groups,
    summaries: atual.summaries,
  };
}

const entidade: Entidade = {
  tipo: "preferencia_do_menu",
  async ler(contexto, id: Id) {
    if (id !== contexto.titular) return null;
    const linha = await lerLinha(contexto);
    const atual = linha ?? { ...PREFERENCIA_INICIAL_DO_MENU, version: 1 };
    return {
      versao: atual.version,
      campos: {
        format: atual.format,
        menu_shortcuts: atual.menu_shortcuts,
        collapsed_groups: atual.collapsed_groups,
        summaries: atual.summaries,
      },
      alteradoEm: linha ? instante(linha.changed_at.toISOString()) : contexto.agora,
      canal: linha?.changed_channel ?? "web",
    };
  },
  async inserir() {
    throw new Error("O menu é alterado pelos Ajustes.");
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    if (id !== contexto.titular) throw new Error("Conta diferente.");
    const anterior = (await lerLinha(contexto)) ?? PREFERENCIA_INICIAL_DO_MENU;
    const escolha = preferenciaDoMenuDoServico.parse({
      format: anterior.format,
      menu_shortcuts: anterior.menu_shortcuts,
      collapsed_groups: anterior.collapsed_groups,
      summaries: anterior.summaries,
      ...campos,
    });
    await sql`INSERT INTO menu_preferences (owner_id, format, menu_shortcuts, collapsed_groups,
        summaries, version, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${escolha.format}, ${escolha.menu_shortcuts},
        ${escolha.collapsed_groups}, ${escolha.summaries}, ${versao}, ${agora}, ${canal})
      ON CONFLICT (owner_id) DO UPDATE SET format = EXCLUDED.format,
        menu_shortcuts = EXCLUDED.menu_shortcuts, collapsed_groups = EXCLUDED.collapsed_groups,
        summaries = EXCLUDED.summaries, version = EXCLUDED.version,
        changed_at = EXCLUDED.changed_at, changed_channel = EXCLUDED.changed_channel`.execute(
      contexto.banco,
    );
  },
  async remover() {
    throw new Error("O menu sai com a conta.");
  },
};

export const mudarPreferenciaDoMenu: Comando = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  operacao: "editar",
  campos: preferenciaDoMenuDoServico.partial(),
  entidade,
};
