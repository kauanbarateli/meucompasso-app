/** Contas conectadas: autorização, renovação, desconexão e o que entra em cada registro. */
import type { Id } from "@app/base/identificadores";
import type { CalendarioDoGoogle } from "@app/conectores/google/calendarios";
import {
  type Contexto,
  definirServidor,
  type Ler,
  type ModuloDeclarado,
  SEM_PENDENCIAS,
} from "@app/servidor/modulo";
import {
  concluir,
  type Fim,
  iniciar,
  limparPedidos,
  type Pedido,
  type Retorno,
} from "./lib/autorizacao.ts";
import {
  ajustarSincronizacaoDoCalendario,
  comandoDeEscolhaDeCalendarioDoGoogle,
  consultaDeCalendariosDoGoogle,
  publicarCalendariosDoGoogle,
} from "./lib/calendarios-google.ts";
import { conectarPorChave, type FimPorChave, type PedidoPorChave } from "./lib/chave.ts";
import {
  informarOcorrencia,
  type OcorrenciaDoConector,
  retomarConexoes,
  segueDesativado,
  TRABALHOS_DE_REVOGACAO,
  trabalhoDasConexoes,
} from "./lib/ciclo.ts";
import { consultaDeContas } from "./lib/consulta.ts";
import { consultaDeArquivosGoogle } from "./lib/consulta-drive.ts";
import { consultaDeEventosDoGoogle } from "./lib/consulta-eventos-google.ts";

export { contasGoogleParaAgenda, eventosGoogleParaAgenda } from "./lib/consulta-eventos-google.ts";
export type { EventoGoogleParaAlteracao } from "./lib/edicao-google.ts";
export { agendasGoogleParaCriacao, eventoGoogleParaAlteracao } from "./lib/edicao-google.ts";
export {
  calendarioPodeFornecerTranscricao,
  calendariosGoogleLidos,
  calendariosParaTranscricao,
  eventosGoogleDoCalendarioParaTranscricao,
  eventosGoogleDoIntervalo,
  travarCalendarioParaTranscricao,
} from "./lib/leitura-para-avisos.ts";

import { arquivoGoogleVinculavel } from "./lib/arquivo-google-vinculavel.ts";
import {
  type AlvoDoConteudo,
  comAcessoDoConector,
  geracaoDoConteudo,
  publicarConteudo,
} from "./lib/conteudo.ts";
import { comandoDeDesconexao, dadosDasConexoes, prepararExclusao } from "./lib/desconexao.ts";
import { comandoDesligarAgenda } from "./lib/desligar-agenda.ts";
import { comandoDesligarDrive } from "./lib/desligar-drive.ts";
import { comandoDesligarEnvioDoGmail, comandoDesligarGmail } from "./lib/desligar-gmail.ts";
import { travarDiario } from "./lib/diario-google.ts";
import { acessoEmDia } from "./lib/drive-na-origem.ts";
import { limparEventosVencidos } from "./lib/eventos-google.ts";
import type { CadastroDoModulo, Fontes, FontesDasConexoes, FontesDoModulo } from "./lib/fontes.ts";
import { comandoDesligarFotos, consultaDeFotoDoParticipante } from "./lib/fotos.ts";
import { inventario } from "./lib/inventario.ts";
import { permissoesDe, travarContas } from "./lib/linhas.ts";
import {
  autorizacaoDaCopiaGoogle,
  metadadosDaCopiaGoogle,
  receberCopiaGoogle,
} from "./lib/metadados-da-copia-google.ts";
import { navegacaoDoDrive } from "./lib/navegacao-drive.ts";
import { registrarArquivoGoogle } from "./lib/registrar-arquivo-google.ts";
import { planejarRetencao } from "./lib/retencao-google.ts";
import { abrirSeletorDrive, concluirSeletorDrive } from "./lib/seletor-drive.ts";

export type { Fim, Pedido, Retorno } from "./lib/autorizacao.ts";
export { provedorDoGoogle } from "./lib/calendarios-google.ts";
export type { FimPorChave, PedidoPorChave } from "./lib/chave.ts";
export type { OcorrenciaDoConector } from "./lib/ciclo.ts";
export type { AlvoDoConteudo } from "./lib/conteudo.ts";
export type { FontesDasConexoes } from "./lib/fontes.ts";
export { inicioDaJanela as inicioDaJanelaDeEventosGoogle } from "./lib/janela-google.ts";
export type { Provedor, Registrar, Registro } from "./lib/provedor.ts";
export {
  FORMATO_DA_CHAVE_DO_CLICKUP,
  PERMISSOES_DO_CLICKUP,
  provedorDoClickUp,
} from "./lib/provedor-clickup.ts";

