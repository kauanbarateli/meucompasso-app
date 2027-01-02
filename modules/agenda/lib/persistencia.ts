import type { Id } from "@app/base/identificadores";
import { type DiaCivil, type Instante, instante } from "@app/base/tempo";
import type {
  Alteracao,
  Campos,
  Canal,
  Contexto,
  Entidade,
  Impedimento,
} from "@app/servidor/modulo";
import { type ColumnType, type Kysely, type RawBuilder, sql } from "kysely";
import { LIMITE_DE_RESERVAS_DA_TAREFA } from "../contrato.ts";
import type { HorarioComHora, ReservaDeTempo } from "../dominio.ts";
import {
  camposDoEvento,
  type DefinicaoGravada,
  definicaoEditada,
  definicaoNormalizada,
  definicaoNova,
  periodoDoCompromisso,
  recusaDaOcorrencia,
} from "./gravado.ts";

export const DIAS_PARA_DESFAZER = 30;

type CompromissoGravado = DefinicaoGravada | ReservaDeTempo;
export const eReserva = (definicao: CompromissoGravado): definicao is ReservaDeTempo =>
  "task_id" in definicao;

interface LinhaDeEvento {
  owner_id: Id;
  id: Id;
  version: number;
  definition: ColumnType<CompromissoGravado, string, string>;
  first_on: DiaCivil;
  last_on: DiaCivil | null;
  created_at: ColumnType<Date, Instante, never>;
  changed_at: ColumnType<Date, Instante, Instante>;
  changed_channel: Canal;
  deleted_at: ColumnType<Date | Instante | null, undefined, Instante | null>;
}

const tabela = "agenda_events";

const tabelas = (contexto: Contexto) => contexto.banco as Kysely<{ agenda_events: LinhaDeEvento }>;

const linhas = (contexto: Contexto) =>
  tabelas(contexto).selectFrom(tabela).where("owner_id", "=", contexto.titular);

const alterar = (contexto: Contexto, id: Id) =>
  tabelas(contexto)
    .updateTable(tabela)
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id);

function gravavel(definicao: CompromissoGravado) {
  return { definition: JSON.stringify(definicao), ...periodoDoCompromisso(definicao) };
}

const filtroDeReserva = sql<boolean>`definition ? 'task_id'`;

const compromissoAtivo = (contexto: Contexto, id: Id) =>
  linhas(contexto).where("id", "=", id).where("deleted_at", "is", null);

const eventoAtivo = (contexto: Contexto, id: Id) =>
  compromissoAtivo(contexto, id).where(sql<boolean>`NOT (${filtroDeReserva})`);

const reservaAtiva = (contexto: Contexto, id: Id) =>
  compromissoAtivo(contexto, id).where(filtroDeReserva);

/** A tabela é compartilhada pelas duas entidades e o contador trava ambas na mesma conta. */
export async function identificadorOcupado(contexto: Contexto, id: Id) {
  const linha = await linhas(contexto).select("id").where("id", "=", id).executeTakeFirst();
  return linha !== undefined;
}

async function inserirCompromisso(
  contexto: Contexto,
  id: Id,
  definition: CompromissoGravado,
  { agora, versao, canal }: Alteracao,
) {
  await tabelas(contexto)
    .insertInto(tabela)
    .values({
      ...gravavel(definition),
      owner_id: contexto.titular,
      id,
      version: versao,
      created_at: agora,
      changed_at: agora,
      changed_channel: canal,
    })
    .execute();
}

export async function detalheDoTitular(contexto: Contexto, id: Id) {
  const linha = await eventoAtivo(contexto, id)
    .select(["id", "version", "definition"])
    .executeTakeFirst();
  if (!linha || eReserva(linha.definition)) return;
  return {
    id: linha.id,
    version: linha.version,
    definition: definicaoNormalizada(linha.definition),
    exceptions_version: linha.definition.exceptions_version ?? 0,
  };
}

