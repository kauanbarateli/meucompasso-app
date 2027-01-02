/**
 * A porta de dados do app de Mac: cada pedido vai pela ponte, e o app busca pela rede nativa.
 * O formato é o de `contracts/ponte-mac/v1`; quem recusa de verdade é o app, em Swift.
 */
import { type Instante, instante } from "@app/base/tempo";
import {
  CONSULTAS_DE_FORA,
  CONSULTAS_NO_CORPO,
  FalhaDeDados,
  type OpcoesDaConsulta,
  type PortaDeDados,
  type Recibo,
} from "./dados.ts";
import { type AvisoDeDiagnostico, idDoPedido } from "./diagnostico.ts";

const CONTRATO = "ponte-mac/v1";
const LIMITE = 1_048_576;
const PROFUNDIDADE = 32;

export type RecusaDaPonte =
  | "mensagem_invalida"
  | "grande_demais"
  | "contrato_desconhecido"
  | "tipo_desconhecido"
  | "campo_invalido";

type Objeto = Record<string, unknown>;

const objeto = (valor: unknown): valor is Objeto =>
  typeof valor === "object" &&
  valor !== null &&
  [Object.prototype, null].includes(Object.getPrototypeOf(valor));

/**
 * O que o JSON leva sem trocar o valor. `NaN` viraria nulo e uma data viraria texto sem aviso.
 * Campo `undefined` pode: some, como no pedido HTTP do navegador.
 */
function representavel(valor: unknown, niveis: number): boolean {
  if (valor === null || typeof valor === "string" || typeof valor === "boolean") return true;
  if (typeof valor === "number") return Number.isFinite(valor);
  if (niveis === 0) return false;
  if (Array.isArray(valor)) return valor.every((item) => representavel(item, niveis - 1));
  if (!objeto(valor)) return false;
  return Object.values(valor).every(
    (item) => item === undefined || representavel(item, niveis - 1),
  );
}

const ID_DO_COMANDO = /^[a-z]{1,30}\.[a-z0-9_-]{1,40}$/;
const COMBINACAO = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?[A-Za-z0-9]{1,12}$/;

const texto = (valor: unknown, formato: RegExp) => typeof valor === "string" && formato.test(valor);
const campos = (valor: Objeto, esperados: string[]) =>
  Object.keys(valor).length === esperados.length &&
  esperados.every((campo) => Object.hasOwn(valor, campo));

const CODIGO_DO_MENU = /^[a-z_]{1,32}$/;
const codigosDoMenu = (valor: unknown, maximo: number) =>
  Array.isArray(valor) &&
  valor.length <= maximo &&
  valor.every((codigo) => texto(codigo, CODIGO_DO_MENU));
/** Só a forma. As listas fechadas são conferidas pelo app ao guardar e pelo serviço. */
const formaDoMenu = (valor: unknown) =>
  objeto(valor) &&
  campos(valor, ["format", "menu_shortcuts", "collapsed_groups", "summaries"]) &&
  texto(valor.format, CODIGO_DO_MENU) &&
  codigosDoMenu(valor.menu_shortcuts, 5) &&
  codigosDoMenu(valor.collapsed_groups, 3) &&
  typeof valor.summaries === "boolean";

