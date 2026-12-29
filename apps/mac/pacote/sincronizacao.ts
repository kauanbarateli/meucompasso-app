import { catalogoLocalDaAgenda, comandoParaOServico, reciboParaAFila } from "@app/agenda/local";
import { type Fuso, fuso, instante } from "@app/base/tempo";
import { catalogoLocalDeCaptura } from "@app/captura/local";
import { FalhaDeDados, type FontesDaOperacao } from "@app/cliente/dados";
import {
  type CanalDaPonte,
  type FalhaDaPonte,
  type PortaDeDadosDoMac,
  recusaDoPedido,
} from "@app/cliente/mac";
import { catalogoLocalDaConta, preferenciaInicialDoMenu } from "@app/conta/local";
import { catalogoLocalDeEstudos, preferenciaInicialDeEstudos } from "@app/estudos/local";
import {
  catalogoLocalDeHabitos,
  catalogoLocalDoPersonagem,
  personagemInicialDeHabitos,
} from "@app/habitos/local";
import { catalogoLocalDeNotas } from "@app/notas/local";
import { ID_DO_ESTADO_DO_PAINEL } from "@app/painel/dominio";
import { catalogoLocalDoPainel } from "@app/painel/local";
import { catalogoLocalDeProjetos } from "@app/projetos/local";
import { armazemPersistente, type LinhaDoArmazem } from "@app/sync/armazem";
import { criarCicloDeSincronizacao } from "@app/sync/ciclo";
import { criarMotor, type Resultado } from "@app/sync/motor";
import type {
  Comando,
  PedidoDeEnvio,
  PedidoDeRecebimento,
  Recibo,
  RespostaDeEnvio,
  RespostaDeRecebimento,
  Valor,
} from "@app/sync/protocolo";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { capturasNoServico } from "./capturas-no-envio.ts";

interface PaginaDoArmazem {
  revisao: string;
  linhas: LinhaDoArmazem[];
  proxima: string | null;
  fuso: string;
}

interface RespostaDaPonte<T> {
  contract?: string;
  ok?: boolean;
  data?: T;
  error?: { code: string; message: string };
}

function erroDaPonte(erro: unknown) {
  if (erro instanceof FalhaDeDados) return { code: erro.codigo, message: erro.message };
  return { code: "sem_resposta", message: "O serviço não respondeu." };
}

function sessaoOuTransporteParou(codigo: string) {
  return [
    "sem_internet",
    "sem_resposta",
    "indisponivel",
    "limite",
    "muitas_tentativas",
    "aceite_pendente",
    "sem_sessao",
    "sem_contato",
    "conta_excluida",
    "conta_suspensa",
    "app_desatualizado",
  ].includes(codigo);
}

/** O app usa o mesmo ponto de comandos do navegador, um envelope por pedido. */
export async function enviarLoteDoMac(
  pedido: PedidoDeEnvio,
  enviar: PortaDeDadosDoMac["enviar"],
  exigirTelaLiberada: () => void,
  agora: FontesDaOperacao["relogio"]["agora"],
  aoReceberRecibo: (comando: Comando, recibo: Recibo) => void,
): Promise<RespostaDeEnvio> {
  const results: Extract<RespostaDeEnvio, { results: unknown }>["results"] = [];
  let parada: ReturnType<typeof erroDaPonte> | undefined;
  for (const comando of pedido.commands) {
    if (parada) {
      results.push({ operation_id: comando.operation_id, error: parada });
      continue;
    }
    try {
      exigirTelaLiberada();
      // A fila guarda valor simples; o serviço recebe a forma que a tela mandaria.
      const receipt = (await enviar({
        ...comandoParaOServico(comando),
        created_at: instante(comando.created_at),
      })) as Recibo;
      if (
        receipt.operation_id !== comando.operation_id ||
        receipt.entity_id !== comando.entity_id
      ) {
        throw new FalhaDeDados("sem_resposta", "O recibo não corresponde ao envio.");
      }
      results.push({
        operation_id: comando.operation_id,
        receipt: reciboParaAFila(comando, receipt),
      });
      aoReceberRecibo(comando, receipt);
    } catch (erro) {
      const error = erroDaPonte(erro);
      if (sessaoOuTransporteParou(error.code)) {
        if (!results.length)
          return { contract: pedido.contract, request_id: pedido.request_id, error };
        parada = error;
      }
      results.push({ operation_id: comando.operation_id, error });
    }
  }
  return {
    contract: pedido.contract,
    request_id: pedido.request_id,
    epoch: pedido.epoch,
    server_time: agora(),
    results,
  };
}

