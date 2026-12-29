/**
 * Recusado o texto, o que se escreve depois grava na mesma outra versão, na pausa de sempre. O
 * salvamento é o de verdade; o serviço responde quando o teste manda. Só dados sintéticos.
 */
import type { Comando, Operacao, Recibo } from "@app/cliente/dados";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { documentoDoTexto } from "../dominio.ts";
import { criarSalvamento } from "../lib/salvamento.ts";

const escrito = (texto: string) => ({ title: "", content: documentoDoTexto(texto) });

function abrir() {
  const pedidos: Operacao[] = [];
  const respostas: ((recibo: Recibo) => void)[] = [];
  let versoes = 0;
  const salvamento = criarSalvamento({
    nota: {
      id: "nota",
      version: 3,
      title: "",
      content: documentoDoTexto("Antes"),
      notebook_id: null,
    },
    operar: (comando: Comando, depoisDe: string | null): Operacao => ({
      ...comando,
      contract: "sync/v1",
      operation_id: `operacao-${pedidos.length + 1}`,
      after: depoisDe,
      created_at: "2026-03-16T12:00:00.000Z" as Operacao["created_at"],
    }),
    enviar(operacao) {
      pedidos.push(operacao);
      return new Promise((responder) => respostas.push(responder));
    },
    novaVersao: () => {
      versoes += 1;
      return `versao-${versoes}`;
    },
    aoMudar: () => {},
  });
  const responder = async (result: Recibo["result"]) => {
    const operacao = pedidos[pedidos.length - respostas.length] as Operacao;
    respostas.shift()?.({
      operation_id: operacao.operation_id,
      entity_id: operacao.entity_id,
      result,
      code: result === "conflict" ? "versao_antiga" : null,
      message: null,
      version: result === "applied" ? 1 : null,
      change_number: result === "applied" ? 1 : null,
    });
    await vi.advanceTimersByTimeAsync(0);
  };
  const guardadas = () => pedidos.filter(({ command }) => command === "guardarVersaoDaNota");
  return { salvamento, responder, guardadas, pedidos };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("quem parou de escrever tem uma versão só", async () => {
  const { salvamento, responder, guardadas } = abrir();
  salvamento.digitar(escrito("Meu texto"));
  await vi.advanceTimersByTimeAsync(5_000);
  await responder("conflict");
  await responder("applied");

  expect(guardadas()).toHaveLength(1);
  expect(salvamento.aParte()).toBe(true);
  expect(salvamento.pendente()).toBe(false);
});

it("continuar escrevendo depois da recusa não cria uma versão por resposta", async () => {
  const { salvamento, responder, guardadas } = abrir();
  salvamento.digitar(escrito("Meu texto"));
  await vi.advanceTimersByTimeAsync(5_000);
  await responder("conflict");
  // Uma letra a cada resposta do serviço, por dois segundos.
  for (let letra = 1; letra <= 10; letra += 1) {
    salvamento.digitar(escrito(`Meu texto${"a".repeat(letra)}`));
    await responder("applied");
    await vi.advanceTimersByTimeAsync(200);
  }
  await vi.advanceTimersByTimeAsync(30_000);
  await responder("applied");

  // O texto inteiro está a salvo, em no máximo duas versões: a recusada e o resto.
  expect(guardadas().at(-1)?.changes.content?.next).toBe(
    documentoDoTexto(`Meu texto${"a".repeat(10)}`),
  );
  expect(guardadas().length).toBeLessThanOrEqual(2);
});

it("escrevendo depois, o mesmo identificador grava por cima", async () => {
  const { salvamento, responder, guardadas } = abrir();
  salvamento.digitar(escrito("Meu texto"));
  await vi.advanceTimersByTimeAsync(5_000);
  await responder("conflict");
  await responder("applied");
  salvamento.digitar(escrito("Meu texto, e mais"));
  await vi.advanceTimersByTimeAsync(5_000);
  await responder("applied");

  expect(guardadas().map(({ entity_id }) => entity_id)).toEqual(["versao-1", "versao-1"]);
  expect(salvamento.pendente()).toBe(false);
});

it("escolhida a versão em outro lugar, o texto novo ganha outra", async () => {
  const { salvamento, responder, guardadas } = abrir();
  salvamento.digitar(escrito("Meu texto"));
  await vi.advanceTimersByTimeAsync(5_000);
  await responder("conflict");
  await responder("applied");
  salvamento.digitar(escrito("Depois da escolha"));
  await vi.advanceTimersByTimeAsync(5_000);
  // O serviço responde que a versão já não recebe texto.
  await responder("conflict");
  await responder("applied");

  expect(guardadas().map(({ entity_id }) => entity_id)).toEqual([
    "versao-1",
    "versao-1",
    "versao-2",
  ]);
  expect(salvamento.pendente()).toBe(false);
  expect(salvamento.aParte()).toBe(true);
});

it("o texto guardado de antes da recusa sai pela versão vista, e não grava por cima", async () => {
  const { salvamento, responder, guardadas, pedidos } = abrir();
  void salvamento.retomar(escrito("Escrito antes de fechar"), 2);
  await vi.advanceTimersByTimeAsync(0);
  expect(pedidos[0]).toMatchObject({ command: "salvarNota", observed_version: 2 });

  await responder("conflict");
  await responder("applied");

  expect(guardadas().map(({ changes }) => changes.content?.next)).toEqual([
    documentoDoTexto("Escrito antes de fechar"),
  ]);
  expect(salvamento.pendente()).toBe(false);
});
