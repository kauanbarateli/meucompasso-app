/**
 * O pacote do Mac fora do app, só para o roteiro: a ponte é simulada, e atrás dela fica o
 * mesmo adaptador em memória da outra casca. Casca, adaptador da ponte e telas são os do app.
 */

import "@app/ui/estilos.css";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso, instante } from "@app/base/tempo";
import { FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { observarErrosDaInterface } from "@app/cliente/diagnostico";
import { useProtegerRascunho } from "@app/cliente/interface";
import { canalDoApp, relatarDiagnosticoDoMac } from "@app/cliente/mac";
import type { AlteracaoDoArmazem, LinhaDoArmazem } from "@app/sync/armazem";
import type { PedidoDeRecebimento } from "@app/sync/protocolo";
import { criarServidorEmMemoria } from "@app/sync/servidor";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";
import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { AcoesDeTarefasDeProva } from "../../web/roteiro/memoria/acoes-de-tarefas.tsx";
import { SECOES_DE_PROVA, TELAS_DE_PROVA } from "../../web/roteiro/memoria/blocos-de-prova.tsx";
import { comContaSintetica } from "../../web/roteiro/memoria/conta.ts";
import { criarDadosEmMemoria } from "../../web/roteiro/memoria/dados.ts";
import { CascaDoMac } from "../pacote/casca.tsx";
import { TELAS } from "../pacote/painel.tsx";

const relogio = { agora: () => instante(new Date().toISOString()) };
const pedido = new URLSearchParams(location.search).get("fuso");
const { porta, controle } = criarDadosEmMemoria(pedido ? fuso(pedido) : null, relogio);
window.memoria = controle;
const servico = comContaSintetica(porta, pedido ? fuso(pedido) : null);

/**
 * O que o roteiro da casca do Mac manda a ponte fazer. A situação do acesso e o aceite ficam na
 * sessão do navegador, para valerem depois de uma recarga, como no app.
 */
const busca = new URLSearchParams(location.search);
if (busca.has("consumo")) {
  // No app, o Swift entrega a preferência anônima da instalação antes de carregar a página.
  Object.defineProperty(globalThis, "__janelaPassivaDoMac", { value: 90_000 });
}
type SituacaoSimulada = { status: string; notice?: string };
const lerAcesso = (): SituacaoSimulada => {
  const guardado = sessionStorage.getItem("acesso-simulado");
  if (guardado) return JSON.parse(guardado) as SituacaoSimulada;
  const aviso = busca.get("aviso");
  return { status: busca.get("acesso") ?? "automatico", ...(aviso && { notice: aviso }) };
};
let segurarEnvio = false;
let envioSegurado: (() => void) | undefined;
// A cópia simples pode responder depois de a fila estar disponível, como na ponte nativa.
let liberarCopia: () => void;
const copiaPresa =
  busca.has("segurarCopia") &&
  new Promise<void>((resolve) => {
    liberarCopia = resolve;
  });
const ponteSimulada = {
  soltarCopia() {
    if (copiaPresa) liberarCopia();
  },
  tamanhoDaFila() {
    return [...linhasDoSync.keys()].filter((id) => id.startsWith("fila.")).length;
  },
  segurarProximoEnvio() {
    segurarEnvio = true;
  },
  temEnvioSegurado() {
    return envioSegurado !== undefined;
  },
  entregarEnvio() {
    envioSegurado?.();
    envioSegurado = undefined;
  },
  semSessao: false,
  /** A próxima entrada ou cadastro responde esta recusa. */
  recusaDaEntrada: null as null | Record<string, unknown>,
  /** A próxima entrada ou cadastro fica no caminho até ser cancelada. */
  segurarEntrada: false,
  /** Vencido o prazo sem contato: o app cobre pedindo internet. */
  semContato: false,
  /** O que o app diz dos alertas deste Mac. */
  alertas: { permissao: "indefinida", ligados: true, titulo: false },
  /** O que o app contaria na fila ao sair da conta. Enviar, aqui, é o roteiro baixar o número. */
  pendencias: 0 as number | null,
  saidas: [] as (number | null)[],
  /** O serviço recusa a versão do app. */
  appAntigo: false,
  /** A versão que o app diz ter achado, e quantas vezes o pacote foi aberto. */
  atualizacao: {
    versao: null as string | null,
    adiada: false,
    impedimento: null as string | null,
    abertas: 0,
  },
  semInternet: busca.get("semInternet") === "sim",
  /** Depois de uma atualização do app, o Chaveiro nega a chave da cópia até a pessoa liberar. */
  chaveTrancada: busca.get("chave")?.startsWith("trancada") ?? false,
  horaDoServico: busca.get("hora") ?? undefined,
  /** A entrada no navegador terminou com uma conta que não é a da tela. */
  entrouOutraConta: false,
  pedidos: [] as string[],
  pedidosDeRede: [] as string[],
  /** Os nomes das consultas, para a falha do consumo dizer quais saíram. */
  consultas: [] as string[],
  precisaRenovar() {
    return Date.now() >= acessoSimuladoVence - 60_000;
  },
  acessar(situacao: SituacaoSimulada) {
    sessionStorage.setItem("acesso-simulado", JSON.stringify(situacao));
  },
  aceitar() {
    sessionStorage.setItem("aceite-simulado", "feito");
  },
  /** Um texto novo passa a valer com o app aberto. */
  pedirAceite() {
    sessionStorage.setItem("aceite-simulado", "pendente");
  },
};
/** A entrada segurada: chamar é o app a devolvendo cancelada. */
let cancelarSegurada: (() => void) | undefined;
const aceitePendente = () => {
  const guardado = sessionStorage.getItem("aceite-simulado");
  return guardado === "pendente" || (guardado !== "feito" && busca.get("aceite") === "pendente");
};
/** A hora que o "serviço" diz em cada resposta, quando o roteiro quer uma. */
const horaDaCopia = busca.get("hora") ?? undefined;
declare global {
  interface Window {
    ponteSimulada: typeof ponteSimulada;
    avisosDeDiagnosticoDeProva: unknown[];
  }
}
window.ponteSimulada = ponteSimulada;

const idsDoSync = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes),
});
const servidorDoSync = criarServidorEmMemoria({
  relogio,
  catalogo: catalogoLocalDeTarefas,
  ler: (_comando, campos) => campos,
});
const sessaoDoSync = servidorDoSync.abrirSessao("conta-a");
const linhasDoSync = new Map<string, LinhaDoArmazem["valor"]>();
let revisaoDoSync = idsDoSync.novo();
/** Só no roteiro com dados sintéticos, o armazém sobrevive ao fechamento da página. */
const guardarOArmazem = busca.get("armazem") === "persistente";
const armazemGuardado = guardarOArmazem && localStorage.getItem("armazem-do-motor");
if (armazemGuardado) {
  const lido = JSON.parse(armazemGuardado) as {
    revisao: typeof revisaoDoSync;
    linhas: [string, LinhaDoArmazem["valor"]][];
  };
  revisaoDoSync = lido.revisao;
  for (const [id, valor] of lido.linhas) linhasDoSync.set(id, valor);
}
// O emissor sintético do teste nativo dá validade de uma hora; a margem é de um minuto.
let acessoSimuladoVence = Date.now() + 60 * 60_000;

