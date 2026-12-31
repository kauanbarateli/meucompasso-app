import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Autorizador } from "@app/conectores/autorizacao";
import {
  type CalendarioDoGoogle,
  CredencialRejeitadaPeloGoogle,
  ESCOPO_DE_CALENDARIOS_GOOGLE,
  listarCalendariosDoGoogle,
} from "@app/conectores/google/calendarios";
import {
  concluirCodigoDoSeletor,
  conferirSelecaoDoGoogle,
  consultarArquivoDoGoogle,
  ESCOPO_DE_ARQUIVOS_SELECIONADOS,
  ESCOPO_DE_DRIVE_INTEIRO,
  enderecoDoSeletorDoGoogle,
  listarArquivosDoGoogle,
  listarUnidadesDoGoogle,
} from "@app/conectores/google/drive";
import { ESCOPO_DE_ENVIO_GMAIL } from "@app/conectores/google/envio-gmail";
import {
  ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE,
  ESCOPO_DE_EVENTOS_GOOGLE,
  listarPaginaDeEventosDoGoogle,
  proximaOcorrenciaDoGoogle,
} from "@app/conectores/google/eventos";
import { ESCOPO_DE_LEITURA_GMAIL } from "@app/conectores/google/gmail";
import type { Canal, Comando, Consulta, Contexto, Ler } from "@app/servidor/modulo";
import { encerrarOperacoesDaConexao } from "@app/servidor/operacoes";
import { sql } from "kysely";
import { z } from "zod";
import {
  escolhaDeCalendarioDoGoogle,
  pedidoDeCalendariosDoGoogle,
  respostaCalendariosDoGoogle,
} from "../contrato.ts";
import { comAcessoDoConector, geracaoDoConteudo, publicarConteudo } from "./conteudo.ts";
import {
  anotarEventos,
  apagarEventos,
  eventosDosCalendarios,
  travarDiario,
} from "./diario-google.ts";
import {
  calendariosAtrasados,
  cancelarEventos,
  manterEventos,
  planejarEventos,
} from "./eventos-google.ts";
import { planejar, temTrabalhoVivo, travarTrabalhos } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import {
  ALTERAR_EVENTOS,
  CONSULTAR_CALENDARIOS,
  CONSULTAR_DRIVE,
  CONSULTAR_DRIVE_AMPLO,
  CONSULTAR_EVENTOS,
  CONSULTAR_FOTOS,
  GOOGLE,
  LISTAR_CALENDARIOS,
} from "./google-constantes.ts";
import { lerConexao, type NaConta } from "./linhas.ts";
import { chamar, type Provedor } from "./provedor.ts";

