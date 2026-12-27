import { transcricoesParaBusca } from "@app/arquivos/servidor";
/** Índice derivado de falas. O texto exibido sempre volta da transcrição ativa. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type { Contexto, FonteDeBusca } from "@app/servidor/modulo";
import { sql } from "kysely";

const palavras = (texto: string) =>
  [
    ...new Set(
      texto
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? [],
    ),
  ]
    .map((palavra) => ` ${palavra}`)
    .join("");

/** Sob a trava do titular, uma revisão ou retirada não pode se atravessar na gravação. */
export async function indexarTranscricao(contexto: Contexto, documento: Id) {
  const { banco, titular } = contexto;
  const [atual] = await transcricoesParaBusca(contexto, [documento], true, true);
  if (!atual) return;
  await sql`DELETE FROM meeting_search_entries WHERE owner_id=${titular} AND transcript_id=${documento}`.execute(
    banco,
  );
  for (let inicio = 0; inicio < atual.content.utterances.length; inicio += 200) {
    const lote = atual.content.utterances.slice(inicio, inicio + 200);
    const valores = lote.map(
      (fala) =>
        sql`(${titular}::uuid, ${documento}::uuid, ${fala.id}::uuid, ${atual.version}, ${palavras(fala.text)})`,
    );
    await sql`INSERT INTO meeting_search_entries(owner_id, transcript_id, id, source_revision, words)
      VALUES ${sql.join(valores)}`.execute(banco);
  }
}

export const falasNaBusca: FonteDeBusca = {
  tipo: "fala_reuniao",
  grupo: "Trechos de reunião",
  ordem: 7,
  capacidade: "arquivos:ler",
  destino: { tela: "/drive", parametro: "transcricao" },
  async candidatos({ banco, titular }, termos, limite) {
    const filtros = sql.join(
      termos.map((termo) => sql`i.words LIKE ${`% ${termo}%`}`),
      sql` AND `,
    );
    const { rows } = await sql<{ id: Id }>`SELECT i.id FROM meeting_search_entries i
      WHERE i.owner_id=${titular} AND ${filtros} ORDER BY i.id LIMIT ${limite}`.execute(banco);
    return rows.map((linha) => linha.id);
  },
  async ler(contexto, ids) {
    const { banco, titular } = contexto;
    if (!ids.length) return [];
    const { rows } = await sql<{ id: Id; transcript_id: Id; source_revision: number }>`
      SELECT id, transcript_id, source_revision FROM meeting_search_entries
      WHERE owner_id=${titular} AND id=ANY(${[...ids]}::uuid[])`.execute(banco);
    const documentos = await transcricoesParaBusca(contexto, [
      ...new Set(rows.map((linha) => linha.transcript_id)),
    ]);
    return rows.flatMap((linha) => {
      const doc = documentos.find(
        (atual) => atual.id === linha.transcript_id && atual.version === linha.source_revision,
      );
      const fala = doc?.content.utterances.find((atual) => atual.id === linha.id);
      if (!doc || !fala) return [];
      const pessoa =
        doc.content.speakers.find((atual) => atual.id === fala.speakerId)?.label ??
        "Falante não identificado";
      const segundos = Math.floor(fala.startMs / 1000);
      const tempo = `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")}`;
      return [
        {
          id: fala.id,
          documento: doc.id,
          titulo: doc.nome,
          texto: fala.text,
          origem: `${pessoa} · ${tempo}`,
          mudadoEm: instante(new Date(doc.modified_at).toISOString()),
        },
      ];
    });
  },
  // O índice das falas é reconstruído pelo trabalho de Reuniões, não pelo trabalho genérico.
  async listar() {
    return [];
  },
};
