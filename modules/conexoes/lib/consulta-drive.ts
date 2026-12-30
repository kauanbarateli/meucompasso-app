import type { Id } from "@app/base/identificadores";
import { type Consulta, consultaDeForaPeloEndereco } from "@app/servidor/modulo";
import { sql } from "kysely";
import { type ArquivosGoogleLidos, pedidoDeArquivosGoogle } from "../contrato.ts";
import { arquivoGoogleVinculavel } from "./arquivo-google-vinculavel.ts";
import { geracaoDoConteudo } from "./conteudo.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_DRIVE, GOOGLE } from "./google-constantes.ts";
import { lerConexao } from "./linhas.ts";

export function consultaDeArquivosGoogle(
  fontes: FontesDoModulo,
): Consulta<{ conexao: string }, never> {
  return consultaDeForaPeloEndereco<{ conexao: string }>({
    soNoAplicativo: true,
    entrada: pedidoDeArquivosGoogle,
    async deFora(ler, { conexao }, contar, gravar): Promise<ArquivosGoogleLidos | null> {
      const id = conexao as Id;
      const alvo = { conexao: id, permissao: CONSULTAR_DRIVE };
      const escolhidos = await ler(async (contexto) => {
        const conta = await lerConexao(contexto, id);
        if (
          !conta ||
          conta.servico !== GOOGLE ||
          (await geracaoDoConteudo(contexto, alvo)) === null
        )
          return null;
        const { rows } = await sql<{
          id: Id;
        }>`SELECT id FROM google_drive_items WHERE owner_id = ${contexto.titular}::uuid AND connection_id = ${id}::uuid ORDER BY changed_at DESC, id LIMIT 201`.execute(
          contexto.banco,
        );
        return { conta: conta.rotulo, linhas: rows };
      });
      if (!escolhidos) return null;
      const mais = escolhidos.linhas.length > 200;
      const pagina = escolhidos.linhas.slice(0, 200);
      const lidos = await arquivoGoogleVinculavel(fontes).lerNaOrigem(
        ler,
        gravar,
        pagina.map((linha) => linha.id),
      );
      // Desligado o Drive ou a conta durante as chamadas, a lista não sai.
      if ((await ler((contexto) => geracaoDoConteudo(contexto, alvo))) === null) return null;
      const itens: ArquivosGoogleLidos["itens"] = pagina.map(({ id: local }) => {
        const lido = lidos.get(local);
        if (!lido || "indisponivel" in lido)
          return { id: local, nome: null, destino: null, disponivel: false };
        return { id: local, nome: lido.titulo, destino: lido.destino, disponivel: true };
      });
      contar(itens.length);
      return { conta: escolhidos.conta, itens, mais };
    },
  });
}
