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

it("reserva ao aplicativo as permissões da IA, as conexões, o esvaziamento da lixeira, a organização do quadro e o fuso da conta", () => {
  expect(nomes(true)).toEqual([
    "abrirCofrePorRecuperacao",
    "abrirCofrePorSenha",
    "ajustesDeIa",
    "alterarFonteDaIa",
    "autorizarFonteDaIa",
    "bloquearCofre",
    "calendariosDoGoogle",
    "configurarCofre",
    "confirmarCofre",
    "contasConectadas",
    "criarItemDoCofre",
    "desconectarServico",
    "editarItemDoCofre",
    "escolherCalendarioDoGoogle",
    "esvaziarLixeiraDoDrive",
    "fusoDaConta",
    "listarItensDoCofre",
    "moverTarefa",
    "pedirPasseDoCofre",
    "recusarFuso",
    "situacaoDoCofre",
    "trocarFuso",
  ]);
});

it("o app de Mac não pede acesso a módulo que não tem tela nele", () => {
  expect(CAPACIDADES_DOS_APLICATIVOS.map((capacidade) => capacidade.nome)).toEqual([
    "assistente.ler",
    "assistente.escrever",
    "conta.ler",
    "tarefas.ler",
    "tarefas.escrever",
    "agenda.ler",
    "agenda.escrever",
    "habitos.ler",
    "habitos.escrever",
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

it("o que um cliente de fora alcança é o conteúdo de Agenda, Tarefas, Hábitos, Biblioteca, Drive e Conta", () => {
  expect(nomes(false)).toEqual([
    "agendaDoPainel",
    "arquivarHabito",
    "cancelarTarefa",
    "concluirTarefa",
    "corrigirRegistroDeLeitura",
    "criarEvento",
    "criarHabito",
    "criarLivro",
    "criarPasta",
    "criarReserva",
    "criarTarefa",
    "desarquivarHabito",
    "desfazerExclusaoDeLeitura",
    "desmarcarDia",
    "detalheDaReserva",
    "detalheDaTarefa",
    "detalheDoEvento",
    "detalheDoHabito",
    "drive",
    "editarEvento",
    "editarHabito",
    "editarItemDoDrive",
    "editarOcorrencia",
    "editarTarefa",
    "excluirEvento",
    "excluirItemDoDrive",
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
    "pausarHabito",
    "pausarTarefa",
    "reabrirTarefa",
    "registrarEnvioDoDrive",
    "registrarLeitura",
    "reservasDaTarefa",
    "restaurarEvento",
    "restaurarReserva",
    "restaurarTarefa",
    "resumoDaBiblioteca",
    "retomarHabito",
    "rotinaDeHabitos",
    "semanaDaAgenda",
    "tarefasDeHoje",
  ]);
});