export interface Conexoes {
  modulo: ReturnType<typeof definirModulo>;
  /** Abre uma autorização. O endereço é o que o navegador deve abrir. */
  iniciar(pedido: Pedido): ReturnType<typeof iniciar>;
  /** A pessoa colou a chave do serviço. */
  conectarPorChave(pedido: PedidoPorChave): Promise<FimPorChave>;
  /** O navegador voltou do provedor. */
  concluir(retorno: Retorno): Promise<Fim>;
  abrirSeletorDrive(
    pedido: Parameters<typeof abrirSeletorDrive>[1],
  ): ReturnType<typeof abrirSeletorDrive>;
  concluirSeletorDrive(
    pedido: Parameters<typeof concluirSeletorDrive>[1],
  ): ReturnType<typeof concluirSeletorDrive>;
  /** Na etapa final de excluir a conta, agenda a revogação. Verdadeiro quando já não há conexão. */
  prepararExclusao(contexto: Contexto): Promise<boolean>;
  ajustarCalendario(contexto: Contexto, calendario: Id): Promise<void>;
  geracaoDoConteudo: typeof geracaoDoConteudo;
  acessoGoogleEmDia(ler: Ler, gravar: Ler, conexao: Id): Promise<void>;
  comAcessoDoConector(
    ler: Ler,
    alvo: AlvoDoConteudo,
    usar: (acesso: string, geracao: number) => Promise<void>,
  ): Promise<boolean>;
  informarOcorrencia(
    contexto: Contexto,
    conexao: Id,
    geracao: number,
    ocorrencia: OcorrenciaDoConector,
  ): Promise<boolean>;
  metadadosDaCopiaGoogle(
    ler: Ler,
    pedido: Parameters<typeof metadadosDaCopiaGoogle>[2],
  ): ReturnType<typeof metadadosDaCopiaGoogle>;
  autorizacaoDaCopiaGoogle: typeof autorizacaoDaCopiaGoogle;
  receberCopiaGoogle(
    ler: Ler,
    pedido: Parameters<typeof receberCopiaGoogle>[2],
    usar: Parameters<typeof receberCopiaGoogle>[3],
  ): ReturnType<typeof receberCopiaGoogle>;
  publicarConteudo: typeof publicarConteudo;
  publicarCalendariosDoGoogle(
    contexto: Contexto,
    conexao: Id,
    geracao: number,
    calendarios: readonly CalendarioDoGoogle[],
  ): Promise<boolean>;
}

/** Metadados para registrar uma autorização independente de IA, sem acesso à credencial. */
export async function conexoesParaIa(
  contexto: Contexto,
  travar = false,
): Promise<
  readonly {
    id: Id;
    servico: string;
    rotulo: string;
    geracao: number;
    permissoes: readonly string[];
  }[]
> {
  const { banco, titular } = contexto;
  let consulta = banco
    .selectFrom("connections")
    .select(["id", "service", "label", "generation"])
    .where("owner_id", "=", titular)
    .where("status", "=", "active")
    .orderBy("id");
  // Enquanto a decisão vale, desconectar e trocar os escopos esperam a mesma linha.
  if (travar) consulta = consulta.forShare();
  const linhas = await consulta.execute();
  return Promise.all(
    linhas.map(async (linha) => ({
      id: linha.id as Id,
      servico: linha.service as string,
      rotulo: linha.label as string,
      geracao: linha.generation as number,
      permissoes: await permissoesDe(contexto, linha.id as Id),
    })),
  );
}

/** Contas da pessoa que podem ser escolhidas na pesquisa do Gmail, inclusive as que precisam reconectar. */
export async function contasGoogleParaGmail({
  banco,
  titular,
}: Contexto): Promise<readonly { id: Id; nome: string; reconectar: boolean }[]> {
  const contas = await banco
    .selectFrom("connections")
    .select(["id", "label", "status"])
    .where("owner_id", "=", titular)
    .where("service", "=", "google")
    .where("status", "in", ["active", "needs_reconnect"])
    .orderBy("id")
    .execute();
  return contas.map((conta) => ({
    id: conta.id as Id,
    nome: conta.label,
    reconectar: conta.status === "needs_reconnect",
  }));
}

function fontesDoModulo(dados: CadastroDoModulo): FontesDoModulo {
  return {
    ...dados,
    provedores: new Map(dados.provedores.map((provedor) => [provedor.servico, provedor])),
    prazoMs: dados.prazoDaChamadaMs ?? 10_000,
  };
}

