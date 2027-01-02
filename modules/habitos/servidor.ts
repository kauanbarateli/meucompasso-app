/** Comandos, consultas e dados da conta de hábitos. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe } from "@app/base/tempo";
import {
  type Comando,
  type ComandoComImpedimento,
  type Consulta,
  definirServidor,
  SO_COMANDOS_E_BLOCOS,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  arquivamentoDeHabito,
  desarquivamentoDeHabito,
  desmarcaDoDia,
  edicaoDeHabito,
  habitoPedido,
  marcaDoDia,
  novoHabito,
  pausaDeHabito,
  retomadaDeHabito,
  semEntrada,
} from "./contrato.ts";
import {
  CAMISETAS,
  CORES_DE_CABELO,
  CORTES,
  type LinhasDaRotina,
  OCULOS,
  recusaDoHabito,
  TONS,
} from "./dominio.ts";
import { habito, impedimentoDaMarca } from "./lib/entidade.ts";
import { inventario } from "./lib/inventario.ts";
import { habitosDoTitular } from "./lib/leitura.ts";
import {
  aparenciaGuardada,
  mudarPersonagemDeHabitos,
  personagemDeHabitos,
} from "./lib/personagem-servidor.ts";
import { tabelas } from "./lib/tabelas.ts";

/** O que outro módulo pede a Hábitos, sempre pela montagem (ADR 0133). */
export {
  contribuicaoDe,
  habitosQueRecebem,
  recebeContribuicao,
  registrarContribuicao,
  retirarContribuicao,
} from "./lib/contribuicao.ts";

const ESCREVER = "habitos.escrever";
const LER = "habitos.ler";

const editar = (campos: Comando["campos"]): Comando => ({
  operacao: "editar",
  entidade: habito,
  capacidade: ESCREVER,
  ...(campos && { campos }),
});

const criarHabito: Comando = {
  acaoUtil: true,
  operacao: "criar",
  entidade: habito,
  capacidade: ESCREVER,
  campos: novoHabito,
  regra: recusaDoHabito,
};

const editarHabito: Comando = { ...editar(edicaoDeHabito), acaoUtil: true, regra: recusaDoHabito };
const pausarHabito: Comando = { ...editar(pausaDeHabito), acaoUtil: true };
const retomarHabito: Comando = { ...editar(retomadaDeHabito), acaoUtil: true };
const arquivarHabito = editar(arquivamentoDeHabito);
const desarquivarHabito = editar(desarquivamentoDeHabito);
const marcarDia: ComandoComImpedimento = {
  acaoUtil: true,
  ...editar(marcaDoDia),
  impedimento: impedimentoDaMarca,
};
const desmarcarDia = editar(desmarcaDoDia);

const rotinaDeHabitos: Consulta<object, LinhasDaRotina> = {
  capacidade: LER,
  entrada: semEntrada,
  carregar: async (contexto) => ({
    hoje: diaCivilDe(contexto.agora, contexto.fuso),
    fuso: contexto.fuso,
    habitos: await habitosDoTitular(contexto),
  }),
  // A tela monta: assim ela vira o dia e mostra a marca antes da resposta, pela mesma regra.
  montar: (linhas) => linhas,
};

interface LinhaDaLista {
  id: string;
  version: number;
  name: string;
  icon: string;
}

const listaDeHabitos: Consulta<object, LinhaDaLista[]> = {
  capacidade: LER,
  entrada: semEntrada,
  carregar: (contexto) =>
    tabelas(contexto)
      .selectFrom("habits")
      .select(["id", "version", "name", "icon"])
      .where("owner_id", "=", contexto.titular)
      .orderBy("id")
      .execute(),
  montar: (habitos) => ({ habitos }),
};

const detalheDoHabito: Consulta<{ id: string }, unknown> = {
  capacidade: LER,
  entrada: habitoPedido,
  async carregar(contexto, { id }) {
    const lido = await habito.ler(contexto, id as Id);
    if (!lido) return undefined;
    const { name, icon, weekly_target, week_days, paused, archived } = lido.campos;
    return { id, version: lido.versao, name, icon, weekly_target, week_days, paused, archived };
  },
  montar: (linha) => linha ?? null,
};

