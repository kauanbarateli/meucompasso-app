import type { Id } from "@app/base/identificadores";
import { conectorDoGmail, type TransporteDoGmail } from "@app/conectores/google/gmail";
import { type Contexto, consultaDeFora, type Ler } from "@app/servidor/modulo";
import type { z } from "zod";
import { pedidoDeMensagemGmail, pedidoDePesquisaGmail } from "../contrato.ts";
import { limparDirecaoDoGmail, prepararMensagemDoGmail } from "./leitura-do-gmail.ts";

const PERMISSAO = "consultar_gmail";
export interface FontesDoGmail {
  contas(contexto: Contexto): Promise<readonly { id: Id; nome: string; reconectar?: boolean }[]>;
  geracaoDoConteudo(
    contexto: Contexto,
    alvo: { conexao: Id; permissao: string },
  ): Promise<number | null>;
  comAcessoDoConector(
    ler: Ler,
    alvo: { conexao: Id; permissao: string },
    usar: (acesso: string, geracao: number) => Promise<void>,
  ): Promise<boolean>;
  transporte: TransporteDoGmail;
  habilitado: boolean;
}
const indisponivel = async () => {
  throw new Error("Indisponível.");
};
/** Sem montagem, o registro declara as consultas, e elas respondem que o Gmail não está aqui. */
export const GMAIL_DESLIGADO: FontesDoGmail = {
  habilitado: false,
  contas: async () => [],
  geracaoDoConteudo: async () => null,
  comAcessoDoConector: async () => false,
  transporte: { procurar: indisponivel, abrir: indisponivel },
};

export function consultasDoGmail(fontes: FontesDoGmail) {
  const conector = conectorDoGmail(fontes.transporte);
  return {
    pesquisarGmail: consultaDeFora<z.infer<typeof pedidoDePesquisaGmail>>({
      soNoAplicativo: true,
      entrada: pedidoDePesquisaGmail,
      async deFora(ler, pedido, contar) {
        if (!fontes.habilitado) return { disponivel: false, resultados: [] };
        const contas = await ler(fontes.contas);
        const escolhidas = contas.filter(
          (conta) => !pedido.contas || pedido.contas.split(",").includes(conta.id),
        );
        if (pedido.listar === "true") {
          const resultados = await Promise.all(
            contas.map(async (conta) => ({
              conta: conta.id,
              nome: conta.nome,
              mensagens: [],
              envio_autorizado:
                (await ler((contexto) =>
                  fontes.geracaoDoConteudo(contexto, {
                    conexao: conta.id,
                    permissao: "enviar_gmail",
                  }),
                )) !== null,
              falha: conta.reconectar
                ? ("reconectar" as const)
                : (await ler((contexto) =>
                      fontes.geracaoDoConteudo(contexto, {
                        conexao: conta.id,
                        permissao: PERMISSAO,
                      }),
                    )) === null
                  ? ("sem_permissao" as const)
                  : null,
            })),
          );
          contar(0);
          return { disponivel: true, resultados };
        }

        const resultados = await Promise.all(
          escolhidas.map(async (conta) => {
            if (conta.reconectar)
              return {
                conta: conta.id,
                nome: conta.nome,
                mensagens: [],
                falha: "reconectar" as const,
              };
            let mensagens: Awaited<ReturnType<typeof conector.procurar>> = [];
            let autorizada = false;
            try {
              const chamou = await fontes.comAcessoDoConector(
                ler,
                { conexao: conta.id, permissao: PERMISSAO },
                async (acesso, geracao) => {
                  const recebidas = await conector.procurar(
                    acesso,
                    {
                      texto: pedido.texto ?? "",
                      remetente: pedido.remetente ?? "",
                      depois: pedido.depois ?? null,
                      antes: pedido.antes ?? null,
                      comAnexo: pedido.comAnexo === "true",
                    },
                    AbortSignal.timeout(8_000),
                  );
                  const atual = await ler((contexto) =>
                    fontes.geracaoDoConteudo(contexto, { conexao: conta.id, permissao: PERMISSAO }),
                  );
                  if (atual === geracao) {
                    mensagens = recebidas.map((item) => ({
                      ...item,
                      assunto: limparDirecaoDoGmail(item.assunto),
                      remetente: limparDirecaoDoGmail(item.remetente),
                      anexos: item.anexos.map((anexo) => ({
                        ...anexo,
                        nome: limparDirecaoDoGmail(anexo.nome),
                      })),
                    }));
                    autorizada = true;
                  }
                },
              );
              return {
                conta: conta.id,
                nome: conta.nome,
                mensagens,
                falha: chamou && autorizada ? null : ("sem_permissao" as const),
              };
            } catch {
              return {
                conta: conta.id,
                nome: conta.nome,
                mensagens: [],
                falha: "indisponivel" as const,
              };
            }
          }),
        );
        contar(escolhidas.length);
        return { disponivel: true, resultados };
      },
    }),
    mensagemGmail: consultaDeFora<z.infer<typeof pedidoDeMensagemGmail>>({
      soNoAplicativo: true,
      entrada: pedidoDeMensagemGmail,
      async deFora(ler, pedido, contar) {
        if (!fontes.habilitado) return null;
        const conta = (await ler(fontes.contas)).find((item) => item.id === pedido.conta);
        if (!conta) return null;
        let resultado: null | {
          resposta?: import("@app/conectores/google/gmail").MetadadosDeRespostaGmail;
          assunto: string;
          remetente: string;
          data: string;
          documento: string;
          links: string[];
          anexos: readonly {
            id: string;
            nome: string;
            tipo: string;
            tamanho: number;
            linkDoDrive: string | null;
          }[];
        } = null;
        try {
          const chamou = await fontes.comAcessoDoConector(
            ler,
            { conexao: conta.id, permissao: PERMISSAO },
            async (acesso, geracao) => {
              const mensagem = await conector.abrir(
                acesso,
                pedido.mensagem,
                AbortSignal.timeout(8_000),
              );
              const atual = await ler((contexto) =>
                fontes.geracaoDoConteudo(contexto, { conexao: conta.id, permissao: PERMISSAO }),
              );
              if (atual !== geracao) throw new Error("A permissão mudou.");
              if (mensagem) {
                resultado = {
                  ...(mensagem.resposta && { resposta: mensagem.resposta }),
                  assunto: limparDirecaoDoGmail(mensagem.assunto),
                  remetente: limparDirecaoDoGmail(mensagem.remetente),
                  data: mensagem.data,
                  ...prepararMensagemDoGmail(mensagem.texto, mensagem.html),
                  anexos: mensagem.anexos.map((anexo) => ({
                    ...anexo,
                    nome: limparDirecaoDoGmail(anexo.nome),
                  })),
                };
              }
            },
          );
          if (!chamou) throw new Error("A permissão não está disponível.");
        } catch {
          throw new Error("Não foi possível consultar o serviço.");
        }
        contar(1);
        return resultado;
      },
    }),
  };
}
