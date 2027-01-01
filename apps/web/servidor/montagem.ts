import { contaQueEnviaGmail, ligarEnvioGmail } from "./envio-gmail.ts";
/** Junta os módulos, o banco e a identidade na API e na fila. Regra não mora aqui. */

import { createHmac, randomBytes, randomFillSync } from "node:crypto";
import { isIP } from "node:net";
import { criarAgendaNoServidor, podeMostrarFotoDaConta } from "@app/agenda/servidor";
import { arquivosNoServidor, criarArquivosNoServidor } from "@app/arquivos/servidor";
import {
  AVISO_DA_REGRA,
  consultaDaPerguntaLivre,
  criarPropostas,
  moduloDoAssistente,
  operacoesDasConversas,
  type Propostas,
} from "@app/assistente/servidor";
import {
  avisosComEmailPendente,
  conferirAvisoParaEmail,
  criarAvisosNoServidor,
  descartarAvisoSemEndereco,
  transferirAvisoParaEmail,
} from "@app/avisos/servidor";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import { fuso, instante } from "@app/base/tempo";
import { criarBibliotecaNoServidor } from "@app/biblioteca/servidor";
import { criarBuscaNoServidor } from "@app/busca/servidor";
import { criarCapturaNoServidor } from "@app/captura/servidor";
import {
  apagarParticipantesDasTarefas,
  clickupNoServidor,
  consultaDoHistorico,
  criarClickupNoServidor,
  origemDeTarefasClickUp,
  retomarAvisosDaConexao,
  trazerTarefasAoConectar,
} from "@app/clickup/servidor";
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { type EnviarEmail, type MensagemDeEmail, simularEnvioDeEmail } from "@app/conectores/email";
import { transporteDeEnvioGmailDoGoogle } from "@app/conectores/google/envio-gmail-api";
import { criarConectorDaAgendaGoogle } from "@app/conectores/google/escrita";
import { transporteDoGmailDoGoogle } from "@app/conectores/google/gmail-api";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import {
  conexoesParaIa,
  contasGoogleParaGmail,
  criarConexoes,
  moduloDeConexoes,
  type Provedor,
} from "@app/conexoes/servidor";
import {
  contaComArquivos,
  contaComRevogacaoDeAgente,
  contaNoServidor,
  contaPodeReceberAviso,
  emailConfirmadoDaConta,
  enderecoDaContaParaAviso,
} from "@app/conta/servidor";
import { aulasPorProjeto, criarEstudosNoServidor } from "@app/estudos/servidor";
import { contaAPagarAindaAvisa, criarFinancasNoServidor } from "@app/financas/servidor";
import {
  contribuicaoDe,
  habitosNoServidor,
  habitosQueRecebem,
  recebeContribuicao,
  registrarContribuicao,
  retirarContribuicao,
} from "@app/habitos/servidor";
import { notasNoServidor } from "@app/notas/servidor";
import { painelNoServidor } from "@app/painel/servidor";
import { criarProjetosNoServidor, reunirVinculaveis } from "@app/projetos/servidor";
import {
  bytesDeTranscricao,
  calendarioComTranscricaoAutorizada,
  criarReunioesNoServidor,
  gravacoesDeTranscricao,
  reunioesNoServidor,
} from "@app/reunioes/servidor";
import { criarServidorDeAgentes } from "@app/servidor/agentes";
import {
  type Api,
  criarApi,
  type Diagnostico,
  type FontesDaApi,
  recusarPorVersao,
} from "@app/servidor/api";
import { criarFinalizadorDoServico } from "@app/servidor/arquivos";
import { versaoDasAcoes } from "@app/servidor/atividade";
import { type Banco, criarBanco, foraDoPrazoDaCopia } from "@app/servidor/banco";
import { criarRecebimentoDeDiagnostico, type EnviarAlerta } from "@app/servidor/diagnostico";
import {
  type Correio,
  conferirEnvio,
  criarCancelamentoDeEmail,
  criarCorreio,
  modeloDeEmail,
} from "@app/servidor/email";
import { criarApiDeExportacao, criarExportacao, moduloDosPacotes } from "@app/servidor/exportacao";
import { criarIdentidade, type Identidade, type Sessao } from "@app/servidor/identidade";
import { criarInterruptores, desativadoPelaPessoa } from "@app/servidor/interruptores";
import {
  agendar,
  type Contexto,
  type ModuloDeclarado,
  type ModuloNoServidor,
  type TipoVinculavel,
} from "@app/servidor/modulo";
import { criarEscolhasDeModulos } from "@app/servidor/modulos-da-pessoa";
import { criarOperacoes } from "@app/servidor/operacoes";
import { criarSegredos, lerChaves } from "@app/servidor/segredos";
import { criarExecutor, type Executor } from "@app/servidor/trabalhos";
// novo-modulo: imports
import {
  criarRegistroDeOrigens,
  criarTarefasNoServidor,
  tarefasNoServidor,
} from "@app/tarefas/servidor";
// Com a extensão, o Node sem o Next também resolve: o roteiro da autorização monta a rota.
import { after } from "next/server.js";
import { FORA_DA_EXPORTACAO } from "../exportacao-configuracao.ts";
import { exigidos } from "../legal/textos.ts";
import { TELAS_DO_DIAGNOSTICO } from "../telas/telas-do-diagnostico.ts";
import {
  leituraDaAgendaGoogle,
  resumoDaDescricaoDaAgenda,
  verificarLeituraDaAgenda,
} from "./alteracao-agenda.ts";
import { avisandoNaDesconexao, ligarAlteracaoDoClickUp } from "./alteracao-clickup.ts";
import { OPCOES_DOS_CLIENTES } from "./aplicativos.ts";
import { type ArmazenamentoDaWeb, criarArmazenamentoDaWeb } from "./armazenamento.ts";
import { criarRotaDeAvisosClickUp, rodarAteOAviso } from "./avisos-clickup.ts";
import { openLibraryDoAmbiente } from "./capas.ts";
import { DESTINOS_DA_CAPTURA } from "./destinos-da-captura.ts";
import { montarDiagnostico } from "./diagnostico.ts";
import { compromissos } from "./fonte-de-compromissos.ts";
import { origemDeEstudos } from "./fonte-de-estudos.ts";
import { fonteDeOcorrenciasDeTranscricao } from "./fonte-de-transcricao.ts";
import { FONTES_DE_AVISOS } from "./fontes-de-avisos.ts";
import { limitarSenha } from "./limite-de-senha.ts";
import { registroDeExclusoesDoAmbiente } from "./registro-de-exclusoes.ts";
import {
  provedoresConfigurados,
  provedoresDeDesenvolvimento,
  transporteDoGoogle,
} from "./registro-provedores.ts";
import { criarResumoComIa } from "./resumo-ia.ts";
import { criarRotasDeConexao } from "./rotas-de-conexao.ts";
import { comCaixaEmDisco, enviaEmail, usoLocal } from "./uso-local.ts";

