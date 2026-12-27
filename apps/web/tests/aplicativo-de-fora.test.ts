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

it("o que um cliente de fora alcança é o conteúdo de Tarefas, Biblioteca, Drive e Conta", () => {
  expect(nomes(false)).toEqual([
    "cancelarTarefa",
    "concluirTarefa",
    "corrigirRegistroDeLeitura",
    "criarLivro",
    "criarPasta",
    "criarTarefa",
    "desfazerExclusaoDeLeitura",
    "detalheDaTarefa",
    "drive",
    "editarItemDoDrive",
    "editarTarefa",
    "excluirItemDoDrive",
    "excluirRegistroDeLeitura",
    "excluirTarefa",
    "historicoDeLeitura",
    "iniciarTarefa",
    "leituraAtual",
    "listaDeTarefas",
    "minhaConta",
    "pausarTarefa",
    "reabrirTarefa",
    "registrarEnvioDoDrive",
    "registrarLeitura",
    "restaurarTarefa",
    "resumoDaBiblioteca",
    "tarefasDeHoje",
  ]);
});
