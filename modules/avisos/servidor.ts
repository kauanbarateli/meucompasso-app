/** Comandos, consultas, trabalho e dados da conta de avisos. */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { type Instante, instante, paredeDe } from "@app/base/tempo";
import {
  type Comando,
  type ComandoComImpedimento,
  type Contexto,
  definirServidor,
  type FonteDePergunta,
  SEM_PENDENCIAS,
  type Transacao,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  adiamento,
  escolhaEditada,
  escolhaNova,
  preferenciaEditada,
  preferenciaNova,
  respostaCentral,
  vista,
} from "./contrato.ts";
import { ANTECEDENCIAS, ANTECEDENCIAS_DE_COMPROMISSO, DIAS_DE_HISTORICO } from "./dominio.ts";
import { garantirVisita } from "./lib/compromissos.ts";
import { consultas } from "./lib/consultas.ts";
import { entidades } from "./lib/entidades.ts";
import type { FonteDeAvisos, FonteDeCompromissos } from "./lib/fontes.ts";
import { inventario } from "./lib/inventario.ts";
import { reagendarAvisos } from "./lib/reconciliar.ts";
import { tabelas } from "./lib/tabelas.ts";
import { trabalho } from "./lib/trabalho.ts";

export type {
  CompromissoDaFonte,
  FonteDeAvisos,
  FonteDeCompromissos,
} from "./lib/fontes.ts";

type ConsultaDaReserva = (
  consulta: string,
  parametros: readonly unknown[],
) => Promise<{ rows: Record<string, unknown>[] }>;

/** O executor vê somente as intenções pendentes e os identificadores necessários à reserva. */
export async function avisosComEmailPendente(banco: Transacao) {
  return (
    await sql<{ owner_id: string; horario: Date }>`
      SELECT owner_id, coalesce(snoozed_until, due_at) AS horario
      FROM notices WHERE email_pending
      GROUP BY owner_id, coalesce(snoozed_until, due_at)
      ORDER BY horario, owner_id LIMIT 20
    `.execute(banco)
  ).rows;
}

/** Transfere todas as intenções da pessoa para a mesma hora, junto com a gravação do correio. */
export async function transferirAvisoParaEmail(
  consultar: ConsultaDaReserva,
  titular: string,
  horario: string,
) {
  const { rows } = await consultar(
    "UPDATE notices SET email_pending = false WHERE owner_id = $1 AND coalesce(snoozed_until, due_at) = $2::timestamptz AND email_pending RETURNING id",
    [titular, horario],
  );
  return rows.length > 0;
}

/** Uma conta sem identidade não tem destinatário; a intenção deixa de ocupar a fila. */
export async function descartarAvisoSemEndereco(
  banco: Transacao,
  titular: string,
  horario: string,
) {
  await sql`UPDATE notices SET email_pending = false
    WHERE owner_id = ${titular} AND coalesce(snoozed_until, due_at) = ${horario}::timestamptz AND email_pending`.execute(
    banco,
  );
}

/** Uma só conta ainda elegível basta para o aviso genérico do horário. */
export async function conferirAvisoParaEmail(
  consultar: ConsultaDaReserva,
  titular: string,
  horario: string,
) {
  // Mensagens enfileiradas pela versão anterior guardavam o id da ocorrência.
  const anterior = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(horario);
  const selecao = anterior
    ? "n.id = $2::uuid"
    : "coalesce(n.snoozed_until, n.due_at) = $2::timestamptz";
  const { rows } = await consultar(
    "SELECT n.item_id, n.mark FROM notices n JOIN notice_types p ON p.owner_id = n.owner_id AND p.item_type = n.item_type WHERE n.owner_id = $1 AND " +
      selecao +
      " AND n.item_type = 'contaapagar' AND n.rang_at IS NOT NULL AND n.email_requested AND NOT n.canceled AND p.enabled AND p.email_enabled",
    [titular, horario],
  );
  return rows.flatMap((linha) =>
    typeof linha.item_id === "string" && typeof linha.mark === "string"
      ? [{ item: linha.item_id, marca: linha.mark }]
      : [],
  );
}

/** O código já foi autenticado pela casca; desligar é idempotente e não desliga a central. */
export async function cancelarEmailDeAviso(
  banco: Transacao,
  titular: string,
  tipo: string,
  agora: Instante,
): Promise<void> {
  await sql`UPDATE notice_types SET email_enabled = false, version = version + 1,
      changed_at = ${agora}, changed_channel = 'web'
    WHERE owner_id = ${titular} AND item_type = ${tipo} AND email_enabled`.execute(banco);
}