const relogio = { agora: () => instante(new Date().toISOString()) };
const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
const registrar = (registro: object) => console.log(JSON.stringify(registro));
const chaveDaRede = randomBytes(32);
const origemDaRede = (pedido: Request) => {
  if (process.env.VERCEL !== "1") return null;
  const endereco = pedido.headers.get("x-vercel-forwarded-for");
  return endereco && isIP(endereco)
    ? createHmac("sha256", chaveDaRede).update(endereco).digest("hex")
    : null;
};
const agendaNoServidor = criarAgendaNoServidor(registrar);
const capturaNoServidor = criarCapturaNoServidor(DESTINOS_DA_CAPTURA);

/** Como o aviso de desligamento e os Ajustes chamam cada alvo (ADR 0076 e 0095). */
export const NOMES_DOS_ALVOS = {
  tarefas: "Tarefas",
  projetos: "Projetos",
  clickup: "ClickUp",
  habitos: "Hábitos",
  estudos: "Estudos",
  agenda: "Agenda",
  financas: "Finanças",
  avisos: "Avisos",
  captura: "Captura",
  notas: "Notas",
  biblioteca: "Biblioteca",
  arquivos: "Drive",
  reunioes: "Reuniões",
  conexoes: "Conexões",
  cofre: "Cofre",
  busca: "Busca",
  painel: "Painel",
  assistente: "Assistente",
  conta: "Conta",
  google: "A conexão com o Google",
  operacoes: "Ações em outros serviços",
} as const;

export const CONTA = contaNoServidor;
/** No ambiente de uso, para toda conta, com o aviso de teste na tela. Fora dele, só a lista. */
export function cofreLiberado(titular: string): boolean {
  if (usoLocal()) return true;
  return (process.env.COFRE_CONTAS_DE_TESTE ?? "")
    .split(",")
    .some((id) => id.trim().toLowerCase() === titular);
}

/** No registro do produto, todo módulo declara o que a pessoa pode fazer com ele (ADR 0095). */
export function definirModulos<const M extends readonly ModuloDeclarado[]>(modulos: M): M {
  if (modulos.some((modulo) => modulo.id === "cofre" && versaoDasAcoes([modulo]))) {
    throw new Error("O Cofre não declara ações úteis.");
  }
  // Falha aqui, e não no primeiro pedido, se algum módulo declarar o que não pode.
  reunirVinculaveis(modulos);
  return modulos;
}

/** O tipo "nota" que os módulos declaram, se este titular o alcança. */
function notasAoAlcance(titular: Id): TipoVinculavel | undefined {
  const modulos: readonly ModuloNoServidor[] = MODULOS;
  const tipo = reunirVinculaveis(modulos).get("nota");
  return tipo?.modulo.liberado?.(titular) === false ? undefined : tipo;
}

const POLITICA_DO_ASSISTENTE = {
  fontes: [
    {
      modulo: "tarefas",
      titulo: "Tarefas",
      dados: "Títulos, descrições e prazos das tarefas que a busca da pergunta encontrar.",
    },
    {
      modulo: "notas",
      titulo: "Notas",
      dados: "Títulos e conteúdo das notas que a busca da pergunta encontrar.",
    },
    {
      modulo: "reunioes",
      titulo: "Reuniões",
      dados: "Trechos das transcrições que a busca da pergunta encontrar.",
    },
    {
      modulo: "biblioteca",
      titulo: "Biblioteca",
      dados: "Dados dos livros e dos registros de leitura que a busca da pergunta encontrar.",
    },
    {
      modulo: "arquivos",
      titulo: "Drive",
      dados: "Texto dos arquivos consultados, incluindo transcrições de reuniões.",
    },
  ],
  conexoes: [],
} as const;

const propostasDoRegistro = criarPropostas({ ids });
const operacoesDeConversasDoRegistro = operacoesDasConversas(
  POLITICA_DO_ASSISTENTE,
  propostasDoRegistro,
  undefined,
  [tarefasNoServidor],
);

/** A casca escolhe os endereços de cada tipo que a Central pode abrir. */
const destinoDoAviso = (tipo: string, item: string, dia?: string) => {
  const destinos: Record<string, readonly [string, string]> = {
    tarefa: ["/tarefas", "tarefa"],
    contaapagar: ["/financas", "conta"],
    compromisso: ["/agenda", "semana"],
    propostadoassistente: ["/ajustes/inteligencia-artificial", "proposta"],
    [AVISO_DA_REGRA]: ["/ajustes/inteligencia-artificial", "regra"],
  };
  const alvo = destinos[tipo];
  return alvo ? `${alvo[0]}?${alvo[1]}=${encodeURIComponent(dia ?? item)}` : null;
};

const AREAS = [
  // novo-modulo: areas
  contaNoServidor,
  tarefasNoServidor,
  clickupNoServidor,
  // Os tipos vinculáveis saem do próprio registro: quem chega depois só declara os seus.
  criarProjetosNoServidor({
    modulos: (): readonly ModuloNoServidor[] => MODULOS,
    lerAulas: aulasPorProjeto,
  }),
  habitosNoServidor,
  // Estudos declara o que pede e Hábitos entrega: nenhum dos dois importa o outro (ADR 0133).
  criarEstudosNoServidor({
    habitos: {
      opcoes: habitosQueRecebem,
      recebe: recebeContribuicao,
      contribuicaoDe,
      registrar: registrarContribuicao,
      retirar: retirarContribuicao,
    },
  }),
  criarFinancasNoServidor({ ids }),
  agendaNoServidor,
  criarAvisosNoServidor({ fontes: FONTES_DE_AVISOS, compromissos, ids, registrar, destinoDoAviso }),
  // A nota chega à Biblioteca pelo registro de vinculáveis: nenhum dos dois importa o outro.
  criarBibliotecaNoServidor({ notas: notasAoAlcance }),
  capturaNoServidor,
  notasNoServidor,
  arquivosNoServidor,
  reunioesNoServidor,
  moduloDosPacotes,
  // Aqui só o que o módulo declara: quem monta o troca pelo que fala com os serviços.
  criarOperacoes({
    banco: { comoPessoa: () => Promise.reject(new Error("Operações sem banco.")) },
    conectores: [],
    chave: "",
    ids,
  }).modulo,
  moduloDeConexoes({
    provedores: [],
    segredos: criarSegredos(null),
    chaveDosResumos: "",
    ids,
    registrar,
  }),
  criarCofreNoServidor(cofreLiberado),
  moduloDoAssistente(POLITICA_DO_ASSISTENTE, {
    perguntaLivre: consultaDaPerguntaLivre(undefined),
    operacoesDeConversas: operacoesDeConversasDoRegistro,
  }),
  painelNoServidor,
] as const;

