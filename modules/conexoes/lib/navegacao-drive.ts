import type { Id } from "@app/base/identificadores";
import type { Consulta } from "@app/servidor/modulo";
import type { z } from "zod";
import { pedidoDeNavegacaoGoogle, respostaDeNavegacaoGoogle } from "../contrato.ts";
import { geracaoDoConteudo } from "./conteudo.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_DRIVE_AMPLO, GOOGLE } from "./google-constantes.ts";
import { lerConexao } from "./linhas.ts";
import { chamar, lerCredencial } from "./provedor.ts";

type Entrada = z.infer<typeof pedidoDeNavegacaoGoogle>;
type Resposta = z.infer<typeof respostaDeNavegacaoGoogle>;
export function navegacaoDoDrive(fontes: FontesDoModulo): Consulta<Entrada, Resposta | null> {
  return {
    soNoAplicativo: true,
    entradaNoCorpo: true,
    entrada: pedidoDeNavegacaoGoogle,
    async carregar(contexto, entrada) {
      const provedor = fontes.provedores.get(GOOGLE);
      const id = entrada.conexao as Id;
      const conta = await lerConexao(contexto, id);
      const alvo = { conexao: id, permissao: CONSULTAR_DRIVE_AMPLO };
      const geracao = await geracaoDoConteudo(contexto, alvo);
      if (
        !conta ||
        conta.servico !== GOOGLE ||
        geracao === null ||
        !provedor?.navegarDrive ||
        !provedor.unidadesDrive
      )
        return null;
      const credencial = await lerCredencial(fontes.segredos, contexto, id);
      if (!credencial) return null;
      await fontes.exigirConector?.(GOOGLE);
      const navegar = provedor.navegarDrive;
      const unidades = provedor.unidadesDrive;
      const { rows: referencias } = await contexto.banco
        .selectFrom("google_drive_items")
        .select(["id", "external_id"])
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", id)
        .execute();
      const locais = new Map(
        referencias.map((item) => [item.external_id as string, item.id as string]),
      );
      const resultado = await chamar(
        provedor,
        "navegar_drive",
        fontes,
        async (sinal) => {
          if (entrada.listarUnidades === "true") {
            const pagina = await unidades(credencial.acesso, entrada.pagina, sinal);
            return { arquivos: [], unidades: pagina.unidades, proxima: pagina.proxima };
          }
          const pagina = await navegar(
            credencial.acesso,
            {
              ...(entrada.pasta && { pasta: entrada.pasta }),
              ...(entrada.unidade && { unidade: entrada.unidade }),
              ...(entrada.nome && { nome: entrada.nome }),
              ...(entrada.pagina && { pagina: entrada.pagina }),
            },
            sinal,
          );
          return {
            arquivos: pagina.arquivos.map((arquivo) => ({
              ...arquivo,
              local: locais.get(arquivo.id) ?? null,
            })),
            unidades: [],
            proxima: pagina.proxima,
          };
        },
        respostaDeNavegacaoGoogle,
      );
      if ((await geracaoDoConteudo(contexto, alvo)) !== geracao) return null;
      return resultado;
    },
    montar: (resultado) => resultado,
  };
}