type Mensagem =
  | {
      type:
        | "acesso"
        | "entrar"
        | "cancelarEntrada"
        | "abrirAceite"
        | "abrirDriveGoogle"
        | "abrirAgendaGoogle"
        | "abrirCriacaoDeConta"
        | "abrirConfirmacaoDeEmail"
        | "abrirConexoes";
    }
  | { type: "entradaDoApp" }
  | {
      type: "conectarPorChave";
      input: {
        servico: string;
        chave: string;
        permissoes: string[];
        reconectar?: string;
        trazer?: true;
      };
    }
  | { type: "diagnostico"; code: string; screen: string }
  | { type: "entrarComSenha" | "criarConta"; input: { email: string; senha: string } }
  | { type: "recuperarSenha"; input: { email: string } }
  | { type: "abrirDocumento"; document: "termos" | "privacidade" }
  | {
      type: "copia";
      preferencia?: unknown;
      action:
        | "menuLer"
        | "menuGuardar"
        | "situacao"
        | "ler"
        | "recuperar"
        | "motorLer"
        | "motorGravar"
        | "motorReceber";
      recebimento?: PedidoDeRecebimento;
      revisao?: string;
      mudancas?: AlteracaoDoArmazem[];
    }
  | { type: "conta" }
  | { type: "saida"; action: "situacao" | "sair"; pendencias?: number | null }
  | { type: "atualizacao"; action: "situacao" | "atualizar" | "adiar" }
  | {
      type: "alertas";
      action: "situacao" | "pedir" | "ligar" | "desligar" | "mostrarTitulo" | "esconderTitulo";
    }
  | { type: "consultar"; name: string; params?: Record<string, string>; doLote?: true }
  | { type: "consultarLote"; queries: { name: string; params?: Record<string, string> }[] }
  | { type: "preverExtrato"; body: unknown }
  | { type: "enviar"; operation: Operacao };