export const habitosNoServidor = definirServidor({
  id: "habitos",
  desativacao: SO_COMANDOS_E_BLOCOS,
  inventario,
  rotulosDeCapacidade: { [LER]: "Ver hábitos", [ESCREVER]: "Criar e alterar hábitos" },
  comandos: {
    criarHabito,
    editarHabito,
    pausarHabito,
    retomarHabito,
    arquivarHabito,
    desarquivarHabito,
    marcarDia,
    desmarcarDia,
    mudarPersonagemDeHabitos,
  },
  consultas: { rotinaDeHabitos, listaDeHabitos, detalheDoHabito, personagemDeHabitos },
  // Os hábitos vão à cópia do Mac de quem pode ler a rotina (ADR 0079 e 0081).
  copia: [
    { tipo: "habito", consulta: "rotinaDeHabitos", vista: "sync_habit_records" },
    {
      tipo: "personagem_de_habitos",
      consulta: "personagemDeHabitos",
      vista: "sync_habit_characters",
    },
  ],
  dadosDaConta: {
    leitura: {
      personagem: {
        titulo: "Personagem de Hábitos",
        arquivo: "personagem-dos-habitos",
        campos: {
          haircut: {
            rotulo: "Corte",
            codigos: [...CORTES],
            valores: { ondas: "Ondas", cachos: "Cachos", curto: "Curto", longo: "Longo" },
          },
          hair_color: {
            rotulo: "Cor do cabelo",
            codigos: [...CORES_DE_CABELO],
            valores: { preto: "Preto", castanho: "Castanho", ruivo: "Ruivo", prata: "Prata" },
          },
          glasses: {
            rotulo: "Óculos",
            codigos: [...OCULOS],
            valores: { sem: "Sem óculos", redondos: "Redondos", retos: "Retos" },
          },
          tone: {
            rotulo: "Cor da pele do desenho",
            codigos: [...TONS],
            valores: { tom_1: "Papel", tom_2: "Pêssego", tom_3: "Caramelo", tom_4: "Cacau" },
          },
          shirt: {
            rotulo: "Camiseta",
            codigos: [...CAMISETAS],
            valores: { preta: "Preta", anil: "Anil", terracota: "Terracota", verde: "Verde" },
          },
          visible: { rotulo: "Mostrar personagem e postais" },
        },
      },
      habitos: {
        titulo: "Hábitos",
        arquivo: "habitos",
        campos: {
          name: { rotulo: "Nome" },
          icon: {
            rotulo: "Ícone",
            codigos: ["target", "steps", "book", "graduation", "sprout", "flame"],
            valores: {
              target: "Alvo",
              steps: "Passos",
              book: "Livro",
              graduation: "Formatura",
              sprout: "Broto",
              flame: "Chama",
            },
          },
          started_on: { rotulo: "Começou em", formato: "dia" },
        },
      },
      metas: {
        titulo: "Metas dos hábitos",
        arquivo: "metas-dos-habitos",
        campos: {
          habit_id: { rotulo: "Identificador do hábito" },
          effective_from: { rotulo: "Vale desde", formato: "dia" },
          weekly_target: { rotulo: "Vezes por semana" },
          week_days: { rotulo: "Dias escolhidos" },
        },
      },
      marcas: {
        titulo: "Dias marcados",
        arquivo: "dias-marcados",
        campos: {
          habit_id: { rotulo: "Identificador do hábito" },
          marked_on: { rotulo: "Dia marcado", formato: "dia" },
          origin: {
            rotulo: "Origem",
            codigos: ["manual"],
            valores: { manual: "Marcado por você" },
          },
        },
      },
      contribuicoes: {
        titulo: "Dias que o estudo contou",
        arquivo: "dias-do-estudo",
        campos: {
          habit_id: { rotulo: "Identificador do hábito" },
          day: { rotulo: "Dia", formato: "dia" },
          source: { rotulo: "Origem", codigos: ["study"], valores: { study: "Estudo" } },
        },
      },
      paradas: {
        titulo: "Pausas e arquivos",
        arquivo: "pausas-dos-habitos",
        campos: {
          habit_id: { rotulo: "Identificador do hábito" },
          reason: {
            rotulo: "Motivo",
            codigos: ["pause", "archive"],
            valores: { pause: "Pausado", archive: "Arquivado" },
          },
          starts_on: { rotulo: "Começou em", formato: "dia" },
          resumes_on: { rotulo: "Retomado em", formato: "dia" },
        },
      },
    },
    async exportar(contexto) {
      const banco = tabelas(contexto);
      const { titular } = contexto;
      return {
        personagem: await aparenciaGuardada(contexto),
        habitos: await banco
          .selectFrom("habits")
          .select(["id", "version", "name", "icon", sql<string>`started_on::text`.as("started_on")])
          .where("owner_id", "=", titular)
          .orderBy("id")
          .execute(),
        metas: await banco
          .selectFrom("habit_goals")
          .select([
            "habit_id",
            sql<string>`effective_from::text`.as("effective_from"),
            "weekly_target",
            // Por extenso: o número dos bits não diz nada a quem abre o arquivo.
            sql<string | null>`nullif(concat_ws(', ',
              CASE WHEN week_days & 1 <> 0 THEN 'seg' END,
              CASE WHEN week_days & 2 <> 0 THEN 'ter' END,
              CASE WHEN week_days & 4 <> 0 THEN 'qua' END,
              CASE WHEN week_days & 8 <> 0 THEN 'qui' END,
              CASE WHEN week_days & 16 <> 0 THEN 'sex' END,
              CASE WHEN week_days & 32 <> 0 THEN 'sáb' END,
              CASE WHEN week_days & 64 <> 0 THEN 'dom' END
            ), '')`.as("week_days"),
          ])
          .where("owner_id", "=", titular)
          .orderBy("habit_id")
          .orderBy("effective_from")
          .execute(),
        marcas: await banco
          .selectFrom("habit_marks")
          .select(["habit_id", sql<string>`marked_on::text`.as("marked_on"), "origin"])
          .where("owner_id", "=", titular)
          .orderBy("habit_id")
          .orderBy("marked_on")
          .execute(),
        contribuicoes: await banco
          .selectFrom("habit_contributions")
          .select(["habit_id", sql<string>`day::text`.as("day"), "source"])
          .where("owner_id", "=", titular)
          .orderBy("habit_id")
          .orderBy("day")
          .orderBy("reference")
          .execute(),
        paradas: await banco
          .selectFrom("habit_pauses")
          .select([
            "habit_id",
            "reason",
            sql<string>`starts_on::text`.as("starts_on"),
            sql<string | null>`resumes_on::text`.as("resumes_on"),
          ])
          .where("owner_id", "=", titular)
          .orderBy("habit_id")
          .orderBy("starts_on")
          .execute(),
      };
    },
    async excluirDoTitular(contexto) {
      // As filhas primeiro: nenhuma cai sozinha com o hábito.
      for (const tabela of [
        "habit_contributions",
        "habit_marks",
        "habit_goals",
        "habit_pauses",
        "habits",
      ] as const) {
        await tabelas(contexto)
          .deleteFrom(tabela)
          .where("owner_id", "=", contexto.titular)
          .execute();
      }
    },
  },
});
