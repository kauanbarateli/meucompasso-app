/**
 * No Mac: o texto foi para a fila, a fila o levou e ele voltou recusado. Antes de virar versão, a
 * pessoa escreve mais, e o envio novo é barrado ("envio_parado"). Aí o aviso da fila chega.
 */
import {
  type Comando,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
  type Recibo,
} from "@app/cliente/dados";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { documentoDoTexto } from "../dominio.ts";
import { criarSalvamento } from "../lib/salvamento.ts";

const escrito = (texto: string) => ({ title: "", content: documentoDoTexto(texto) });
const MINUTO = 60_000;

function abrir() {
  const pedidos: Operacao[] = [];
  const salvamento = criarSalvamento({
    nota: { id: "nota", version: 3, ...escrito("Antes"), notebook_id: null },
    operar: (comando: Comando, depoisDe: string | null): Operacao => ({
      ...comando,
      contract: "sync/v1",
      operation_id: `operacao-${pedidos.length + 1}`,
      after: depoisDe,
      created_at: "2026-03-16T12:00:00.000Z" as Operacao["created_at"],
    }),
    async enviar(operacao): Promise<Recibo> {
      pedidos.push(operacao);
      if (operacao.command === "salvarNota") {
        if (pedidos.length === 1) throw new FalhaGuardadaNaFila(operacao.entity_id);
        throw new FalhaDeDados("envio_parado", "Há um texto desta nota esperando você.");
      }
      return {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: "applied",
        code: null,
        message: null,
        version: pedidos.length,
        change_number: pedidos.length,
      };
    },
    novaVersao: () => "versao-da-tela",
    aoMudar: () => {},
  });
  const guardadas = () => pedidos.filter(({ command }) => command === "guardarVersaoDaNota");
  return { salvamento, guardadas };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("sem nada escrito no meio, o aviso da fila encerra e nada mais sai", async () => {
  const { salvamento, guardadas } = abrir();
  salvamento.digitar(escrito("Um"));
  await vi.advanceTimersByTimeAsync(5_000);
  salvamento.guardadaPelaFila("versao-da-fila", escrito("Um"));
  await vi.advanceTimersByTimeAsync(MINUTO);
  expect(guardadas()).toHaveLength(0);
  expect(salvamento.pendente()).toBe(false);
});

it("o texto barrado antes do aviso é guardado uma vez, e não a cada 5 s", async () => {
  const { salvamento, guardadas } = abrir();
  salvamento.digitar(escrito("Um"));
  await vi.advanceTimersByTimeAsync(5_000);
  salvamento.digitar(escrito("Um e dois"));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(salvamento.problema()?.tipo).toBe("sem_resposta");

  salvamento.guardadaPelaFila("versao-da-fila", escrito("Um"));
  await vi.advanceTimersByTimeAsync(MINUTO);

  expect(guardadas().at(-1)?.changes.content?.next).toBe(documentoDoTexto("Um e dois"));
  expect(guardadas()).toHaveLength(1);
  expect(salvamento.pendente()).toBe(false);
});