const ESCREVER = "avisos.escrever";
const LER = "avisos.ler";
// Dinheiro e avisos ficam só no aplicativo até o ticket dos agentes (MC26-01).
const ESCRITA = { soNoAplicativo: true, capacidadeDoAplicativo: ESCREVER } as const;

export function criarAvisosNoServidor({
  fontes,
  compromissos,
  ids,
  emailDisponivel = false,
  emailConfirmado = async () => false,
  destinoDoAviso,
  registrar,
}: {
  fontes: readonly FonteDeAvisos[];
  compromissos?: FonteDeCompromissos;
  ids: GeradorDeIds;
  emailDisponivel?: boolean;
  emailConfirmado?: (contexto: Contexto) => Promise<boolean>;
  destinoDoAviso?: (tipo: string, item: string, dia?: string) => string | null;
  registrar?: (registro: Record<string, string | number>) => void;
}) {
  const porTipo = new Map(fontes.map((fonte) => [fonte.tipo, fonte]));
  const meios = { fontes: porTipo, compromissos, ids, registrar };
  const e = entidades(meios);
  const leituras = consultas(porTipo, { emailDisponivel, emailConfirmado }, compromissos);
  const perguntas: readonly FonteDePergunta[] = destinoDoAviso
    ? [
        {
          tipo: "avisos",
          titulo: "Avisos",
          soNoAplicativo: true,
          capacidadeDoAplicativo: LER,
          async ler(contexto: Contexto) {
            const central = respostaCentral.parse(
              await leituras.centralDeAvisos.carregar(contexto, {}),
            );
            const registros = central.proximos.flatMap((aviso) => {
              const destino = destinoDoAviso(aviso.tipo, aviso.item, aviso.dia);
              if (!destino || aviso.titulo === null) return [];
              const hora = paredeDe(instante(aviso.horario), contexto.fuso).slice(11, 16);
              return [
                {
                  id: aviso.id as Id,
                  titulo: aviso.titulo,
                  destino,
                  hora,
                },
              ];
            });
            return { total: registros.length, registros };
          },
        },
      ]
    : [];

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
    /** O lembrete que a pessoa marcou ou tirou. */
    async ligadoA(contexto, tipo, id) {
      const escolha = await tabelas(contexto)
        .selectFrom("notice_choices")
        .select("item_id")
        .where("owner_id", "=", contexto.titular)
        .where("item_type", "=", tipo)
        .where("item_id", "=", id)
        .executeTakeFirst();
      return !!escolha;
    },
    desativacao: {
      desativavel: true,
      para: {
        conexoes: [],
        avisos: ["Todos os avisos, no app e por e-mail"],
        trabalhos: ["Marcação da hora de cada aviso"],
      },
      pausar: SEM_PENDENCIAS,
      retomar: (contexto) => reagendarAvisos(contexto, meios),
    },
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
    consultas: leituras,
    perguntas,
    // Cada fonte e a conta, por causa do fuso. Quem muda o registro não conhece os avisos.
    acompanha: [
      ...new Set([...porTipo.keys(), ...(compromissos?.acompanha ?? []), "conta", "modulo"]),
    ],
    trabalho: trabalho(meios),
    excluidos: {
      prazoEmDias: DIAS_DE_HISTORICO,
      async apagarAnteriores(contexto, limite) {
        await tabelas(contexto)
          .deleteFrom("notices")
          .where("owner_id", "=", contexto.titular)
          .where(sql<Date>`coalesce(snoozed_until, due_at)`, "<", new Date(limite))
          .execute();
        await garantirVisita(contexto, meios);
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
              codigos: [...new Set([...ANTECEDENCIAS, ...ANTECEDENCIAS_DE_COMPROMISSO, "padrao"])],
              valores: {
                padrao: "A preferência geral",
                na_hora: "Na hora",
                "5_minutos": "5 minutos antes",
                "10_minutos": "10 minutos antes",
                "15_minutos": "15 minutos antes",
                "30_minutos": "30 minutos antes",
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
            email_enabled: { rotulo: "E-mail ligado" },
            lead: {
              rotulo: "Antecedência dos compromissos",
              codigos: [...ANTECEDENCIAS_DE_COMPROMISSO],
              valores: {
                "5_minutos": "5 minutos antes",
                "10_minutos": "10 minutos antes",
                "15_minutos": "15 minutos antes",
                "30_minutos": "30 minutos antes",
              },
            },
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
            .select(["id", "version", "item_type", "enabled", "email_enabled", "lead"])
            .where("owner_id", "=", titular)
            .orderBy("item_type")
            .execute(),
        };
      },
      async excluirDoTitular(contexto) {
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
