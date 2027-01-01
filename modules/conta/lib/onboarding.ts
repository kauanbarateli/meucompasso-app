import { instante } from "@app/base/tempo";
import type { ComandoComImpedimento, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { mudancaDoOnboarding, type OnboardingNaTela } from "../contrato.ts";

type Linha = {
  owner_id: string;
  version: number;
  current_step: string;
  completed_steps: string[];
  skipped_steps: string[];
  finished_at: Date | null;
  resume_seen: boolean;
  changed_at: Date;
  changed_channel: "web" | "mac";
};
export async function lerOnboarding({ banco, titular }: Pick<Contexto, "banco" | "titular">) {
  const { rows } =
    await sql<Linha>`SELECT * FROM account_onboarding WHERE owner_id = ${titular}`.execute(banco);
  return rows[0];
}
export function montarOnboarding(linha: Linha | undefined): OnboardingNaTela | null {
  return linha
    ? {
        id: linha.owner_id,
        version: linha.version,
        current_step: linha.current_step as OnboardingNaTela["current_step"],
        completed_steps: linha.completed_steps as OnboardingNaTela["completed_steps"],
        skipped_steps: linha.skipped_steps as OnboardingNaTela["skipped_steps"],
        finished_at: linha.finished_at?.toISOString() ?? null,
        finished: linha.finished_at !== null,
        resume_seen: linha.resume_seen,
      }
    : null;
}
const entidade: Entidade = {
  tipo: "onboarding_conta",
  async ler(contexto, id) {
    if (id !== contexto.titular) return null;
    const linha = await lerOnboarding(contexto);
    if (!linha) return null;
    return {
      versao: linha.version,
      campos: {
        current_step: linha.current_step,
        completed_steps: linha.completed_steps,
        skipped_steps: linha.skipped_steps,
        finished: linha.finished_at !== null,
        resume_seen: linha.resume_seen,
      },
      alteradoEm: instante(linha.changed_at.toISOString()),
      canal: linha.changed_channel,
    };
  },
  async inserir() {
    throw new Error("O onboarding nasce com a conta.");
  },
  async atualizar(contexto, id, { campos, versao, agora, canal }) {
    if (id !== contexto.titular) throw new Error("Onboarding indisponível.");
    const linha = await lerOnboarding(contexto);
    if (!linha) throw new Error("Onboarding indisponível.");
    const novo = mudancaDoOnboarding.parse(campos);
    const concluido = novo.finished ? (linha.finished_at ?? agora) : linha.finished_at;
    await sql`UPDATE account_onboarding SET current_step = ${novo.current_step ?? linha.current_step},
      completed_steps = ${novo.completed_steps ?? linha.completed_steps}, skipped_steps = ${novo.skipped_steps ?? linha.skipped_steps},
      finished_at = ${concluido}, resume_seen = ${novo.resume_seen ?? linha.resume_seen}, version = ${versao}, changed_at = ${agora}, changed_channel = ${canal}
      WHERE owner_id = ${contexto.titular}`.execute(contexto.banco);
  },
  async remover() {
    throw new Error("O onboarding sai com a conta.");
  },
};
export const salvarOnboarding: ComandoComImpedimento = {
  operacao: "editar",
  entidade,
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  campos: mudancaDoOnboarding,
  sigilosos: ["completed_steps", "skipped_steps"],
  async impedimento(contexto, _id, campos) {
    const linha = await lerOnboarding(contexto);
    if (!linha) return { code: "indisponivel", message: "Configuração indisponível." };
    const novo = mudancaDoOnboarding.parse(campos);
    const concluidas = novo.completed_steps ?? linha.completed_steps;
    const puladas = novo.skipped_steps ?? linha.skipped_steps;
    return concluidas.some((etapa) => puladas.includes(etapa as never))
      ? { code: "etapas_invalidas", message: "Uma etapa não pode estar concluída e pulada." }
      : null;
  },
};