export async function reservaDoTitular(contexto: Contexto, id: Id) {
  const linha = await reservaAtiva(contexto, id)
    .select(["id", "version", "definition", "changed_at", "changed_channel"])
    .executeTakeFirst();
  if (!linha || !eReserva(linha.definition)) return;
  return { ...linha, definition: linha.definition };
}

export const reservasAtivasDaTarefa = (contexto: Contexto, tarefa: Id) =>
  linhas(contexto)
    .select(["id", "definition"])
    .where("deleted_at", "is", null)
    .where(filtroDeReserva)
    .where(sql<string>`definition ->> 'task_id'`, "=", tarefa)
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .limit(LIMITE_DE_RESERVAS_DA_TAREFA + 1)
    .execute();

export const compromissosNaJanela = (contexto: Contexto, desde: DiaCivil, ate: DiaCivil) =>
  compromissosNasJanelas(contexto, [{ desde, ate }]);

/** Os que podem cair em qualquer das janelas, numa leitura só. */
export const compromissosNasJanelas = (
  contexto: Contexto,
  janelas: readonly { desde: DiaCivil; ate: DiaCivil }[],
) =>
  linhas(contexto)
    .select(["id", "definition"])
    .where("deleted_at", "is", null)
    .where((e) =>
      e.or(
        janelas.map(({ desde, ate }) =>
          e.and([
            e("first_on", "<=", ate),
            e.or([e("last_on", "is", null), e("last_on", ">=", desde)]),
          ]),
        ),
      ),
    )
    .orderBy("id")
    .execute();

/** Há evento ou reserva de hoje em diante: enquanto houver, os avisos voltam a olhar. */
export const temCompromissoAdiante = async (contexto: Contexto, dia: DiaCivil) =>
  (await linhas(contexto)
    .select("id")
    .where("deleted_at", "is", null)
    .where((e) => e.or([e("last_on", "is", null), e("last_on", ">=", dia)]))
    .limit(1)
    .executeTakeFirst()) !== undefined;

/** O evento próprio ainda existe: só ele pode ter antecedência sua. */
export const eventoProprioExiste = async (contexto: Contexto, id: Id) =>
  (await eventoAtivo(contexto, id).select("id").executeTakeFirst()) !== undefined;

