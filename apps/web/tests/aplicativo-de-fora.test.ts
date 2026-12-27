/**
 * O que um cliente que não é do aplicativo alcança, com a capacidade concedida. A lista é fechada
 * de propósito: operação nova só entra aqui por decisão, e a reservada responde como se não
 * existisse (ADR 0029).
 */
import { expect, it } from "vitest";
import { CAPACIDADES_DOS_APLICATIVOS } from "../servidor/aplicativos.ts";
import { MODULOS } from "../servidor/montagem.ts";

const operacoes = MODULOS.flatMap((modulo) =>
  Object.entries({ ...modulo.comandos, ...modulo.consultas }),
);
const nomes = (reservada: boolean) =>
  operacoes
    .filter(([, operacao]) => Boolean(operacao.soNoAplicativo) === reservada)
    .map(([nome]) => nome)
    .sort();

it("é só do aplicativo mexer em serviço conectado e apagar arquivo de vez", () => {
  expect(nomes(true)).toEqual(["contasConectadas", "desconectarServico", "esvaziarLixeiraDoDrive"]);
});

it("o app de Mac não pede acesso a módulo que não tem tela nele", () => {
  expect(CAPACIDADES_DOS_APLICATIVOS.map((capacidade) => capacidade.nome)).toEqual([
    "conta.ler",
    "tarefas.ler",
    "tarefas.escrever",
  ]);
});

it("o que um cliente de fora alcança é o conteúdo de Tarefas, Hábitos, Biblioteca, Drive e Conta", () => {
  expect(nomes(false)).toEqual([
    "arquivarHabito",
    "cancelarTarefa",
    "concluirTarefa",
    "corrigirRegistroDeLeitura",
    "criarHabito",
    "criarLivro",
    "criarPasta",
    "criarTarefa",
    "desarquivarHabito",
    "desfazerExclusaoDeLeitura",
    "desmarcarDia",
    "detalheDaTarefa",
    "detalheDoHabito",
    "drive",
    "editarHabito",
    "editarItemDoDrive",
    "editarTarefa",
    "excluirItemDoDrive",
    "excluirRegistroDeLeitura",
    "excluirTarefa",
    "historicoDeLeitura",
    "iniciarTarefa",
    "leituraAtual",
    "listaDeHabitos",
    "listaDeTarefas",
    "marcarDia",
    "minhaConta",
    "pausarHabito",
    "pausarTarefa",
    "reabrirTarefa",
    "registrarEnvioDoDrive",
    "registrarLeitura",
    "restaurarTarefa",
    "resumoDaBiblioteca",
    "retomarHabito",
    "rotinaDeHabitos",
    "tarefasDeHoje",
  ]);
});
