import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Canal, Comando, Contexto, Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { aparenciaDoServico } from "../contrato.ts";

export const APARENCIA_INICIAL_DO_SERVICO = {
  theme: "sistema",
  transparency: true,
  reduce_motion: false,
  version: 1,
} as const;

type Linha = {
  theme: "sistema" | "claro" | "grafite";
  transparency: boolean;
  reduce_motion: boolean;
  version: number;
  changed_at: Date;
  changed_channel: Canal;
};

export async function lerAparencia({ banco, titular }: Contexto): Promise<Linha | undefined> {
  const { rows } = await sql<Linha>`SELECT theme, transparency, reduce_motion, version,
    changed_at, changed_channel FROM appearance WHERE owner_id = ${titular}`.execute(banco);
  return rows[0];
}

const entidade: Entidade = {
  tipo: "aparencia",
  async ler(contexto, id: Id) {
    if (id !== contexto.titular) return null;
    const linha = await lerAparencia(contexto);
    const atual = linha ?? APARENCIA_INICIAL_DO_SERVICO;
    return {
      versao: atual.version,
      campos: {
        theme: atual.theme,
        transparency: atual.transparency,
        reduce_motion: atual.reduce_motion,
      },
      alteradoEm: linha ? instante(linha.changed_at.toISOString()) : contexto.agora,
      canal: linha?.changed_channel ?? "web",
    };
  },
  async inserir() {
    throw new Error("A aparência é alterada pelos Ajustes.");
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    if (id !== contexto.titular) throw new Error("Conta diferente.");
    const anterior = await lerAparencia(contexto);
    const atual = { ...(anterior ?? APARENCIA_INICIAL_DO_SERVICO), ...campos };
    const escolha = aparenciaDoServico.parse(atual);
    await sql`INSERT INTO appearance (owner_id, theme, transparency, reduce_motion, version, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${escolha.theme}, ${escolha.transparency}, ${escolha.reduce_motion}, ${versao}, ${agora}, ${canal})
      ON CONFLICT (owner_id) DO UPDATE SET theme = EXCLUDED.theme, transparency = EXCLUDED.transparency,
      reduce_motion = EXCLUDED.reduce_motion, version = EXCLUDED.version,
      changed_at = EXCLUDED.changed_at, changed_channel = EXCLUDED.changed_channel`.execute(
      contexto.banco,
    );
  },
  async remover() {
    throw new Error("A aparência sai com a conta.");
  },
};

export const mudarAparencia: Comando = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "conta.escrever",
  operacao: "editar",
  campos: aparenciaDoServico.partial(),
  entidade,
};