export function provedorDoGoogle(
  autorizador: Autorizador,
  transportar: (pedido: Request) => Promise<Response>,
  configuracaoDoSeletor?: { cliente: string; segredo: string; retorno: string },
  driveAmplo = false,
  gmailHabilitado = false,
  escritaAgenda = false,
  gmailEnvia = gmailHabilitado,
  fotos?: { escopo: string; buscar: NonNullable<Provedor["buscarFoto"]>; esquecer?: () => void },
): Provedor {
  return {
    servico: GOOGLE,
    nome: "Google",
    descricao: "Agenda",
    icone: "calendar-days",
    permissoes: [
      {
        id: CONSULTAR_CALENDARIOS,
        nome: "Consultar a Agenda",
        escopos: [ESCOPO_DE_CALENDARIOS_GOOGLE],
        acesso: "consultar",
      },
      {
        id: CONSULTAR_EVENTOS,
        nome: "Consultar eventos",
        escopos: [ESCOPO_DE_EVENTOS_GOOGLE],
        acesso: "consultar",
      },
      ...(gmailHabilitado
        ? [
            {
              id: "consultar_gmail",
              nome: "Ler mensagens do Gmail",
              escopos: [ESCOPO_DE_LEITURA_GMAIL],
              acesso: "consultar" as const,
              opcional: true,
            },
          ]
        : []),
      ...(gmailEnvia
        ? [
            {
              id: "enviar_gmail",
              nome: "Enviar mensagens pelo Gmail",
              escopos: [ESCOPO_DE_ENVIO_GMAIL],
              acesso: "confirmar" as const,
              opcional: true,
            },
          ]
        : []),
      ...(escritaAgenda
        ? [
            {
              id: ALTERAR_EVENTOS,
              nome: "Criar, alterar e excluir eventos da própria agenda quando você pedir",
              escopos: [ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE],
              acesso: "editar" as const,
              opcional: true,
            },
          ]
        : []),
      ...(fotos
        ? [
            {
              id: CONSULTAR_FOTOS,
              nome: "Fotos dos participantes",
              escopos: [fotos.escopo],
              acesso: "consultar" as const,
              opcional: true,
            },
          ]
        : []),
      {
        id: CONSULTAR_DRIVE,
        nome: "Consultar arquivos escolhidos",
        escopos: [ESCOPO_DE_ARQUIVOS_SELECIONADOS],
        acesso: "consultar",
        opcional: true,
      },
      ...(driveAmplo
        ? [
            {
              id: CONSULTAR_DRIVE_AMPLO,
              nome: "Consultar todo o Google Drive",
              escopos: [ESCOPO_DE_DRIVE_INTEIRO],
              acesso: "consultar" as const,
              opcional: true,
            },
          ]
        : []),
    ],
    aceitaSomenteIdentidade: true,
    autorizador,
    ...(fotos && { buscarFoto: fotos.buscar }),
    ...(fotos?.esquecer && { esquecerFotos: fotos.esquecer }),
    async apagarConteudo(contexto, { conexao, permissoes, avisar }) {
      if (permissoes === null || permissoes.includes(CONSULTAR_FOTOS)) fotos?.esquecer?.();
      if (
        permissoes &&
        !permissoes.some((item) => [CONSULTAR_EVENTOS, ALTERAR_EVENTOS].includes(item))
      )
        return;
      await encerrarOperacoesDaConexao(contexto, conexao, {
        tipos: ["agenda.criar", "agenda.editar", "agenda.excluir"],
        ...(avisar && { avisar }),
      });
    },
    ...(configuracaoDoSeletor && {
      seletorDrive: {
        endereco: ({ estado, desafio }) =>
          enderecoDoSeletorDoGoogle({
            cliente: configuracaoDoSeletor.cliente,
            retorno: configuracaoDoSeletor.retorno,
            estado,
            desafio,
          }),
        trocarCodigo: (codigo, verificador, sinal) =>
          concluirCodigoDoSeletor({
            ...configuracaoDoSeletor,
            codigo,
            verificador,
            sinal,
            transportar,
          }),
        conferir: async (acesso, ids, depois, sinal) =>
          (
            await conferirSelecaoDoGoogle({ acesso, ids, sinal, transportar, aposConsulta: depois })
          ).aceitos.map((arquivo) => arquivo.id),
      },
    }),
    ...(driveAmplo && {
      navegarDrive: (
        acesso: string,
        entrada: { pasta?: string; unidade?: string; nome?: string; pagina?: string },
        sinal: AbortSignal,
      ) => listarArquivosDoGoogle({ acesso, ...entrada, sinal, transportar, modo: "amplo" }),
      unidadesDrive: (acesso: string, pagina: string | undefined, sinal: AbortSignal) =>
        listarUnidadesDoGoogle({
          acesso,
          ...(pagina && { pagina }),
          sinal,
          transportar,
          modo: "amplo",
        }),
    }),
    lerArquivoDrive: (acesso, id, sinal) =>
      consultarArquivoDoGoogle({ acesso, id, sinal, transportar }),
    listarCalendarios: (acesso, sinal) => listarCalendariosDoGoogle({ acesso, sinal, transportar }),
    listarEventos: (acesso, calendario, cursor, desde, pagina, sinal) =>
      listarPaginaDeEventosDoGoogle({
        acesso,
        calendario,
        cursor,
        desde,
        pagina,
        sinal,
        transportar,
      }),
    proximaOcorrencia: (acesso, calendario, serie, desde, sinal) =>
      proximaOcorrenciaDoGoogle({ acesso, calendario, serie, desde, sinal, transportar }),
  };
}

export async function vagasGoogle({ banco, titular, agora }: NaConta) {
  const contas = await banco
    .selectFrom("connections")
    .select((e) => e.fn.countAll<number>().as("total"))
    .where("owner_id", "=", titular)
    .where("service", "=", GOOGLE)
    .where("status", "!=", "disconnected")
    .executeTakeFirstOrThrow();
  const pedidos = await banco
    .selectFrom("connection_requests")
    .select((e) => e.fn.countAll<number>().as("total"))
    .where("owner_id", "=", titular)
    .where("service", "=", GOOGLE)
    .where("connection_id", "is", null)
    .where((e) => e.or([e("expires_at", ">", agora), e("consumed_at", "is not", null)]))
    .executeTakeFirstOrThrow();
  return { contas: Number(contas.total), pedidos: Number(pedidos.total) };
}

