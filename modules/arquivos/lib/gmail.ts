import type { Id } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, type Fuso, instante, intervaloDoDia } from "@app/base/tempo";
import {
  conectorDoGmail,
  LIMITE_DA_PESQUISA_GMAIL,
  RecusaDoGmail,
  type TransporteDoGmail,
} from "@app/conectores/google/gmail";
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
  /** Sem envio montado, a tela não oferece escrever nem responder. */
  somenteLeitura?: boolean;
  /** Nada sai de verdade. A falta vale como envio real: a tela nunca promete que é ensaio à toa. */
  envioSimulado?: boolean;
  /** Renova o acesso vencido antes da chamada; ausente, vale o que está guardado. */
  emDia?(ler: Ler, gravar: Ler, conexao: Id): Promise<void>;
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

/** O transporte de verdade devolve o instante; o dia é o do fuso da pessoa. */
const noDiaDe = (fusoDaConta: Fuso, data: string) =>
  data.length > 10 ? diaCivilDe(instante(data), fusoDaConta) : data;

function limitesDe(depois: string | undefined, antes: string | undefined, fusoDaConta: Fuso) {
  const segundos = (momento: string) => Math.floor(Date.parse(momento) / 1000);
  return {
    desde: depois ? segundos(intervaloDoDia(diaCivil(depois), fusoDaConta).inicio) : null,
    ate: antes ? segundos(intervaloDoDia(diaCivil(antes), fusoDaConta).fim) : null,
  };
}

export function consultasDoGmail(fontes: FontesDoGmail) {
  const conector = conectorDoGmail(fontes.transporte);
  return {
    pesquisarGmail: consultaDeFora<z.infer<typeof pedidoDePesquisaGmail>>({
      soNoAplicativo: true,
      entrada: pedidoDePesquisaGmail,
      async deFora(ler, pedido, contar, gravar) {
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
          return {
            disponivel: true,
            resultados,
            ...(fontes.somenteLeitura && { somente_leitura: true }),
            ...(fontes.envioSimulado && { envio_simulado: true }),
          };
        }

        const fusoDaConta = await ler(async (contexto) => contexto.fuso);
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
            let recusa: RecusaDoGmail["motivo"] | undefined;
            try {
              await fontes.emDia?.(ler, gravar, conta.id);
              const chamou = await fontes.comAcessoDoConector(
                ler,
                { conexao: conta.id, permissao: PERMISSAO },
                async (acesso, geracao) => {
                  const recebidas = await conector
                    .procurar(
                      acesso,
                      {
                        texto: pedido.texto ?? "",
                        remetente: pedido.remetente ?? "",
                        depois: pedido.depois ?? null,
                        antes: pedido.antes ?? null,
                        comAnexo: pedido.comAnexo === "true",
                        limites: limitesDe(pedido.depois, pedido.antes, fusoDaConta),
                      },
                      AbortSignal.timeout(8_000),
                    )
                    .catch((erro) => {
                      // A porta das conexões troca o erro por um genérico: o motivo fica aqui.
                      if (erro instanceof RecusaDoGmail) recusa = erro.motivo;
                      throw erro;
                    });
                  const atual = await ler((contexto) =>
                    fontes.geracaoDoConteudo(contexto, { conexao: conta.id, permissao: PERMISSAO }),
                  );
                  if (atual === geracao) {
                    mensagens = recebidas.map((item) => ({
                      ...item,
                      data: noDiaDe(fusoDaConta, item.data),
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
                ...(mensagens.length >= LIMITE_DA_PESQUISA_GMAIL && { cortada: true }),
              };
            } catch {
              return {
                conta: conta.id,
                nome: conta.nome,
                mensagens: [],
                falha: recusa ?? ("indisponivel" as const),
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
      async deFora(ler, pedido, contar, gravar) {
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
        const fusoDaConta = await ler(async (contexto) => contexto.fuso);
        try {
          await fontes.emDia?.(ler, gravar, conta.id);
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
                  ...(mensagem.resposta &&
                    !fontes.somenteLeitura && { resposta: mensagem.resposta }),
                  assunto: limparDirecaoDoGmail(mensagem.assunto),
                  remetente: limparDirecaoDoGmail(mensagem.remetente),
                  data: noDiaDe(fusoDaConta, mensagem.data),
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
