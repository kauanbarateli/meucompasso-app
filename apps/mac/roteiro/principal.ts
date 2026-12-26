/**
 * O pacote do Mac fora do app, só para o roteiro: a ponte é simulada, e atrás dela fica o
 * mesmo adaptador em memória da outra casca. Casca, adaptador da ponte e telas são os do app.
 */

import "@app/ui/estilos.css";
import { fuso, instante } from "@app/base/tempo";
import { FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { AcoesDeTarefasDeProva } from "../../web/roteiro/memoria/acoes-de-tarefas.tsx";
import { SECOES_DE_PROVA, TELAS_DE_PROVA } from "../../web/roteiro/memoria/blocos-de-prova.tsx";
import { comContaSintetica } from "../../web/roteiro/memoria/conta.ts";
import { criarDadosEmMemoria } from "../../web/roteiro/memoria/dados.ts";
import { CascaDoMac } from "../pacote/casca.tsx";
import { TELAS } from "../pacote/painel.ts";

const relogio = { agora: () => instante(new Date().toISOString()) };
const pedido = new URLSearchParams(location.search).get("fuso");
const { porta, controle } = criarDadosEmMemoria(pedido ? fuso(pedido) : null, relogio);
window.memoria = controle;
const servico = comContaSintetica(porta, pedido ? fuso(pedido) : null);

/** O que o roteiro da casca do Mac manda a ponte fazer. */
const ponteSimulada = { semSessao: false };
/** A hora que o "serviço" diz em cada resposta, quando o roteiro quer uma. */
const horaDoServico = new URLSearchParams(location.search).get("hora") ?? undefined;
declare global {
  interface Window {
    ponteSimulada: typeof ponteSimulada;
  }
}
window.ponteSimulada = ponteSimulada;

type Mensagem =
  | { type: "conta" }
  | { type: "consultar"; name: string; params?: Record<string, string> }
  | { type: "enviar"; operation: Operacao };

async function atender(mensagem: Mensagem) {
  try {
    if (ponteSimulada.semSessao) {
      throw new FalhaDeDados("sem_sessao", "Entre de novo para continuar.");
    }
    const feito = { contract: "ponte-mac/v1", ok: true };
    if (mensagem.type === "conta") return { ...feito, account: servico.conta };
    return mensagem.type === "consultar"
      ? { ...feito, data: await servico.consultar(mensagem.name, mensagem.params) }
      : { ...feito, receipt: await servico.enviar(mensagem.operation) };
  } catch (erro) {
    if (!(erro instanceof FalhaDeDados)) throw erro;
    return {
      contract: "ponte-mac/v1",
      ok: false,
      error: { code: erro.codigo, message: erro.message },
    };
  }
}

// Como no app, a mensagem atravessa como cópia, e não por referência.
Object.assign(window, {
  webkit: {
    messageHandlers: {
      ponte: {
        postMessage: async (mensagem: Mensagem) =>
          structuredClone({
            ...(await atender(structuredClone(mensagem))),
            ...(horaDoServico && { server_time: horaDoServico }),
          }),
      },
    },
  },
});

// A mesma casca do app. As telas de prova entram só quando o roteiro pede.
const pedidas = new URLSearchParams(location.search);
const modoDasAcoes = pedidas.get("acoesDeTarefas");
const telas = pedidas.has("blocosDeProva") ? TELAS_DE_PROVA : TELAS;
const telasComAcoes =
  modoDasAcoes &&
  telas.map((tela) =>
    tela.id === "tarefas" || (modoDasAcoes === "painel" && tela.id === "painel")
      ? { ...tela, Tela: () => createElement(AcoesDeTarefasDeProva, { modo: modoDasAcoes }) }
      : tela,
  );
const raiz = document.getElementById("raiz");
if (raiz) {
  createRoot(raiz).render(
    createElement(CascaDoMac, {
      ...(telasComAcoes ? { telas: telasComAcoes } : pedidas.has("blocosDeProva") && { telas }),
      ...(pedidas.has("secoesDeProva") && { secoes: SECOES_DE_PROVA }),
    }),
  );
}
