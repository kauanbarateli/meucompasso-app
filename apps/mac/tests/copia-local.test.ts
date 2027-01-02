// @vitest-environment node
import { copiaDoMac } from "@app/cliente/mac";
import { expect, it, vi } from "vitest";

const header = { contract: "ponte-mac/v1", type: "copiaLocal" };
const ok = (data: unknown) => ({ contract: header.contract, ok: true, data });
const copy = {
  id: "01990000-0000-7000-8000-000000000011",
  data: 1_800_000_000_000,
  bytes: 8421,
  notas: true,
};
const state = {
  pasta: "Disco",
  ultima: copy,
  chaveConfirmada: true,
  emAndamento: false,
  erro: null,
};

it("pede as cópias locais sem receber um caminho ou mostrar a chave no estado", async () => {
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok(state))
    .mockResolvedValueOnce(ok(null))
    .mockResolvedValueOnce(ok(state))
    .mockResolvedValueOnce(ok(copy))
    .mockResolvedValueOnce(ok([copy]));
  const api = copiaDoMac({ postMessage });
  expect(await api.estado()).toEqual(state);
  expect(await api.escolherPasta()).toBeNull();
  expect(await api.escolherPasta()).toEqual(state);
  expect(await api.copiarAgora()).toEqual(copy);
  expect(await api.listar()).toEqual([copy]);
  expect(postMessage.mock.calls.map(([body]) => body)).toEqual(
    ["estado", "escolherPasta", "escolherPasta", "copiarAgora", "listar"].map((action) => ({
      ...header,
      action,
    })),
  );
});

it("só leva a chave nos pedidos próprios, sem repetir a entrada nos erros", async () => {
  const code = Array(14).fill("ABCD").join("-");
  const postMessage = vi.fn().mockResolvedValueOnce(ok(code)).mockResolvedValueOnce(ok(null));
  const api = copiaDoMac({ postMessage });
  expect((await api.mostrarChave()) === code).toBe(true);
  await api.confirmarChave(code);
  expect(postMessage.mock.calls[1]?.[0].action).toBe("confirmarChave");
  expect(postMessage.mock.calls[1]?.[0].chave === code).toBe(true);
  await expect(api.confirmarChave("!")).rejects.toMatchObject({ codigo: "chave_invalida" });
  expect(postMessage).toHaveBeenCalledTimes(2);
});

it("separa a falta de disco, espaço e acesso da falha de transporte", async () => {
  const postMessage = vi.fn();
  const api = copiaDoMac({ postMessage });
  for (const code of ["disco_ausente", "sem_espaco", "sem_permissao", "notas_indisponiveis"]) {
    postMessage.mockResolvedValueOnce({
      contract: header.contract,
      ok: false,
      error: { code, message: "Recusa." },
    });
    await expect(api.copiarAgora()).rejects.toMatchObject({ codigo: code });
  }
  postMessage.mockRejectedValueOnce(new Error("interrupção"));
  await expect(api.copiarAgora()).rejects.toMatchObject({ codigo: "sem_resposta" });
});

it("recusa resposta de outra versão, caminho absoluto e campos privados", async () => {
  const postMessage = vi.fn();
  const api = copiaDoMac({ postMessage });
  const failure = { codigo: "sem_resposta" };
  for (const data of [
    { ...state, pasta: "/fora" },
    { ...state, chave: "extra" },
  ]) {
    postMessage.mockResolvedValueOnce(ok(data));
    await expect(api.estado()).rejects.toMatchObject(failure);
  }
  postMessage.mockResolvedValueOnce({ ...ok([copy]), contract: "ponte-mac/v2" });
  await expect(api.listar()).rejects.toMatchObject(failure);
  postMessage.mockResolvedValueOnce(ok([{ ...copy, bytes: -1 }]));
  await expect(api.listar()).rejects.toMatchObject(failure);
  postMessage.mockResolvedValueOnce(ok("inválida"));
  await expect(api.mostrarChave()).rejects.toMatchObject(failure);
});