export async function planejarListaDoGoogle(fontes: FontesDoModulo, contexto: Contexto, id: Id) {
  const provedor = fontes.provedores.get(GOOGLE);
  if (!provedor?.listarCalendarios) return;
  const geracao = await geracaoDoConteudo(contexto, {
    conexao: id,
    permissao: CONSULTAR_CALENDARIOS,
  });
  if (geracao !== null && !(await temTrabalhoVivo(contexto, id, LISTAR_CALENDARIOS)))
    await planejar(fontes, contexto, LISTAR_CALENDARIOS, id);
}

export async function substituirListaDoGoogle(fontes: FontesDoModulo, contexto: Contexto, id: Id) {
  const { banco, titular, agora } = contexto;
  // A reautorização muda a geração. A lista anterior pode estar a caminho do Google.
  await banco
    .updateTable("jobs")
    .set((e) => ({
      status: "canceled",
      finished_at: agora,
      lease_until: null,
      version: e("version", "+", 1),
    }))
    .where("owner_id", "=", titular)
    .where("connection_id", "=", id)
    .where("kind", "=", "conexoes")
    .where("entity_type", "=", LISTAR_CALENDARIOS)
    .where("status", "in", ["pending", "running"])
    .execute();
  await planejarListaDoGoogle(fontes, contexto, id);
}

export type ListaPreparada = {
  tipo: typeof LISTAR_CALENDARIOS;
  geracao: number;
  lista: CalendarioDoGoogle[] | null;
  credencialRejeitada: boolean;
};

const respostaDaLista = z.discriminatedUnion("situacao", [
  z.object({
    situacao: z.literal("lista"),
    lista: z.array(
      z.object({ id: z.string().min(1), nome: z.string().min(1), propria: z.boolean().optional() }),
    ),
  }),
  z.object({ situacao: z.literal("credencial_rejeitada") }),
]);

export async function prepararListaDoGoogle(
  fontes: FontesDoModulo,
  id: Id,
  ler: Ler,
): Promise<ListaPreparada | null> {
  const provedor = fontes.provedores.get(GOOGLE);
  const listar = provedor?.listarCalendarios;
  if (!provedor || !listar) return null;
  let preparada: ListaPreparada | null = null;
  await comAcessoDoConector(
    fontes.segredos,
    ler,
    {
      conexao: id,
      permissao: CONSULTAR_CALENDARIOS,
    },
    async (acesso, geracao) => {
      const lista = await chamar(
        provedor,
        "listar_calendarios",
        fontes,
        async (sinal) => {
          try {
            return { situacao: "lista", lista: await listar(acesso, sinal) };
          } catch (erro) {
            if (erro instanceof CredencialRejeitadaPeloGoogle)
              return { situacao: "credencial_rejeitada" };
            throw erro;
          }
        },
        respostaDaLista,
      );
      preparada = {
        tipo: LISTAR_CALENDARIOS,
        geracao,
        lista: lista?.situacao === "lista" ? lista.lista : null,
        credencialRejeitada: lista?.situacao === "credencial_rejeitada",
      };
    },
    fontes.exigirConector,
  );
  return preparada;
}

async function apagarFilhosDeCalendarios(
  contexto: NaConta,
  conexao: Id,
  manter?: readonly string[],
) {
  const { banco, titular } = contexto;
  const remover = sql`SELECT id FROM google_calendars WHERE owner_id = ${titular}::uuid
    AND connection_id = ${conexao}::uuid
    AND (${manter === undefined} OR external_id <> ALL(${manter ?? []}::text[]))`;
  await travarDiario(contexto);
  await sql`DELETE FROM google_event_loads WHERE owner_id = ${titular}::uuid AND calendar_id IN (${remover})`.execute(
    banco,
  );
  // O calendário que sai leva os eventos, e a saída deles vai ao diário.
  await apagarEventos(contexto, sql`e.calendar_id IN (${remover})`);
}

