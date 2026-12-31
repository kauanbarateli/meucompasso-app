import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { MODULOS } from "../servidor/montagem.ts";

it("reserva operações sem capacidade delegável ao Cofre", () => {
  const modulos: readonly ModuloNoServidor[] = MODULOS;
  const cofre = modulos.find(({ id }) => id === "cofre");
  const operacoes = { ...cofre?.comandos, ...cofre?.consultas };
  expect(Object.keys(operacoes).sort()).toEqual([
    "configurarCofre",
    "confirmarCofre",
    // O item chega cifrado pelo aparelho e só o próprio aplicativo o grava: aplicativo ligado
    // por capacidade não escreve no Cofre nem substitui um item pelo seu.
    "criarItemDoCofre",
    "editarItemDoCofre",
    // Recomeçar apaga os itens e exige confirmação da própria pessoa.
    "recomecarCofre",
    "situacaoDoCofre",
    // A troca e a recuperação substituem as vias de acesso ao Cofre.
    "trocarCofrePorRecuperacao",
    "trocarCofrePorSenha",
  ]);
  for (const [nome, operacao] of Object.entries(operacoes)) {
    expect(operacao.soNoAplicativo, nome).toBe(true);
    expect(operacao.capacidade, nome).toBeUndefined();
  }
});

it("reserva as três operações de conversa ao aplicativo", () => {
  const assistente = (MODULOS as readonly ModuloNoServidor[]).find(({ id }) => id === "assistente");
  const operacoes = { ...assistente?.comandos, ...assistente?.consultas };
  for (const nome of ["perguntaLivre", "conversasDoAssistente", "apagarConversaDoAssistente"]) {
    expect(operacoes[nome], nome).toMatchObject({ soNoAplicativo: true });
    expect(operacoes[nome]?.capacidade, nome).toBeUndefined();
    expect(operacoes[nome]?.capacidadeDoAplicativo, nome).toBeTruthy();
  }
});
