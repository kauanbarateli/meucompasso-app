/** O que o app do Mac pede à conta, com o texto que a pessoa lê na tela de aceite. */
import type { CapacidadeDoAplicativo } from "@app/servidor/identidade";

export const CAPACIDADES_DOS_APLICATIVOS: readonly CapacidadeDoAplicativo[] = [
  { nome: "conta.ler", texto: "Ver os dados da sua conta" },
  { nome: "tarefas.ler", texto: "Ver as suas tarefas" },
  { nome: "tarefas.escrever", texto: "Criar e alterar as suas tarefas" },
  { nome: "biblioteca.ler", texto: "Ver os seus livros e registros de leitura" },
  { nome: "biblioteca.escrever", texto: "Cadastrar livros e alterar seus registros de leitura" },
];
