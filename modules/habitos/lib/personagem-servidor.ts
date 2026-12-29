/**
 * O personagem de Hábitos, numa linha própria por conta: a escolha não disputa a versão de nenhum
 * hábito (ADR 0144). Sem linha vale o padrão na versão 1, e nada se grava até a pessoa salvar.
 */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Comando, Consulta, Contexto, Entidade } from "@app/servidor/modulo";
import { aparenciaDoPersonagem, semEntrada } from "../contrato.ts";
import { APARENCIA_INICIAL_DO_PERSONAGEM, type AparenciaDoPersonagem } from "../dominio.ts";
import { tabelas } from "./tabelas.ts";

const lerLinha = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("habit_characters")
    .select([
      "haircut",
      "hair_color",
      "glasses",
      "tone",
      "shirt",
      "visible",
      "version",
      "changed_at",
      "changed_channel",
    ])
    .where("owner_id", "=", contexto.titular)
    .executeTakeFirst();

/** Só a escolha, sem os campos técnicos da linha. */
const aparenciaDe = (linha: AparenciaDoPersonagem) => ({
  haircut: linha.haircut,
  hair_color: linha.hair_color,
  glasses: linha.glasses,
  tone: linha.tone,
  shirt: linha.shirt,
  visible: linha.visible,
});

/** O que a conta salvou, para a cópia dos dados; `null` para quem nunca salvou. */
export async function aparenciaGuardada(contexto: Contexto) {
  const linha = await lerLinha(contexto);
  return linha ? aparenciaDe(linha) : null;
}

export const personagemDeHabitos: Consulta<
  object,
  { id: Id; linha: Awaited<ReturnType<typeof lerLinha>> }
> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "habitos.ler",
  entrada: semEntrada,
  carregar: async (contexto) => ({ id: contexto.titular, linha: await lerLinha(contexto) }),
  montar: ({ id, linha }) => ({
    id,
    version: linha?.version ?? 1,
    ...aparenciaDe(linha ?? APARENCIA_INICIAL_DO_PERSONAGEM),
  }),
};

const entidade: Entidade = {
  tipo: "personagem_de_habitos",
  async ler(contexto, id: Id) {
    if (id !== contexto.titular) return null;
    const linha = await lerLinha(contexto);
    return {
      versao: linha?.version ?? 1,
      campos: aparenciaDe(linha ?? APARENCIA_INICIAL_DO_PERSONAGEM),
      alteradoEm: linha ? instante(new Date(linha.changed_at).toISOString()) : contexto.agora,
      canal: linha?.changed_channel ?? "web",
    };
  },
  async inserir() {
    throw new Error("O personagem nasce na primeira escolha.");
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    if (id !== contexto.titular) throw new Error("Conta diferente.");
    const anterior = (await lerLinha(contexto)) ?? APARENCIA_INICIAL_DO_PERSONAGEM;
    const linha = {
      ...aparenciaDoPersonagem.parse({ ...aparenciaDe(anterior), ...campos }),
      version: versao,
      changed_at: agora,
      changed_channel: canal,
    };
    await tabelas(contexto)
      .insertInto("habit_characters")
      .values({ owner_id: contexto.titular, ...linha })
      .onConflict((conflito) => conflito.column("owner_id").doUpdateSet(linha))
      .execute();
  },
  async remover() {
    throw new Error("O personagem sai com a conta.");
  },
};

export const mudarPersonagemDeHabitos: Comando = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "habitos.escrever",
  operacao: "editar",
  campos: aparenciaDoPersonagem.partial(),
  entidade,
};