export async function publicarCalendariosDoGoogle(
  ids: GeradorDeIds,
  contexto: Contexto,
  conexao: Id,
  geracao: number,
  calendarios: readonly CalendarioDoGoogle[],
) {
  if ((await lerConexao(contexto, conexao))?.servico !== GOOGLE) return false;
  return publicarConteudo(
    contexto,
    { conexao, geracao, permissao: CONSULTAR_CALENDARIOS },
    async ({ banco, titular, agora }) => {
      await travarDiario(contexto);
      const porIdentidade = new Map(
        calendarios.map(({ id, nome, propria }) => [id, { nome, propria: propria === true }]),
      );
      const externos = [...porIdentidade.keys()];
      if (externos.length) {
        const locais = externos.map(() => ids.novo());
        const nomes = [...porIdentidade.values()].map(({ nome }) => nome);
        const proprios = [...porIdentidade.values()].map(({ propria }) => propria);
        await sql`
          INSERT INTO google_calendars
            (owner_id, id, connection_id, external_id, name, is_owner, changed_at, changed_channel)
          SELECT ${titular}::uuid, id, ${conexao}::uuid, external_id, name, is_owner, ${agora}::timestamptz, 'trabalho'
            FROM unnest(${locais}::uuid[], ${externos}::text[], ${nomes}::text[], ${proprios}::boolean[])
              AS origem(id, external_id, name, is_owner)
          ON CONFLICT (owner_id, connection_id, external_id) DO UPDATE
            SET name = excluded.name, is_owner = excluded.is_owner
            WHERE google_calendars.name IS DISTINCT FROM excluded.name OR google_calendars.is_owner IS DISTINCT FROM excluded.is_owner
        `.execute(banco);
      }
      await apagarFilhosDeCalendarios({ banco, titular, agora }, conexao, externos);
      await banco
        .deleteFrom("google_calendars")
        .where("owner_id", "=", titular)
        .where("connection_id", "=", conexao)
        .where(sql<boolean>`external_id <> ALL(${externos}::text[])`)
        .execute();
    },
  );
}

export async function apagarCalendariosDoGoogle(contexto: NaConta, conexao: Id) {
  const { banco, titular } = contexto;
  await apagarFilhosDeCalendarios(contexto, conexao);
  return banco
    .deleteFrom("google_calendars")
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .execute();
}

/** As escolhas duram até a desconexão ou até o calendário sair da lista do Google. */
export async function apagarNomesDeCalendariosDoGoogle(
  fontes: FontesDoModulo,
  contexto: Contexto,
  conexao: Id,
) {
  const { banco, titular } = contexto;
  await travarDiario(contexto);
  await sql`DELETE FROM google_event_loads WHERE owner_id=${titular}::uuid AND calendar_id IN
    (SELECT id FROM google_calendars WHERE owner_id=${titular}::uuid AND connection_id=${conexao}::uuid)`.execute(
    banco,
  );
  await apagarEventos(contexto, eventosDosCalendarios(contexto, conexao));
  const calendarios = await banco
    .selectFrom("google_calendars")
    .select(["id", "visible"])
    .where("owner_id", "=", titular)
    .where("connection_id", "=", conexao)
    .execute();
  for (const calendario of calendarios) {
    const id = calendario.id as Id;
    if (await manterEventos(fontes, contexto, id, calendario.visible)) {
      await banco
        .updateTable("google_calendars")
        .set({ name: null, sync_cursor: null, synced_at: null, sync_failures: 0 })
        .where("owner_id", "=", titular)
        .where("id", "=", id)
        .execute();
    } else {
      await banco
        .deleteFrom("google_calendars")
        .where("owner_id", "=", titular)
        .where("id", "=", id)
        .execute();
    }
  }
}

type Entrada = { conexao: string };
type Calendarios = ReturnType<typeof respostaCalendariosDoGoogle.parse>;
export const consultaDeCalendariosDoGoogle: Consulta<Entrada, Calendarios> = {
  soNoAplicativo: true,
  entrada: pedidoDeCalendariosDoGoogle,
  async carregar(contexto, { conexao }) {
    const geracao = await geracaoDoConteudo(contexto, {
      conexao: conexao as Id,
      permissao: CONSULTAR_CALENDARIOS,
    });
    if (geracao === null) return [];
    const { banco, titular } = contexto;
    const linhas = await banco
      .selectFrom("google_calendars")
      .select(["id", "name as nome", "visible", "version", "synced_at"])
      .where("owner_id", "=", titular)
      .where("connection_id", "=", conexao)
      .where("name", "is not", null)
      .orderBy("name")
      .orderBy("id")
      .execute();
    const atrasados = new Map(
      (await calendariosAtrasados(contexto)).map(({ id, desde }) => [id as string, desde]),
    );
    return respostaCalendariosDoGoogle.parse(
      linhas.map(({ synced_at, ...linha }) => {
        const atrasadaDesde = atrasados.get(linha.id as string) ?? null;
        return {
          ...linha,
          carregando: linha.visible && synced_at === null && atrasadaDesde === null,
          atrasadaDesde,
        };
      }),
    );
  },
  montar: (lista) => lista,
};

