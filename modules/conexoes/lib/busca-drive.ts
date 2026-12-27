/** A busca só alcança referências escolhidas; os nomes são relidos no provedor. */
import type { Id } from "@app/base/identificadores";
import type { Contexto, FonteDeBusca } from "@app/servidor/modulo";
import { sql } from "kysely";
import { arquivoGoogleVinculavel } from "./arquivo-google-vinculavel.ts";
import type { FontesDoModulo } from "./fontes.ts";

function enderecoSeguro(valor: string) {
  try {
    const url = new URL(valor);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
const palavras = (valor: string) =>
  valor
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

export function arquivosGoogleNaBusca(fontes: FontesDoModulo): FonteDeBusca {
  const vinculavel = arquivoGoogleVinculavel(fontes);
  async function ler(contexto: Contexto, ids: readonly Id[]) {
    if (!ids.length) return [];
    const { rows } = await sql<{ id: Id }>`SELECT id FROM google_drive_items
      WHERE owner_id=${contexto.titular} AND id=ANY(${[...ids]}::uuid[])
        AND status='active' AND connection_id IS NOT NULL`.execute(contexto.banco);
    const visiveis = rows.map(({ id }) => id);
    const mapa = await vinculavel.ler(contexto, visiveis);
    return visiveis.flatMap((id) => {
      const item = mapa.get(id);
      if (!item || "indisponivel" in item) return [];
      const endereco = enderecoSeguro(item.destino);
      return endereco
        ? [
            {
              id,
              titulo: item.titulo,
              texto: "",
              origem: item.situacao,
              mudadoEm: contexto.agora,
              endereco,
            },
          ]
        : [];
    });
  }
  return {
    tipo: "arquivo_google",
    grupo: "Arquivos do Google Drive",
    ordem: 8,
    soNoAplicativo: true,
    destino: { tela: "/drive", parametro: "arquivo" },
    ler,
    async candidatos(contexto, termos, limite) {
      const { rows } = await sql<{ id: Id }>`SELECT id FROM google_drive_items
        WHERE owner_id=${contexto.titular} AND status='active' AND connection_id IS NOT NULL
        ORDER BY changed_at DESC, id`.execute(contexto.banco);
      const lidos = await ler(
        contexto,
        rows.map(({ id }) => id),
      );
      return lidos
        .filter((item) => {
          const partes = palavras(item.titulo);
          return termos.every((termo) => partes.some((p) => p.startsWith(termo)));
        })
        .slice(0, limite)
        .map(({ id }) => id);
    },
    async listar() {
      return [];
    },
  };
}
