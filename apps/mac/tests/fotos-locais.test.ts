// @vitest-environment node
import { readFileSync } from "node:fs";
import { type DestinoDaFoto, fotosDoMac } from "@app/cliente/mac";
import type { PortaDeRecorteNativo } from "@app/conta/interface";
import { expect, it, vi } from "vitest";

const contract = "ponte-mac/v1";
const owner = "11111111-1111-4111-8111-111111111111";
const selection = "22222222-2222-4222-8222-222222222222";
const photo = "33333333-3333-4333-8333-333333333333";
const preview = {
  id: selection,
  width: 1600,
  height: 1200,
  thumbnail: "data:image/jpeg;base64,AAAA",
};
const crop = { x: 0.125, y: 0.1, width: 0.75, height: 0.8 };
const ready = { id: photo, transferencia: selection };
const ok = (data: unknown) => ({ contract, ok: true, data });
const project = { purpose: "capa_projeto", owner_id: owner } as const;

it("usa o exemplo lido pelo Swift e só aplica depois da confirmação", async () => {
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok(preview))
    .mockResolvedValueOnce(ok(photo))
    .mockResolvedValueOnce(ok(photo))
    .mockResolvedValueOnce(ok(photo))
    .mockResolvedValue(ok(null));
  const api = fotosDoMac(project, { postMessage });
  const port: PortaDeRecorteNativo = api.recorte;
  expect(port.semInternet).toBe(false);
  expect(await port.escolher()).toEqual(preview);
  const result = await port.enviar(selection, crop, new AbortController().signal, vi.fn());
  expect(result).toEqual(ready);
  const file = new URL("../../../contracts/ponte-mac/v1/fotos-local.json", import.meta.url);
  expect(postMessage.mock.calls).toEqual([
    [{ contract, type: "fotos", ...project, action: "escolher" }],
    [JSON.parse(readFileSync(file, "utf8"))],
  ]);
  const expected = { id: photo, src: "/api/v1/fotos/33333333-3333-4333-8333-333333333333" };
  expect(await api.aplicar(result, null)).toEqual(expected);
  expect(await api.ler()).toEqual(expected);
  await api.remover(photo);
  expect(await api.ler()).toBeNull();
  expect(postMessage.mock.calls[2]).toEqual([
    {
      contract,
      type: "fotos",
      ...project,
      action: "aplicar",
      selection_id: selection,
      photo_id: photo,
      previous_id: null,
    },
  ]);
  expect(postMessage.mock.calls[4]).toEqual([
    { contract, type: "fotos", ...project, action: "remover", previous_id: photo },
  ]);
});

it.each([
  { purpose: "foto_perfil", owner_id: null },
  { purpose: "capa_painel", owner_id: null },
  project,
  { purpose: "capa_livro", owner_id: owner },
] as const)("separa a leitura de $purpose e aceita cancelar o seletor", async (destination) => {
  const postMessage = vi.fn().mockResolvedValue(ok(null));
  const api = fotosDoMac(destination, { postMessage });
  expect(await api.ler()).toBeNull();
  expect(await api.recorte.escolher()).toBeNull();
  expect(postMessage.mock.calls[0]).toEqual([
    { contract, type: "fotos", ...destination, action: "ler" },
  ]);
});

it("não envia destinos, referências ou coordenadas inválidos", async () => {
  const postMessage = vi.fn();
  for (const invalid of [
    { ...project, owner_id: null },
    { ...project, purpose: "foto_perfil" },
    { ...project, owner_id: "../foto" },
    { ...project, url: "file:///a" },
    { ...project, purpose: "drive" },
  ]) {
    expect(() => fotosDoMac(invalid as DestinoDaFoto, { postMessage })).toThrow();
  }
  const api = fotosDoMac(project, { postMessage });
  for (const bad of [{ x: -1 }, { y: 1 }, { width: NaN }, { height: 0 }, { bytes: "a" }]) {
    await expect(
      api.recorte.enviar(selection, { ...crop, ...bad }, new AbortController().signal, vi.fn()),
    ).rejects.toMatchObject({ codigo: "invalido" });
  }
  await expect(api.remover("")).rejects.toThrow();
  await expect(api.aplicar(ready, "../foto")).rejects.toThrow();
  expect(postMessage).not.toHaveBeenCalled();
});

it("recusa endereços, miniaturas excessivas, campos extras e confirmação alheia", async () => {
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok("https://exemplo.invalid/"))
    .mockResolvedValueOnce(
      ok({ ...preview, thumbnail: "data:image/png;base64,".padEnd(200000, "A") }),
    )
    .mockResolvedValueOnce(ok({ ...preview, path: "/tmp/nome" }))
    .mockResolvedValueOnce(ok(selection));
  const api = fotosDoMac(project, { postMessage });
  await expect(api.ler()).rejects.toThrow();
  await expect(api.recorte.escolher()).rejects.toThrow();
  await expect(api.recorte.escolher()).rejects.toThrow();
  await expect(api.aplicar(ready, null)).rejects.toThrow();
});

it("na disputa informa o conflito e não pede remoção", async () => {
  const postMessage = vi
    .fn()
    .mockResolvedValue({
      contract,
      ok: false,
      error: { code: "foto_mudou", message: "Confira a foto." },
    });
  const api = fotosDoMac(project, { postMessage });
  await expect(api.aplicar(ready, owner)).rejects.toMatchObject({ codigo: "foto_mudou" });
  expect(postMessage).toHaveBeenCalledTimes(1);
  expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ previous_id: owner }));
});

it("cancelar durante o recorte descarta apenas a seleção", async () => {
  const controller = new AbortController();
  const postMessage = vi
    .fn()
    .mockImplementationOnce(async () => {
      controller.abort();
      return ok(photo);
    })
    .mockResolvedValue(ok(null));
  const api = fotosDoMac(project, { postMessage });
  await expect(
    api.recorte.enviar(selection, crop, controller.signal, vi.fn()),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(postMessage.mock.calls[1]).toEqual([
    { contract, type: "fotos", ...project, action: "descartar", selection_id: selection },
  ]);
  expect(postMessage).toHaveBeenCalledTimes(2);
});