export const MODULOS = definirModulos([
  ...AREAS,
  // Reúne o que as áreas declaram. O Cofre é recusado aqui, na montagem (ADR 0098).
  criarBuscaNoServidor({ modulos: AREAS, ids }),
  criarEscolhasDeModulos({
    // O tipo dito aqui: o registro se refere a si mesmo, e sem ele tudo viraria `any`.
    modulos: (): readonly ModuloNoServidor[] => MODULOS,
    nomes: NOMES_DOS_ALVOS,
  }),
] as const);

/** O app instalado mais antigo que o serviço ainda atende. Só muda aqui. */
export const VERSOES_MINIMAS = { app: "0.1.0", contrato: 1 } as const;
/**
 * Antes desta, a janela de escrever do Mac dizia "Somente simulador" mesmo com envio real. O app
 * antigo segue atendido em tudo, menos em confirmar um envio de verdade.
 */
export const APP_DO_ENVIO_REAL = "0.2.0";

/** Configura os módulos que precisam do ambiente e preserva a ordem do registro. */
export function comConfigurados(
  modulos: readonly ModuloNoServidor[],
  substitutos: readonly ModuloNoServidor[],
): ModuloNoServidor[] {
  for (const { id } of substitutos) {
    if (!modulos.some((modulo) => modulo.id === id)) {
      throw new Error(`Módulo configurado fora de MODULOS: ${id}.`);
    }
  }
  const porId = new Map(substitutos.map((modulo) => [modulo.id, modulo]));
  return modulos.map((modulo) => porId.get(modulo.id) ?? modulo);
}

function exigirAmbiente(nome: string): string {
  const valor = process.env[nome];
  if (!valor) throw new Error(`Falta a variável de ambiente ${nome}.`);
  return valor;
}

type PrepararEmail = () => MensagemDeEmail | undefined | Promise<MensagemDeEmail | undefined>;

interface Montagem {
  api: Api;
  receberDiagnostico: ReturnType<typeof criarRecebimentoDeDiagnostico> | null;
  apiDeExportacao: ReturnType<typeof criarApiDeExportacao>;
  fontes: FontesDaApi & { armazenamento?: ArmazenamentoDaWeb["porta"] };
  armazenamento: ArmazenamentoDaWeb | undefined;
  /**
   * A mesma API para a primeira pintura, com a sessão que ela já leu: a conta continua
   * conferida, e a sessão não é lida de novo. Só para o pedido de que a sessão saiu.
   */
  apiDaPintura: (sessao: Sessao) => Api;
  /** O servidor MCP dos agentes de fora (ADR 0125). */
  agentes: (pedido: Request) => Promise<Response>;
  executor: Executor;
  /** A porta das ações propostas, também para os agentes de fora (ADR 0127). */
  propostas: Propostas;
  /** Na publicação da transcrição, para as regras pessoais que a querem (ADR 0126). */
  aoChegarTranscricao: ReturnType<typeof criarResumoComIa>["aoChegarTranscricao"];
  rotasDeConexao: ReturnType<typeof criarRotasDeConexao>;
  receberAvisoClickUp: ReturnType<typeof criarRotaDeAvisosClickUp>;
  simulados: ReturnType<typeof provedoresDeDesenvolvimento>;
  identidade: Identidade;
  caixaDeEmail: ReturnType<typeof simularEnvioDeEmail> | null;
  /** Pede a mensagem sem esperar por ela: sai depois da resposta. */
  enviarEmail?: EnviarEmail;
  /**
   * O pedido anônimo de recuperação, já depois da resposta: um de cada vez, prepara, guarda na
   * fila e tenta enviar. Sem o que enviar, o passe de envio roda do mesmo jeito. O que o serviço
   * manda depois de um ato de quem entrou usa `enviarEmail`, que não espera esta vez.
   */
  entregarRecuperacao?: (preparar: PrepararEmail) => Promise<void>;
  /** O trabalho roda com a resposta já pronta, e o que falhar nele fica no registro. */
  depoisDaResposta: (trabalho: () => Promise<void>) => void;
  /** Sem provedor, não há fila: hoje, na produção. */
  correio: Correio | null;
  /** Envia o que ficou na fila. Nunca rejeita. */
  despacharEmails: () => Promise<void>;
  /** Para os testes: espera o que foi pedido depois das respostas. */
  assentarEntregas: () => Promise<void>;
  banco: Banco;
  relogio: Relogio;
  origem: string;
  /** Há onde anotar a exclusão fora do banco: sem isso a conta não é excluída pela tela. */
  exclusaoDisponivel: boolean;
}