const COPIADO =
  /^(?:(?:0[1-9]|[12][0-9]|3[01])\/(?:0[1-9]|1[0-2]) )?(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/**
 * Os parâmetros que cada consulta leva, com o formato de cada um, que também fixa o tamanho.
 * Consulta fora daqui não leva nenhum. A mesma lista está no app, que é quem recusa.
 */
const MES = /^[0-9]{4}-(?:0[1-9]|1[0-2])$/;
const TIPO_DE_REGISTRO = /^[a-z][a-z_]{0,39}$/;
export const PARAMETROS: Record<string, Record<string, RegExp>> = {
  arquivosGoogle: { conexao: ID },
  navegarDriveGoogle: {
    conexao: ID,
    pasta: /^[A-Za-z0-9_-]{1,200}$/,
    unidade: /^[A-Za-z0-9_-]{1,200}$/,
    nome: /^[\s\S]{1,200}$/,
    pagina: /^[\s\S]{1,2000}$/,
    listarUnidades: /^(?:true|false)$/,
  },
  resumoDaReuniao: { id: ID, estimate: /^1$/ },
  sugestoesDaReuniao: { id: ID, estimate: /^1$/ },
  origemDaReuniao: { id: ID },
  // O texto digitado: o app o manda no corpo do pedido, nunca no endereço.
  buscar: { termo: /^[\s\S]{1,100}$/, grupo: /^[a-z0-9_]{1,40}$/ },
  fotoDoParticipante: { conexao: ID, evento: ID, indice: /^(?:0|[1-9][0-9]{0,2})$/ },
  procurarNoClickUp: { termo: /^[\s\S]{2,200}$/u, continuar: /^[A-Za-z0-9_-]{1,2000}$/ },
  leituraAgendaGoogle: { evento: ID, alcance: /^(?:este|todos)$/, original: /^[\s\S]{1,64}$/ },
  pendenciaAgendaGoogle: { evento: ID, alcance: /^(?:este|todos)$/, original: /^[\s\S]{1,64}$/ },
  configuracaoCriacaoClickUp: { lista: ID },
  catalogoClickUp: { conexao: ID },
  calendariosDoGoogle: { conexao: ID },
  propostasDoAssistente: { conversa: ID, revelar: ID },
  pessoasComentarioClickUp: { tarefa: ID },
  pendentePublicacaoClickUp: { tipo: /^(?:comentario|criacao)$/, alvo: ID },
  anotacaoClickUp: { tarefa: ID },
  alteracaoClickUp: { tarefa: ID },
  detalheDaOperacao: { id: ID },
  tarefaNoClickUp: { identificador: /^[A-Za-z0-9_-]{1,64}$/, conexao: ID },
  pesquisarGmail: {
    texto: /^[\s\S]{1,200}$/,
    remetente: /^[\s\S]{1,254}$/,
    depois: /^\d{4}-\d{2}-\d{2}$/,
    antes: /^\d{4}-\d{2}-\d{2}$/,
    comAnexo: /^(?:true|false)$/,
    listar: /^true$/,
    contas: /^[0-9a-f-]{36}(?:,[0-9a-f-]{36}){0,2}$/,
  },
  mensagemGmail: { conta: ID, mensagem: /^[A-Za-z0-9_-]{1,200}$/ },
  metadadosDaCopiaDoGoogle: { conexao: ID, item: ID },
  eventosDoGoogle: { conexao: ID, atualizar: /^(?:true|false)$/ },
  candidatosDeVinculoDeTranscricao: { id: ID },
  transcricaoDaOcorrencia: { calendario: ID, ocorrencia: /^[\s\S]{1,4096}$/ },
  detalheDaTranscricao: { id: ID },
  trechosDaTranscricao: { id: ID, offset: /^(?:0|[1-9][0-9]{0,5})$/ },
  avisoDoItem: { tipo: /^[a-z]{1,40}$/, id: ID },
  contasDoMes: { mes: MES },
  curso: { id: ID },
  previaDoPlano: { pedido: /^[\s\S]{1,100000}$/ },
  perguntaLivre: { id: ID, pergunta: /^[\s\S]{1,2000}$/ },
  procurarCapas: {
    title: /^[\s\S]{1,200}$/,
    author: /^[\s\S]{1,200}$/,
    isbn: /^[0-9Xx -]{9,20}$/,
  },
  previaDaRegra: { model: /^[a-z]+\.[a-z_]+$/, scope: /^[\s\S]{1,2000}$/ },
  planoDeEstudos: { id: ID },
  planoNaExclusaoDoCurso: { id: ID },
  detalheDaConta: { id: ID },
  faturasDoCartao: { id: ID },
  importacoesDeExtrato: { id: ID },
  capturaDeOrigem: { id: ID },
  capturas: { id: ID, antes: ID },
  detalheDaReserva: { id: ID },
  detalheDaTarefa: { id: ID },
  detalheDoEvento: { id: ID },
  detalheDoHabito: { id: ID },
  detalheDoProjeto: { id: ID },

  historicoDeDelegacoesDoProjeto: { id: ID, antes: ID },
  itensDoProjeto: { id: ID, tipo: TIPO_DE_REGISTRO, fora: /^sim$/ },

  projetoDaTarefa: { id: ID },
  projetosDoRegistro: { tipo: TIPO_DE_REGISTRO, alvo: ID },
  registrosVinculaveis: { id: ID, tipo: TIPO_DE_REGISTRO },
  extratoDoMes: { mes: MES },
  gastosDoDia: { dia: /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/ },
  gastosDoPeriodo: { periodo: /^(?:semana|mes)$/ },
  orcamentoDoMes: { mes: MES },
  previsaoDoMes: { mes: MES },
  historicoDeLeitura: { id: ID, registro: ID, offset: /^(?:0|[1-9][0-9]{0,15})$/ },
  listaDeTarefas: { status: /^(?:open|in_progress|paused|done|cancelled|deleted)$/ },
  mesDaAgenda: { date: /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/ },
  nota: { id: ID },
  versoesDaNota: { id: ID },
  notas: {
    notebook: /^(?:quick|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/,
    archived: /^(?:true|false)$/,
  },
  previaDosAvisos: { fuso: /^[A-Za-z0-9_+/-]{1,64}$/ },
  reservasDaTarefa: { id: ID },
  semanaDaAgenda: { date: /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/ },
};
/** Sem estes, o pedido com parâmetros não diz o que ler. */
export const OBRIGATORIOS: Record<string, readonly string[]> = {
  historicoDeDelegacoesDoProjeto: ["id"],
  arquivosGoogle: ["conexao"],
  navegarDriveGoogle: ["conexao"],
  buscar: ["termo"],
  procurarNoClickUp: ["termo"],
  tarefaNoClickUp: ["identificador"],
  leituraAgendaGoogle: ["evento", "alcance"],
  pendenciaAgendaGoogle: ["evento", "alcance"],
  configuracaoCriacaoClickUp: ["lista"],
  pessoasComentarioClickUp: ["tarefa"],
  pendentePublicacaoClickUp: ["tipo", "alvo"],
  anotacaoClickUp: ["tarefa"],
  alteracaoClickUp: ["tarefa"],
  detalheDaOperacao: ["id"],
  mensagemGmail: ["conta", "mensagem"],
  metadadosDaCopiaDoGoogle: ["conexao", "item"],
  eventosDoGoogle: ["conexao"],
  fotoDoParticipante: ["conexao", "evento", "indice"],
  avisoDoItem: ["tipo", "id"],
  itensDoProjeto: ["id"],
  projetosDoRegistro: ["tipo", "alvo"],
  registrosVinculaveis: ["id"],
  historicoDeLeitura: ["id"],
  candidatosDeVinculoDeTranscricao: ["id"],
  resumoDaReuniao: ["id"],
  sugestoesDaReuniao: ["id"],
  origemDaReuniao: ["id"],
  transcricaoDaOcorrencia: ["calendario", "ocorrencia"],
  detalheDaTranscricao: ["id"],
  trechosDaTranscricao: ["id"],
  faturasDoCartao: ["id"],
  importacoesDeExtrato: ["id"],
  curso: ["id"],
  previaDoPlano: ["pedido"],
  perguntaLivre: ["id", "pergunta"],
  previaDaRegra: ["model", "scope"],
  catalogoClickUp: ["conexao"],
  calendariosDoGoogle: ["conexao"],
  planoDeEstudos: ["id"],
  planoNaExclusaoDoCurso: ["id"],
};
/** Sem nada, o serviço não tem o que ler: a ponte nem leva o pedido. A mesma lista está no app. */
const EXIGEM_PARAMETROS = new Set([
  "transcricaoDaOcorrencia",
  "resumoDaReuniao",
  "sugestoesDaReuniao",
  "metadadosDaCopiaDoGoogle",
]);
/** O identificador opaco da conta: um e-mail ou um nome não passa. */
const CONTA = /^[A-Za-z0-9_-]{1,64}$/;
/** A resposta sobre a conta não traz mais nada: nem nome, nem e-mail, nem sessão. */
const SOBRE_A_CONTA = new Set(["contract", "ok", "account", "server_time"]);

function soAConta(resposta: Objeto): boolean {
  return (
    texto(resposta.account, CONTA) &&
    Object.keys(resposta).every((campo) => SOBRE_A_CONTA.has(campo))
  );
}
const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function envelope(operacao: unknown): boolean {
  if (
    !objeto(operacao) ||
    !campos(operacao, [
      "contract",
      "command",
      "operation_id",
      "entity_id",
      "observed_version",
      "after",
      "changes",
      "created_at",
    ])
  ) {
    return false;
  }
  const { observed_version: versao, after, changes } = operacao;
  return (
    operacao.contract === "sync/v1" &&
    texto(operacao.command, /^[a-z][A-Za-z]{0,63}$/) &&
    texto(operacao.operation_id, ID) &&
    texto(operacao.entity_id, ID) &&
    (versao === null || (Number.isSafeInteger(versao) && (versao as number) >= 1)) &&
    (after === null || texto(after, ID)) &&
    texto(operacao.created_at, INSTANTE) &&
    objeto(changes) &&
    Object.keys(changes).length <= 64 &&
    Object.entries(changes).every(
      ([nome, mudanca]) =>
        /^[a-z][a-z0-9_]{0,63}$/.test(nome) &&
        objeto(mudanca) &&
        Object.hasOwn(mudanca, "next") &&
        Object.keys(mudanca).every((chave) => chave === "next" || chave === "seen"),
    )
  );
}

function parametrosValidos(valor: unknown, consulta: string): boolean {
  if (!objeto(valor) || Object.keys(valor).length === 0) return false;
  if (!Object.hasOwn(PARAMETROS, consulta)) return false;
  if (!(OBRIGATORIOS[consulta] ?? []).every((nome) => Object.hasOwn(valor, nome))) return false;
  const lista = PARAMETROS[consulta] as Record<string, RegExp>;
  return Object.entries(valor).every(
    ([nome, escrito]) => Object.hasOwn(lista, nome) && texto(escrito, lista[nome] as RegExp),
  );
}

/** Os pedidos sobre a entrada. A página não diz endereço, conta nem nada além do tipo. */
const TELAS_DE_DIAGNOSTICO = [
  "painel",
  "tarefas",
  "habitos",
  "agenda",
  "financas",
  "biblioteca",
  "estudos",
  "drive",
  "ajustes",
  "perfil",
  "conexoes",
  "entrada",
  "nao_encontrado",
];
const CODIGOS_DE_DIAGNOSTICO = ["falha_interface"];

const SOBRE_O_ACESSO = new Set([
  "acesso",
  "entrar",
  "cancelarEntrada",
  "abrirAceite",
  "abrirDriveGoogle",
  "abrirAgendaGoogle",
  "abrirCriacaoDeConta",
  "abrirConfirmacaoDeEmail",
  "abrirConexoes",
  "entradaDoApp",
]);

/** O que o app aceita de texto digitado na entrada. Quem julga o conteúdo é o serviço. */
const curto = (valor: unknown, maximo: number) =>
  typeof valor === "string" && valor.length > 0 && valor.length <= maximo;
/** Só com os campos obrigatórios e, dos opcionais, os que vieram. */
const exatos = (valor: Objeto, obrigatorios: string[], opcionais: string[]) =>
  campos(valor, [...obrigatorios, ...opcionais.filter((campo) => Object.hasOwn(valor, campo))]);
const aceiteValido = (valor: unknown) => {
  if (!objeto(valor)) return false;
  const marcados = Object.entries(valor);
  return (
    marcados.length >= 1 &&
    marcados.length <= 8 &&
    marcados.every(
      ([documento, versao]) =>
        /^[a-z_]{1,40}$/.test(documento) &&
        Number.isInteger(versao) &&
        Number(versao) >= 1 &&
        Number(versao) <= 1_000_000,
    )
  );
};
const desafioValido = (valor: unknown) =>
  objeto(valor) &&
  campos(valor, ["token", "resposta"]) &&
  curto(valor.token, 256) &&
  curto(valor.resposta, 64);

/** O que cada pedido com texto digitado leva: fora disto, nada vai ao app. */
function entradaDigitada(tipo: unknown, dados: unknown) {
  if (!objeto(dados) || !curto(dados.email, 320)) return false;
  const desafio = () => !Object.hasOwn(dados, "desafio") || desafioValido(dados.desafio);
  if (tipo === "recuperarSenha") return exatos(dados, ["email"], ["desafio"]) && desafio();
  if (!curto(dados.senha, 1024) || (dados.senha as string).includes("\u0000")) return false;
  if (tipo === "entrarComSenha") {
    return (
      exatos(dados, ["email", "senha"], ["aceite", "desafio"]) &&
      (!Object.hasOwn(dados, "aceite") || aceiteValido(dados.aceite)) &&
      desafio()
    );
  }
  return (
    exatos(dados, ["nome", "email", "senha", "aceite"], ["desafio", "fuso"]) &&
    curto(dados.nome, 400) &&
    aceiteValido(dados.aceite) &&
    desafio() &&
    (!Object.hasOwn(dados, "fuso") || texto(dados.fuso, /^[A-Za-z0-9_+/-]{1,64}$/))
  );
}
const COM_TEXTO_DIGITADO = new Set(["entrarComSenha", "criarConta", "recuperarSenha"]);

/** O que a chave colada leva ao app (ADR 0145): fora disto, nada sai da página. */
function entradaComChave(dados: unknown) {
  if (
    !objeto(dados) ||
    !exatos(dados, ["servico", "chave", "permissoes"], ["reconectar", "trazer"])
  ) {
    return false;
  }
  const { servico, chave, permissoes } = dados;
  return (
    texto(servico, /^[a-z]{1,32}$/) &&
    curto(chave, 400) &&
    !(chave as string).includes("\u0000") &&
    Array.isArray(permissoes) &&
    permissoes.length >= 1 &&
    permissoes.length <= 10 &&
    permissoes.every((permissao) => texto(permissao, /^[a-z_]{1,100}$/)) &&
    (!Object.hasOwn(dados, "reconectar") ||
      texto(dados.reconectar, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)) &&
    (!Object.hasOwn(dados, "trazer") || dados.trazer === true)
  );
}
const DOCUMENTOS = ["termos", "privacidade"] as const;
export type DocumentoDoApp = (typeof DOCUMENTOS)[number];

/**
 * Fora as de texto digitado: leem um provedor ou gravam ao ler, e o serviço só as atende
 * sozinhas. Uma prova confere esta lista com o registro dos módulos.
 */
const CONSULTAS_SO_SOZINHAS: ReadonlySet<string> = new Set([
  "materiaisRecentes",
  "arquivosGoogle",
  "eventosDoGoogle",
  "fotoDoParticipante",
  "itensDoProjeto",
  "registrosVinculaveis",
]);

/** Estas vão sozinhas só quando pedem a estimativa do custo, que abre outra transação. */
const SOZINHAS_COM_ESTIMATIVA: ReadonlySet<string> = new Set([
  "resumoDaReuniao",
  "sugestoesDaReuniao",
]);
const pedeEstimativa = (name: unknown, params: unknown) =>
  SOZINHAS_COM_ESTIMATIVA.has(String(name)) && objeto(params) && Object.hasOwn(params, "estimate");

/** Confere na mesma ordem do app e devolve a mensagem como ela viaja. */
function preparar(pedido: unknown): { recusa: RecusaDaPonte } | { mensagem: Objeto } {
  if (!objeto(pedido) || !representavel(pedido, PROFUNDIDADE)) {
    return { recusa: "mensagem_invalida" };
  }
  const escrito = JSON.stringify(pedido);
  // Só a prévia e a importação do extrato recebem a folga necessária para 2 MB em base64.
  const importacao =
    pedido.type === "enviar" &&
    objeto(pedido.operation) &&
    pedido.operation.command === "importarExtrato";
  const maximo =
    pedido.type === "preverExtrato"
      ? Math.ceil(2_000_000 / 3) * 4 + 16_384
      : importacao
        ? 4_000_000
        : LIMITE;
  if (new TextEncoder().encode(escrito).length > maximo) return { recusa: "grande_demais" };
  const mensagem = JSON.parse(escrito) as Objeto;
  if (mensagem.contract !== CONTRATO) return { recusa: "contrato_desconhecido" };
  if (typeof mensagem.type === "string" && TIPOS_DRIVE.has(mensagem.type)) {
    return pedidoDoDrive(mensagem) ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "preverExtrato") {
    const body = mensagem.body;
    const valida =
      campos(mensagem, ["contract", "type", "body"]) &&
      objeto(body) &&
      (campos(body, ["account_id", "format", "content"]) ||
        campos(body, ["account_id", "format", "content", "mapping"])) &&
      texto(body.account_id, ID) &&
      (body.format === "csv" || body.format === "ofx") &&
      typeof body.content === "string" &&
      body.content.length <= Math.ceil(2_000_000 / 3) * 4 &&
      body.content.length % 4 === 0 &&
      /^[A-Za-z0-9+/]*={0,2}$/.test(body.content) &&
      (body.format === "ofx" || objeto(body.mapping));
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "consultar") {
    const comParametros = Object.hasOwn(mensagem, "params");
    const valida =
      campos(mensagem, ["contract", "type", "name", ...(comParametros ? ["params"] : [])]) &&
      texto(mensagem.name, /^[A-Za-z]{1,64}$/) &&
      (comParametros
        ? parametrosValidos(mensagem.params, mensagem.name as string)
        : !EXIGEM_PARAMETROS.has(mensagem.name as string));
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "consultarLote") {
    const lista = mensagem.queries;
    const valida =
      campos(mensagem, ["contract", "type", "queries"]) &&
      Array.isArray(lista) &&
      lista.length >= 1 &&
      lista.length <= CONSULTAS_POR_LOTE &&
      lista.every((uma: unknown) => {
        if (!objeto(uma)) return false;
        const comParametros = Object.hasOwn(uma, "params");
        const nome = uma.name;
        return (
          campos(uma, ["name", ...(comParametros ? ["params"] : [])]) &&
          texto(nome, /^[A-Za-z]{1,64}$/) &&
          !CONSULTAS_NO_CORPO.has(nome as string) &&
          !CONSULTAS_SO_SOZINHAS.has(nome as string) &&
          !pedeEstimativa(nome, uma.params) &&
          (comParametros
            ? parametrosValidos(uma.params, nome as string)
            : !EXIGEM_PARAMETROS.has(nome as string))
        );
      });
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "conta" || SOBRE_O_ACESSO.has(mensagem.type as string)) {
    return campos(mensagem, ["contract", "type"]) ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (COM_TEXTO_DIGITADO.has(mensagem.type as string)) {
    return campos(mensagem, ["contract", "type", "input"]) &&
      entradaDigitada(mensagem.type, mensagem.input)
      ? { mensagem }
      : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "conectarPorChave") {
    return campos(mensagem, ["contract", "type", "input"]) && entradaComChave(mensagem.input)
      ? { mensagem }
      : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "abrirDocumento") {
    return campos(mensagem, ["contract", "type", "document"]) && um(DOCUMENTOS, mensagem.document)
      ? { mensagem }
      : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "ajustesDaCaptura") {
    return campos(mensagem, ["contract", "type"]) ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "comandos") {
    const lista = mensagem.commands;
    const valida =
      campos(mensagem, ["contract", "type", "commands"]) &&
      Array.isArray(lista) &&
      lista.length <= 60 &&
      lista.every(
        (um) =>
          objeto(um) &&
          campos(um, ["id", "name", "shortcut"]) &&
          texto(um.id, ID_DO_COMANDO) &&
          typeof um.name === "string" &&
          um.name.length > 0 &&
          [...um.name].length <= 80 &&
          (um.shortcut === null || texto(um.shortcut, COMBINACAO)),
      );
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "resumoDaBarra") {
    const proximo = mensagem.next;
    const inteiro = (valor: unknown) =>
      Number.isSafeInteger(valor) && Number(valor) >= 0 && Number(valor) <= 1_000_000;
    const valido =
      campos(mensagem, [
        "contract",
        "type",
        "account",
        "open",
        "completed",
        "next",
        ...(Object.hasOwn(mensagem, "tasks") ? ["tasks"] : []),
        ...(Object.hasOwn(mensagem, "own_title") ? ["own_title"] : []),
        ...(Object.hasOwn(mensagem, "copy_next") ? ["copy_next"] : []),
      ]) &&
      (mensagem.copy_next === undefined || typeof mensagem.copy_next === "boolean") &&
      (mensagem.own_title === undefined ||
        mensagem.own_title === null ||
        (typeof mensagem.own_title === "string" && [...mensagem.own_title].length <= 200)) &&
      (mensagem.tasks === undefined ||
        (Array.isArray(mensagem.tasks) &&
          mensagem.tasks.length <= 8 &&
          mensagem.tasks.every(
            (tarefa: unknown) =>
              objeto(tarefa) &&
              campos(tarefa, ["id", "title"]) &&
              texto(tarefa.id, ID) &&
              typeof tarefa.title === "string" &&
              [...tarefa.title].length <= 200,
          ))) &&
      texto(mensagem.account, CONTA) &&
      inteiro(mensagem.open) &&
      inteiro(mensagem.completed) &&
      (proximo === null ||
        proximo === "sem_internet" ||
        (objeto(proximo) &&
          campos(proximo, ["start", "title", ...("copied" in proximo ? ["copied"] : [])]) &&
          (!("copied" in proximo) || texto(proximo.copied, COPIADO)) &&
          texto(proximo.start, /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/) &&
          (proximo.title === null ||
            (typeof proximo.title === "string" && [...proximo.title].length <= 200))));
    return valido ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "widget") {
    return campos(mensagem, ["contract", "type", "action"]) &&
      ["situacao", "ajustes"].includes(mensagem.action as string)
      ? { mensagem }
      : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "alertas") {
    const acoes = ["situacao", "pedir", "ligar", "desligar", "mostrarTitulo", "esconderTitulo"];
    const valida =
      campos(mensagem, ["contract", "type", "action"]) && acoes.includes(mensagem.action as string);
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "atualizacao") {
    const valida =
      campos(mensagem, ["contract", "type", "action"]) &&
      (mensagem.action === "situacao" ||
        mensagem.action === "atualizar" ||
        mensagem.action === "adiar");
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "saida") {
    const basicos = ["contract", "type", "action"];
    const valida =
      (mensagem.action === "situacao" && campos(mensagem, basicos)) ||
      (mensagem.action === "sair" &&
        campos(mensagem, [...basicos, "pendencias"]) &&
        (mensagem.pendencias === null ||
          (Number.isSafeInteger(mensagem.pendencias) && (mensagem.pendencias as number) >= 0)));
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "copia" && ACOES_DO_MOTOR.has(mensagem.action as string)) {
    return pedidoDoMotorValido(mensagem) ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "copia") {
    const basicos = ["contract", "type", "action"];
    const inicio = campos(mensagem, basicos);
    const ler = mensagem.action === "ler";
    if (mensagem.action === "capaGuardar" && Object.hasOwn(mensagem, "transfer_id")) {
      const valido =
        campos(mensagem, [
          ...basicos,
          "image_id",
          "transfer_id",
          "version",
          "focus_x",
          "focus_y",
        ]) &&
        texto(mensagem.image_id, ID) &&
        texto(mensagem.transfer_id, ID) &&
        Number.isSafeInteger(mensagem.version) &&
        Number(mensagem.version) > 0 &&
        [mensagem.focus_x, mensagem.focus_y].every(
          (foco) => Number.isSafeInteger(foco) && Number(foco) >= 0 && Number(foco) <= 10000,
        );
      return valido ? { mensagem } : { recusa: "campo_invalido" };
    }
    if (mensagem.action === "menuGuardar") {
      const valido =
        campos(mensagem, [...basicos, "preferencia"]) && formaDoMenu(mensagem.preferencia);
      return valido ? { mensagem } : { recusa: "campo_invalido" };
    }
    const valida =
      (inicio &&
        (ler ||
          mensagem.action === "situacao" ||
          mensagem.action === "recuperar" ||
          mensagem.action === "capaLer" ||
          mensagem.action === "areasLer" ||
          mensagem.action === "menuLer")) ||
      (ler &&
        campos(mensagem, [...basicos, "leitura", "pagina"]) &&
        texto(mensagem.leitura, ID) &&
        Number.isSafeInteger(mensagem.pagina) &&
        (mensagem.pagina as number) > 0);
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "diagnostico") {
    const valida =
      campos(mensagem, ["contract", "type", "code", "screen"]) &&
      um(CODIGOS_DE_DIAGNOSTICO, mensagem.code) &&
      um(TELAS_DE_DIAGNOSTICO, mensagem.screen);
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  if (mensagem.type === "enviar") {
    const valida =
      campos(mensagem, ["contract", "type", "operation"]) && envelope(mensagem.operation);
    return valida ? { mensagem } : { recusa: "campo_invalido" };
  }
  return { recusa: "tipo_desconhecido" };
}

const ACOES_DO_MOTOR = new Set(["motorLer", "motorGravar", "motorReceber"]);
const PARTES_DO_ARMAZEM = new Set(["copia", "carga", "fila"]);

function linhaDoMotor(valor: unknown): boolean {
  if (valor === "marcos") return true;
  if (typeof valor !== "string") return false;
  const [parte, id, sobra] = valor.split(".");
  if (parte === undefined || !PARTES_DO_ARMAZEM.has(parte) || sobra !== undefined || !id)
    return false;
  if (texto(id, ID)) return true;
  if (parte === "fila") return false;
  const separador = id.lastIndexOf("~");
  const tipo = id.slice(0, separador);
  return (
    separador > 0 &&
    /^[A-Za-z0-9_%!~*'()-]{1,240}$/.test(tipo) &&
    texto(id.slice(separador + 1), ID)
  );
}

function mudancaDoMotor(valor: unknown): boolean {
  if (!objeto(valor)) return false;
  switch (valor.tipo) {
    case "gravar":
      return (
        campos(valor, ["tipo", "id", "valor"]) && linhaDoMotor(valor.id) && objeto(valor.valor)
      );
    case "apagar":
      return campos(valor, ["tipo", "id"]) && linhaDoMotor(valor.id) && valor.id !== "marcos";
    case "publicar_carga":
    case "descartar_carga":
      return campos(valor, ["tipo"]);
    default:
      return false;
  }
}

function pedidoDoMotorValido(pedido: Objeto): boolean {
  const basicos = ["contract", "type", "action"];
  switch (pedido.action) {
    case "motorLer":
      return (
        campos(pedido, [...basicos, "depois", "revisao"]) &&
        (pedido.depois === null || linhaDoMotor(pedido.depois)) &&
        (pedido.revisao === null ? pedido.depois === null : texto(pedido.revisao, ID))
      );
    case "motorGravar":
      return (
        campos(pedido, [...basicos, "revisao", "mudancas"]) &&
        texto(pedido.revisao, ID) &&
        Array.isArray(pedido.mudancas) &&
        pedido.mudancas.length > 0 &&
        pedido.mudancas.every(mudancaDoMotor)
      );
    case "motorReceber": {
      const recebimento = pedido.recebimento;
      return (
        campos(pedido, [...basicos, "recebimento"]) &&
        objeto(recebimento) &&
        campos(recebimento, ["contract", "request_id", "cursor"]) &&
        recebimento.contract === "sync/v1" &&
        texto(recebimento.request_id, ID) &&
        (recebimento.cursor === null || texto(recebimento.cursor, /^[A-Za-z0-9_.-]{0,1024}$/))
      );
    }
    default:
      return false;
  }
}

export function recusaDoPedido(pedido: unknown): RecusaDaPonte | null {
  const conferido = preparar(pedido);
  return "recusa" in conferido ? conferido.recusa : null;
}

export interface CanalDaPonte {
  postMessage(mensagem: unknown, opcoes?: OpcoesDaConsulta): Promise<unknown>;
  /** Em uma resposta sintetizada pela cópia, recupera a falha original do serviço. */
  falhaOriginal?(resposta: unknown): FalhaDaPonte | undefined;
  /** A casca pode distinguir falta de rede numa leitura que exige esse estado. */
  preservarSemInternet?(pedido: unknown): boolean;
}

/** O canal que o app põe na página. */
export function canalDoApp(): CanalDaPonte {
  return {
    async postMessage(mensagem, opcoes) {
      const { webkit } = globalThis as {
        webkit?: { messageHandlers?: { ponte?: CanalDaPonte } };
      };
      if (!webkit?.messageHandlers?.ponte) throw new Error("Fora do app.");
      const sinal = opcoes?.sinal;
      sinal?.throwIfAborted();
      const resposta = webkit.messageHandlers.ponte.postMessage(mensagem);
      if (!sinal) return resposta;
      return new Promise((resolver, recusar) => {
        const cancelar = () => recusar(new Error("Leitura cancelada."));
        sinal.addEventListener("abort", cancelar, { once: true });
        resposta.then(
          (valor) => {
            sinal.removeEventListener("abort", cancelar);
            resolver(valor);
          },
          (erro) => {
            sinal.removeEventListener("abort", cancelar);
            recusar(erro);
          },
        );
        if (sinal.aborted) cancelar();
      });
    },
  };
}

const CONSULTAS_POR_LOTE = 20;
/** O tempo que uma consulta espera companhia antes de sair. */
const JANELA_DO_LOTE = 20;

interface NaEspera {
  mensagem: Objeto;
  resolver(resposta: unknown): void;
  recusar(erro: unknown): void;
}

/** A resposta de um item, com a forma que teria se a consulta tivesse ido sozinha. */
function doItem(resposta: Objeto, item: unknown) {
  if (!objeto(item)) return { contract: CONTRATO, ok: false };
  const { server_time } = resposta;
  return {
    contract: resposta.contract,
    ok: !Object.hasOwn(item, "error"),
    ...(server_time !== undefined && { server_time }),
    ...item,
  };
}

/**
 * Junta num pedido só as consultas feitas ao mesmo tempo (ADR 0134). Quem chama recebe a
 * resposta como se tivesse ido sozinha; nada fica guardado depois.
 *
 * Texto digitado, leitura de fora e leitura que grava nunca entram. `soSozinhas` são as outras que a casca reserva:
 * quem recusa de verdade é o serviço.
 */
export function canalEmLote(canal: CanalDaPonte, soSozinhas: readonly string[]): CanalDaPonte {
  const fora = new Set([...CONSULTAS_NO_CORPO, ...CONSULTAS_SO_SOZINHAS, ...soSozinhas]);
  let espera: NaEspera[] = [];

  async function mandar(itens: NaEspera[]) {
    try {
      const [primeiro] = itens;
      if (itens.length === 1 && primeiro) {
        primeiro.resolver(await canal.postMessage(primeiro.mensagem));
        return;
      }
      const queries = itens.map(({ mensagem: { name, params } }) => ({
        name,
        ...(params !== undefined && { params }),
      }));
      const resposta = await canal.postMessage({
        contract: CONTRATO,
        type: "consultarLote",
        queries,
      });
      const lidas = objeto(resposta) && resposta.ok === true ? resposta.data : undefined;
      // A falha do pedido inteiro, como a falta de internet, vale para cada uma.
      for (const [indice, item] of itens.entries())
        item.resolver(
          Array.isArray(lidas) && objeto(resposta) && lidas.length === itens.length
            ? doItem(resposta, lidas[indice])
            : resposta,
        );
    } catch (erro) {
      for (const item of itens) item.recusar(erro);
    }
  }

  function soltar() {
    const itens = espera;
    espera = [];
    for (let de = 0; de < itens.length; de += CONSULTAS_POR_LOTE)
      void mandar(itens.slice(de, de + CONSULTAS_POR_LOTE));
  }

  return {
    postMessage(mensagem, opcoes) {
      // Quem cancela a leitura continua indo sozinho: o lote não se cancela pela metade.
      if (
        !objeto(mensagem) ||
        mensagem.type !== "consultar" ||
        opcoes?.sinal ||
        fora.has(mensagem.name as string) ||
        pedeEstimativa(mensagem.name, mensagem.params)
      )
        return canal.postMessage(mensagem, opcoes);
      return new Promise((resolver, recusar) => {
        if (espera.push({ mensagem, resolver, recusar }) === 1) setTimeout(soltar, JANELA_DO_LOTE);
      });
    },
  };
}

export async function relatarDiagnosticoDoMac(canal: CanalDaPonte, aviso: AvisoDeDiagnostico) {
  const pedido = preparar({
    contract: CONTRATO,
    type: "diagnostico",
    code: aviso.code,
    screen: aviso.screen,
  });
  if ("mensagem" in pedido) await canal.postMessage(pedido.mensagem);
}

export interface OrdemDaResposta {
  pedido: number;
  ultimoPedidoIniciado: number;
  /** Só preenchida por uma consulta atendida pelo serviço. */
  leituraDoServico?: { consulta: string; hora: Instante | null };
}

export interface FalhaDaPonte {
  codigo: string;
  mensagem: string;
}

const SEM_RESPOSTA = "Sem resposta. Confira a conexão e tente de novo.";
export interface PortaDeDadosDoMac extends PortaDeDados {
  receberParaSincronizacao(recebimento: unknown): Promise<unknown>;
  situacaoDaCopia(): Promise<unknown>;
}

const NAO_LEVA = "Não foi possível enviar. Confira o que foi escrito e tente de novo.";

/**
 * Pergunta a conta ao app e devolve a porta. A tela só é montada depois, já presa a ela.
 *
 * Sem resposta, como na abertura sem rede, a porta vem assim mesmo, com um valor que não é o
 * de conta nenhuma e não se repete. Enquanto ele vale, nada é enviado: o que a tela guardasse
 * com ele seria descartado ao recarregar, e um envio que tivesse chegado viraria duas tarefas.
 */
export async function abrirDadosDoMac({
  canal,
  aoResponder = () => {},
  aoSaberAHora,
}: {
  canal: CanalDaPonte;
  /** A hora do serviço, quando a resposta a traz: com ela a casca corrige o próprio relógio. */
  aoSaberAHora?: (doServico: Instante) => void;
  /** A casca acompanha a conexão por aqui: nulo quando deu certo. */
  aoResponder?: (falha: FalhaDaPonte | null, ordem: OrdemDaResposta) => void;
}): Promise<PortaDeDadosDoMac> {
  let ultimoPedidoIniciado = 0;
  async function pedir(
    pedido: Objeto,
    chave: "data" | "receipt" | "account",
    opcoes?: OpcoesDaConsulta,
  ): Promise<unknown> {
    const conferido = preparar({ contract: CONTRATO, ...pedido });
    if ("recusa" in conferido) throw new FalhaDeDados("invalido", NAO_LEVA);
    const ordem = ++ultimoPedidoIniciado;
    const avisar = (
      falha: FalhaDaPonte | null,
      leituraDoServico?: OrdemDaResposta["leituraDoServico"],
    ) =>
      aoResponder(falha, {
        pedido: ordem,
        ultimoPedidoIniciado,
        ...(leituraDoServico && { leituraDoServico }),
      });
    let resposta: unknown;
    try {
      resposta = await canal.postMessage(conferido.mensagem, opcoes);
    } catch {
      throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    }
    // Versão que este adaptador não conhece não é lida como se fosse a dele.
    const conhecida = objeto(resposta) && resposta.contract === CONTRATO ? resposta : null;
    const hora =
      typeof conhecida?.server_time === "string" ? Date.parse(conhecida.server_time) : Number.NaN;
    const horaDoServico = Number.isNaN(hora) ? null : instante(new Date(hora).toISOString());
    if (horaDoServico) aoSaberAHora?.(horaDoServico);
    const temValor = conhecida?.ok === true && Object.hasOwn(conhecida, chave);
    if (temValor && (chave !== "account" || soAConta(conhecida))) {
      if (chave !== "account" && pedido.action !== "situacao") {
        const falha = canal.falhaOriginal?.(resposta) ?? null;
        const leitura =
          !falha && pedido.type === "consultar" && typeof pedido.name === "string"
            ? { consulta: pedido.name, hora: horaDoServico }
            : undefined;
        avisar(falha, leitura);
      }
      return conhecida[chave];
    }
    if (conhecida?.ok === false && objeto(conhecida.error)) {
      const { code, message } = conhecida.error;
      if (typeof code === "string" && typeof message === "string") {
        avisar({ codigo: code, mensagem: message });
        // Para a tela, não alcançar o serviço é não ter resposta: o reenvio é seguro.
        const preservar =
          pedido.type === "consultar" && canal.preservarSemInternet?.(conferido.mensagem);
        // A consulta de fora não se reenvia sozinha: a tela diz que falta internet.
        const deFora = CONSULTAS_DE_FORA.has(String(pedido.name));
        throw new FalhaDeDados(
          code === "sem_internet" && !preservar && !deFora ? "sem_resposta" : code,
          message,
          code === "indisponivel" ? idDoPedido(conhecida.request_id) : undefined,
        );
      }
    }
    throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
  }

  let conta: string | null = null;
  const semConta = `sem-conta.${crypto.getRandomValues(new Uint32Array(2)).join(".")}`;
  /** A falha já foi dita à casca por `aoResponder`; quem pede os dados a recebe de novo. */
  async function perguntarAConta() {
    if (conta) return;
    conta = await pedir({ type: "conta" }, "account").then(
      (dita) => dita as string,
      () => null,
    );
  }
  await perguntarAConta();

  return {
    get conta() {
      return conta ?? semConta;
    },
    async consultar(name, params, opcoes) {
      // Sem nenhum, o pedido vai sem o campo: a ponte recusa `params` vazio.
      const comParametros = params && Object.keys(params).length > 0;
      const dados = await pedir(
        { type: "consultar", name, ...(comParametros && { params }) },
        "data",
        opcoes,
      );
      await perguntarAConta();
      return dados;
    },
    async consultarComCorpo(nome, body) {
      if (nome !== "extratos/previa" || !conta) throw new FalhaDeDados("invalido", NAO_LEVA);
      return pedir({ type: "preverExtrato", body }, "data");
    },
    async enviar(operation) {
      if (!conta) {
        await perguntarAConta();
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      }
      return pedir({ type: "enviar", operation }, "receipt") as Promise<Recibo>;
    },
    receberParaSincronizacao(recebimento) {
      return pedir({ type: "copia", action: "motorReceber", recebimento }, "data");
    },
    situacaoDaCopia() {
      return pedir({ type: "copia", action: "situacao" }, "data");
    },
  };
}

const SITUACOES = [
  "indisponivel",
  "automatico",
  "entrada",
  "entrando",
  "conectado",
  "pausado",
  "trancado",
] as const;
const AVISOS = ["recusada", "vencida", "sem_internet", "falhou"] as const;

export interface Acesso {
  situacao: (typeof SITUACOES)[number];
  aviso?: (typeof AVISOS)[number];
}

const um = <T extends string>(lista: readonly T[], valor: unknown): valor is T =>
  (lista as readonly unknown[]).includes(valor);
const so = (valor: Objeto, permitidos: string[]) =>
  Object.keys(valor).every((campo) => permitidos.includes(campo));

/** A resposta sobre o acesso não traz mais nada: nem conta, nem token. */
function lerAcesso(resposta: unknown): Acesso | null {
  if (!objeto(resposta) || resposta.contract !== CONTRATO || resposta.ok !== true) return null;
  const { access } = resposta;
  if (!so(resposta, ["contract", "ok", "access", "server_time"]) || !objeto(access)) return null;
  const { status, notice } = access;
  if (!so(access, ["status", "notice"]) || !um(SITUACOES, status)) return null;
  if (notice === undefined) return { situacao: status };
  return um(AVISOS, notice) ? { situacao: status, aviso: notice } : null;
}

export interface TextoVigente {
  documento: string;
  versao: number;
}

/** Por que o serviço, ou o app, não deixou passar. `codigo` vem de uma lista fechada no Swift. */
export interface RecusaDaEntrada {
  codigo: string;
  mensagem: string;
  campo?: string;
  desafio?: { token: string; pergunta: string };
  /** Os textos vigentes que a pessoa ainda precisa ler e marcar. */
  textos?: TextoVigente[];
}

export interface DadosDaEntrada {
  email: string;
  senha: string;
  aceite?: Record<string, number>;
  desafio?: { token: string; resposta: string };
}

export interface DadosDaContaNova extends DadosDaEntrada {
  nome: string;
  aceite: Record<string, number>;
  fuso?: string;
}

const textosVigentes = (valor: unknown): valor is TextoVigente[] =>
  Array.isArray(valor) &&
  valor.every(
    (item) => objeto(item) && typeof item.documento === "string" && Number.isInteger(item.versao),
  );

/** Nulo quando a resposta não é uma recusa no formato do contrato. */
function lerRecusa(resposta: unknown): RecusaDaEntrada | null {
  if (!objeto(resposta) || resposta.contract !== CONTRATO || resposta.ok !== false) return null;
  const { error } = resposta;
  if (!objeto(error) || !so(error, ["code", "message", "campo", "desafio", "textos"])) return null;
  const { code, message, campo, desafio, textos } = error;
  if (typeof code !== "string" || typeof message !== "string") return null;
  if (campo !== undefined && typeof campo !== "string") return null;
  if (textos !== undefined && !textosVigentes(textos)) return null;
  if (
    desafio !== undefined &&
    !(objeto(desafio) && typeof desafio.token === "string" && typeof desafio.pergunta === "string")
  ) {
    return null;
  }
  return {
    codigo: code,
    mensagem: message,
    ...(campo !== undefined && { campo }),
    ...(desafio !== undefined && {
      desafio: { token: desafio.token as string, pergunta: desafio.pergunta as string },
    }),
    ...(textos !== undefined && { textos }),
  };
}

/**
 * A entrada do Mac vista pela página: pergunta onde está e pede para entrar, cancelar ou abrir o
 * aceite. O navegador, o código e os tokens ficam com o app.
 *
 * A senha só passa: vai nesta mensagem, o app a leva ao serviço, e nada aqui a guarda. Quando a
 * entrada dá certo, o app troca de tela sozinho; a página não recarrega nem navega.
 */
export function acessoDoMac(canal: CanalDaPonte) {
  async function pedir(type: string): Promise<Acesso> {
    let resposta: unknown;
    try {
      resposta = await canal.postMessage({ contract: CONTRATO, type });
    } catch {
      throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    }
    const lido = lerAcesso(resposta);
    if (!lido) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    return lido;
  }
  /** A falha não carrega o que foi enviado: o erro do canal é descartado. */
  async function enviar(mensagem: Objeto): Promise<unknown> {
    try {
      return await canal.postMessage({ contract: CONTRATO, ...mensagem });
    } catch {
      throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    }
  }
  async function comSenha(type: "entrarComSenha" | "criarConta", input: DadosDaEntrada) {
    const resposta = await enviar({ type, input });
    const recusa = lerRecusa(resposta);
    if (recusa) return { recusa };
    const acesso = lerAcesso(resposta);
    if (!acesso) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
    return { acesso };
  }
  return {
    /** Se dá para criar conta por aqui e quais textos a pessoa aceita. */
    async opcoesDaEntrada() {
      const resposta = await enviar({ type: "entradaDoApp" });
      const recusa = lerRecusa(resposta);
      if (recusa) return { recusa };
      const dados = objeto(resposta) && resposta.ok === true ? resposta.data : null;
      if (
        !objeto(dados) ||
        !(dados.cadastro === "aberto" || dados.cadastro === "fechado") ||
        !textosVigentes(dados.textos)
      ) {
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      }
      return {
        cadastroAberto: dados.cadastro === "aberto",
        textos: dados.textos,
        // O campo só vem sem envio de e-mail: sem ele, há envio.
        ...(dados.envio === "desligado" && { semEnvio: true }),
      };
    },
    entrarComSenha: (dados: DadosDaEntrada) => comSenha("entrarComSenha", dados),
    criarConta: (dados: DadosDaContaNova) => comSenha("criarConta", dados),
    /** Sem recusa, o pedido foi recebido; a resposta não diz se o e-mail tem conta. */
    async recuperarSenha(input: Pick<DadosDaEntrada, "email" | "desafio">) {
      const resposta = await enviar({ type: "recuperarSenha", input });
      const recusa = lerRecusa(resposta);
      if (recusa) return { recusa };
      if (!objeto(resposta) || resposta.ok !== true) {
        throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      }
      return {};
    },
    async abrirDocumento(document: DocumentoDoApp) {
      const acesso = lerAcesso(await enviar({ type: "abrirDocumento", document }));
      if (!acesso) throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
      return acesso;
    },
    situacao: () => pedir("acesso"),
    entrar: () => pedir("entrar"),
    cancelar: () => pedir("cancelarEntrada"),
    abrirAceite: () => pedir("abrirAceite"),
    abrirDriveGoogle: () => pedir("abrirDriveGoogle"),
    abrirAgendaGoogle: () => pedir("abrirAgendaGoogle"),
    abrirCriacaoDeConta: () => pedir("abrirCriacaoDeConta"),
    abrirConfirmacaoDeEmail: () => pedir("abrirConfirmacaoDeEmail"),
    abrirConexoes: () => pedir("abrirConexoes"),
  };
}

/** O que a tela entrega para conectar um serviço que se conecta por chave. */
export interface PedidoComChaveNoMac {
  servico: string;
  chave: string;
  permissoes: string[];
  reconectar?: string;
  /** O clique escolheu trazer as tarefas de tudo o que a chave alcança. */
  trazer?: true;
}

/**
 * A chave colada no app do Mac. Vai nesta mensagem, o app a leva ao serviço, e nada aqui a guarda:
 * não há fila, cópia local nem nova tentativa, e a falha do canal é descartada (ADR 0145).
 */
export async function conectarPorChaveNoMac(
  canal: CanalDaPonte,
  input: PedidoComChaveNoMac,
): Promise<{ conexao: string }> {
  let resposta: unknown;
  try {
    resposta = await canal.postMessage({ contract: CONTRATO, type: "conectarPorChave", input });
  } catch {
    throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
  }
  const recusa = lerRecusa(resposta);
  if (recusa) throw new FalhaDeDados(recusa.codigo, recusa.mensagem);
  const dados = objeto(resposta) && resposta.ok === true ? resposta.data : null;
  if (!objeto(dados) || typeof dados.conexao !== "string") {
    throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
  }
  return { conexao: dados.conexao };
}

const TIPOS_DRIVE = new Set([
  "escolherArquivos",
  "escolherImagem",
  "lerImagem",
  "recortarImagem",
  "descartarImagem",
  "iniciarEnvio",
  "estadoDaTransferencia",
  "cancelarTransferencia",
  "abrirArquivo",
]);

/** O projeto como a tela o via: o app troca a capa por comando, e conflito recusa. */
export interface CapaDoProjetoNoMac {
  id: string;
  version: number;
  cover_id: string | null;
  pending_cover_id: string | null;
}

/** O livro como a tela o via: o app troca a foto por comando, e conflito recusa. */
export interface CapaDoLivroNoMac {
  id: string;
  version: number;
  photo_id: string | null;
  pending_photo_id: string | null;
}

/** Cada dono de capa no pedido de recorte: onde vai e como se chamam os dois campos dele. */
const DONOS_DE_CAPA = {
  capa_projeto: ["project", "cover_id", "pending_cover_id"],
  capa_livro: ["book", "photo_id", "pending_photo_id"],
} as const;

function donoDaCapa(valor: unknown, capa: string, pendente: string): boolean {
  return (
    objeto(valor) &&
    campos(valor, ["id", "version", capa, pendente]) &&
    texto(valor.id, ID) &&
    Number.isSafeInteger(valor.version) &&
    Number(valor.version) >= 1 &&
    (valor[capa] === null || texto(valor[capa], ID)) &&
    (valor[pendente] === null || texto(valor[pendente], ID))
  );
}

function pedidoDoDrive(pedido: Objeto): boolean {
  const campo = (...extras: string[]) => so(pedido, ["contract", "type", ...extras]);
  switch (pedido.type) {
    case "escolherImagem":
      return campos(pedido, ["contract", "type"]);
    case "lerImagem":
      return campos(pedido, ["contract", "type", "object_id"]) && texto(pedido.object_id, ID);
    case "descartarImagem":
      return campos(pedido, ["contract", "type", "selection_id"]) && texto(pedido.selection_id, ID);
    case "recortarImagem": {
      const { x, y, width, height } = pedido;
      const dono =
        pedido.purpose === "capa_projeto" || pedido.purpose === "capa_livro"
          ? DONOS_DE_CAPA[pedido.purpose]
          : undefined;
      return (
        campos(pedido, [
          "contract",
          "type",
          "selection_id",
          "x",
          "y",
          "width",
          "height",
          "purpose",
          ...(dono ? [dono[0]] : []),
        ]) &&
        texto(pedido.selection_id, ID) &&
        (dono
          ? donoDaCapa(pedido[dono[0]], dono[1], dono[2])
          : pedido.purpose === "foto_perfil" || pedido.purpose === "capa_painel") &&
        typeof x === "number" &&
        typeof y === "number" &&
        typeof width === "number" &&
        typeof height === "number" &&
        x >= 0 &&
        y >= 0 &&
        width > 0 &&
        height > 0 &&
        x + width <= 1 &&
        y + height <= 1
      );
    }
    case "escolherArquivos":
      return campo("multiple") && typeof pedido.multiple === "boolean";
    case "iniciarEnvio": {
      const nome = pedido.name;
      if (
        nome !== undefined &&
        (typeof nome !== "string" ||
          !nome.length ||
          new TextEncoder().encode(nome).length > 255 ||
          /[/\\:\p{Cc}\p{Cf}]/u.test(nome))
      )
        return false;
      if (campo("transfer_id", "name")) return texto(pedido.transfer_id, ID);
      return (
        campo("selection_id", "parent_id", "object_id", "name") &&
        texto(pedido.selection_id, ID) &&
        (pedido.parent_id === null || texto(pedido.parent_id, ID)) &&
        (pedido.object_id === undefined || texto(pedido.object_id, ID))
      );
    }
    case "estadoDaTransferencia":
    case "cancelarTransferencia":
      return campo("transfer_id") && texto(pedido.transfer_id, ID);
    case "abrirArquivo":
      return campo("object_id") && texto(pedido.object_id, ID);
    default:
      return false;
  }
}

const TIPOS_ARQUIVO = ["application/pdf", "image/jpeg", "image/png"] as const;
const ETAPAS_DRIVE = [
  "aguardando",
  "copiando",
  "enviando",
  "finalizando",
  "concluida",
  "falhou",
  "cancelada",
] as const;

export type ArquivoEscolhidoNoMac = {
  id: string;
  name: string;
  type: (typeof TIPOS_ARQUIVO)[number];
  size: number;
};
export type EstadoDoEnvioNoMac = {
  stage: (typeof ETAPAS_DRIVE)[number];
  bytes: number;
  total: number;
  object_id?: string;
  error?: { code: string; message: string };
};

function erroDoDrive(valor: unknown): valor is { code: string; message: string } {
  return (
    objeto(valor) &&
    campos(valor, ["code", "message"]) &&
    texto(valor.code, /^[a-z_]{1,40}$/) &&
    typeof valor.message === "string" &&
    valor.message.length <= 240
  );
}

function checkedPreview(imagem: unknown, falha: () => never) {
  if (imagem === null) return null;
  if (
    !objeto(imagem) ||
    !campos(imagem, ["id", "width", "height", "thumbnail"]) ||
    !texto(imagem.id, ID) ||
    !Number.isSafeInteger(imagem.width) ||
    !Number.isSafeInteger(imagem.height) ||
    Number(imagem.width) < 1 ||
    Number(imagem.width) > 4096 ||
    Number(imagem.height) < 1 ||
    Number(imagem.height) > 4096 ||
    typeof imagem.thumbnail !== "string" ||
    imagem.thumbnail.length > 170_691 ||
    !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(imagem.thumbnail)
  )
    return falha();
  return imagem as { id: string; width: number; height: number; thumbnail: string };
}

export function driveDoMac(canal: CanalDaPonte) {
  function falha(): never {
    throw new FalhaDeDados("sem_resposta", SEM_RESPOSTA);
  }

  async function pedir(pedido: Objeto): Promise<unknown> {
    const pronto = preparar({ contract: CONTRATO, ...pedido });
    if ("recusa" in pronto) throw new FalhaDeDados("invalido", NAO_LEVA);
    const resposta = await canal.postMessage(pronto.mensagem).catch(falha);
    if (!objeto(resposta) || resposta.contract !== CONTRATO) return falha();
    if (resposta.ok === false && erroDoDrive(resposta.error))
      throw new FalhaDeDados(resposta.error.code, resposta.error.message);
    if (resposta.ok !== true || !campos(resposta, ["contract", "ok", "data"])) return falha();
    return resposta.data;
  }

  return {
    async lerImagem(id: string): Promise<string> {
      const dado = await pedir({ type: "lerImagem", object_id: id });
      if (
        typeof dado !== "string" ||
        dado.length > 170_691 ||
        !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(dado)
      )
        return falha();
      return dado;
    },
    async escolherImagem(): Promise<{
      id: string;
      width: number;
      height: number;
      thumbnail: string;
    } | null> {
      const imagem = await pedir({ type: "escolherImagem" });
      return checkedPreview(imagem, falha);
    },
    async descartarImagem(id: string): Promise<void> {
      if ((await pedir({ type: "descartarImagem", selection_id: id })) !== null) falha();
    },
    async recortarImagem(
      id: string,
      recorte: { x: number; y: number; width: number; height: number },
      purpose: "foto_perfil" | "capa_painel" | "capa_projeto" | "capa_livro",
      dono?: CapaDoProjetoNoMac | CapaDoLivroNoMac,
    ): Promise<string> {
      const dado = await pedir({
        type: "recortarImagem",
        selection_id: id,
        ...recorte,
        purpose,
        ...(dono && { [purpose === "capa_livro" ? "book" : "project"]: dono }),
      });
      if (!texto(dado, ID)) return falha();
      return dado as string;
    },
    async escolher(varios: boolean): Promise<ArquivoEscolhidoNoMac[]> {
      const arquivos = await pedir({ type: "escolherArquivos", multiple: varios });
      if (!Array.isArray(arquivos) || arquivos.length > (varios ? 20 : 1)) return falha();
      return arquivos.map((arquivo) => {
        if (
          !objeto(arquivo) ||
          !campos(arquivo, ["id", "name", "type", "size"]) ||
          !texto(arquivo.id, ID) ||
          typeof arquivo.name !== "string" ||
          arquivo.name.length > 255 ||
          !um(TIPOS_ARQUIVO, arquivo.type) ||
          !Number.isSafeInteger(arquivo.size) ||
          Number(arquivo.size) <= 0 ||
          Number(arquivo.size) > 50_000_000
        )
          return falha();
        return arquivo as ArquivoEscolhidoNoMac;
      });
    },
    async iniciar(
      campos:
        | { selection_id: string; parent_id: string | null; object_id?: string; name?: string }
        | { transfer_id: string; name?: string },
    ): Promise<string> {
      const dado = await pedir({ type: "iniciarEnvio", ...campos });
      if (typeof dado !== "string" || !texto(dado, ID)) return falha();
      return dado;
    },
    async estado(id: string): Promise<EstadoDoEnvioNoMac> {
      const dado = await pedir({ type: "estadoDaTransferencia", transfer_id: id });
      if (
        !objeto(dado) ||
        !so(dado, ["stage", "bytes", "total", "object_id", "error"]) ||
        !um(ETAPAS_DRIVE, dado.stage) ||
        !Number.isSafeInteger(dado.bytes) ||
        !Number.isSafeInteger(dado.total) ||
        Number(dado.bytes) < 0 ||
        Number(dado.bytes) > Number(dado.total) ||
        (dado.object_id !== undefined && !texto(dado.object_id, ID)) ||
        (dado.error !== undefined && !erroDoDrive(dado.error))
      )
        return falha();
      return dado as EstadoDoEnvioNoMac;
    },
    async cancelar(id: string): Promise<void> {
      if ((await pedir({ type: "cancelarTransferencia", transfer_id: id })) !== null) falha();
    },
    async abrir(id: string): Promise<void> {
      if ((await pedir({ type: "abrirArquivo", object_id: id })) !== null) falha();
    },
  };
}

/** Arquivos do app local. O app conectado não oferece este conjunto de pedidos. */
export type PastaDeNotas = {
  estado: "disponivel" | "ausente" | "sem_pasta";
  nome: string | null;
  interna: boolean;
};

export type ArquivoDeNota = { caminho: string; soma: string; bytes: number; modificado: number };
const somaDaNota = (valor: unknown): valor is string => texto(valor, /^[a-f0-9]{64}$/);
const bytesDaNota = (valor: unknown): valor is number =>
  typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0;

const nomeIncompativel = /[\\:\p{Cc}\p{Cs}\u2028\u2029]/u;

function caminhoRelativo(valor: unknown, excluidas = false): valor is string {
  if (typeof valor !== "string") return false;
  const encoder = new TextEncoder();
  return (
    encoder.encode(valor).length <= 1023 &&
    valor
      .split("/")
      .every(
        (parte, i) =>
          parte.length > 0 &&
          encoder.encode(parte).length <= 255 &&
          !nomeIncompativel.test(parte) &&
          (!parte.startsWith(".") || (excluidas && i === 0 && parte === ".excluidas")),
      )
  );
}

function caminhoDeNota(valor: unknown): valor is string {
  return caminhoRelativo(valor, true) && valor.toLowerCase().endsWith(".md");
}

function nomeDePasta(valor: unknown): valor is string {
  return caminhoRelativo(valor) && !valor.includes("/");
}

function pastaDeNotas(valor: unknown): valor is PastaDeNotas {
  return (
    objeto(valor) &&
    campos(valor, ["estado", "nome", "interna"]) &&
    (valor.estado === "disponivel" || valor.estado === "ausente" || valor.estado === "sem_pasta") &&
    (valor.nome === null || (typeof valor.nome === "string" && !valor.nome.includes("/"))) &&
    typeof valor.interna === "boolean"
  );
}

const falhasDeNotas = new Set([
  "invalido",
  "pasta_ausente",
  "arquivo_mudou",
  "nao_encontrado",
  "somente_leitura",
  "sem_resposta",
]);

export function notasDoMac(canal: CanalDaPonte = canalDoApp()) {
  function falha(): never {
    throw new FalhaDeDados("sem_resposta", "O Mac não confirmou a operação nas notas.");
  }
  function invalido(): never {
    throw new FalhaDeDados("invalido", "Confira o caminho e a versão da nota.");
  }
  async function pedir(action: string, fields: Objeto = {}) {
    const pedido = { contract: CONTRATO, type: "notas", action, ...fields };
    const resposta = await canal.postMessage(pedido).catch(falha);
    if (!objeto(resposta) || resposta.contract !== CONTRATO) return falha();
    if (
      resposta.ok === false &&
      erroDoDrive(resposta.error) &&
      falhasDeNotas.has(resposta.error.code)
    ) {
      throw new FalhaDeDados(resposta.error.code, resposta.error.message);
    }
    if (resposta.ok !== true || !campos(resposta, ["contract", "ok", "data"])) return falha();
    return resposta.data;
  }
  async function confirmar(action: string, fields?: Objeto) {
    if ((await pedir(action, fields)) !== null) falha();
  }

  async function paginas(action: "listar" | "pastas", ler: (pagina: Objeto) => number) {
    const vistos = new Set<string>();
    let cursor: string | null = null;
    do {
      const pagina: unknown = await pedir(action, { cursor });
      if (!objeto(pagina)) return falha();
      const total = ler(pagina);
      if (total > 100) return falha();
      if (pagina.proxima === null) break;
      if (
        typeof pagina.proxima !== "string" ||
        !ID.test(pagina.proxima) ||
        vistos.has(pagina.proxima) ||
        total === 0
      )
        return falha();
      vistos.add(pagina.proxima);
      cursor = pagina.proxima;
    } while (cursor !== null);
  }

  function arquivo(item: unknown): ArquivoDeNota | null {
    if (!objeto(item)) return falha();
    const { caminho, soma, bytes } = item;
    // Só o formato anterior de três campos não conhecia o horário.
    const antigo = campos(item, ["caminho", "soma", "bytes"]);
    const modificado = antigo ? 0 : item.modificado;
    if (
      (!antigo && !campos(item, ["caminho", "soma", "bytes", "modificado"])) ||
      typeof caminho !== "string" ||
      !somaDaNota(soma) ||
      !bytesDaNota(bytes) ||
      typeof modificado !== "number" ||
      !Number.isSafeInteger(modificado)
    )
      return falha();
    if (nomeIncompativel.test(caminho)) return null;
    if (!caminhoDeNota(caminho)) return falha();
    return { caminho, soma, bytes, modificado };
  }

  function caminhos(itens: unknown, excluidas = false): string[] {
    if (!Array.isArray(itens) || itens.length > 100) return falha();
    return itens.map((item) => (caminhoRelativo(item, excluidas) ? item : falha()));
  }

  async function pastas(): Promise<string[]> {
    const lista: string[] = [];
    await paginas("pastas", (pagina) => {
      if (!campos(pagina, ["pastas", "proxima"])) return falha();
      const nomes = caminhos(pagina.pastas);
      lista.push(...nomes);
      return nomes.length;
    });
    return lista;
  }

  async function inventario(incluirPastas: boolean) {
    const arquivos: ArquivoDeNota[] = [];
    const cadernos: string[] = [];
    const inacessiveis: string[] = [];
    let completo: boolean | undefined;
    await paginas("listar", (pagina) => {
      const atual = campos(pagina, ["arquivos", "pastas", "inacessiveis", "proxima"]);
      if (!atual && !campos(pagina, ["arquivos", "proxima"])) return falha();
      if (completo !== undefined && atual !== completo) return falha();
      completo = atual;
      const itens = pagina.arquivos;
      if (!Array.isArray(itens) || itens.length > 100) return falha();
      for (const item of itens) {
        const nota = arquivo(item);
        if (nota) arquivos.push(nota);
      }
      if (!atual) return itens.length;
      const nomes = caminhos(pagina.pastas);
      const bloqueados = caminhos(pagina.inacessiveis, true);
      cadernos.push(...nomes);
      inacessiveis.push(...bloqueados);
      return itens.length + nomes.length + bloqueados.length;
    });
    // A ponte anterior entregava os cadernos em um segundo pedido.
    if (incluirPastas && !completo) cadernos.push(...(await pastas()));
    return { arquivos, pastas: cadernos, inacessiveis };
  }

  return {
    async situacao(): Promise<PastaDeNotas> {
      const valor = await pedir("situacao");
      return pastaDeNotas(valor) ? valor : falha();
    },
    async escolher(): Promise<PastaDeNotas | null> {
      const valor = await pedir("escolher");
      return valor === null || pastaDeNotas(valor) ? valor : falha();
    },
    mostrar: () => confirmar("mostrar"),
    inventario: () => inventario(true),
    async listar(): Promise<ArquivoDeNota[]> {
      return (await inventario(false)).arquivos;
    },
    pastas,
    async criarPasta(nome: string) {
      if (!nomeDePasta(nome)) return invalido();
      await confirmar("criarPasta", { nome });
    },
    async renomearPasta(nome: string, novo: string) {
      if (!caminhoRelativo(nome) || !nomeDePasta(novo)) return invalido();
      await confirmar("renomearPasta", { nome, novo });
    },
    async removerPasta(nome: string) {
      if (!caminhoRelativo(nome)) return invalido();
      await confirmar("removerPasta", { nome });
    },
    async abrirFora(caminho: string) {
      if (!caminhoDeNota(caminho)) return invalido();
      await confirmar("abrirFora", { caminho });
    },
    async ler(caminho: string): Promise<{ texto: string; soma: string; bytes: number }> {
      if (!caminhoDeNota(caminho)) return invalido();
      const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      let soma: string | null = null;
      let bytes = 0;
      let inicio = 0;
      let conteudo = "";
      do {
        const parte: unknown = await pedir("ler", { caminho, inicio, soma });
        if (
          !objeto(parte) ||
          !campos(parte, ["conteudo", "soma", "bytes"]) ||
          !somaDaNota(parte.soma) ||
          !bytesDaNota(parte.bytes) ||
          typeof parte.conteudo !== "string" ||
          parte.conteudo.length > 524288
        )
          return falha();
        if (soma !== null && (parte.soma !== soma || parte.bytes !== bytes)) {
          throw new FalhaDeDados("arquivo_mudou", "A nota mudou. Leia de novo.");
        }
        soma = parte.soma;
        bytes = parte.bytes;
        let bloco: Uint8Array;
        try {
          bloco = Uint8Array.from(atob(parte.conteudo), (char) => char.charCodeAt(0));
        } catch {
          return falha();
        }
        inicio += bloco.length;
        if (inicio > bytes || (!bloco.length && inicio < bytes)) return falha();
        try {
          conteudo += decoder.decode(bloco, { stream: inicio < bytes });
        } catch {
          throw new FalhaDeDados("invalido", "O texto da nota não está em UTF-8.");
        }
      } while (inicio < bytes);
      if (soma === null) return falha();
      return { texto: conteudo, soma, bytes };
    },
    async gravar(caminho: string, texto: string, soma: string | null) {
      if (
        !caminhoDeNota(caminho) ||
        typeof texto !== "string" ||
        (soma !== null && !somaDaNota(soma))
      )
        return invalido();
      const bytes = new TextEncoder().encode(texto);
      if (bytes.length > 524288)
        throw new FalhaDeDados("somente_leitura", "A nota passa de 512 KiB.");
      let binario = "";
      for (let i = 0; i < bytes.length; i += 8192)
        binario += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const valor = await pedir("gravar", { caminho, conteudo: btoa(binario), soma });
      if (!objeto(valor) || !campos(valor, ["soma"]) || !somaDaNota(valor.soma)) return falha();
      return { soma: valor.soma };
    },
    async mover(caminho: string, destino: string, soma: string) {
      if (!caminhoDeNota(caminho) || !caminhoDeNota(destino) || !somaDaNota(soma))
        return invalido();
      await confirmar("mover", { caminho, destino, soma });
    },
    async apagar(caminho: string, soma: string) {
      if (!caminhoDeNota(caminho) || !caminho.startsWith(".excluidas/") || !somaDaNota(soma))
        return invalido();
      await confirmar("apagar", { caminho, soma });
    },
    observar(avisar: () => void) {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const evento = "casca:notasAlteradas";
      const janela = globalThis as typeof globalThis & {
        addEventListener(nome: string, ouvinte: () => void): void;
        removeEventListener(nome: string, ouvinte: () => void): void;
      };
      let ativo = true;
      const escutar = () => {
        if (ativo) avisar();
      };
      janela.addEventListener(evento, escutar);
      void confirmar("observar", { id }).catch(escutar);
      return () => {
        if (!ativo) return;
        ativo = false;
        janela.removeEventListener(evento, escutar);
        void confirmar("parar", { id }).catch(() => {});
      };
    },
  };
}

export type DestinoDaFoto =
  | { purpose: "foto_perfil" | "capa_painel"; owner_id: null }
  | { purpose: "capa_projeto" | "capa_livro"; owner_id: string };

export type FotoLocal = { id: string; src: string };
type LocalCrop = { x: number; y: number; width: number; height: number };
type PendingPhoto = { id: string; transferencia: string };

/** Só referências. O recorte e a leitura de bytes ficam no Mac. */
export async function fotosDosLivros(canal: CanalDaPonte = canalDoApp()) {
  const reply = await canal.postMessage({ contract: CONTRATO, type: "fotos", action: "livros" });
  if (
    !objeto(reply) ||
    reply.contract !== CONTRATO ||
    reply.ok !== true ||
    !objeto(reply.data) ||
    !Object.entries(reply.data).every(([id, photo]) => texto(id, ID) && texto(photo, ID))
  )
    throw new FalhaDeDados("sem_resposta", "Não foi possível conferir as fotos dos livros.");
  return reply.data as Record<string, string>;
}

/** A seleção e o recorte ficam na memória nativa até a aplicação explícita. */
export function fotosDoMac(destino: DestinoDaFoto, canal: CanalDaPonte = canalDoApp()) {
  function invalid(): never {
    throw new FalhaDeDados("invalido", "Confira o destino e o recorte da foto.");
  }
  function failed(): never {
    throw new FalhaDeDados("sem_resposta", "O Mac não confirmou a operação. Confira a foto atual.");
  }
  if (!objeto(destino) || !campos(destino, ["purpose", "owner_id"])) invalid();
  const { purpose, owner_id } = destino;
  if (
    !(
      ((purpose === "foto_perfil" || purpose === "capa_painel") && owner_id === null) ||
      ((purpose === "capa_projeto" || purpose === "capa_livro") && texto(owner_id, ID))
    )
  )
    invalid();
  const isID = (value: unknown): value is string => texto(value, ID);
  const photo = (id: string): FotoLocal => ({ id, src: `/api/v1/fotos/${id}` });
  async function ask(action: string, extra: Objeto = {}): Promise<unknown> {
    const reply = await canal
      .postMessage({
        contract: CONTRATO,
        type: "fotos",
        action,
        purpose,
        owner_id,
        ...extra,
      })
      .catch(failed);
    if (!objeto(reply) || reply.contract !== CONTRATO) return failed();
    if (
      reply.ok === false &&
      campos(reply, ["contract", "ok", "error"]) &&
      erroDoDrive(reply.error) &&
      [
        "invalido",
        "foto_invalida",
        "foto_pequena",
        "foto_mudou",
        "escolha_expirada",
        "sem_resposta",
      ].includes(reply.error.code)
    ) {
      throw new FalhaDeDados(reply.error.code, reply.error.message);
    }
    if (reply.ok !== true || !campos(reply, ["contract", "ok", "data"])) return failed();
    return reply.data;
  }
  async function descartar(selection_id: string) {
    if (!isID(selection_id)) invalid();
    if ((await ask("descartar", { selection_id })) !== null) failed();
  }
  return {
    async ler(): Promise<FotoLocal | null> {
      const id = await ask("ler");
      return id === null ? null : isID(id) ? photo(id) : failed();
    },
    async aplicar(result: PendingPhoto, previous_id: string | null): Promise<FotoLocal> {
      if (
        !isID(result.id) ||
        !isID(result.transferencia) ||
        (previous_id !== null && !isID(previous_id))
      )
        invalid();
      const id = await ask("aplicar", {
        selection_id: result.transferencia,
        photo_id: result.id,
        previous_id,
      });
      return id === result.id ? photo(id) : failed();
    },
    async remover(previous_id: string) {
      if (!isID(previous_id)) invalid();
      if ((await ask("remover", { previous_id })) !== null) failed();
    },
    // Compatível com PortaDeRecorteNativo. A "transferencia" é a seleção local.
    recorte: {
      semInternet: false,
      async escolher() {
        return checkedPreview(await ask("escolher"), failed);
      },
      descartar,
      async enviar(
        selection_id: string,
        box: LocalCrop,
        signal: AbortSignal,
        report: (text: string) => void,
      ): Promise<PendingPhoto> {
        if (!isID(selection_id) || !objeto(box) || !campos(box, ["x", "y", "width", "height"]))
          invalid();
        const { x, y, width, height } = box;
        if (
          ![x, y, width, height].every(Number.isFinite) ||
          x < 0 ||
          y < 0 ||
          width <= 0 ||
          height <= 0 ||
          x + width > 1 ||
          y + height > 1
        )
          invalid();
        const cancel = () => {
          void descartar(selection_id).catch(() => {});
        };
        if (signal.aborted) {
          cancel();
          throw new DOMException("Cancelado", "AbortError");
        }
        signal.addEventListener("abort", cancel, { once: true });
        try {
          report("Recortando imagem…");
          signal.throwIfAborted();
          const id = await ask("recortar", { selection_id, x, y, width, height }).catch((error) => {
            signal.throwIfAborted();
            throw error;
          });
          signal.throwIfAborted();
          if (!isID(id)) return failed();
          return { id, transferencia: selection_id };
        } finally {
          signal.removeEventListener("abort", cancel);
        }
      },
    },
  };
}

/** Cópias cifradas do app local. Só o seletor do Mac recebe o caminho completo. */
export type CopiaDeSeguranca = {
  id: string;
  data: number;
  bytes: number;
  notas: boolean;
};

export type PreviaDaRestauracao = {
  id: string;
  data: number;
  versao: number;
  registros: number;
  tarefas: number;
  fotos: number;
  notas: number;
  arquivos: number;
  pastas: number;
  temPastaDeNotas: boolean;
};

export type ResultadoDaRestauracao = {
  anterior: string | null;
  pastaNotas: string | null;
  reabrir: true;
};

export type EstadoDaCopiaLocal = {
  anterior?: string;
  pasta: string | null;
  ultima: CopiaDeSeguranca | null;
  chaveConfirmada: boolean;
  emAndamento: boolean;
  erro: string | null;
};

const falhasDaCopiaLocal = new Set([
  "versao_mais_nova",
  "copia_incompleta",
  "confirmacao_invalida",
  "reabrir_app",
  "sem_pasta",
  "disco_ausente",
  "sem_espaco",
  "sem_permissao",
  "notas_indisponiveis",
  "origem_mudou",
  "banco_ilegivel",
  "pasta_invalida",
  "copia_invalida",
  "chave_invalida",
  "em_andamento",
  "sem_resposta",
]);

function copiaConferida(item: unknown): item is CopiaDeSeguranca {
  return (
    objeto(item) &&
    campos(item, ["id", "data", "bytes", "notas"]) &&
    texto(item.id, ID) &&
    Number.isSafeInteger(item.data) &&
    typeof item.bytes === "number" &&
    Number.isSafeInteger(item.bytes) &&
    item.bytes > 0 &&
    typeof item.notas === "boolean"
  );
}

function previaValida(item: unknown): item is PreviaDaRestauracao {
  const totais = ["registros", "tarefas", "fotos", "notas", "arquivos", "pastas"];
  return (
    objeto(item) &&
    campos(item, ["id", "data", "versao", "temPastaDeNotas", ...totais]) &&
    texto(item.id, ID) &&
    Number.isSafeInteger(item.data) &&
    (item.versao === 1 || item.versao === 2) &&
    typeof item.temPastaDeNotas === "boolean" &&
    totais.every((campo) => {
      const valor = item[campo];
      return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0;
    })
  );
}

function estadoDaCopiaLocal(item: unknown): item is EstadoDaCopiaLocal {
  const nomes = ["pasta", "ultima", "chaveConfirmada", "emAndamento", "erro"];
  return (
    objeto(item) &&
    (campos(item, nomes) || (campos(item, [...nomes, "anterior"]) && nomeDePasta(item.anterior))) &&
    (item.pasta === null || (typeof item.pasta === "string" && !item.pasta.includes("/"))) &&
    (item.ultima === null || copiaConferida(item.ultima)) &&
    typeof item.chaveConfirmada === "boolean" &&
    typeof item.emAndamento === "boolean" &&
    (item.erro === null || (typeof item.erro === "string" && falhasDaCopiaLocal.has(item.erro)))
  );
}

export function copiaDoMac(canal: CanalDaPonte = canalDoApp()) {
  function falha(): never {
    throw new FalhaDeDados("sem_resposta", "O Mac não confirmou a operação de cópia.");
  }

  async function pedir(action: string, camposExtras: Objeto = {}) {
    const pedido = { contract: CONTRATO, type: "copiaLocal", action, ...camposExtras };
    const resposta = await canal.postMessage(pedido).catch(falha);
    if (!objeto(resposta) || resposta.contract !== CONTRATO) return falha();
    if (
      resposta.ok === false &&
      erroDoDrive(resposta.error) &&
      falhasDaCopiaLocal.has(resposta.error.code)
    ) {
      throw new FalhaDeDados(resposta.error.code, resposta.error.message);
    }
    if (resposta.ok !== true || !campos(resposta, ["contract", "ok", "data"])) return falha();
    return resposta.data;
  }

  return {
    async estado(): Promise<EstadoDaCopiaLocal> {
      const valor = await pedir("estado");
      return estadoDaCopiaLocal(valor) ? valor : falha();
    },
    async escolherPasta(): Promise<EstadoDaCopiaLocal | null> {
      const valor = await pedir("escolherPasta");
      return valor === null || estadoDaCopiaLocal(valor) ? valor : falha();
    },
    async copiarAgora(): Promise<CopiaDeSeguranca> {
      const valor = await pedir("copiarAgora");
      return copiaConferida(valor) ? valor : falha();
    },
    async listar(): Promise<CopiaDeSeguranca[]> {
      const valor = await pedir("listar");
      return Array.isArray(valor) && valor.every(copiaConferida) ? valor : falha();
    },
    async mostrarChave(): Promise<string> {
      const valor = await pedir("mostrarChave");
      if (typeof valor !== "string" || !/^(?:[A-Z2-7]{4}-){13}[A-Z2-7]{4}$/.test(valor))
        return falha();
      return valor;
    },
    async conferir(chave: string): Promise<PreviaDaRestauracao | null> {
      if (!texto(chave, /^[A-Za-z2-7 \t\n\r-]{1,128}$/))
        throw new FalhaDeDados("chave_invalida", "Confira a chave de recuperação.");
      const valor = await pedir("conferir", { chave });
      return valor === null || previaValida(valor) ? valor : falha();
    },
    async restaurar(id: string, confirmado: true): Promise<ResultadoDaRestauracao | null> {
      if (!texto(id, ID) || confirmado !== true)
        throw new FalhaDeDados("confirmacao_invalida", "Confira a cópia novamente.");
      const valor = await pedir("restaurar", { id, confirmado });
      if (valor === null) return null;
      if (
        !objeto(valor) ||
        !campos(valor, ["anterior", "pastaNotas", "reabrir"]) ||
        valor.reabrir !== true ||
        (valor.anterior !== null && !nomeDePasta(valor.anterior)) ||
        (valor.pastaNotas !== null && !nomeDePasta(valor.pastaNotas))
      )
        return falha();
      return { anterior: valor.anterior, pastaNotas: valor.pastaNotas, reabrir: true };
    },
    async confirmarChave(chave: string): Promise<void> {
      if (!texto(chave, /^[A-Za-z2-7 \t\n\r-]{1,128}$/))
        throw new FalhaDeDados("chave_invalida", "Confira a chave de recuperação.");
      if ((await pedir("confirmarChave", { chave })) !== null) falha();
    },
  };
}

type ShortcutKey = "c" | "space" | "n" | "off";
export type ShortcutState = { selected: ShortcutKey; unavailable: ShortcutKey | "" };

function shortcutKey(value: unknown): value is ShortcutKey {
  return value === "c" || value === "space" || value === "n" || value === "off";
}

/** Preferência deste aparelho. A porta só existe na janela local do Mac. */
export async function captureShortcut(value = "state"): Promise<ShortcutState | undefined> {
  const { webkit } = globalThis as {
    webkit?: { messageHandlers?: { captureShortcut?: CanalDaPonte } };
  };
  const handler = webkit?.messageHandlers?.captureShortcut;
  if (!handler) return;
  if (value !== "state" && !shortcutKey(value)) throw new Error("Atalho inválido.");
  const result = await handler.postMessage(value);
  if (
    !objeto(result) ||
    !shortcutKey(result.selected) ||
    !(result.unavailable === "" || shortcutKey(result.unavailable))
  )
    throw new Error("Atalho indisponível.");
  return { selected: result.selected, unavailable: result.unavailable };
}

export async function escolherExtratoDoMac(
  canal: CanalDaPonte = canalDoApp(),
): Promise<{ name: string; content: string } | null> {
  function fail(): never {
    throw new FalhaDeDados("sem_resposta", "O Mac não confirmou a leitura do extrato.");
  }
  const reply = await canal
    .postMessage({ contract: CONTRATO, type: "escolherExtrato" })
    .catch(fail);
  if (!objeto(reply) || reply.contract !== CONTRATO) return fail();
  if (
    reply.ok === false &&
    erroDoDrive(reply.error) &&
    ["arquivo_invalido", "arquivo_grande", "sem_permissao"].includes(reply.error.code)
  )
    throw new FalhaDeDados(reply.error.code, "Não foi possível ler o extrato.");
  if (reply.ok !== true) return fail();
  if (reply.data === null) return null;
  const file = reply.data;
  if (
    !objeto(file) ||
    !campos(file, ["name", "content"]) ||
    typeof file.name !== "string" ||
    !/^[^/\\\r\n]+\.(csv|ofx)$/i.test(file.name) ||
    typeof file.content !== "string" ||
    !file.content ||
    file.content.length > 2_666_668
  )
    return fail();
  try {
    const decoded = atob(file.content);
    if (decoded.length > 2_000_000 || btoa(decoded) !== file.content) return fail();
    return { name: file.name, content: file.content };
  } catch {
    return fail();
  }
}

interface CatalogBook {
  cover_id: number;
  title: string;
  author: string | null;
  year: number | null;
}

function catalogBook(value: unknown): value is CatalogBook {
  return (
    objeto(value) &&
    campos(value, ["cover_id", "title", "author", "year"]) &&
    typeof value.cover_id === "number" &&
    Number.isInteger(value.cover_id) &&
    value.cover_id > 0 &&
    value.cover_id <= 2_147_483_647 &&
    typeof value.title === "string" &&
    (value.author === null || typeof value.author === "string") &&
    (value.year === null || Number.isSafeInteger(value.year))
  );
}

export function capasDoMac(canal: CanalDaPonte = canalDoApp()) {
  function fail(): never {
    throw new FalhaDeDados("indisponivel", "Não foi possível obter a capa.");
  }
  async function ask(fields: Objeto) {
    const message = { contract: CONTRATO, type: "capasLocais", ...fields };
    const reply = await canal.postMessage(message).catch(fail);
    if (
      !objeto(reply) ||
      !campos(reply, ["contract", "ok", "data"]) ||
      reply.contract !== CONTRATO ||
      reply.ok !== true
    )
      return fail();
    return reply.data;
  }

  return {
    async procurar({
      title,
      author,
      isbn,
    }: {
      title?: string | undefined;
      author?: string | undefined;
      isbn?: string | undefined;
    }): Promise<CatalogBook[]> {
      const input: Objeto = {};
      if (title !== undefined) input.title = title;
      if (author !== undefined) input.author = author;
      if (isbn !== undefined) input.isbn = isbn;
      const books = await ask({ action: "procurar", input });
      if (!Array.isArray(books) || books.length > 3 || !books.every(catalogBook)) return fail();
      return books;
    },
    async guardar(cover_id: number): Promise<void> {
      if ((await ask({ action: "guardar", cover_id })) !== true) fail();
    },
  };
}

export type NoticeState = "on" | "off" | "denied" | "partial" | "error" | "ready";

/** Apenas os comandos explícitos podem alterar a escolha do aparelho. */
export async function localNotifications(
  message: "ready" | "enable" | "disable" | readonly unknown[],
): Promise<NoticeState | undefined> {
  const { webkit } = globalThis as {
    webkit?: { messageHandlers?: { localNotifications?: CanalDaPonte } };
  };
  const channel = webkit?.messageHandlers?.localNotifications;
  if (!channel) return;
  const state = await channel.postMessage(
    typeof message === "string" ? message : JSON.stringify(message),
  );
  switch (state) {
    case "on":
    case "off":
    case "denied":
    case "partial":
    case "ready":
      return state;
    default:
      return "error";
  }
}