/** Reavalia as finalidades após mudar visibilidade ou autorização de envio. */
export async function ajustarSincronizacaoDoCalendario(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
) {
  const { banco, titular } = contexto;
  await travarDiario(contexto);
  const calendario = await banco
    .selectFrom("google_calendars")
    .select("visible")
    .where("owner_id", "=", titular)
    .where("id", "=", id)
    .executeTakeFirst();
  if (!calendario) return;
  if (await manterEventos(fontes, contexto, id, calendario.visible)) {
    await planejarEventos(fontes, contexto, id);
  } else {
    await cancelarEventos(contexto, id);
    await sql`DELETE FROM google_event_loads WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid`.execute(
      banco,
    );
    await apagarEventos(contexto, sql`e.calendar_id=${id}::uuid`);
    await banco
      .updateTable("google_calendars")
      .set({ sync_cursor: null, synced_at: null, sync_failures: 0 })
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
  }
}

export const comandoDeEscolhaDeCalendarioDoGoogle = (fontes: FontesDoModulo): Comando => ({
  operacao: "editar",
  soNoAplicativo: true,
  campos: escolhaDeCalendarioDoGoogle,
  entidade: {
    tipo: "calendarioDoGoogle",
    async ler(contexto, id) {
      await travarDiario(contexto);
      await travarTrabalhos(contexto, id);
      const { banco, titular } = contexto;
      const linha = await banco
        .selectFrom("google_calendars as g")
        .innerJoin("connections as c", (juntar) =>
          juntar.onRef("c.id", "=", "g.connection_id").onRef("c.owner_id", "=", "g.owner_id"),
        )
        .innerJoin("connection_permissions as p", (juntar) =>
          juntar.onRef("p.connection_id", "=", "c.id").onRef("p.owner_id", "=", "c.owner_id"),
        )
        .select(["g.visible", "g.version", "g.changed_at", "g.changed_channel"])
        .where("g.owner_id", "=", titular)
        .where("g.id", "=", id)
        .where("g.name", "is not", null)
        .where("c.status", "=", "active")
        .where("p.permission", "=", CONSULTAR_CALENDARIOS)
        .where("p.disabled_at", "is", null)
        .where("p.granted", "=", true)
        .forUpdate("g")
        .executeTakeFirst();
      return linha
        ? {
            versao: linha.version as number,
            campos: { visible: linha.visible as boolean },
            alteradoEm: instante((linha.changed_at as Date).toISOString()),
            canal: linha.changed_channel as Canal,
          }
        : null;
    },
    async atualizar(contexto, id, { campos, canal }) {
      const { banco, titular, agora } = contexto;
      await banco
        .updateTable("google_calendars")
        .set((e) => ({
          visible: campos.visible,
          version: e("version", "+", 1),
          changed_at: agora,
          changed_channel: canal,
        }))
        .where("owner_id", "=", titular)
        .where("id", "=", id)
        .execute();
      // O evento continua no serviço para transcrição, mas a mudança de visibilidade
      // precisa produzir exclusão ou reapresentação na cópia do Mac.
      if (await manterEventos(fontes, contexto, id, campos.visible)) {
        const { rows } = await sql<{ id: string; version: number }>`
          UPDATE google_events SET version=version+1
          WHERE owner_id=${titular}::uuid AND calendar_id=${id}::uuid
          RETURNING id, version`.execute(banco);
        await anotarEventos(contexto, rows);
      }
      await ajustarSincronizacaoDoCalendario(fontes, contexto, id);
    },
    async inserir() {
      throw new Error("A lista do Google inclui o calendário.");
    },
    async remover() {
      throw new Error("A lista do Google informa que o calendário saiu.");
    },
  },
});
