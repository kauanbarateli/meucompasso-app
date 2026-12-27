/** Comandos, consultas, trabalho e dados da conta de avisos. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { instante } from "@app/base/tempo";
import { type Comando, type ComandoComImpedimento, definirServidor } from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  adiamento,
  escolhaEditada,
  escolhaNova,
  preferenciaEditada,
  preferenciaNova,
  vista,
} from "./contrato.ts";
import { ANTECEDENCIAS, DIAS_DE_HISTORICO } from "./dominio.ts";
import { consultas } from "./lib/consultas.ts";
import { entidades } from "./lib/entidades.ts";
import type { FonteDeAvisos } from "./lib/fontes.ts";
import { inventario } from "./lib/inventario.ts";
import { tabelas } from "./lib/tabelas.ts";
import { trabalho } from "./lib/trabalho.ts";

export type { FonteDeAvisos } from "./lib/fontes.ts";

const ESCREVER = "avisos.escrever";
const LER = "avisos.ler";
// Dinheiro e avisos ficam só no aplicativo até o ticket dos agentes (MC26-01).
const ESCRITA = { soNoAplicativo: true, capacidadeDoAplicativo: ESCREVER } as const;

export function criarAvisosNoServidor({
  fontes,
  ids,
}: {
  fontes: readonly FonteDeAvisos[];
  ids: GeradorDeIds;
}) {
  const porTipo = new Map(fontes.map((fonte) => [fonte.tipo, fonte]));
  const meios = { fontes: porTipo, ids };
  const e = entidades(meios);

  const escolher = (operacao: "criar" | "editar"): ComandoComImpedimento => ({
    operacao,
    entidade: e.escolha,
    ...ESCRITA,
    campos: operacao === "criar" ? escolhaNova : escolhaEditada,
    impedimento: e.impedimentoDaEscolha,
  });
  const noAviso = (campos: Comando["campos"]): ComandoComImpedimento => ({
    operacao: "editar",
    entidade: e.aviso,
    ...ESCRITA,
    ...(campos && { campos }),
    impedimento: e.impedimentoDoAviso,
  });
  const preferir = (operacao: "criar" | "editar"): ComandoComImpedimento => ({
    operacao,
    entidade: e.preferencia,
    ...ESCRITA,
    campos: operacao === "criar" ? preferenciaNova : preferenciaEditada,
    impedimento: e.impedimentoDaPreferencia,
  });

  return definirServidor({
    id: "avisos",
    inventario,
    rotulosDeCapacidade: { [LER]: "Ver avisos", [ESCREVER]: "Marcar, adiar e desligar avisos" },
    comandos: {
      marcarAviso: escolher("criar"),
      mudarAviso: escolher("editar"),
      adiarAviso: noAviso(adiamento),
      marcarAvisoVisto: noAviso(vista),
      criarPreferenciaDeAviso: preferir("criar"),
      editarPreferenciaDeAviso: preferir("editar"),
    },
    consultas: consultas(porTipo),
    // Cada fonte e a conta, por causa do fuso. Quem muda o registro não conhece os avisos.
    acompanha: [...porTipo.keys(), "conta"],
    trabalho: trabalho(meios),
    excluidos: {
      prazoEmDias: DIAS_DE_HISTORICO,
      async apagarAnteriores(contexto, limite) {
        await tabelas(contexto)
          .deleteFrom("notices")
          .where("owner_id", "=", contexto.titular)
          .where(sql<Date>`coalesce(snoozed_until, due_at)`, "<", new Date(limite))
          .execute();
      },
    },
    dadosDaConta: {
      leitura: {
        avisos: {
          titulo: "Avisos",
          arquivo: "avisos",
          campos: {
            item_id: { rotulo: "Identificador do item" },
            due_at: { rotulo: "Hora do aviso", formato: "instante" },
            snoozed_until: { rotulo: "Adiado para", formato: "instante" },
            rang_at: { rotulo: "Tocou em", formato: "instante" },
            seen_at: { rotulo: "Visto em", formato: "instante" },
          },
        },
        escolhas: {
          titulo: "Avisos pedidos",
          arquivo: "avisos-pedidos",
          campos: {
            item_id: { rotulo: "Identificador do item" },
            lead: {
              rotulo: "Antecedência",
              codigos: [...ANTECEDENCIAS],
              valores: {
                na_hora: "Na hora",
                "10_minutos": "10 minutos antes",
                "1_hora": "1 hora antes",
                "1_dia": "1 dia antes",
              },
            },
            hour: { rotulo: "Hora escolhida" },
          },
        },
        tipos: {
          titulo: "Tipos de aviso",
          arquivo: "tipos-de-aviso",
          campos: {
            item_type: { rotulo: "Tipo" },
            enabled: { rotulo: "Ligado" },
          },
        },
      },
      async exportar(contexto) {
        const banco = tabelas(contexto);
        const { titular } = contexto;
        const data = (valor: Date | string | null) =>
          valor === null ? null : instante(new Date(valor).toISOString());
        const avisos = await banco
          .selectFrom("notices")
          .select(["id", "version", "item_id", "due_at", "snoozed_until", "rang_at", "seen_at"])
          .where("owner_id", "=", titular)
          .where("canceled", "=", false)
          .orderBy("id")
          .execute();
        return {
          avisos: avisos.map((aviso) => ({
            ...aviso,
            due_at: data(aviso.due_at),
            snoozed_until: data(aviso.snoozed_until),
            rang_at: data(aviso.rang_at),
            seen_at: data(aviso.seen_at),
          })),
          escolhas: await banco
            .selectFrom("notice_choices")
            .select(["item_id", "version", "lead", "hour"])
            .where("owner_id", "=", titular)
            .orderBy("item_id")
            .execute(),
          tipos: await banco
            .selectFrom("notice_types")
            .select(["id", "version", "item_type", "enabled"])
            .where("owner_id", "=", titular)
            .orderBy("item_type")
            .execute(),
        };
      },
      async excluir(contexto) {
        for (const tabela of ["notices", "notice_choices", "notice_types"] as const) {
          await tabelas(contexto)
            .deleteFrom(tabela)
            .where("owner_id", "=", contexto.titular)
            .execute();
        }
      },
    },
  });
}
