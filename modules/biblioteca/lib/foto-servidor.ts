import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  apagarObjetosPrivados,
  type ComandoComImpedimento,
  type Contexto,
  type Entidade,
  type Transacao,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { mudancaDaFoto } from "../contrato.ts";
import { obras, tabelas, todasAsObras } from "./tabelas.ts";

const finalidade = "capa_livro";

async function entrada(banco: Transacao, titular: Id, objeto: Id) {
  const { rows } = await sql`SELECT 1 FROM works WHERE owner_id = ${titular} AND kind = 'book'
      AND deleted_at IS NULL AND (photo_id = ${objeto} OR pending_photo_id = ${objeto}) LIMIT 1`.execute(
    banco,
  );
  return rows.length ? { nome: "capa.png", cancelada: false } : null;
}

export const fotosDeLivros = {
  [finalidade]: {
    tamanhoMaximo: 10_000_000,
    imagem: true,
    tipos: ["image/jpeg", "image/png"],
    ladoMaximo: 4096,
    lerEntrada: entrada,
    async imagensVisiveis(banco: Transacao, titular: Id, objetos: readonly Id[]) {
      const { rows } = await sql<{ photo_id: string }>`
        SELECT photo_id FROM works WHERE owner_id=${titular} AND kind='book'
          AND deleted_at IS NULL AND photo_id = ANY(${objetos}::uuid[])
      `.execute(banco);
      return new Set(rows.map(({ photo_id }) => photo_id));
    },
  },
};

const foto = (contexto: Contexto, id: Id) =>
  obras(contexto)
    .where("id", "=", id)
    .select([
      "version",
      "photo_id",
      "pending_photo_id",
      "cover_id",
      "changed_at",
      "changed_channel",
    ])
    .executeTakeFirst();

