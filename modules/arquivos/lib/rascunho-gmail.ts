import { instante } from "@app/base/tempo";
import { anotarNoDiario, type Canal, type Contexto, type Entidade } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";

const endereco = z.email().max(254);
export const rascunhoGmail = z.strictObject({
  connection: z.uuid(),
  to: z.array(endereco).max(50),
  cc: z.array(endereco).max(50),
  subject: z
    .string()
    .max(300)
    .refine((valor) => !/[\r\n\p{Cc}]/u.test(valor)),
  body: z.string().max(50_000),
  attachments: z.array(z.uuid()).max(30),
  thread: z.string().max(200).nullable(),
  message_id: z.string().max(998).nullable(),
  references: z.array(z.string().max(998)).max(50),
});
const campos = z.strictObject({ draft: rascunhoGmail });
const entidade: Entidade = {
  tipo: "rascunhoGmail",
  async ler({ banco, titular }, id) {
    const { rows } = await sql<{
      content: unknown;
      version: number;
      changed_at: Date;
      channel: string;
    }>`
      SELECT content, version, changed_at, channel FROM gmail_drafts
      WHERE owner_id = ${titular} AND id = ${id} FOR UPDATE`.execute(banco);
    const linha = rows[0];
    return linha
      ? {
          versao: linha.version,
          campos: { draft: linha.content },
          alteradoEm: instante(linha.changed_at.toISOString()),
          canal: linha.channel as Canal,
        }
      : null;
  },
  async inserir({ banco, titular }, id, alteracao) {
    const { draft } = campos.parse(alteracao.campos);
    await sql`INSERT INTO gmail_drafts (owner_id, id, content, version, changed_at, channel)
      VALUES (${titular}, ${id}, ${JSON.stringify(draft)}::jsonb, ${alteracao.versao}, ${alteracao.agora}, ${alteracao.canal})`.execute(
      banco,
    );
  },
  async atualizar({ banco, titular }, id, alteracao) {
    const { draft } = campos.parse(alteracao.campos);
    await sql`UPDATE gmail_drafts SET content = ${JSON.stringify(draft)}::jsonb, version = ${alteracao.versao}, changed_at = ${alteracao.agora}, channel = ${alteracao.canal}
      WHERE owner_id = ${titular} AND id = ${id}`.execute(banco);
  },
  async remover({ banco, titular }, id) {
    await sql`DELETE FROM gmail_drafts WHERE owner_id = ${titular} AND id = ${id}`.execute(banco);
  },
};
async function rascunhoOcupado(
  contexto: Parameters<Entidade["ler"]>[0],
  id: import("@app/base/identificadores").Id,
) {
  const { rows } = await sql<{ existe: boolean }>`SELECT EXISTS (
    SELECT 1 FROM external_operations WHERE owner_id = ${contexto.titular}
      AND kind = 'gmail.enviar' AND content->>'target' = ${id}
      AND status NOT IN ('done', 'canceled', 'refused')
  ) AS existe`.execute(contexto.banco);
  return rows[0]?.existe
    ? {
        code: "envio_em_andamento",
        message: "Cancele a proposta ou aguarde a conferência antes de alterar este rascunho.",
      }
    : null;
}
export const comandosDoRascunhoGmail: Record<
  string,
  import("@app/servidor/modulo").ComandoComImpedimento
