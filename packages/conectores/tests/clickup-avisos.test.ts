import { afterEach, expect, it, vi } from "vitest";
import { conferirAvisoClickUp } from "../clickup/avisos.ts";
import { criarCanalSimuladoClickUp } from "../clickup/simulador-de-avisos.ts";

afterEach(() => vi.restoreAllMocks());
it("verifica os bytes exatos antes de interpretar o conteúdo", () => {
  const canal = criarCanalSimuladoClickUp();
  const aviso = { evento: "evento-1", tarefa: "tarefa-1", sequencia: 2 };
  const pedido = canal.emitir(aviso);
  if (!pedido) throw new Error("Canal sintético suspenso.");
  const ler = vi.spyOn(JSON, "parse");
  expect(conferirAvisoClickUp(pedido.bytes, "0".repeat(64), canal.segredo())).toBeNull();
  expect(ler).not.toHaveBeenCalled();
  expect(conferirAvisoClickUp(pedido.bytes, pedido.assinatura, canal.segredo())).toEqual(aviso);
  const mudado = new Uint8Array([...pedido.bytes, 32]);
  expect(conferirAvisoClickUp(mudado, pedido.assinatura, canal.segredo())).toBeNull();
});
it("suspende e recria um canal sintético com outra chave", () => {
  const canal = criarCanalSimuladoClickUp();
  const anterior = canal.emitir({ evento: "e", tarefa: "t", sequencia: 1 });
  if (!anterior) throw new Error("Canal sintético suspenso.");
  canal.suspender();
  expect(canal.emitir({ evento: "e", tarefa: "t", sequencia: 1 })).toBeNull();
  canal.recriar();
  expect(conferirAvisoClickUp(anterior.bytes, anterior.assinatura, canal.segredo())).toBeNull();
  expect(canal.saudavel()).toBe(true);
});
