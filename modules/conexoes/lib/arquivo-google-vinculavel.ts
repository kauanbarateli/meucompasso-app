/** Referências externas de projetos: o nome só é consultado na origem, nunca guardado. */
import type { Id } from "@app/base/identificadores";
import type { Contexto, RegistroVinculado, TipoVinculavel } from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { geracaoDoConteudo } from "./conteudo.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_DRIVE, GOOGLE } from "./google-constantes.ts";
import { lerConexao } from "./linhas.ts";
import { chamar, lerCredencial } from "./provedor.ts";

const resposta = z.discriminatedUnion("situacao", [
  z.object({ situacao: z.literal("indisponivel") }),
  z.object({
    situacao: z.literal("disponivel"),
    arquivo: z.object({
      id: z.string().min(1),
      nome: z.string().min(1),
      tipo: z.string(),
      pasta: z.boolean(),
      link: z.string().url(),
    }),
  }),
]);
type Referencia = { id: Id; connection_id: Id | null; external_id: string };

export function arquivoGoogleVinculavel(fontes: FontesDoModulo): TipoVinculavel {
  async function ler(
    contexto: Contexto,
    ids: readonly Id[],
  ): Promise<ReadonlyMap<Id, RegistroVinculado>> {
    if (!ids.length) return new Map();
    const { rows } =
      await sql<Referencia>`SELECT id, connection_id, external_id FROM google_drive_items
      WHERE owner_id = ${contexto.titular}::uuid AND id = ANY(${[...ids]}::uuid[])`.execute(
        contexto.banco,
      );
    const provedor = fontes.provedores.get(GOOGLE);
    const resultado = new Map<Id, RegistroVinculado>();
    for (const item of rows) {
      const indisponivel: RegistroVinculado = { indisponivel: "sem_acesso" };
      if (!item.connection_id || !provedor?.lerArquivoDrive) {
        resultado.set(item.id, indisponivel);
        continue;
      }
      const conexao = await lerConexao(contexto, item.connection_id);
      const geracao = await geracaoDoConteudo(contexto, {
        conexao: item.connection_id,
        permissao: CONSULTAR_DRIVE,
      });
      if (!conexao || conexao.servico !== GOOGLE || geracao === null) {
        resultado.set(item.id, indisponivel);
        continue;
      }
      let acesso: string | null = null;
      try {
        acesso =
          (await lerCredencial(fontes.segredos, contexto, item.connection_id))?.acesso ?? null;
      } catch {
        /* Uma credencial ilegível não expõe o nome anterior. */
      }
      if (!acesso) {
        resultado.set(item.id, indisponivel);
        continue;
      }
      try {
        await fontes.exigirConector?.(GOOGLE);
      } catch {
        resultado.set(item.id, indisponivel);
        continue;
      }
      const token = acesso;
      const lerArquivo = provedor.lerArquivoDrive;
      const lido = await chamar(
        provedor,
        "ler_arquivo_drive",
        fontes,
        (sinal) => lerArquivo(token, item.external_id, sinal),
        resposta,
      );
      const agora = await geracaoDoConteudo(contexto, {
        conexao: item.connection_id,
        permissao: CONSULTAR_DRIVE,
      });
      if (
        agora !== geracao ||
        !lido ||
        lido.situacao !== "disponivel" ||
        lido.arquivo.pasta ||
        lido.arquivo.id !== item.external_id
      )
        resultado.set(item.id, indisponivel);
      else
        resultado.set(item.id, {
          titulo: lido.arquivo.nome,
          situacao: conexao.rotulo,
          destino: lido.arquivo.link,
        });
    }
    return resultado;
  }
  return {
    tipo: "arquivo_google",
    titulo: "Arquivos do Google Drive",
    icone: "arquivo",
    ler,
    async listar(contexto, limite) {
      const { rows } = await sql<{
        id: Id;
      }>`SELECT id FROM google_drive_items WHERE owner_id = ${contexto.titular}::uuid ORDER BY changed_at DESC, id LIMIT ${limite}`.execute(
        contexto.banco,
      );
      const mapa = await ler(
        contexto,
        rows.map((item) => item.id),
      );
      return rows.flatMap(({ id }) => {
        const dado = mapa.get(id);
        return dado && !("indisponivel" in dado)
          ? [{ id, titulo: dado.titulo, situacao: dado.situacao }]
          : [];
      });
    },
  };
}
