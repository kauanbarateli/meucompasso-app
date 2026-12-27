import type { Id } from "@app/base/identificadores";
import type { Consulta } from "@app/servidor/modulo";
import { sql } from "kysely";
import { type ArquivosGoogleLidos, pedidoDeArquivosGoogle } from "../contrato.ts";
import { arquivoGoogleVinculavel } from "./arquivo-google-vinculavel.ts";
import { geracaoDoConteudo } from "./conteudo.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_DRIVE, GOOGLE } from "./google-constantes.ts";
import { lerConexao } from "./linhas.ts";

export function consultaDeArquivosGoogle(
  fontes: FontesDoModulo,
): Consulta<{ conexao: string }, ArquivosGoogleLidos | null> {
  return {
    soNoAplicativo: true,
    entrada: pedidoDeArquivosGoogle,
    async carregar(contexto, { conexao }) {
      const id = conexao as Id;
      const conta = await lerConexao(contexto, id);
      if (
        !conta ||
        conta.servico !== GOOGLE ||
        (await geracaoDoConteudo(contexto, { conexao: id, permissao: CONSULTAR_DRIVE })) === null
      )
        return null;
      const { rows } = await sql<{
        id: Id;
      }>`SELECT id FROM google_drive_items WHERE owner_id = ${contexto.titular}::uuid AND connection_id = ${id}::uuid ORDER BY changed_at DESC, id LIMIT 201`.execute(
        contexto.banco,
      );
      const mais = rows.length > 200;
      const pagina = rows.slice(0, 200);
      const lidos = await arquivoGoogleVinculavel(fontes).ler(
        contexto,
        pagina.map((linha) => linha.id),
      );
      const itens: ArquivosGoogleLidos["itens"] = pagina.map(({ id: local }) => {
        const lido = lidos.get(local);
        if (!lido || "indisponivel" in lido)
          return { id: local, nome: null, destino: null, disponivel: false };
        return { id: local, nome: lido.titulo, destino: lido.destino, disponivel: true };
      });
      return { conta: conta.rotulo, itens, mais };
    },
    montar: (lidos) => lidos,
  };
}