export function montar(
  receberDiagnostico?: (registro: Diagnostico) => void,
  enviarAlerta?: EnviarAlerta,
): Montagem {
  // Ainda não há desafio real: ativar o limite em produção falha fechado.
  if (process.env.NODE_ENV === "production" && process.env.ABUSO_LIMITES_ATIVOS === "sim")
    throw new Error("Limites de abuso exigem desafio real.");
  // O endereço é o do papel do serviço. Com o papel que migra, a API recusa atender.
  const connectionString = exigirAmbiente("BANCO_SERVICO_URL");
  const banco = criarBanco({ connectionString });
  const origem = exigirAmbiente("APP_ORIGEM");
  const armazenamento = criarArmazenamentoDaWeb(
    process.env,
    origem,
    () => new Date(relogio.agora()),
  );
  const identidade = criarIdentidade({
    conexoes: banco.conexoes,
    segredo: exigirAmbiente("SESSAO_SEGREDO"),
    origem,
    cabecalhoDeRede: process.env.CABECALHO_DE_REDE,
    limiteDeSenhaAtivo: () => process.env.ABUSO_LIMITES_ATIVOS === "sim",
    reservarCredencial: async (sessao) => {
      const reserva = await limitarSenha(banco.conexoes, null, { credencial: sessao });
      return reserva.situacao === "permitido" ? { concluir: reserva.concluir } : null;
    },
    ...OPCOES_DOS_CLIENTES,
  });
  const chave = exigirAmbiente("RECIBO_CHAVE");
  const chaves = process.env.CONEXOES_CHAVES ? lerChaves(process.env.CONEXOES_CHAVES) : null;
  const simulados =
    (process.env.NODE_ENV !== "production" || usoLocal()) && chaves
      ? provedoresDeDesenvolvimento(origem)
      : [];
  const aceitesExigidos = exigidos();
  const aoGoogle = transporteDoGoogle((pedido) => fetch(pedido));
  const reais = chaves
    ? provedoresConfigurados(process.env, aoGoogle, () => Date.parse(relogio.agora()))
    : [];
  const interruptores = criarInterruptores({
    conexoes: banco.conexoes,
    relogio,
    nomes: NOMES_DOS_ALVOS,
  });
  const segredos = criarSegredos(chaves);
  // Autorizado de novo, o ClickUp volta a ter canal e conferência sem esperar a próxima; e quem
  // conectou pedindo as tarefas não precisa escolher nada (ADR 0145).
  const aoAutorizarOClickUp: NonNullable<Provedor["aoAutorizar"]> = async (c, alvo) => {
    await retomarAvisosDaConexao(c, ids, alvo);
    if (alvo.trazer) await trazerTarefasAoConectar(c, ids, alvo);
  };
  const conexoes = criarConexoes({
    banco,
    exigirConector: (servico) => interruptores.exigirConector(servico),
    conta: CONTA,
    podeMostrarFoto: podeMostrarFotoDaConta,
    aceitesExigidos,
    provedores: [
      ...simulados
        .filter((p) => !reais.some((real) => real.servico === p.servico))
        .map(
          (p): Provedor =>
            p.servico === "clickup" ? { ...p, aoAutorizar: aoAutorizarOClickUp } : p,
        )
        .map((p) =>
          p.servico === "clickup" || p.servico === "google"
            ? // Operações e propostas nascem mais abaixo; só são chamadas numa desconexão.
              avisandoNaDesconexao(
                p,
                (c, operacao) => operacoes.avisarQuemPropos(c, operacao),
                (c) => propostas.encerrarSemOrigem({ fuso: fuso("UTC"), ...c }),
              )
            : p,
        ),
      ...reais
        .map(
          (p): Provedor =>
            p.servico === "clickup" ? { ...p, aoAutorizar: aoAutorizarOClickUp } : p,
        )
        .map((p) =>
          p.servico === "clickup" || p.servico === "google"
            ? avisandoNaDesconexao(
                p,
                (c, operacao) => operacoes.avisarQuemPropos(c, operacao),
                (c) => propostas.encerrarSemOrigem({ fuso: fuso("UTC"), ...c }),
              )
            : p,
        ),
    ],
    segredos,
    chaveDosResumos: chave,
    relogio,
    ids,
    retorno: (servico) => new URL(`/api/conexoes/${servico}/retorno`, origem).href,
    registrar,
    precisaDeEventos: calendarioComTranscricaoAutorizada,
    // O calendário mudou: os avisos de compromisso voltam a olhar.
    aoMudarEventos: (contexto) =>
      agendar(contexto, {
        id: ids.novo(),
        modulo: "avisos",
        tipo: "compromissos",
        entidade: contexto.titular,
      }),
  });
  const caixaDeEmail = enviaEmail() ? simularEnvioDeEmail() : null;
  const remetente = process.env.EMAIL_REMETENTE ?? `nao-responda@${new URL(origem).hostname}`;
  // Não há provedor de verdade: quando houver, a falta do segredo desliga o envio.
  const envio =
    caixaDeEmail && conferirEnvio(remetente, process.env.EMAIL_SEGREDO, { deVerdade: false });
  if (envio && "desligado" in envio) {
    registrar({ evento: "email", codigo: envio.desligado, contagem: 1 });
  }
  // O banco aceita por volta de cem conexões, divididas entre as instâncias: o executor não
  // pode abrir uma por trabalho tomado. Quem não acha conexão espera a vez; o prazo impede
  // que um uso aninhado fique preso para sempre.
  const bancoDoExecutor = criarBanco({
    connectionString,
    max: 30,
    connectionTimeoutMillis: 30_000,
  });
  const autorizadas = async (contexto: Parameters<typeof conexoesParaIa>[0]) =>
    (await conexoesParaIa(contexto))
      .filter((item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"))
      .map((item) => item.id);
  // Com Conexões desativadas, a busca não usa conta nenhuma.
  const contasDoClickUp = async (contexto: Parameters<typeof conexoesParaIa>[0]) =>
    (await desativadoPelaPessoa(contexto, "conexoes"))
      ? []
      : (await conexoesParaIa(contexto))
          .filter(
            (item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"),
          )
          .map((item) => ({ id: item.id, nome: item.rotulo }));
  // Havendo o ClickUp de verdade, nada vai ao simulador.
  const clickUpReal = reais.find((item) => item.servico === "clickup");
  const clickUpSimulado = clickUpReal
    ? undefined
    : simulados.find((item) => item.servico === "clickup");
  const transporteClickUp = clickUpReal?.transportarClickUp ?? clickUpSimulado?.transportarClickUp;
  const servicoDeAvisos = clickUpSimulado?.avisosClickUp;
  const portas = {
    ...conexoes,
    servicoValido: async (
      contexto: Parameters<typeof conexoesParaIa>[0],
      id: Parameters<typeof conexoes.informarOcorrencia>[1],
    ) =>
      (await conexoesParaIa(contexto)).some((item) => item.id === id && item.servico === "clickup"),
    informarRevogacao: (
      contexto: Parameters<typeof conexoes.informarOcorrencia>[0],
      id: Parameters<typeof conexoes.informarOcorrencia>[1],
      geracao: number,
    ) =>
      conexoes.informarOcorrencia(contexto, id, geracao, {
        tipo: "perdeu_autorizacao",
        motivo: "revogada",
      }),
  };
  const googleReal = reais.find((item) => item.servico === "google");
  // A escrita de verdade tem chave própria: sem a permissão oferecida, não há transporte.
  const escritaReal = googleReal?.permissoes.some(({ id }) => id === "alterar_eventos");
  const transporteGoogle = googleReal
    ? escritaReal
      ? aoGoogle
      : undefined
    : simulados.find((item) => item.servico === "google")?.transportarGoogle;
  const conectorDaAgenda =
    transporteGoogle &&
    criarConectorDaAgendaGoogle({
      transportar: transporteGoogle,
      resumirDescricao: (titular, conexao, alvo, texto) =>
        resumoDaDescricaoDaAgenda(chave, titular, conexao, alvo, texto),
      async comAcesso(titular, conexao, usar) {
        const dono = identificador(titular);
        const ler = <T>(
          consulta: (contexto: import("@app/servidor/modulo").Contexto) => Promise<T>,
        ) =>
          bancoDoExecutor.lerComoPessoa(dono, (transacao) =>
            consulta({
              banco: transacao,
              titular: dono,
              fuso: fuso("UTC"),
              agora: relogio.agora(),
            }),
          );
        const gravar = <T>(
          consulta: (contexto: import("@app/servidor/modulo").Contexto) => Promise<T>,
        ) =>
          bancoDoExecutor.comoPessoa(dono, (transacao) =>
            consulta({
              banco: transacao,
              titular: dono,
              fuso: fuso("UTC"),
              agora: relogio.agora(),
            }),
          );
        if (await ler((contexto) => desativadoPelaPessoa(contexto, "agenda"))) return false;
        await conexoes.acessoGoogleEmDia(ler, gravar, identificador(conexao));
        return conexoes.comAcessoDoConector(
          ler,
          { conexao: identificador(conexao), permissao: "alterar_eventos" },
          (acesso) => usar(acesso),
        );
      },
    });
  const transporteDoGmail = googleReal
    ? googleReal.permissoes.some(({ id }) => id === "consultar_gmail")
      ? transporteDoGmailDoGoogle(aoGoogle)
      : undefined
    : simulados.find((item) => item.servico === "google")?.transporteGmail;
  const transporteDeEnvioGmail = googleReal
    ? googleReal.permissoes.some(({ id }) => id === "enviar_gmail")
      ? transporteDeEnvioGmailDoGoogle(aoGoogle)
      : undefined
    : simulados.find((item) => item.servico === "google")?.envioGmail;
  const conectorGmail =
    transporteDeEnvioGmail &&
    ligarEnvioGmail({
      banco: bancoDoExecutor,
      conexoes,
      transporte: transporteDeEnvioGmail,
      ...(googleReal && { appMinimo: APP_DO_ENVIO_REAL }),
      emDia: conexoes.acessoGoogleEmDia,
      ...(armazenamento && { armazenamento: armazenamento.porta }),
      agora: () => relogio.agora(),
      interruptores,
    });
  const { operacoes, contaQueAltera } = ligarAlteracaoDoClickUp({
    banco: bancoDoExecutor,
    conexoes,
    portasDaCarga: portas,
    transportar: transporteClickUp,
    conectoresExtras: conectorDaAgenda ? [conectorDaAgenda] : [],
    async aoConcluirExtra(contexto, operacao) {
      if (!operacao.tipo.startsWith("agenda.")) return;
      const destino = JSON.parse(operacao.alvo) as { calendario?: unknown };
      if (typeof destino.calendario !== "string") return;
      const linha = await contexto.banco
        .selectFrom("google_calendars")
        .select("id")
        .where("owner_id", "=", contexto.titular)
        .where("connection_id", "=", operacao.conta)
        .where("external_id", "=", destino.calendario)
        .executeTakeFirst();
      if (linha) await conexoes.ajustarCalendario(contexto, identificador(String(linha.id)));
    },
    outrosConectores: conectorGmail ? [conectorGmail] : [],
    chave,
    ids,
    agora: () => relogio.agora(),
    interruptores,
    area: () => clickup,
  });
  const clickup: ModuloDeclarado = criarClickupNoServidor(
    autorizadas,
    transporteClickUp
      ? {
          portas,
          ids,
          transportar: transporteClickUp,
          alteracao: { operacoes, contaQueAltera },
          contas: contasDoClickUp,
          ...(servicoDeAvisos && { avisos: { segredos, servico: servicoDeAvisos } }),
          // Sem avisos do ClickUp, a conferência periódica é o que traz as mudanças.
          ...(clickUpReal && { conferenciaPeriodica: true }),
        }
      : undefined,
  );
  const origemClickUp = origemDeTarefasClickUp(autorizadas, operacoes);
  const registroDeExclusoes = registroDeExclusoesDoAmbiente(process.env, origem);
  const resumoComIa = criarResumoComIa(
    {
      banco: bancoDoExecutor,
      conta: CONTA,
      aceitesExigidos,
      relogio,
      ids,
      registrar,
      ...(process.env.NODE_ENV !== "production" && {
        configuracao: {
          fornecedor: "Simulador",
          retencao: "Nenhuma",
          politica: "simulador-1",
          tetoEmCentavos: 10000,
          provedor: criarIaSimulada(),
        },
      }),
    },
    registroDeExclusoes,
  );
  // As cotas de conta nova (ADR 0066): as mesmas para os pedidos, a finalização e a cópia do Drive.
  const cotasDeContaNova = () =>
    process.env.ABUSO_LIMITES_ATIVOS === "sim"
      ? {
          dias: Number(process.env.LIMITE_CONTA_NOVA_DIAS ?? "7"),
          gravacoesPorDia: Number(process.env.LIMITE_CONTA_NOVA_GRAVACOES_DIA ?? "1000"),
          arquivosBytes: Number(process.env.LIMITE_CONTA_NOVA_ARQUIVOS_BYTES ?? "20000000"),
          outrasGravacoes: gravacoesDeTranscricao,
          outrosBytes: bytesDeTranscricao,
        }
      : null;
  // Sem o interruptor e o contato, a Biblioteca registrada continua sem a busca de capas.
  const capas = openLibraryDoAmbiente();
  const configurados: ModuloNoServidor[] = comConfigurados(MODULOS, [
    conexoes.modulo,
    ...(capas ? [criarBibliotecaNoServidor({ notas: notasAoAlcance, capas })] : []),
    criarAgendaNoServidor(registrar, {
      operacoes,
      escritaDisponivel: Boolean(conectorDaAgenda),
      lerEvento: transporteGoogle
        ? leituraDaAgendaGoogle({ conexoes, transportar: transporteGoogle, chave, operacoes })
        : async () => null,
      resumirDescricao: (titular, conexao, alvo, texto) =>
        resumoDaDescricaoDaAgenda(chave, titular, conexao, alvo, texto),
      verificarLeitura: (token, esperado) => verificarLeituraDaAgenda(chave, token, esperado),
    }),
    criarReunioesNoServidor(
      resumoComIa.prever,
      (contexto, calendario) => conexoes.ajustarCalendario(contexto, identificador(calendario)),
      fonteDeOcorrenciasDeTranscricao,
      // A cópia do marcador da reunião retirada vai ao mesmo registro das contas (ADR 0120).
      { ...(registroDeExclusoes && { registro: registroDeExclusoes }) },
    ),
    operacoes.modulo,
    clickup,
    criarProjetosNoServidor({
      modulos: () => modulos,
      lerAulas: aulasPorProjeto,
      apagarParticipantesExternos: apagarParticipantesDasTarefas,
      ...(transporteClickUp && {
        historicoDeDelegacoes: consultaDoHistorico({ portas, transportar: transporteClickUp }),
      }),
      ...(transporteClickUp && {
        tarefasExternas: async (contexto) => {
          const resultado = await criarRegistroDeOrigens([origemClickUp]).listar(contexto);
          return Object.assign(
            resultado.tarefas.map(({ tarefa }) => ({
              id: tarefa.id,
              version: tarefa.version,
              title: tarefa.title,
              status: tarefa.status,
              due_on: tarefa.due_on,
              due_time: null,
              externa: true,
            })),
            { indisponiveis: resultado.indisponiveis },
          );
        },
      }),
    }),
    criarTarefasNoServidor(
      transporteClickUp ? [origemClickUp, origemDeEstudos] : [origemDeEstudos],
    ),
    // A pausa e a retomada são as dos módulos já configurados.
    criarEscolhasDeModulos({ modulos: () => modulos, nomes: NOMES_DOS_ALVOS }),
    criarAvisosNoServidor({
      fontes: FONTES_DE_AVISOS,
      compromissos,
      destinoDoAviso,
      ids,
      registrar,
      emailDisponivel: Boolean(envio && "segredo" in envio),
      emailConfirmado: emailConfirmadoDaConta,
    }),
    criarArquivosNoServidor({
      ...(conectorGmail && {
        envioGmail: {
          operacoes,
          contaQueEnvia: contaQueEnviaGmail,
          anexosDisponiveis: Boolean(armazenamento),
        },
      }),
      gmail: {
        habilitado: Boolean(transporteDoGmail),
        somenteLeitura: !conectorGmail,
        envioSimulado: Boolean(conectorGmail && !googleReal),
        emDia: conexoes.acessoGoogleEmDia,
        contas: async (contexto) =>
          (await desativadoPelaPessoa(contexto, "conexoes")) ? [] : contasGoogleParaGmail(contexto),
        geracaoDoConteudo: conexoes.geracaoDoConteudo,
        comAcessoDoConector: conexoes.comAcessoDoConector,
        transporte: transporteDoGmail ?? {
          procurar: async () => {
            throw new Error("Indisponível.");
          },
          abrir: async () => {
            throw new Error("Indisponível.");
          },
        },
      },
      disponivel: Boolean(armazenamento),
      ...(armazenamento && {
        banco: bancoDoExecutor,
        armazenamento: armazenamento.porta,
      }),
      // A cópia do Drive (ADR 0116) lê o Google pelo conector real; o simulado da construção
      // não tem seletor, e as provas montam a própria origem.
      copia: {
        habilitado: reais.some((provedor) => provedor.servico === "google"),
        cotasDeContaNova,
        // A entrada que o trabalho retira não passa por comando: avisa quem acompanha o Drive.
        async avisarRetirada(contexto, arquivo) {
          for (const modulo of modulos)
            if (modulo.acompanha?.includes("itemDoDrive"))
              await agendar(contexto, {
                id: ids.novo(),
                modulo: modulo.id,
                tipo: "itemDoDrive",
                entidade: arquivo,
              });
        },
        autorizar: async (contexto, { conexao, item }) =>
          (await desativadoPelaPessoa(contexto, "conexoes"))
            ? null
            : conexoes.autorizacaoDaCopiaGoogle(contexto, { conexao, arquivo: item }),
        async metadados(ler, { conexao, item, sinal }) {
          if (await ler((contexto) => desativadoPelaPessoa(contexto, "conexoes"))) return null;
          return conexoes.metadadosDaCopiaGoogle(ler, {
            conexao,
            arquivo: item,
            sinal,
            transportar: aoGoogle,
          });
        },
        receber: (ler, { conexao, item, ...pedido }, usar) =>
          conexoes.receberCopiaGoogle(
            ler,
            { ...pedido, conexao, arquivo: item, transportar: aoGoogle },
            usar,
          ),
        finalizar: (titular, pedido) => finalizarCopia(titular, pedido),
      },
    }),
  ]);
  // Por último: a busca lê o que os módulos já configurados declaram.
  // O que o assistente propõe e o que os agentes de fora propõem passam pela mesma porta.
  const dasPropostas = {
    modulos: configurados,
    desligado: (modulo: string) => interruptores.desligado("module", modulo),
    operacoes,
    ids,
    // A central de avisos olha de novo a proposta que entrou ou saiu sem comando.
    aoMudar: (contexto: Contexto, proposta: Id) =>
      agendar(contexto, {
        id: ids.novo(),
        modulo: "avisos",
        tipo: "propostadoassistente",
        entidade: proposta,
      }),
  };
  const propostas = criarPropostas(dasPropostas);
  const modulos: ModuloNoServidor[] = comConfigurados(configurados, [
    resumoComIa.moduloComPerguntas({
      ...dasPropostas,
      acoesDisponiveis: propostas.acoesDisponiveis,
      registrarPropostas: propostas.registrarPropostas,
      apagarPropostasDaConversa: propostas.apagarPropostasDaConversa,
      // Regras pessoais: quem acompanha o que elas criam é o conjunto final dos módulos.
      seguidores: () => modulos,
      aoMudarRegra: (contexto, regra) =>
        agendar(contexto, {
          id: ids.novo(),
          modulo: "avisos",
          tipo: AVISO_DA_REGRA,
          entidade: regra,
        }),
    }),
    // Só com os arquivos ligados a foto própria entra na escolha da imagem do topo (ADR 0143).
    armazenamento
      ? contaComArquivos(contaComRevogacaoDeAgente(propostas.cancelarPropostasDoCliente))
      : contaComRevogacaoDeAgente(propostas.cancelarPropostasDoCliente),
    criarBuscaNoServidor({
      modulos: configurados.filter(({ id }) => id !== "busca"),
      ids,
      desligado: (modulo) => interruptores.desligado("module", modulo),
    }),
  ]);
  const diagnostico = montarDiagnostico({
    connectionString,
    modulos,
    relogio,
    ...(enviarAlerta && { enviarAlerta }),
  });
  const registrarDaOperacao = receberDiagnostico ?? diagnostico.registrar;
  let correio: Correio | null = null;
  let bancoDoCorreio: Banco | null = null;
  if (caixaDeEmail && envio && "segredo" in envio) {
    bancoDoCorreio = criarBanco({ connectionString, max: 2 });
    correio = criarCorreio({
      // Conexões próprias, e poucas: a entrega não disputa as que atendem as pessoas.
      conexoes: bancoDoCorreio.conexoes,
      segredo: envio.segredo,
      provedor: usoLocal() ? comCaixaEmDisco(caixaDeEmail) : caixaDeEmail,
      remetente,
      agora: relogio.agora,
      registrar,
      async conferirAviso(conexao, titular, ocorrencia, endereco, resumos, agora) {
        if (
          (await interruptores.desligado("module", "avisos")) ||
          (await interruptores.desligado("module", "financas"))
        )
          return "adiar";
        const consultar = (consulta: string, parametros: readonly unknown[]) =>
          conexao.query(consulta, [...parametros]);
        if (!(await contaPodeReceberAviso(consultar, titular, endereco, resumos, agora)))
          return false;
        await conexao.query("SET LOCAL ROLE app_person");
        await conexao.query("SELECT set_config('app.owner_id', $1, true)", [titular]);
        // E-mail já na fila não sai de área que a pessoa desativou depois.
        const { rows: desativadas } = await consultar(
          "SELECT 1 FROM module_settings WHERE owner_id = $1 AND module IN ('avisos', 'financas') AND disabled",
          [titular],
        );
        const avisos = desativadas.length
          ? []
          : await conferirAvisoParaEmail(consultar, titular, ocorrencia);
        let permitido = false;
        for (const aviso of avisos) {
          if (await contaAPagarAindaAvisa(consultar, titular, aviso.item, aviso.marca)) {
            permitido = true;
            break;
          }
        }
        await conexao.query("RESET ROLE");
        return Boolean(permitido);
      },
    });
  }
  const emAndamento = new Set<Promise<void>>();
  /** A entrega nunca condiciona a resposta nem a derruba. O erro do banco não sai no registro. */
  const acompanhar = (trabalho: () => Promise<void>) => {
    const feito = trabalho().catch(() =>
      registrar({ evento: "email", codigo: "fila_indisponivel", contagem: 1 }),
    );
    emAndamento.add(feito);
    void feito.finally(() => emAndamento.delete(feito));
    return feito;
  };
  const despacharEmails = () => {
    const fila = correio;
    const banco = bancoDoCorreio;
    if (!fila || !banco || !envio || !("segredo" in envio)) return Promise.resolve();
    const assinador = criarCancelamentoDeEmail(envio.segredo);
    return acompanhar(async () => {
      await fila.despachar();
      if (
        (await interruptores.desligado("module", "avisos")) ||
        (await interruptores.desligado("module", "financas"))
      )
        return;
      for (let lote = 0; lote < 20; lote++) {
        const pendentes = await banco.comoExecutor(avisosComEmailPendente);
        for (const { owner_id, horario: instanteDoAviso } of pendentes) {
          try {
            const horario = new Date(instanteDoAviso).toISOString();
            if (Date.parse(relogio.agora()) - Date.parse(horario) > 24 * 60 * 60_000) {
              await banco.comoPessoa(identificador(owner_id), (transacao) =>
                descartarAvisoSemEndereco(transacao, owner_id, horario),
              );
              continue;
            }
            const consultar = (consulta: string, parametros: readonly unknown[]) =>
              banco.conexoes.query(consulta, [...parametros]);
            const endereco = await enderecoDaContaParaAviso(consultar, owner_id);
            if (!endereco) {
              await banco.comoPessoa(identificador(owner_id), (transacao) =>
                descartarAvisoSemEndereco(transacao, owner_id, horario),
              );
              continue;
            }
            const cancelamento = new URL("/api/cancelar-avisos", origem);
            cancelamento.searchParams.set("codigo", assinador.emitir(owner_id, "contaapagar"));
            await fila.enfileirar(
              {
                tipo: "aviso",
                para: endereco,
                conta: owner_id,
                ocorrencia: horario,
                link: new URL("/financas", origem).href,
                cancelamento: cancelamento.href,
                ...modeloDeEmail("aviso"),
              },
              async (conexao) => {
                await conexao.query("SET LOCAL ROLE app_person");
                await conexao.query("SELECT set_config('app.owner_id', $1, true)", [owner_id]);
                const transferida = await transferirAvisoParaEmail(
                  (consulta, parametros) => conexao.query(consulta, [...parametros]),
                  owner_id,
                  horario,
                );
                await conexao.query("RESET ROLE");
                return transferida;
              },
            );
          } catch {
            registrar({
              evento: "email",
              tipo: "aviso",
              codigo: "transferencia_indisponivel",
              contagem: 1,
            });
          }
        }
        await fila.despachar();
        if (pendentes.length < 20) return;
      }
      await fila.despachar();
    });
  };
  const depoisDaResposta: Montagem["depoisDaResposta"] = (trabalho) => {
    const executar = () => foraDoPrazoDaCopia(() => acompanhar(trabalho));
    // Os testes chamam o tratador diretamente, sem o ciclo de resposta do Next.
    if (process.env.NODE_ENV === "test") void executar();
    else after(executar);
  };
  // Uma procura e uma gravação de cada vez: numa rajada, o que corre depois das respostas pesa o
  // mesmo com conta ou sem ela, e quem mede o pedido seguinte não descobre qual foi.
  let naFrente: Promise<unknown> = Promise.resolve();
  const umaPorVez = (trabalho: () => Promise<void>) => {
    const vez = naFrente.then(trabalho);
    naFrente = vez.catch(() => {});
    return vez;
  };
  const fila = correio;
  const entregarRecuperacao: Montagem["entregarRecuperacao"] = fila
    ? async (preparar) => {
        await umaPorVez(async () => {
          const mensagem = await preparar();
          if (mensagem) await fila.enfileirar(mensagem);
        });
        await despacharEmails();
      }
    : undefined;
  const enviarEmail: EnviarEmail | undefined = fila
    ? (mensagem) =>
        depoisDaResposta(async () => {
          await fila.enfileirar(mensagem);
          await despacharEmails();
        })
    : undefined;
  const fontes: Montagem["fontes"] = {
    aceitesExigidos,
    banco,
    cotasDeContaNova,
    sessoes: identidade,
    avisarSeguranca: (titular) => {
      if (!fila) return;
      depoisDaResposta(async () => {
        const para = await enderecoDaContaParaAviso(
          (texto, valores) => banco.conexoes.query(texto, [...valores]),
          titular,
        );
        if (!para) return;
        await fila.enfileirar({
          tipo: "seguranca",
          para,
          conta: titular,
          ...modeloDeEmail("seguranca"),
        });
        await despacharEmails();
      });
    },
    conta: CONTA,
    modulos,
    relogio,
    ids,
    origem,
    chave,
    registrar: registrarDaOperacao,
    medirConsumo: diagnostico.ativo,
    registrarFalhaDePapel: (registro: Diagnostico) => {
      receberDiagnostico?.(registro);
      diagnostico.registrarFalhaDePapel(registro);
    },
    diagnostico: diagnostico.metadados,
    gatilho: () => after(() => Promise.all([executor.disparar(), despacharEmails()])),
    ...(armazenamento && { armazenamento: armazenamento.porta }),
    versoesMinimas: VERSOES_MINIMAS,
    interruptores,
  };
  const exportacao = criarExportacao(fontes, {
    exclusoes: FORA_DA_EXPORTACAO,
    ...(armazenamento && { armazenamento: armazenamento.porta }),
  });
  // A finalização que o trabalho da cópia pede usa o banco do executor, não o dos pedidos.
  let finalizador: ReturnType<typeof criarFinalizadorDoServico> | undefined;
  function finalizarCopia(...pedido: Parameters<ReturnType<typeof criarFinalizadorDoServico>>) {
    if (!armazenamento) throw new Error("Armazenamento indisponível.");
    finalizador ??= criarFinalizadorDoServico({
      ...fontes,
      banco: bancoDoExecutor,
      armazenamento: armazenamento.porta,
    });
    return finalizador(...pedido);
  }
  const executor = criarExecutor({
    // Conexões à parte, para não faltar a quem pede. A preparação roda sem transação aberta.
    banco: bancoDoExecutor,
    conta: CONTA,
    modulos: comConfigurados(modulos, [exportacao.modulo]),
    relogio,
    ids,
    chave,
    registrar: registrarDaOperacao,
    diagnostico: diagnostico.metadados,
    manterDiagnostico: diagnostico.manter,
    ...(registroDeExclusoes && { registroDeExclusoes }),
    ...(diagnostico.diagnosticoDaFila && { diagnosticoDaFila: diagnostico.diagnosticoDaFila }),
    ...(diagnostico.enviarAlerta && { enviarAlerta: diagnostico.enviarAlerta }),
    interruptores,
    ...(armazenamento && { armazenamento: armazenamento.porta }),
  });
  const apiDeExportacao = criarApiDeExportacao(fontes, identidade, exportacao);
  const api = criarApi(fontes);
  const apiDaPintura = (sessao: Sessao) =>
    criarApi({ ...fontes, sessoes: { sessaoDe: async () => sessao } });
  // Quem desliga o Assistente desliga o uso por IA, e os agentes de fora param junto.
  const agentes = criarServidorDeAgentes({
    ...fontes,
    propostas,
    origem,
    identidade,
    apiDaSessao: apiDaPintura,
    exige: fontes.modulos.filter(({ id }) => id === "assistente"),
  });
  const rotasDeConexao = criarRotasDeConexao({ ...fontes, aceitesExigidos, conexoes });
  const receberAvisoClickUp = criarRotaDeAvisosClickUp({
    banco,
    conta: CONTA,
    relogio,
    ids,
    conexoes: portas,
    segredos,
    habilitada: Boolean(servicoDeAvisos),
    registrar,
    disparar: (aviso) => after(() => rodarAteOAviso(aviso, () => executor.disparar())),
  });
  return {
    api,
    propostas,
    receberDiagnostico: diagnostico.ativo
      ? criarRecebimentoDeDiagnostico({
          origem,
          origemDaRede,
          telas: TELAS_DO_DIAGNOSTICO,
          relogio,
          gerarId: ids.novo,
          registrar: (registro) => {
            registro.versao = diagnostico.metadados.versao;
            diagnostico.registrar(registro);
          },
        })
      : null,
    apiDeExportacao,
    fontes,
    aoChegarTranscricao: resumoComIa.aoChegarTranscricao,
    apiDaPintura,
    agentes,
    executor,
    identidade,
    caixaDeEmail,
    ...(enviarEmail && { enviarEmail }),
    ...(entregarRecuperacao && { entregarRecuperacao }),
    depoisDaResposta,
    correio,
    despacharEmails,
    async assentarEntregas() {
      do {
        // Quem agenda com `setImmediate` ainda não registrou o pedido.
        await new Promise<void>((pronto) => setImmediate(pronto));
        await Promise.all([...emAndamento]);
      } while (emAndamento.size);
    },
    banco,
    relogio,
    origem,
    armazenamento,
    rotasDeConexao,
    receberAvisoClickUp,
    simulados,
    exclusaoDisponivel: Boolean(registroDeExclusoes),
  };
}

let montada: Montagem | null = null;

/** Montada no primeiro pedido: compilar a aplicação não exige ambiente nenhum. */
export function montagem(): Montagem {
  montada ??= montar();
  return montada;
}

export const api = (): Api => montagem().api;

export async function atenderAgendador(pedido: Request) {
  const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
  if (antigo) return antigo;
  // No ensaio: responde sem montar nada, para a visita não acordar o banco.
  if (process.env.AGENDADOR === "desligado") return new Response(null, { status: 204 });
  const { executor, correio, despacharEmails } = montagem();
  // A reserva só abre o correio quando a própria tomada encontrou uma mensagem vencida.
  return executor.atender(pedido, process.env.CRON_SECRET, correio ? despacharEmails : undefined);
}
