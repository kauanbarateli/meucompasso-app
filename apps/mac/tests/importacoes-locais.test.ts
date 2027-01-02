// @vitest-environment node
import { capasDoMac, escolherExtratoDoMac } from "@app/cliente/mac";
import { expect, it, vi } from "vitest";

const contract = "ponte-mac/v1";
const ok = (data: unknown) => ({ contract, ok: true, data });

it("a ponte entrega só nome e conteúdo do extrato e distingue cancelar e recusar", async () => {
  const file = { name: "Teste.OFX", content: btoa("<OFX></OFX>") };
  const postMessage = vi.fn().mockResolvedValueOnce(ok(file)).mockResolvedValueOnce(ok(null));
  expect(await escolherExtratoDoMac({ postMessage })).toEqual(file);
  expect(postMessage).toHaveBeenCalledWith({ contract, type: "escolherExtrato" });
  expect(await escolherExtratoDoMac({ postMessage })).toBeNull();
  for (const wrong of [
    { ...file, path: "arquivo" },
    { ...file, name: "../Teste.csv" },
    { ...file, name: "Outro.txt" },
    { ...file, content: btoa("A".repeat(2_000_001)) },
  ]) {
    postMessage.mockResolvedValueOnce(ok(wrong));
    await expect(escolherExtratoDoMac({ postMessage })).rejects.toMatchObject({
      codigo: "sem_resposta",
    });
  }
});

it("limita os campos da procura e só aceita números de capa na resposta", async () => {
  const book = { title: "Norte", author: null, cover_id: 731, year: null };
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok([book]))
    .mockResolvedValueOnce(ok(true));
  const catalog = capasDoMac({ postMessage });
  const input = { title: "Norte", author: "Exemplo" };
  const full = { ...input, notes: "Privada", owner_id: 1 };
  expect(await catalog.procurar(full)).toEqual([book]);
  expect(postMessage).toHaveBeenCalledWith({
    contract,
    type: "capasLocais",
    action: "procurar",
    input,
  });
  await catalog.guardar(731);
  expect(postMessage).toHaveBeenCalledWith({
    contract,
    type: "capasLocais",
    action: "guardar",
    cover_id: 731,
  });
  for (const wrong of [
    { ...book, url: "externa" },
    { ...book, cover_id: -1 },
  ]) {
    postMessage.mockResolvedValueOnce(ok([wrong]));
    await expect(catalog.procurar(input)).rejects.toMatchObject({ codigo: "indisponivel" });
  }
});
