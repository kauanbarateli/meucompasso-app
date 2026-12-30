/**
 * O estudo que conta no hábito (ADR 0133). Estudos declara a porta e a montagem a liga: este
 * módulo não conhece Hábitos, e Hábitos não conhece Estudos. A ligação é o consentimento, por
 * curso, e nasce desligada.
 */
import type { Id } from "@app/base/identificadores";
import { type DiaCivil, instante } from "@app/base/tempo";
import type {
  Canal,
  Comando,
  ComandoComImpedimento,
  Contexto,
  Entidade,
  RegistroMudado,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { pedidoAoHabito } from "../dominio.ts";
import { estadoDaSessao } from "./sessao-contrato.ts";

/** O que Estudos pede a quem cuida dos hábitos. */
export interface HabitosDoEstudo {
  /** Os que a pessoa pode escolher agora. */
  opcoes(contexto: Contexto): Promise<readonly { id: Id; nome: string }[]>;
  /** O hábito é da conta, a área está ligada e ele não foi arquivado. */
  recebe(contexto: Contexto, habito: Id): Promise<boolean>;
  contribuicaoDe(contexto: Contexto, referencia: Id): Promise<{ habito: Id; dia: DiaCivil } | null>;
  registrar(
    contexto: Contexto,
    contribuicao: { referencia: Id; habito: Id; dia: DiaCivil },
  ): Promise<readonly RegistroMudado[]>;
  retirar(contexto: Contexto, referencia: Id): Promise<readonly RegistroMudado[]>;
}

interface Ligacao {
  id: string;
  version: number;
  habit_id: string | null;
  changed_at: Date | null;
  changed_channel: Canal | null;
}

/** Curso sem linha responde desligado, na versão 1; curso alheio ou excluído não responde. */
async function ligacaoDoCurso({ banco, titular }: Contexto, curso: Id) {
  return (
    await sql<Ligacao>`
      SELECT c.id, coalesce(l.version, 1) AS version, l.habit_id, l.changed_at, l.changed_channel
        FROM study_courses c
        LEFT JOIN study_habit_links l ON l.owner_id = c.owner_id AND l.course_id = c.id
       WHERE c.owner_id = ${titular} AND c.id = ${curso} AND NOT c.deleted
    `.execute(banco)
  ).rows[0];
}

const ligacao: Entidade = {
  tipo: "habito_do_curso",
  async ler(contexto, id) {
    const lida = await ligacaoDoCurso(contexto, id);
    return lida
      ? {
          versao: lida.version,
          campos: { habit_id: lida.habit_id },
          alteradoEm: lida.changed_at
            ? instante(new Date(lida.changed_at).toISOString())
            : contexto.agora,
          canal: lida.changed_channel ?? "web",
        }
      : null;
  },
  async inserir() {
    throw new Error("A ligação inicial é virtual.");
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    await sql`
      INSERT INTO study_habit_links
        (owner_id, course_id, version, habit_id, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${id}, ${versao}, ${campos.habit_id as string | null},
              ${agora}, ${canal})
      ON CONFLICT (owner_id, course_id) DO UPDATE SET version = EXCLUDED.version,
        habit_id = EXCLUDED.habit_id, changed_at = EXCLUDED.changed_at,
        changed_channel = EXCLUDED.changed_channel
    `.execute(contexto.banco);
  },
  async remover() {
    throw new Error("A ligação sai com a conta.");
  },
};

const indisponivel = {
  code: "habito_indisponivel",
  message: "Este hábito não está disponível para receber o estudo.",
} as const;

/** Ligar é o consentimento, e sempre vem de um pedido da pessoa; desligar não apaga nada. */
export function comandoDeLigacao(habitos?: HabitosDoEstudo): ComandoComImpedimento {
  return {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "conta.escrever",
    operacao: "editar",
    entidade: ligacao,
    campos: z.strictObject({ habit_id: z.uuid().nullable() }),
    async impedimento(contexto, _id, campos) {
      const habito = campos.habit_id as Id | null;
      if (habito === null) return null;
      return (await habitos?.recebe(contexto, habito)) ? null : indisponivel;
    },
  };
}

export const consultaDasLigacoes = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.ler",
  entrada: z.strictObject({}),
  async carregar({ banco, titular }: Contexto) {
    return (
      await sql<{ id: string; version: number; habit_id: string | null }>`
        SELECT course_id AS id, version, habit_id FROM study_habit_links
         WHERE owner_id = ${titular} ORDER BY course_id
      `.execute(banco)
    ).rows;
  },
  montar: (items: { id: string; version: number; habit_id: string | null }[]) => ({ items }),
} as const;

