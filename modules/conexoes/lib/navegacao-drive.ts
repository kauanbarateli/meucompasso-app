import type { Id } from "@app/base/identificadores";
import { type Consulta, consultaDeFora } from "@app/servidor/modulo";
import type { z } from "zod";
import { pedidoDeNavegacaoGoogle, respostaDeNavegacaoGoogle } from "../contrato.ts";
import { comAcessoDoConector, geracaoDoConteudo } from "./conteudo.ts";
import { acessoEmDia, chamarODrive, esperaPedida, renovarRecusado } from "./drive-na-origem.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { CONSULTAR_DRIVE_AMPLO, GOOGLE } from "./google-constantes.ts";

type Entrada = z.infer<typeof pedidoDeNavegacaoGoogle>;
type Resposta = z.infer<typeof respostaDeNavegacaoGoogle>;
export function navegacaoDoDrive(fontes: FontesDoModulo): Consulta<Entrada, never> {
  return consultaDeFora<Entrada>({
    soNoAplicativo: true,
    entrada: pedidoDeNavegacaoGoogle,
    async deFora(ler, entrada, _contar, gravar): Promise<Resposta | null> {
      const provedor = fontes.provedores.get(GOOGLE);
      const navegar = provedor?.navegarDrive;
      const unidades = provedor?.unidadesDrive;
      if (!provedor || !navegar || !unidades) return null;
      const id = entrada.conexao as Id;
      const alvo = { conexao: id, permissao: CONSULTAR_DRIVE_AMPLO };
      const origem = async (acesso: string, sinal: AbortSignal) => {
        if (entrada.listarUnidades === "true") {
          const pagina = await unidades(acesso, entrada.pagina, sinal);
          return { arquivos: [], unidades: pagina.unidades, proxima: pagina.proxima };
        }
        const pagina = await navegar(
          acesso,
          {
            ...(entrada.pasta && { pasta: entrada.pasta }),
            ...(entrada.unidade && { unidade: entrada.unidade }),
            ...(entrada.nome && { nome: entrada.nome }),
            ...(entrada.pagina && { pagina: entrada.pagina }),
          },
          sinal,
        );
        return {
          arquivos: pagina.arquivos.map((arquivo) => ({ ...arquivo, local: null })),
          unidades: [],
          proxima: pagina.proxima,
        };
      };
      let chamada: { lido: Resposta | null; recusada: boolean; espera: boolean } | undefined;
      let geracao = 0;
      let usado = "";
      await acessoEmDia(fontes, ler, gravar, id);
      await comAcessoDoConector(
        fontes.segredos,
        ler,
        alvo,
        async (acesso, atual) => {
          geracao = atual;
          usado = acesso;
          chamada = await chamarODrive(
            provedor,
            "navegar_drive",
            fontes,
            (sinal) => origem(acesso, sinal),
            respostaDeNavegacaoGoogle,
          );
        },
        fontes.exigirConector,
      );
      if (chamada?.recusada) await renovarRecusado(fontes, gravar, id, { geracao, acesso: usado });
      if (chamada?.espera) throw esperaPedida();
      const resultado = chamada?.lido;
      if (!resultado) return null;
      // O que já foi escolhido se lê depois, junto da conferência de que o acesso é o mesmo.
      return ler(async (contexto) => {
        if ((await geracaoDoConteudo(contexto, alvo)) !== geracao) return null;
        const referencias = await contexto.banco
          .selectFrom("google_drive_items")
          .select(["id", "external_id"])
          .where("owner_id", "=", contexto.titular)
          .where("connection_id", "=", id)
          .execute();
        const locais = new Map(
          referencias.map((item) => [item.external_id as string, item.id as string]),
        );
        return {
          ...resultado,
          arquivos: resultado.arquivos.map((arquivo) => ({
            ...arquivo,
            local: locais.get(arquivo.id) ?? null,
          })),
        };
      });
    },
  });
}