function definirModulo(fontes: FontesDoModulo) {
  return definirServidor({
    id: "conexoes",
    desativacao: {
      desativavel: true,
      para: {
        conexoes: ["Leitura das agendas e dos eventos do Google"],
        avisos: [],
        trabalhos: ["Sincronização dos calendários", "Renovação do acesso às contas ligadas"],
      },
      pausar: SEM_PENDENCIAS,
      retomar: (contexto) => retomarConexoes(fontes, contexto),
      segue: segueDesativado,
    },
    rotulosDeCapacidade: {
      "agenda.detalhes": "Ver detalhes e participantes dos eventos conectados",
    },
    inventario,
    vinculaveis: [arquivoGoogleVinculavel(fontes)],
    busca: {
      recusados: [
        {
          tipo: "arquivo_google",
          nome: "Arquivos do Google Drive",
          motivo:
            "O nome exige consulta à origem fora da transação; a busca ainda não tem etapa externa com prazo.",
        },
      ],
    },
    comandos: {
      desconectarServico: comandoDeDesconexao(fontes),
      desligarAgendaDoGoogle: comandoDesligarAgenda(fontes),
      desligarGmailDoGoogle: comandoDesligarGmail,
      desligarEnvioDoGmailDoGoogle: comandoDesligarEnvioDoGmail,
      desligarFotosDoGoogle: comandoDesligarFotos(fontes),
      desligarDriveDoGoogle: comandoDesligarDrive(fontes),
      registrarArquivoGoogle: registrarArquivoGoogle(fontes),
      escolherCalendarioDoGoogle: comandoDeEscolhaDeCalendarioDoGoogle(fontes),
    },
    consultas: {
      contasConectadas: consultaDeContas(fontes.provedores),
      arquivosGoogle: consultaDeArquivosGoogle(fontes),
      navegarDriveGoogle: navegacaoDoDrive(fontes),
      calendariosDoGoogle: consultaDeCalendariosDoGoogle,
      eventosDoGoogle: consultaDeEventosDoGoogle(fontes),
      fotoDoParticipante: consultaDeFotoDoParticipante(fontes),
    },
    trabalho: trabalhoDasConexoes(fontes),
    copia: [
      { tipo: "evento_google", consulta: "eventosDoGoogle", vista: "sync_google_event_records" },
    ],
    excluidos: {
      prazoEmDias: 0,
      async apagarAnteriores(contexto) {
        await travarDiario(contexto);
        await travarContas(contexto);
        await limparPedidos(fontes, contexto);
        await limparEventosVencidos(contexto);
        await planejarRetencao(fontes, contexto);
      },
    },
    dadosDaConta: dadosDasConexoes(fontes),
    revogacoes: {
      trabalhos: TRABALHOS_DE_REVOGACAO,
      preparar: (contexto) => prepararExclusao(fontes, contexto),
    },
  });
}

export function moduloDeConexoes(dados: CadastroDoModulo): ModuloDeclarado {
  return definirModulo(fontesDoModulo(dados));
}

export function criarConexoes(dados: FontesDasConexoes): Conexoes {
  const fontes: Fontes = { ...dados, ...fontesDoModulo(dados) };
  return {
    modulo: definirModulo(fontes),
    iniciar: (pedido) => iniciar(fontes, pedido),
    concluir: (retorno) => concluir(fontes, retorno),
    conectarPorChave: (pedido) => conectarPorChave(fontes, pedido),
    abrirSeletorDrive: (pedido) => abrirSeletorDrive(fontes, pedido),
    concluirSeletorDrive: (pedido) => concluirSeletorDrive(fontes, pedido),
    prepararExclusao: (contexto) => prepararExclusao(fontes, contexto),
    ajustarCalendario: (contexto, calendario) =>
      ajustarSincronizacaoDoCalendario(fontes, contexto, calendario),
    geracaoDoConteudo,
    acessoGoogleEmDia: (ler, gravar, conexao) => acessoEmDia(fontes, ler, gravar, conexao),
    metadadosDaCopiaGoogle: (ler, pedido) => metadadosDaCopiaGoogle(fontes, ler, pedido),
    autorizacaoDaCopiaGoogle,
    receberCopiaGoogle: (ler, pedido, usar) => receberCopiaGoogle(fontes, ler, pedido, usar),
    comAcessoDoConector: (ler, alvo, usar) =>
      comAcessoDoConector(fontes.segredos, ler, alvo, usar, fontes.exigirConector),
    informarOcorrencia: (contexto, id, geracao, ocorrencia) =>
      informarOcorrencia(fontes, contexto, id, geracao, ocorrencia),
    publicarConteudo,
    publicarCalendariosDoGoogle: (contexto, conexao, geracao, calendarios) =>
      publicarCalendariosDoGoogle(fontes.ids, contexto, conexao, geracao, calendarios),
  };
}
