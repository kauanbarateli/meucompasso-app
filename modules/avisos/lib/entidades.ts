/** Como o caminho de comandos lê e grava a escolha, o aviso e a preferência por tipo. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Canal, Contexto, Entidade, Impedimento } from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  type Adiamento,
  ANTECEDENCIAS,
  ANTECEDENCIAS_DE_COMPROMISSO,
  type Antecedencia,
  type AntecedenciaDeCompromisso,
  type AntecedenciaGravada,
  adiar,
  horarioDaMarca,
  jaTocou,
  marcaDoAviso,
} from "../dominio.ts";
import { avisosDoTitular, escolhasDoTitular } from "./leitura.ts";
import { acordarEm, type Meios } from "./meios.ts";
import { reconciliar } from "./reconciliar.ts";
import { tabelas } from "./tabelas.ts";

const semRemocao = async () => {
  throw new Error("Aviso não se exclui por comando.");
};

type CodigoDeRecusa =
  | "tipo_sem_aviso"
  | "item_indisponivel"
  | "sem_prazo"
  | "item_parado"
  | "horario_passado"
  | "ainda_nao_tocou"
  | "ja_existe";
const recusa = (code: CodigoDeRecusa, message: string): Impedimento => ({ code, message });

export function entidades(meios: Meios) {
  const escolha: Entidade = {
    tipo: "escolha_de_aviso",
    async ler(contexto, id) {
      const [lida] = await escolhasDoTitular(contexto, { item: id });
      if (!lida) return null;
      const { changed_channel } = await tabelas(contexto)
        .selectFrom("notice_choices")
        .select("changed_channel")
        .where("owner_id", "=", contexto.titular)
        .where("item_id", "=", id)
        .executeTakeFirstOrThrow();
      return {
        versao: lida.version,
        campos: { item_type: lida.tipo, lead: lida.antecedencia, hour: lida.hora },
        alteradoEm: lida.definidaEm,
        canal: changed_channel,
      };
    },
    async inserir(contexto, id, { versao, campos, agora, canal }) {
      const { item_type, lead, hour } = campos as {
        item_type: string;
        lead: AntecedenciaGravada | null;
        hour: string | null;
      };
      await tabelas(contexto)
        .insertInto("notice_choices")
        .values({
          owner_id: contexto.titular,
          item_id: id,
          version: versao,
          item_type,
          lead,
          hour,
          chosen_at: agora,
          changed_channel: canal,
        })
        .execute();
      await reconciliar(contexto, meios, item_type, id, canal);
    },
    async atualizar(contexto, id, { versao, campos, agora, canal }) {
      const { lead, hour } = campos as {
        lead?: AntecedenciaGravada | null;
        hour?: string | null;
      };
      const { item_type } = await tabelas(contexto)
        .updateTable("notice_choices")
        .set({
          ...(lead !== undefined && { lead }),
          ...(hour !== undefined && { hour }),
          version: versao,
          chosen_at: agora,
          changed_channel: canal,
        })
        .where("owner_id", "=", contexto.titular)
        .where("item_id", "=", id)
        .returning("item_type")
        .executeTakeFirstOrThrow();
      await reconciliar(contexto, meios, item_type, id, canal);
    },
    remover: semRemocao,
  };

  /** Não se marca aviso para o que não dá para avisar, e a pessoa fica sabendo o motivo. */
  async function impedimentoDaEscolha(
    contexto: Contexto,
    id: Id,
    campos: Record<string, unknown>,
  ): Promise<Impedimento | null> {
    const [antes] = await escolhasDoTitular(contexto, { item: id });
    const tipo = (campos.item_type as string | undefined) ?? antes?.tipo ?? "";
    const fonte = meios.fontes.get(tipo);
    const antecedencia =
      campos.lead === undefined ? antes?.antecedencia : (campos.lead as AntecedenciaGravada | null);
    if (tipo === meios.compromissos?.tipo) {
      // Só o evento próprio tem antecedência sua; o convite segue a geral.
      if (!(await meios.compromissos.eventoProprio(contexto, id))) {
        return recusa("item_indisponivel", "Este item não está mais disponível.");
      }
      const aceita =
        !antecedencia ||
        antecedencia === "padrao" ||
        (ANTECEDENCIAS_DE_COMPROMISSO as readonly string[]).includes(antecedencia);
      return aceita ? null : recusa("tipo_sem_aviso", "Este tipo de item não tem aviso.");
    }
    if (antecedencia && !(ANTECEDENCIAS as readonly string[]).includes(antecedencia)) {
      return recusa("tipo_sem_aviso", "Este tipo de item não tem aviso.");
    }
    // Quem leva a hora do aviso no próprio item não recebe pedido à parte.
    if (!fonte || fonte.escolha) {
      return recusa("tipo_sem_aviso", "Este tipo de item não tem aviso.");
    }
    // Tirar o aviso vale mesmo para o item que já saiu.
    if (!antecedencia) return null;
    const item = await fonte.ler(contexto, id);
    if (!item) return recusa("item_indisponivel", "Este item não está mais disponível.");
    if (!item.prazo) return recusa("sem_prazo", "Defina um prazo para marcar o aviso.");
    if (!item.ativo) return recusa("item_parado", "Este item não está em andamento.");
    const hora = campos.hour === undefined ? (antes?.hora ?? null) : (campos.hour as string | null);
    const marca = marcaDoAviso(item, {
      antecedencia: antecedencia as Antecedencia,
      hora,
      definidaEm: contexto.agora,
    });
    if (marca && horarioDaMarca(marca, contexto.fuso) < contexto.agora) {
      return recusa("horario_passado", "Esse horário já passou. Escolha outro.");
    }
    return null;
  }

  const aviso: Entidade = {
    tipo: "aviso",
    async ler(contexto, id) {
      const [lido] = await avisosDoTitular(contexto, { id });
      if (!lido || lido.cancelado) return null;
      const { changed_channel } = await tabelas(contexto)
        .selectFrom("notices")
        .select("changed_channel")
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      return {
        versao: lido.version,
        // O adiamento é um pedido, e não um valor guardado: o campo está sempre vazio.
        campos: { seen: lido.vistoEm !== null, snooze: null },
        alteradoEm: instante(lido.alteradoEm),
        canal: changed_channel,
      };
    },
    inserir: semRemocao,
    async atualizar(contexto, id, { versao, campos, agora, canal }) {
      const { seen, snooze } = campos as { seen?: boolean; snooze?: Adiamento };
      const ate = snooze ? adiar(snooze, agora, contexto.fuso) : null;
      await tabelas(contexto)
        .updateTable("notices")
        .set({
          version: versao,
          changed_at: agora,
          changed_channel: canal,
          // Adiar muda a mesma ocorrência: ela volta a tocar, e o horário original fica.
          ...(ate && { snoozed_until: ate, rang_at: null, seen_at: null }),
          ...(seen && { seen_at: sql<Date>`coalesce(seen_at, ${agora})` }),
        })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .execute();
      if (ate) await acordarEm(contexto, meios, id, ate);
    },
    remover: semRemocao,
  };

  async function impedimentoDoAviso(contexto: Contexto, id: Id): Promise<Impedimento | null> {
    const [lido] = await avisosDoTitular(contexto, { id });
    if (!lido || jaTocou(lido, contexto.agora)) return null;
    return recusa("ainda_nao_tocou", "Este aviso ainda não chegou.");
  }

  /** Ligar ou desligar um tipo refaz os avisos de cada item dele. O histórico fica. */
  async function refazerTipo(contexto: Contexto, tipo: string, canal: Canal) {
    if (tipo === meios.compromissos?.tipo) {
      await reconciliar(contexto, meios, tipo, contexto.titular, canal);
      return;
    }
    for (const { item } of await escolhasDoTitular(contexto, { tipo })) {
      await reconciliar(contexto, meios, tipo, item, canal);
    }
  }

  const preferencia: Entidade = {
    tipo: "preferencia_de_aviso",
    async ler(contexto, id) {
      const linha = await tabelas(contexto)
        .selectFrom("notice_types")
        .selectAll()
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .executeTakeFirst();
      if (!linha) return null;
      return {
        versao: linha.version,
        campos: {
          item_type: linha.item_type,
          enabled: linha.enabled,
          email_enabled: linha.email_enabled,
          lead: linha.lead,
        },
        alteradoEm: instante(new Date(linha.changed_at).toISOString()),
        canal: linha.changed_channel,
      };
    },
    async inserir(contexto, id, { versao, campos, agora, canal }) {
      const { item_type, enabled, email_enabled, lead } = campos as {
        item_type: string;
        enabled: boolean;
        email_enabled?: boolean;
        lead?: AntecedenciaDeCompromisso;
      };
      await tabelas(contexto)
        .insertInto("notice_types")
        .values({
          owner_id: contexto.titular,
          id,
          version: versao,
          item_type,
          enabled,
          email_enabled: email_enabled ?? false,
          lead: lead ?? null,
          changed_at: agora,
          changed_channel: canal,
        })
        .execute();
      await refazerTipo(contexto, item_type, canal);
    },
    async atualizar(contexto, id, { versao, campos, agora, canal }) {
      const { item_type } = await tabelas(contexto)
        .updateTable("notice_types")
        .set({
          ...(campos.enabled !== undefined && { enabled: campos.enabled as boolean }),
          ...(campos.email_enabled !== undefined && {
            email_enabled: campos.email_enabled as boolean,
          }),
          ...(campos.lead !== undefined && { lead: campos.lead as AntecedenciaDeCompromisso }),
          version: versao,
          changed_at: agora,
          changed_channel: canal,
        })
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .returning("item_type")
        .executeTakeFirstOrThrow();
      await refazerTipo(contexto, item_type, canal);
    },
    remover: semRemocao,
  };

  /** Um registro por tipo: a segunda criação, de outra aba, não vira linha dupla. */
  async function impedimentoDaPreferencia(
    contexto: Contexto,
    id: Id,
    campos: Record<string, unknown>,
  ): Promise<Impedimento | null> {
    if (campos.item_type === undefined) return null;
    if (
      !meios.fontes.has(campos.item_type as string) &&
      campos.item_type !== meios.compromissos?.tipo
    ) {
      return recusa("tipo_sem_aviso", "Este tipo de item não tem aviso.");
    }
    const outra = await tabelas(contexto)
      .selectFrom("notice_types")
      .select("id")
      .where("owner_id", "=", contexto.titular)
      .where("item_type", "=", campos.item_type as string)
      .where("id", "!=", id)
      .executeTakeFirst();
    return outra
      ? recusa("ja_existe", "Este tipo já tem a preferência gravada. Atualize a tela.")
      : null;
  }

  return {
    escolha,
    aviso,
    preferencia,
    impedimentoDaEscolha,
    impedimentoDoAviso,
    impedimentoDaPreferencia,
  };
}