> = {
  criarRascunhoGmail: {
    soNoAplicativo: true,
    operacao: "criar",
    entidade,
    campos,
    sigilosos: ["draft"],
  },
  editarRascunhoGmail: {
    soNoAplicativo: true,
    operacao: "editar",
    entidade,
    campos,
    sigilosos: ["draft"],
    versaoExata: true,
    impedimento: rascunhoOcupado,
  },
  apagarRascunhoGmail: {
    soNoAplicativo: true,
    operacao: "excluir",
    entidade,
    sigilosos: ["draft"],
    impedimento: rascunhoOcupado,
  },
};
export const consultaDosRascunhosGmail = {
  soNoAplicativo: true as const,
  entrada: z.strictObject({}),
  montar: (linhas: unknown) => linhas,
  async carregar({ banco, titular }: Parameters<Entidade["ler"]>[0]) {
    const { rows } = await sql<{
      id: string;
      version: number;
      content: unknown;
      operacao: string | null;
    }>`
      SELECT d.id, d.version, d.content, (
        SELECT o.id FROM external_operations o WHERE o.owner_id = d.owner_id
          AND o.kind = 'gmail.enviar' AND o.content->>'target' = d.id::text
          AND o.status NOT IN ('done', 'canceled', 'refused')
        ORDER BY o.proposed_at DESC LIMIT 1
      ) AS operacao FROM gmail_drafts d WHERE d.owner_id = ${titular}
      ORDER BY d.changed_at DESC LIMIT 100`.execute(banco);
    return rows.map(({ id, version, content, operacao }) => ({
      id,
      version,
      draft: content,
      operacao,
    }));
  },
};

export interface PortasDoEnvioGmail {
  operacoes: Pick<import("@app/servidor/operacoes").Operacoes, "propor" | "emAberto">;
  contaQueEnvia(contexto: Parameters<Entidade["ler"]>[0], conexao: string): Promise<string | null>;
  anexosDisponiveis: boolean;
}

export function comandoProporEnvioGmail(
  portas?: PortasDoEnvioGmail,
): import("@app/servidor/modulo").ComandoComImpedimento {
  const entrada = z.strictObject({
    draft_id: z.uuid(),
    draft_version: z.number().int().positive(),
  });
  async function proposta(
    contexto: Parameters<Entidade["ler"]>[0],
    campos: Record<string, unknown>,
  ) {
    if (!portas) return null;
    const pedido = entrada.parse(campos);
    const { banco, titular } = contexto;
    const lido = await sql<{
      content: unknown;
      version: number;
    }>`SELECT content, version FROM gmail_drafts
      WHERE owner_id = ${titular} AND id = ${pedido.draft_id} FOR UPDATE`.execute(banco);
    const linha = lido.rows[0];
    if (!linha || linha.version !== pedido.draft_version) return null;
    const draft = rascunhoGmail.parse(linha.content);
    const identificadorDeMensagem = (valor: string) => /^<[^\s<>@]+@[^\s<>@]+>$/.test(valor);
    if (
      Boolean(draft.thread) !== Boolean(draft.message_id) ||
      (draft.thread !== null && !/^[A-Za-z0-9_-]{1,200}$/.test(draft.thread)) ||
      (draft.message_id !== null && !identificadorDeMensagem(draft.message_id)) ||
      (!draft.message_id && draft.references.length > 0) ||
      !draft.references.every(identificadorDeMensagem)
    )
      return null;
    const conta = await portas.contaQueEnvia(contexto, draft.connection);
    if (!conta || !draft.to.length || (draft.attachments.length && !portas.anexosDisponiveis))
      return null;
    const abertas = await portas.operacoes.emAberto(contexto, "gmail.enviar");
    if (abertas.some((item) => item.alvo === pedido.draft_id)) return null;
    const { rows: anexos } = await sql<{
      id: string;
      versao: string;
      nome: string;
      tamanho: number | string;
      tipo: string;
      sha256: string;
    }>`
      SELECT e.id, v.id AS versao, e.name AS nome, v.stored_size AS tamanho,
        v.media_type AS tipo, encode(v.stored_sha256, 'hex') AS sha256
      FROM drive_entries e JOIN stored_objects o ON o.owner_id = e.owner_id AND o.id = e.object_id
      JOIN stored_versions v ON v.owner_id = o.owner_id AND v.id = o.current_version_id AND v.object_id = o.id
      WHERE e.owner_id = ${titular} AND e.id = ANY(${draft.attachments}::uuid[])
        AND e.trash_id IS NULL AND v.status = 'ready'`.execute(banco);
    if (
      new Set(draft.attachments).size !== draft.attachments.length ||
      anexos.length !== draft.attachments.length
    )
      return null;
    const ordenados = draft.attachments.map((id) => anexos.find((item) => item.id === id));
    if (
      ordenados.some((a) => !a) ||
      anexos.reduce((soma, item) => soma + Number(item.tamanho), 0) > 15_000_000
    )
      return null;
    const metadados = ordenados.map((item) => ({ ...item, tamanho: Number(item?.tamanho) }));
    const camposDaMensagem = [
      ["para", JSON.stringify(draft.to)],
      ["cc", JSON.stringify(draft.cc)],
      ["assunto", draft.subject],
      ["texto", draft.body],
      ["conversa", draft.thread],
      ["referencia", draft.message_id],
      ["referencias", JSON.stringify(draft.references)],
      ["anexos", JSON.stringify(metadados)],
    ] as const;
    return {
      conexao: draft.connection,
      conteudo: {
        service: "Gmail",
        title: "Mensagem",
        action: "Enviar",
        account: conta,
        target: pedido.draft_id,
        destination: "Gmail",
        consequence: "A mensagem será enviada e não poderá ser desfeita.",
        undoable: false,
        observed_version: String(linha.version),
        changes: camposDaMensagem.map(([field, after]) => ({ field, before: null, after })),
      },
    };
  }
  return {
    soNoAplicativo: true,
    operacao: "criar",
    campos: entrada,
    async impedimento(contexto, _id, campos) {
      return (await proposta(contexto, campos))
        ? null
        : {
            code: "rascunho_indisponivel",
            message: "Confira a conta, os destinatários e os anexos antes de enviar.",
          };
    },
    entidade: {
      tipo: "propostaEnvioGmail",
      async ler() {
        return null;
      },
      async inserir(contexto, id, { campos }) {
        const montada = await proposta(contexto, campos);
        if (!montada || !portas) throw new Error("O rascunho deixou de estar disponível.");
        await portas.operacoes.propor(contexto, {
          id,
          tipo: "gmail.enviar",
          provedor: "gmail_envio",
          conta: montada.conexao as import("@app/base/identificadores").Id,
          conteudo: montada.conteudo,
        });
      },
      async atualizar() {
        throw new Error("A proposta não é editada.");
      },
      async remover() {
        throw new Error("A proposta não é excluída.");
      },
    },
  };
}