/** A lista de escolha. Sem a porta, não há o que escolher. */
export function consultaDosHabitos(habitos?: HabitosDoEstudo) {
  return {
    soNoAplicativo: true,
    capacidadeDoAplicativo: "conta.ler",
    entrada: z.strictObject({}),
    carregar: async (contexto: Contexto) => (await habitos?.opcoes(contexto)) ?? [],
    montar: (items: readonly { id: Id; nome: string }[]) => ({ items }),
  } as const;
}

export const copiaDasLigacoes = {
  tipo: "habito_do_curso",
  consulta: "ligacoesDeHabito",
  vista: "sync_study_habit_links",
} as const;

export const inventarioDasLigacoes = {
  tabela: "public.study_habit_links",
  colunas: {
    owner_id: "identificacao",
    course_id: "tecnico",
    version: "tecnico",
    habit_id: "tecnico",
    changed_at: "tecnico",
    changed_channel: "tecnico",
  },
  guarda: "Em que hábito o estudo de cada curso conta, quando você liga.",
  para: "Marcar o hábito quando você conclui uma sessão do curso.",
  prazo: "Enquanto a conta existir.",
  recebe: ["hospedagem", "banco"],
} as const;

export const dadosDasLigacoes = {
  leitura: {
    habitos_dos_cursos: {
      titulo: "Estudo que conta em hábito",
      arquivo: "estudo-no-habito",
      campos: {
        course_id: { rotulo: "Identificador do curso" },
        habit_id: { rotulo: "Identificador do hábito" },
      },
    },
  },
  async exportar({ banco, titular }: Contexto) {
    return (
      await sql<{ course_id: string; habit_id: string | null }>`
        SELECT course_id, habit_id FROM study_habit_links
         WHERE owner_id = ${titular} ORDER BY course_id
      `.execute(banco)
    ).rows;
  },
  async excluirDoTitular({ banco, titular }: Contexto) {
    await sql`DELETE FROM study_habit_links WHERE owner_id = ${titular}`.execute(banco);
  },
};

/** Os comandos que concluem uma sessão; corrigir e desfazer só tratam do que já contou. */
const CONCLUEM = ["registrarSessaoEstudo", "encerrarSessaoEstudo"];

async function levarAoHabito(
  contexto: Contexto,
  habitos: HabitosDoEstudo,
  { sessao, estado, concluindo }: { sessao: Id; estado: string; concluindo: boolean },
): Promise<readonly RegistroMudado[]> {
  const { status, day, course_id } = estadoDaSessao.parse(JSON.parse(estado));
  if (status === "andando" || status === "pausada") return [];
  const atual = await habitos.contribuicaoDe(contexto, sessao);
  const curso = await ligacaoDoCurso(contexto, course_id as Id);
  const pedido = pedidoAoHabito({
    situacao: status,
    dia: day as DiaCivil,
    concluindo,
    atual,
    ligado: curso?.habit_id ?? null,
  });
  if (!pedido) return [];
  if (pedido.acao === "retirar") return habitos.retirar(contexto, sessao);
  return habitos.registrar(contexto, {
    referencia: sessao,
    habito: pedido.habito as Id,
    dia: pedido.dia,
  });
}

/** Cada comando da sessão leva o hábito na mesma transação: reenvio devolve o recibo. */
export function comHabitoDoCurso<Nomes extends string>(
  comandos: Record<Nomes, ComandoComImpedimento>,
  habitos: HabitosDoEstudo,
): Record<Nomes, Comando> {
  return Object.fromEntries(
    Object.entries<ComandoComImpedimento>(comandos).map(([nome, comando]) => {
      const concluindo = CONCLUEM.includes(nome);
      const levar = (contexto: Contexto, sessao: Id, campos: Record<string, unknown>) =>
        levarAoHabito(contexto, habitos, {
          sessao,
          estado: campos.state as string,
          concluindo,
        });
      return [
        nome,
        comando.operacao === "criar"
          ? { ...comando, tambemMudamNaCriacao: levar }
          : { ...comando, tambemMudam: levar },
      ];
    }),
  ) as unknown as Record<Nomes, Comando>;
}
