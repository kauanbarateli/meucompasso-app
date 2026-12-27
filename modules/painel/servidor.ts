import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { type Contexto, definirServidor, type Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { consultaDoPainel, mudancaDoPainel } from "./contrato.ts";
import { ID_DO_ESTADO_DO_PAINEL } from "./dominio.ts";

type Linha = { state: string; version: number; changed_at: Date; changed_channel: "web" | "mac" };
async function ler({ banco, titular }: Contexto) {
  const resultado = await sql<Linha>`SELECT state, version, changed_at, changed_channel
    FROM panel_profiles WHERE owner_id = ${titular}`.execute(banco);
  return resultado.rows[0];
}
const entidade: Entidade = {
  tipo: "perfis_painel",
  async ler(contexto, id: Id) {
    if (id !== ID_DO_ESTADO_DO_PAINEL) return null;
    const linha = await ler(contexto);
    return {
      versao: linha?.version ?? 1,
      campos: { state: linha?.state ?? null },
      alteradoEm: linha ? instante(linha.changed_at.toISOString()) : contexto.agora,
      canal: linha?.changed_channel ?? "web",
    };
  },
  async inserir() {
    throw new Error("O painel inicial já existe.");
  },
  async atualizar(contexto, id, { campos, agora, versao, canal }) {
    if (id !== ID_DO_ESTADO_DO_PAINEL) throw new Error("Painel inválido.");
    const { state } = mudancaDoPainel.parse(campos);
    await sql`INSERT INTO panel_profiles (owner_id, state, version, changed_at, changed_channel)
      VALUES (${contexto.titular}, ${state}, ${versao}, ${agora}, ${canal})
      ON CONFLICT (owner_id) DO UPDATE SET state = EXCLUDED.state, version = EXCLUDED.version,
      changed_at = EXCLUDED.changed_at, changed_channel = EXCLUDED.changed_channel`.execute(
      contexto.banco,
    );
  },
  async remover() {
    throw new Error("O painel sai com a conta.");
  },
};

export const painelNoServidor = definirServidor({
  id: "painel",
  desativacao: {
    desativavel: false,
    motivo: "O Painel é a tela inicial do aplicativo.",
    foraDaLista: true,
  },
  nuncaDesliga: true,
  inventario: [
    {
      tabela: "public.panel_profiles",
      colunas: {
        owner_id: "identificacao",
        state: "texto",
        version: "tecnico",
        changed_at: "tecnico",
        changed_channel: "tecnico",
      },
      guarda: "Os perfis do Painel, seus nomes e a disposição dos blocos.",
      para: "Lembrar como você organizou o Painel.",
      prazo: "Enquanto a conta existir.",
      recebe: ["hospedagem", "banco"],
    },
  ],
  comandos: {
    mudarPainel: {
      soNoAplicativo: true,
      capacidadeDoAplicativo: "conta.escrever",
      operacao: "editar",
      entidade,
      campos: mudancaDoPainel,
    },
  },
  consultas: {
    perfisDoPainel: {
      soNoAplicativo: true,
      capacidadeDoAplicativo: "conta.ler",
      entrada: consultaDoPainel,
      async carregar(contexto) {
        return ler(contexto);
      },
      montar(linha) {
        return { version: linha?.version ?? 1, state: linha?.state ?? null };
      },
    },
  },
  copia: [{ tipo: "perfis_painel", consulta: "perfisDoPainel", vista: "sync_panel_profiles" }],
  dadosDaConta: {
    leitura: {
      perfis: {
        titulo: "Perfis do Painel",
        arquivo: "perfis-do-painel",
        campos: { state: { rotulo: "Perfis e blocos" } },
      },
    },
    async exportar(contexto) {
      const linha = await ler(contexto);
      return { perfis: linha ? [{ state: linha.state }] : [] };
    },
    async excluirDoTitular(contexto) {
      await sql`DELETE FROM panel_profiles WHERE owner_id = ${contexto.titular}`.execute(
        contexto.banco,
      );
    },
  },
});