export const evento: Entidade = {
  tipo: "evento",
  async ler(contexto, id) {
    const linha = await eventoAtivo(contexto, id)
      .select(["version", "definition", "changed_at", "changed_channel"])
      .executeTakeFirst();
    if (!linha || eReserva(linha.definition)) return null;
    return {
      versao: linha.version,
      campos: camposDoEvento(linha.definition, linha.version),
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir(contexto, id, alteracao) {
    await inserirCompromisso(contexto, id, definicaoNova(alteracao.campos), alteracao);
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const mudanca = { version: versao, changed_at: agora, changed_channel: canal };
    if (campos.delete_version === null || campos.excluido === true) {
      await alterar(contexto, id)
        .set({ ...mudanca, deleted_at: agora })
        .execute();
      return;
    }
    // O caminho comum trava a conta. A edição aplica só os campos enviados à linha atual.
    const atual = await detalheDoTitular(contexto, id);
    if (!atual) throw new Error("Evento ausente durante a alteração.");
    const definition = definicaoEditada(atual, campos, versao);
    await alterar(contexto, id)
      .set({ ...gravavel(definition), ...mudanca })
      .execute();
  },
  async remover() {
    // A exclusão entra como edição para receber a versão e o canal do caminho comum.
    throw new Error("A exclusão da Agenda exige a versão vista.");
  },
};

export const reserva: Entidade = {
  tipo: "reserva",
  async ler(contexto, id) {
    const linha = await reservaDoTitular(contexto, id);
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: {
        quando: linha.definition.schedule,
        delete_version: linha.version,
        excluido: false,
      },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir(contexto, id, alteracao) {
    const { campos } = alteracao;
    await inserirCompromisso(
      contexto,
      id,
      { task_id: campos.task_id as Id, schedule: campos.quando as HorarioComHora },
      alteracao,
    );
  },
  async atualizar(contexto, id, { campos, versao, agora, canal }) {
    const mudanca = { version: versao, changed_at: agora, changed_channel: canal };
    if (campos.delete_version === null || campos.excluido === true) {
      await alterar(contexto, id)
        .set({ ...mudanca, deleted_at: agora })
        .execute();
      return;
    }
    const atual = await reservaDoTitular(contexto, id);
    if (!atual) throw new Error("Reserva ausente durante a alteração.");
    const definition = { ...atual.definition, schedule: campos.quando as HorarioComHora };
    await alterar(contexto, id)
      .set({ ...gravavel(definition), ...mudanca })
      .execute();
  },
  remover: evento.remover,
};

function registroExcluido(entidade: Entidade, filtro: RawBuilder<boolean>): Entidade {
  return {
    ...entidade,
    async ler(contexto, id) {
      const limite = instante(
        new Date(Date.parse(contexto.agora) - DIAS_PARA_DESFAZER * 86_400_000).toISOString(),
      );
      const linha = await linhas(contexto)
        .select(["version", "changed_at", "changed_channel"])
        .where("id", "=", id)
        .where("deleted_at", ">=", limite)
        .where(filtro)
        .forUpdate()
        .executeTakeFirst();
      if (!linha) return null;
      return {
        versao: linha.version,
        campos: { deleted_version: linha.version },
        alteradoEm: instante(linha.changed_at.toISOString()),
        canal: linha.changed_channel,
      };
    },
    async atualizar(contexto, id, { versao, agora, canal }) {
      await alterar(contexto, id)
        .set({
          version: versao,
          changed_at: agora,
          changed_channel: canal,
          deleted_at: null,
        })
        .execute();
    },
  };
}

export const eventoExcluido = registroExcluido(evento, sql<boolean>`NOT (${filtroDeReserva})`);
export const reservaExcluida = registroExcluido(reserva, filtroDeReserva);

export async function impedimentoDaOcorrencia(
  contexto: Contexto,
  id: Id,
  campos: Campos,
): Promise<Impedimento | null> {
  return recusaDaOcorrencia((await detalheDoTitular(contexto, id))?.definition, campos);
}

export async function exportarAgenda(contexto: Contexto) {
  const linhasDaAgenda = await linhas(contexto)
    .select(["id", "version", "definition", "created_at", "changed_at", "deleted_at"])
    .orderBy("id")
    .execute();
  const eventos = linhasDaAgenda.flatMap(({ definition, ...linha }) =>
    eReserva(definition) ? [] : [{ ...linha, definition: definicaoNormalizada(definition) }],
  );
  const reservas = linhasDaAgenda.flatMap(({ definition, ...linha }) =>
    eReserva(definition) ? [{ ...linha, definition }] : [],
  );
  return { eventos, reservas };
}

export async function removerEventos(contexto: Contexto, anterioresA?: Instante) {
  const comando = tabelas(contexto).deleteFrom(tabela).where("owner_id", "=", contexto.titular);
  await (anterioresA ? comando.where("deleted_at", "<", anterioresA) : comando).execute();
}

/** Exclui, como o comando de excluir, só os que ainda estão na agenda, e diz em que versão. */
export async function excluirCompromissos(
  contexto: Contexto,
  ids: readonly Id[],
  { agora, canal }: { agora: Instante; canal: Canal },
) {
  if (!ids.length) return [];
  return tabelas(contexto)
    .updateTable(tabela)
    .set((e) => ({
      version: e("version", "+", 1),
      changed_at: agora,
      changed_channel: canal,
      deleted_at: agora,
    }))
    .where("owner_id", "=", contexto.titular)
    .where("id", "in", ids)
    .where("deleted_at", "is", null)
    .returning(["id", "version"])
    .execute();
}

/** O horário de agora dos compromissos pedidos que ainda estão na agenda. */
export async function horariosDosCompromissos(contexto: Contexto, ids: readonly Id[]) {
  if (!ids.length) return [];
  return linhas(contexto)
    .select(["id", "definition"])
    .where("id", "in", ids)
    .where("deleted_at", "is", null)
    .execute();
}