type Resposta = { ok: boolean; data?: unknown; error?: unknown };

async function atender(mensagem: Mensagem): Promise<Resposta & Record<string, unknown>> {
  ponteSimulada.pedidos.push(mensagem.type);
  if (mensagem.type === "consultar") ponteSimulada.consultas.push(mensagem.name);
  // O que veio de um lote já foi contado nele: a rede é um pedido só.
  if (
    (mensagem.type === "consultar" && !mensagem.doLote) ||
    mensagem.type === "consultarLote" ||
    mensagem.type === "preverExtrato" ||
    mensagem.type === "enviar" ||
    (mensagem.type === "copia" && mensagem.action === "motorReceber")
  ) {
    if (
      (busca.has("consumo") || busca.has("validade")) &&
      !ponteSimulada.semInternet &&
      ponteSimulada.precisaRenovar()
    ) {
      ponteSimulada.pedidosDeRede.push("renovacao");
      acessoSimuladoVence = Date.now() + 60 * 60_000;
    }
    ponteSimulada.pedidosDeRede.push(mensagem.type === "copia" ? mensagem.action : mensagem.type);
  }
  const sobreOAcesso = { contract: "ponte-mac/v1", ok: true };
  if (mensagem.type === "diagnostico") {
    window.avisosDeDiagnosticoDeProva?.push({ code: mensagem.code, screen: mensagem.screen });
    return sobreOAcesso;
  }
  // Cada uma passa pelo `postMessage` de agora: o roteiro que intercepta uma consulta a alcança.
  if (mensagem.type === "consultarLote") {
    const { webkit } = window as unknown as {
      webkit: { messageHandlers: { ponte: { postMessage(m: Mensagem): Promise<Resposta> } } };
    };
    const respostas = await Promise.all(
      mensagem.queries.map((uma) =>
        webkit.messageHandlers.ponte.postMessage({
          contract: "ponte-mac/v1",
          type: "consultar",
          ...uma,
          doLote: true,
        } as Mensagem),
      ),
    );
    return {
      ...sobreOAcesso,
      data: respostas.map(({ ok, data, error }) => (ok ? { data } : { error })),
    };
  }
  // Como no app, a conta de ensaio não tem o que pedir ao navegador.
  if (mensagem.type === "entrar" && lerAcesso().status !== "automatico") {
    ponteSimulada.acessar({ status: "entrando" });
  }
  // Entrou outra conta: o app troca a janela web. Aqui, a página é largada do mesmo jeito.
  if (mensagem.type === "acesso" && ponteSimulada.entrouOutraConta) {
    ponteSimulada.entrouOutraConta = false;
    ponteSimulada.semSessao = false;
    ponteSimulada.acessar({ status: "conectado" });
    location.replace("/?acesso=conectado");
  }
  // Cancelar depois de a entrada terminar não desfaz nada, como no app.
  if (mensagem.type === "cancelarEntrada") {
    cancelarSegurada?.();
    cancelarSegurada = undefined;
    if (lerAcesso().status !== "conectado") ponteSimulada.acessar({ status: "entrada" });
  }
  if (
    [
      "acesso",
      "entrar",
      "cancelarEntrada",
      "abrirAceite",
      "abrirDriveGoogle",
      "abrirAgendaGoogle",
      "abrirCriacaoDeConta",
      "abrirConfirmacaoDeEmail",
      "abrirConexoes",
    ].includes(mensagem.type)
  ) {
    return { ...sobreOAcesso, access: lerAcesso() };
  }
  // A entrada com a senha. A recusa tem o formato do contrato; o sucesso, o do acesso.
  if (mensagem.type === "entradaDoApp") {
    const textos = [
      { documento: "termos", versao: 1 },
      { documento: "privacidade", versao: 1 },
    ];
    const envio = busca.get("envio") === "desligado" && { envio: "desligado" };
    const data = { cadastro: busca.get("cadastro") ?? "aberto", textos, ...envio };
    return { ...sobreOAcesso, data };
  }
  if (mensagem.type === "entrarComSenha" || mensagem.type === "criarConta") {
    if (ponteSimulada.segurarEntrada) {
      ponteSimulada.segurarEntrada = false;
      await new Promise<void>((cancelada) => {
        cancelarSegurada = cancelada;
      });
      return { ...sobreOAcesso, access: { status: "entrada" } };
    }
    const marcada = ponteSimulada.recusaDaEntrada;
    ponteSimulada.recusaDaEntrada = null;
    if (marcada) return { contract: "ponte-mac/v1", ok: false, error: marcada };
    const recusa =
      mensagem.input.senha === "senha sintética errada"
        ? { code: "credenciais", message: "E-mail ou senha incorretos." }
        : mensagem.input.email === "repetida@exemplo.invalid"
          ? { code: "email_em_uso", message: "Este e-mail já tem uma conta." }
          : null;
    if (recusa) return { contract: "ponte-mac/v1", ok: false, error: recusa };
    ponteSimulada.acessar({ status: "conectado" });
    return { ...sobreOAcesso, access: lerAcesso() };
  }
  if (mensagem.type === "recuperarSenha") return { ...sobreOAcesso };
  // Como no app: com a senha a caminho, qualquer resposta sobre o acesso diz "entrando".
  if (mensagem.type === "abrirDocumento") {
    const access = cancelarSegurada ? { status: "entrando" } : lerAcesso();
    return { ...sobreOAcesso, access };
  }
  if (mensagem.type === "alertas") {
    const { alertas } = ponteSimulada;
    if (mensagem.action === "pedir") alertas.permissao = "concedida";
    if (mensagem.action === "ligar") alertas.ligados = true;
    if (mensagem.action === "desligar") alertas.ligados = false;
    if (mensagem.action === "mostrarTitulo") alertas.titulo = true;
    if (mensagem.action === "esconderTitulo") alertas.titulo = false;
    return { ...sobreOAcesso, data: { ...alertas } };
  }
  if (mensagem.type === "atualizacao") {
    // Como no app: "Depois" adia, e um impedimento volta como erro, com a frase.
    const nova = ponteSimulada.atualizacao;
    if (mensagem.action === "adiar") nova.adiada = true;
    if (mensagem.action === "atualizar") {
      if (nova.impedimento) {
        const error = { code: "indisponivel", message: nova.impedimento };
        return { contract: "ponte-mac/v1", ok: false, error };
      }
      nova.abertas += 1;
    }
    return { ...sobreOAcesso, data: { versao: nova.versao, adiada: nova.adiada } };
  }
  if (mensagem.type === "saida") {
    const { pendencias } = ponteSimulada;
    if (mensagem.action === "situacao")
      return { ...sobreOAcesso, data: { pendencias, saiu: false } };
    // Como no app: o que apareceu depois da escolha não foi confirmado.
    const vistas = mensagem.pendencias ?? null;
    const saiu = vistas === null || (pendencias !== null && pendencias <= vistas);
    if (saiu) ponteSimulada.saidas.push(vistas);
    return { ...sobreOAcesso, data: { pendencias: saiu ? 0 : pendencias, saiu } };
  }
  if (mensagem.type === "copia") {
    if (ponteSimulada.chaveTrancada) {
      // Como no app: sem a chave, o motor não abre e a casca diz que a chave está bloqueada.
      const comFila = busca.get("chave") === "trancada-com-fila";
      if (mensagem.action === "recuperar") ponteSimulada.chaveTrancada = false;
      else {
        const falhar = (code: string) => ({
          contract: "ponte-mac/v1",
          ok: false,
          error: { code, message: "A cópia deste Mac está trancada." },
        });
        if (mensagem.action?.startsWith("motor"))
          return falhar(comFila ? "copia_trancada_com_fila" : "copia_trancada");
        if (mensagem.action === "situacao" || mensagem.action === "ler")
          return {
            ...sobreOAcesso,
            data: { situacao: "chave_bloqueada", pendencias: comFila ? 1 : 0 },
          };
        return falhar("sem_resposta");
      }
    }
    if (mensagem.action === "menuGuardar") {
      sessionStorage.setItem("menu-da-copia", JSON.stringify(mensagem.preferencia));
      return { ...sobreOAcesso, data: null };
    }
    if (mensagem.action === "menuLer") {
      return {
        ...sobreOAcesso,
        data: JSON.parse(sessionStorage.getItem("menu-da-copia") ?? "null"),
      };
    }
    if (busca.has("consumo") && mensagem.action === "motorLer")
      return {
        ...sobreOAcesso,
        data: {
          revisao: revisaoDoSync,
          linhas: [...linhasDoSync].map(([id, valor]) => ({ id, valor })),
          proxima: null,
          fuso: "America/Sao_Paulo",
        },
      };
    if (busca.has("consumo") && mensagem.action === "motorGravar") {
      if (mensagem.revisao !== revisaoDoSync)
        return {
          contract: "ponte-mac/v1",
          ok: false,
          error: { code: "copia_mudou", message: "Revisão mudou." },
        };
      for (const mudanca of mensagem.mudancas ?? []) {
        if (mudanca.tipo === "gravar") linhasDoSync.set(mudanca.id, structuredClone(mudanca.valor));
        else if (mudanca.tipo === "apagar") linhasDoSync.delete(mudanca.id);
        else if (mudanca.tipo === "descartar_carga") {
          for (const id of linhasDoSync.keys())
            if (id.startsWith("carga.")) linhasDoSync.delete(id);
        } else {
          for (const id of linhasDoSync.keys())
            if (id.startsWith("copia.")) linhasDoSync.delete(id);
          for (const [id, valor] of [...linhasDoSync])
            if (id.startsWith("carga.")) {
              linhasDoSync.set(`copia.${id.slice(6)}`, valor);
              linhasDoSync.delete(id);
            }
        }
      }
      revisaoDoSync = idsDoSync.novo();
      if (guardarOArmazem)
        localStorage.setItem(
          "armazem-do-motor",
          JSON.stringify({ revisao: revisaoDoSync, linhas: [...linhasDoSync] }),
        );
      return { ...sobreOAcesso, data: { revisao: revisaoDoSync } };
    }
    if (busca.has("consumo") && mensagem.action === "motorReceber" && mensagem.recebimento) {
      if (ponteSimulada.semInternet)
        return {
          contract: "ponte-mac/v1",
          ok: false,
          error: { code: "sem_internet", message: "Sem internet." },
        };
      // O cursor do serviço de mentira tem ":", que a ponte recusa; o do serviço de verdade não.
      const { cursor } = mensagem.recebimento;
      const lido = servidorDoSync.receber(sessaoDoSync, {
        ...mensagem.recebimento,
        cursor: cursor && atob(cursor.replaceAll("-", "+").replaceAll("_", "/")),
      });
      if ("cursor" in lido && lido.cursor)
        lido.cursor = btoa(lido.cursor)
          .replaceAll("+", "-")
          .replaceAll("/", "_")
          .replaceAll("=", "");
      return { ...sobreOAcesso, data: lido };
    }
    const hora = horaDaCopia ?? new Date().toISOString();
    const situacao = ponteSimulada.semInternet
      ? { situacao: "dados_de", hora }
      : { situacao: "ao_vivo" };
    if (mensagem.action !== "ler") return { ...sobreOAcesso, data: situacao };
    if (copiaPresa) await copiaPresa;
    return {
      ...sobreOAcesso,
      data: {
        leitura: "1d9f1dbc-36fe-4586-96ba-b231c38f2952",
        hora,
        fuso: "America/Sao_Paulo",
        // A tarefa pendente ainda não faz parte da cópia confirmada.
        tarefas: guardarOArmazem
          ? []
          : [
              {
                id: "01990000-0000-7000-8000-000000000011",
                version: 1,
                title: "Tarefa guardada neste Mac",
                description: "Descrição sintética",
                due_on: "2026-01-01",
                due_time: null,
                status: "open",
                completed_at: null,
              },
            ],
        proxima: null,
      },
    };
  }
  try {
    if (ponteSimulada.semContato) {
      throw new FalhaDeDados("sem_contato", "Conecte à internet para continuar.");
    }
    if (ponteSimulada.semSessao) {
      throw new FalhaDeDados("sem_sessao", "Entre de novo para continuar.");
    }
    const feito = { contract: "ponte-mac/v1", ok: true };
    if (mensagem.type !== "conta" && ponteSimulada.appAntigo) {
      throw new FalhaDeDados("app_desatualizado", "Atualize o app para continuar.");
    }
    if (mensagem.type !== "conta" && ponteSimulada.semInternet) {
      throw new FalhaDeDados("sem_internet", "Sem internet.");
    }
    // Como no serviço: sem o aceite, nem lê nem grava.
    if (mensagem.type !== "conta" && aceitePendente()) {
      throw new FalhaDeDados("aceite_pendente", "Há um texto novo para aceitar.");
    }
    if (mensagem.type === "conta") return { ...feito, account: servico.conta };
    if (ponteSimulada.semInternet) {
      throw new FalhaDeDados("sem_internet", "Sem internet. Confira a conexão e tente de novo.");
    }
    if (mensagem.type === "consultar") {
      // Só a primeira resposta da Agenda chega atrasada, como na abertura com rede lenta.
      if (mensagem.name === "agendaDoSeuDia" && busca.has("agendaLenta")) {
        busca.delete("agendaLenta");
        await new Promise((pronto) => setTimeout(pronto, 1_500));
      }
      return { ...feito, data: await servico.consultar(mensagem.name, mensagem.params) };
    }
    if (mensagem.type === "preverExtrato") {
      if (!servico.consultarComCorpo)
        throw new FalhaDeDados("nao_encontrado", "Sem prévia sintética.");
      return { ...feito, data: await servico.consultarComCorpo("extratos/previa", mensagem.body) };
    }
    // Este serviço simulado não tem cofre: o roteiro que conecta uma chave responde no lugar.
    if (mensagem.type === "conectarPorChave") {
      throw new FalhaDeDados("servico_indisponivel", "Serviço indisponível.");
    }
    if (mensagem.type !== "enviar") throw new Error(mensagem.type);
    const receipt = await servico.enviar(mensagem.operation);
    if (segurarEnvio) {
      segurarEnvio = false;
      await new Promise<void>((entregar) => {
        envioSegurado = entregar;
      });
    }
    return { ...feito, receipt };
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
        async postMessage(mensagem: Mensagem) {
          const resposta = await atender(structuredClone(mensagem));
          const atendidaPeloServico =
            resposta.ok &&
            ["consultar", "consultarLote", "preverExtrato", "enviar"].includes(mensagem.type);
          const hora =
            ponteSimulada.horaDoServico ?? (atendidaPeloServico ? relogio.agora() : undefined);
          return structuredClone({ ...resposta, ...(hora && { server_time: hora }) });
        },
      },
    },
  },
});

