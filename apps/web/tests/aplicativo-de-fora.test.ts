/**
 * O que um cliente que não é do aplicativo alcança, com a capacidade concedida. A lista é fechada
 * de propósito: operação nova só entra aqui por decisão, e a reservada responde como se não
 * existisse (ADR 0029).
 */
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { MODULOS } from "../servidor/montagem.ts";

const operacoes = MODULOS.flatMap((montado) => {
  const modulo: ModuloNoServidor = montado;
  return Object.entries({ ...modulo.comandos, ...modulo.consultas, ...modulo.privadas });
});
const nomes = (reservada: boolean) =>
  operacoes
    .filter(([, operacao]) => Boolean(operacao.soNoAplicativo) === reservada)
    .map(([nome]) => nome)
    .sort();

it("reserva ao aplicativo o dinheiro, os avisos, as permissões da IA, as conexões, o esvaziamento da lixeira, a organização do quadro e o fuso da conta", () => {
  expect(nomes(true)).toEqual([
    "abrirCofrePorRecuperacao",
    "abrirCofrePorSenha",
    "acertarOcorrencia",
    "adiarAviso",
    "ajustesDeIa",
    "alterarFonteDaIa",
    "autorizarFonteDaIa",
    "avisoDoItem",
    "bloquearCofre",
    "calendariosDoGoogle",
    "centralDeAvisos",
    "conexoesDeTranscricao",
    "configurarCofre",
    "confirmarCofre",
    "contasConectadas",
    "contasDoMes",
    "contasDoPainel",
    "criarContaAPagar",
    "criarContaBancaria",
    "criarItemDoCofre",
    "criarLancamento",
    "criarPreferenciaDeAviso",
    "criarRepeticao",
    "desconectarServico",
    "desfazerPagamento",
    "desligarAgendaDoGoogle",
    "detalheDaConta",
    "dividirRepeticao",
    "editarContaAPagar",
    "editarContaBancaria",
    "editarItemDoCofre",
    "editarLancamento",
    "editarPerfil",
    "editarPreferenciaDeAviso",
    "encerrarConexaoDeTranscricao",
    "escolherCalendarioDoGoogle",
    "esvaziarLixeiraDoDrive",
    "eventosDoGoogle",
    "excluirContaAPagar",
    "excluirLancamento",
    "extratoDoMes",
    "fusoDaConta",
    "gastosDoDia",
    "gastosDoPeriodo",
    "gerarOcorrencia",
    "listarItensDoCofre",
    "marcarAviso",
    "marcarAvisoVisto",
    "moverTarefa",
    "mudarAparencia",
    "mudarAviso",
    "mudarRepeticao",
    "mudarValoresOcultos",
    "pagarConta",
    "pedirPasseDoCofre",
    "perfilDaConta",
    "preferenciasDeAvisos",
    "previaDosAvisos",
    "previsaoDoMes",
    "recusarFuso",
    "restaurarContaAPagar",
    "restaurarLancamento",
    "situacaoDoCofre",
    "trocarFuso",
  ]);
});

it("o app de Mac não pede acesso a módulo que não tem tela nele", () => {
  expect(CAPACIDADES_DOS_APLICATIVOS.map((capacidade) => capacidade.nome)).toEqual([
    "assistente.ler",
    "assistente.escrever",
    "captura.ler",
    "captura.escrever",
    "notas.ler",
    "notas.escrever",
    "conta.ler",
    "conta.escrever",
    "tarefas.ler",
    "tarefas.escrever",
    "agenda.ler",
    "agenda.escrever",
    "habitos.ler",
    "habitos.escrever",
    "financas.ler",
    "financas.escrever",
    "avisos.ler",
    "avisos.escrever",
    "biblioteca.ler",
    "biblioteca.escrever",
    "arquivos:ler",
    "arquivos:escrever",
  ]);
});

it("o app do Mac pede as capacidades exatas do Drive", () => {
  const permitidas = new Set(CAPACIDADES_DOS_APLICATIVOS.map(({ nome }) => nome));
  for (const nome of [
    "drive",
    "criarPasta",
    "registrarEnvioDoDrive",
    "editarItemDoDrive",
    "excluirItemDoDrive",
  ]) {
    const operacao = operacoes.find(([registrada]) => registrada === nome)?.[1];
    expect(permitidas.has(operacao?.capacidade ?? ""), nome).toBe(true);
  }
});

it("o que um cliente de fora alcança é o conteúdo de Agenda, Tarefas, Hábitos, Biblioteca, Captura, Notas, Drive e Conta", () => {
  expect(nomes(false)).toEqual([
    "agendaDoPainel",
    "agendaDoSeuDia",
    "arquivarHabito",
    "cadernos",
    "cancelarTarefa",
    "capturaDeOrigem",
    "capturas",
    "concluirTarefa",
    "contagemDeCapturas",
    "converterCaptura",
    "corrigirRegistroDeLeitura",
    "criarCaderno",
    "criarCaptura",
    "criarEvento",
    "criarHabito",
    "criarLivro",
    "criarNota",
    "criarPasta",
    "criarReserva",
    "criarTarefa",
    "desarquivarHabito",
    "desfazerCadastroDeLivro",
    "desfazerConversao",
    "desfazerCriacaoDeNota",
    "desfazerExclusaoDeLeitura",
    "desmarcarDia",
    "detalheDaReserva",
    "detalheDaTarefa",
    "detalheDoEvento",
    "detalheDoHabito",
    "drive",
    "editarCaptura",
    "editarEvento",
    "editarHabito",
    "editarItemDoDrive",
    "editarOcorrencia",
    "editarTarefa",
    "excluirCaderno",
    "excluirCaptura",
    "excluirEvento",
    "excluirItemDoDrive",
    "excluirNota",
    "excluirRegistroDeLeitura",
    "excluirReserva",
    "excluirTarefa",
    "historicoDeLeitura",
    "iniciarTarefa",
    "leituraAtual",
    "listaDeHabitos",
    "listaDeTarefas",
    "marcarDia",
    "minhaConta",
    "moverReserva",
    "nota",
    "notas",
    "notasExcluidas",
    "organizarNota",
    "pausarHabito",
    "pausarTarefa",
    "reabrirTarefa",
    "registrarEnvioDoDrive",
    "registrarLeitura",
    "renomearCaderno",
    "reservasDaTarefa",
    "restaurarCaptura",
    "restaurarEvento",
    "restaurarNota",
    "restaurarReserva",
    "restaurarTarefa",
    "resumoDaBiblioteca",
    "retomarHabito",
    "rotinaDeHabitos",
    "salvarNota",
    "semanaDaAgenda",
    "tarefasDeHoje",
    "tarefasDoSeuDia",
  ]);
});