export const consultaDosAnexosGmail = {
  soNoAplicativo: true as const,
  entrada: z.strictObject({}),
  montar: (linhas: unknown) => linhas,
  async carregar({ banco, titular }: Parameters<Entidade["ler"]>[0]) {
    const { rows } = await sql<{ id: string; nome: string; tamanho: string }>`
      SELECT e.id, e.name AS nome, v.stored_size AS tamanho
      FROM drive_entries e JOIN stored_objects o ON o.owner_id = e.owner_id AND o.id = e.object_id
      JOIN stored_versions v ON v.owner_id = o.owner_id AND v.id = o.current_version_id AND v.object_id = o.id
      WHERE e.owner_id = ${titular} AND e.trash_id IS NULL AND v.status = 'ready'
      ORDER BY e.name, e.id LIMIT 500`.execute(banco);
    return rows.map((row) => ({ ...row, tamanho: Number(row.tamanho) }));
  },
};

/** O envio concluído elimina somente o rascunho do titular, na transação do desfecho. */
export async function finalizarRascunhoGmail(
  contexto: Contexto,
  id: import("@app/base/identificadores").Id,
) {
  const { rows } = await sql<{ version: number }>`DELETE FROM gmail_drafts
    WHERE owner_id = ${contexto.titular} AND id = ${id} RETURNING version`.execute(contexto.banco);
  if (rows[0])
    await anotarNoDiario(contexto, [{ tipo: "rascunhoGmail", id, versao: rows[0].version + 1 }]);
}