const entidade: Entidade = {
  tipo: "obra",
  async ler(contexto, id) {
    const livro = await foto(contexto, id);
    if (!livro) return null;
    const { version, changed_at, changed_channel, ...campos } = livro;
    return {
      versao: version,
      campos,
      alteradoEm: instante(new Date(changed_at).toISOString()),
      canal: changed_channel,
    };
  },
  async inserir() {
    throw new Error("Escolha um livro já cadastrado.");
  },
  async remover() {
    throw new Error("Use a exclusão da obra.");
  },
  async atualizar(contexto, id, { versao, campos, agora, canal }) {
    const atual = await foto(contexto, id);
    if (!atual) throw new Error("Livro indisponível.");
    const dados = mudancaDaFoto.parse(campos);
    const pronta = dados.photo_id === undefined ? atual.photo_id : dados.photo_id;
    const pendente =
      dados.pending_photo_id === undefined ? atual.pending_photo_id : dados.pending_photo_id;
    await tabelas(contexto)
      .updateTable("works")
      .set({
        photo_id: pronta,
        pending_photo_id: pendente,
        ...(dados.photo_id !== undefined ? { cover_id: null } : {}),
        version: versao,
        changed_at: agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
    await apagarObjetosPrivados(
      contexto,
      [atual.photo_id, atual.pending_photo_id].filter(
        (objeto): objeto is string => objeto !== null && objeto !== pronta && objeto !== pendente,
      ),
      finalidade,
    );
  },
};

export const alterarCapaDoLivro: ComandoComImpedimento = {
  operacao: "editar",
  soNoAplicativo: true,
  capacidadeDoAplicativo: "biblioteca.escrever",
  entidade,
  campos: mudancaDaFoto,
  sigilosos: ["photo_id", "pending_photo_id", "cover_id"],
  // A trava da conta impede reservar o mesmo objeto em dois livros simultaneamente.
  escreveNaConta: true,
  exigeVersaoVista: () => true,
  jaCumprido(atual, campos) {
    return (
      Object.entries(campos).every(([nome, valor]) => atual.campos[nome] === valor) &&
      (campos.photo_id === undefined || atual.campos.cover_id === null)
    );
  },
  async impedimento(contexto, id, campos) {
    const { photo_id, pending_photo_id } = mudancaDaFoto.parse(campos);
    const recusa = { code: "capa_indisponivel", message: "Esta foto ainda não está disponível." };
    const livro = await foto(contexto, id);
    if (!livro) return recusa;
    if (pending_photo_id) {
      const { rows } = await sql`SELECT 1 FROM stored_objects o WHERE o.owner_id=${contexto.titular}
        AND o.id=${pending_photo_id} AND o.purpose=${finalidade} AND o.current_version_id IS NULL
        AND EXISTS (SELECT 1 FROM stored_versions v WHERE v.owner_id=o.owner_id
          AND v.object_id=o.id AND v.status='pending' AND v.expires_at > ${contexto.agora})
        AND NOT EXISTS (SELECT 1 FROM works w WHERE w.owner_id=o.owner_id
          AND (w.photo_id=o.id OR w.pending_photo_id=o.id))`.execute(contexto.banco);
      if (!rows.length) return recusa;
    }
    if (photo_id) {
      if (photo_id !== livro.pending_photo_id || pending_photo_id !== null) return recusa;
      const { rows } = await sql`SELECT 1 FROM stored_objects WHERE owner_id=${contexto.titular}
        AND id=${photo_id} AND purpose=${finalidade} AND current_version_id IS NOT NULL`.execute(
        contexto.banco,
      );
      if (!rows.length) return recusa;
    }
    if (photo_id === null && livro.pending_photo_id && pending_photo_id !== null) return recusa;
    return null;
  },
};

// A troca por capa online ou gravura descarta também o envio que ainda não terminou.
// Ao excluir o livro, só a reserva sai. A foto vale durante os primeiros 30 dias.
export async function soltarFoto(contexto: Contexto, id: Id, manterAtual = false) {
  const linha = await todasAsObras(contexto)
    .select(["photo_id", "pending_photo_id"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!linha) return;
  const ids = [manterAtual ? null : linha.photo_id, linha.pending_photo_id].filter(
    (objeto): objeto is string => objeto !== null,
  );
  if (!ids.length) return;
  await tabelas(contexto)
    .updateTable("works")
    .set({
      ...(manterAtual ? {} : { photo_id: null }),
      pending_photo_id: null,
    })
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .execute();
  await apagarObjetosPrivados(contexto, ids, finalidade);
}

export async function limparFotos(contexto: Contexto) {
  const { banco, titular, agora } = contexto;
  await sql`UPDATE works SET photo_id=NULL WHERE owner_id=${titular} AND photo_id IS NOT NULL
      AND deleted_at < ${agora}::timestamptz - interval '30 days'`.execute(banco);
  await sql`UPDATE works w SET pending_photo_id=NULL FROM stored_objects o
      WHERE w.owner_id=${titular} AND w.owner_id=o.owner_id AND w.pending_photo_id=o.id
      AND o.purpose=${finalidade} AND o.created_at < ${agora}::timestamptz - interval '24 hours'`.execute(
    banco,
  );
  const { rows } = await sql<{
    id: string;
  }>`SELECT o.id FROM stored_objects o WHERE o.owner_id=${titular}
      AND o.purpose=${finalidade} AND o.created_at < ${agora}::timestamptz - interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM works w WHERE w.owner_id=o.owner_id
        AND (w.photo_id=o.id OR w.pending_photo_id=o.id))`.execute(banco);
  await apagarObjetosPrivados(
    contexto,
    rows.map(({ id }) => id),
    finalidade,
  );
}

export async function apagarFotosDaConta(contexto: Contexto) {
  const { rows } = await sql<{
    id: string;
  }>`SELECT id FROM stored_objects WHERE owner_id=${contexto.titular} AND purpose=${finalidade}`.execute(
    contexto.banco,
  );
  await apagarObjetosPrivados(
    contexto,
    rows.map(({ id }) => id),
    finalidade,
  );
}