export function criarSincronizacaoDoMac(
  canal: CanalDaPonte,
  dados: PortaDeDadosDoMac,
  fontes: FontesDaOperacao,
  aoAtualizar: (resultado: Resultado) => void,
  aoMudar: () => void,
  falhaQueCobre: () => FalhaDaPonte | null,
  /** Cada recibo que chega, para quem precisa da versão que o serviço respondeu. */
  aoReceberRecibo: (comando: Comando, recibo: Recibo) => void = () => {},
) {
  let zona = fuso(Intl.DateTimeFormat().resolvedOptions().timeZone);

  async function pedir<T>(action: string, campos: Record<string, unknown>): Promise<T> {
    const pedido = { contract: "ponte-mac/v1", type: "copia", action, ...campos };
    const recusa = recusaDoPedido(pedido);
    if (recusa) throw new FalhaDeDados(recusa, "Não foi possível preparar o pedido da cópia.");
    const resposta = (await canal.postMessage(pedido)) as RespostaDaPonte<T>;
    if (resposta?.contract === "ponte-mac/v1" && resposta.ok && resposta.data !== undefined) {
      return resposta.data;
    }
    if (resposta?.contract === "ponte-mac/v1" && resposta.error) {
      throw new FalhaDeDados(resposta.error.code, resposta.error.message);
    }
    throw new FalhaDeDados("sem_resposta", "A cópia deste Mac não respondeu.");
  }

  const armazem = armazemPersistente(dados.conta, {
    async carregar() {
      const linhas: LinhaDoArmazem[] = [];
      let depois: string | null = null;
      let revisao: string | null = null;
      do {
        const lida: PaginaDoArmazem = await pedir("motorLer", { depois, revisao });
        if (revisao !== null && revisao !== lida.revisao) {
          throw new FalhaDeDados("copia_mudou", "Os dados mudaram. Confira de novo.");
        }
        linhas.push(...lida.linhas);
        revisao = lida.revisao;
        depois = lida.proxima;
        zona = fuso(lida.fuso);
      } while (depois !== null);
      return { linhas, revisao };
    },
    async gravar(revisao, mudancas) {
      const lida = await pedir<{ revisao: string }>("motorGravar", { revisao, mudancas });
      return lida.revisao;
    },
  });

  function exigirTelaLiberada() {
    const falha = falhaQueCobre();
    if (falha) throw new FalhaDeDados(falha.codigo, falha.mensagem);
  }

  async function receber(recebimento: PedidoDeRecebimento): Promise<RespostaDeRecebimento> {
    try {
      exigirTelaLiberada();
      return (await dados.receberParaSincronizacao(recebimento)) as RespostaDeRecebimento;
    } catch (erro) {
      const error = erroDaPonte(erro);
      if (error.code === "sem_internet" || error.code === "sem_resposta") throw erro;
      return { contract: recebimento.contract, request_id: recebimento.request_id, error };
    }
  }

  const enviar = (pedido: PedidoDeEnvio) =>
    enviarLoteDoMac(
      pedido,
      (operacao) => dados.enviar(operacao),
      exigirTelaLiberada,
      () => fontes.relogio.agora(),
      aoReceberRecibo,
    );

  const motor = criarMotor({
    ...fontes,
    armazem,
    catalogo: {
      ...catalogoLocalDaAgenda,
      ...catalogoLocalDeTarefas,
      ...catalogoLocalDeCaptura,
      ...catalogoLocalDeHabitos,
      ...catalogoLocalDoPersonagem,
      ...catalogoLocalDeEstudos,
      ...catalogoLocalDeNotas,
      ...catalogoLocalDoPainel,
      ...catalogoLocalDaConta,
      ...catalogoLocalDeProjetos,
    },
    registrosIniciais: [
      {
        type: "perfis_painel",
        entity_id: ID_DO_ESTADO_DO_PAINEL,
        version: 1,
        fields: { state: null },
      },
      preferenciaInicialDeEstudos,
      preferenciaInicialDoMenu(dados.conta),
      personagemInicialDeHabitos(dados.conta),
    ],
    transporte: { titular: dados.conta, enviar, receber },
  });
  // O ciclo avisa já na abertura, antes de quem o criou ter a referência: o aviso espera um passo.
  const deslocamento = (
    globalThis as typeof globalThis & {
      __janelaPassivaDoMac?: unknown;
    }
  ).__janelaPassivaDoMac;
  const ciclo = criarCicloDeSincronizacao(motor, aoAtualizar, {
    horaComum: () => Date.parse(fontes.relogio.agora()),
    ...(typeof deslocamento === "number" && { deslocamentoDoAparelhoMs: deslocamento }),
    aoMudar: () => queueMicrotask(aoMudar),
  });
  return {
    ...ciclo,
    visao: motor.visao,
    adotar: motor.adotar,
    desfazer: motor.desfazer,
    resolver: motor.resolver,
    capturas: capturasNoServico(dados, fontes),
    lerMetadado: (chave: string) =>
      armazem.transacao((tx) => tx.marcos().metadados?.[chave] ?? null),
    gravarMetadado: (chave: string, valor: Valor) =>
      armazem.transacao((tx) => {
        tx.marcar({ metadados: { ...tx.marcos().metadados, [chave]: valor } });
      }),
    ultimaLeitura: () => armazem.transacao((tx) => tx.marcos().ultimaLeitura ?? null),
    temLeituraConferida: () => armazem.transacao((tx) => Boolean(tx.marcos().ultimaLeitura)),
    fuso: (): Fuso => zona,
  };
}