// Como no `principal.tsx` do app, a falha de uma parte da tela vai ao diagnóstico pela ponte.
if (busca.has("diagnosticoDeProva")) {
  window.avisosDeDiagnosticoDeProva = [];
  const canal = canalDoApp();
  observarErrosDaInterface(
    new EventTarget(),
    () => "painel",
    (aviso) => relatarDiagnosticoDoMac(canal, aviso),
  );
}

/** Uma tela com texto protegido e nenhuma janela aberta. */
function TelaDeTexto() {
  const [texto, setTexto] = useState("");
  useProtegerRascunho(texto.length > 0);
  return createElement(
    "label",
    null,
    "Texto sintético",
    createElement("input", {
      value: texto,
      onChange: (evento: { currentTarget: HTMLInputElement }) =>
        setTexto(evento.currentTarget.value),
    }),
  );
}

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
const raiz = document.getElementById("app-mac");
if (raiz && pedidas.has("cor6")) {
  void import("./cor6-harness.tsx").then(({ Cor6Harness, Mc06Harness }) => {
    createRoot(raiz).render(
      createElement(pedidas.get("cor6") === "lista" ? Mc06Harness : Cor6Harness),
    );
  });
} else if (raiz) {
  createRoot(raiz).render(
    createElement(CascaDoMac, {
      ...(pedidas.has("consumo") && { comFilaDeTarefas: true }),
      ...(telasComAcoes ? { telas: telasComAcoes } : pedidas.has("blocosDeProva") && { telas }),
      ...(pedidas.has("secoesDeProva") && { secoes: SECOES_DE_PROVA }),
      ...(pedidas.has("telaDeTexto") && {
        telas: [
          // A lista de destinos é fechada. Só neste cenário, Notas abre o editor de prova.
          ...TELAS.filter((tela) => tela.id !== "notas"),
          {
            id: "notas",
            titulo: "Texto de prova",
            endereco: "/texto",
            icone: "lista" as const,
            Tela: TelaDeTexto,
          },
        ],
      }),
    }),
  );
}
