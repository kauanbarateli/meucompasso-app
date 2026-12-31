import { beforeEach, expect, it, vi } from "vitest";

const { pedir, enviar, finalizar } = vi.hoisted(() => ({
  pedir: vi.fn(),
  enviar: vi.fn(),
  finalizar: vi.fn(),
}));
vi.mock("../telas/drive-web.tsx", () => ({
  criarPorta: () => ({ pedir, enviar, finalizar }),
  origemDosBytes: (endereco: string) => new URL(endereco),
}));

import { criarFotosDoPerfil } from "../telas/foto-perfil.ts";

beforeEach(() => {
  vi.clearAllMocks();
  pedir.mockResolvedValue({
    id: "objeto",
    version_id: "versao",
    upload_url: "https://storage.exemplo.invalid/foto",
    upload_headers: {},
  });
  enviar.mockResolvedValue(undefined);
  finalizar.mockResolvedValue(undefined);
});

it("retoma a mesma finalização depois de perder a resposta, sem reenviar os bytes", async () => {
  let numero = 0;
  const porta = criarFotosDoPerfil("conta-sintetica", () => `id-${++numero}`);
  const foto = new File(["imagem sintética"], "foto.jpg", { type: "image/jpeg" });
  finalizar.mockRejectedValueOnce(new Error("Sem resposta"));
  await expect(porta.enviar(foto)).rejects.toThrow("Sem resposta");
  expect(await porta.enviar(foto)).toBe("objeto");
  expect(pedir).toHaveBeenCalledTimes(1);
  expect(enviar).toHaveBeenCalledTimes(1);
  expect(finalizar).toHaveBeenCalledTimes(2);
  expect(finalizar.mock.calls[1]?.[0]).toEqual(finalizar.mock.calls[0]?.[0]);
  expect(pedir.mock.calls[0]?.[0]).toMatchObject({ purpose: "foto_perfil" });
});
