import { driveDoMac } from "@app/cliente/mac";
import { describe, expect, it, vi } from "vitest";
import { criarRecorteDoMac } from "../pacote/imagem-no-mac.ts";

const id = "11111111-1111-4111-8111-111111111111";
const transferencia = "22222222-2222-4222-8222-222222222222";
const recorte = { x: 0, y: 0, width: 1, height: 0.5 };

describe("imagem no Mac", () => {
  it.each(["jpeg", "png"])("aceita a miniatura em %s", async (tipo) => {
    const data = `data:image/${tipo};base64,AAAA`;
    const drive = driveDoMac({
      postMessage: async () => ({ contract: "ponte-mac/v1", ok: true, data }),
    });
    await expect(drive.lerImagem(id)).resolves.toBe(data);
  });
  it.each(["jpeg", "png"])("aceita a escolha com prévia em %s", async (tipo) => {
    const escolhida = { id, width: 10, height: 10, thumbnail: `data:image/${tipo};base64,AAAA` };
    const drive = driveDoMac({
      postMessage: async () => ({ contract: "ponte-mac/v1", ok: true, data: escolhida }),
    });
    await expect(drive.escolherImagem()).resolves.toEqual(escolhida);
  });
  it("envia só identificador e coordenadas, e espera concluir antes de associar", async () => {
    const pedir = vi.fn(async (mensagem: unknown) => {
      const tipo = (mensagem as { type: string }).type;
      if (tipo === "recortarImagem")
        return { contract: "ponte-mac/v1", ok: true, data: transferencia };
      if (tipo === "estadoDaTransferencia")
        return {
          contract: "ponte-mac/v1",
          ok: true,
          data: { stage: "concluida", bytes: 1, total: 1, object_id: id },
        };
      return { contract: "ponte-mac/v1", ok: true, data: null };
    });
    const porta = criarRecorteDoMac({ postMessage: pedir }, "capa_painel");
    const resultado = await porta.enviar(id, recorte, new AbortController().signal, () => {});
    expect(resultado).toEqual({ id, transferencia });
    expect(pedir.mock.calls[0]?.[0]).toEqual({
      contract: "ponte-mac/v1",
      type: "recortarImagem",
      selection_id: id,
      ...recorte,
      purpose: "capa_painel",
    });
  });
  it("manda o projeto como a tela o via só na capa de projeto", async () => {
    const pedir = vi.fn(async (mensagem: unknown) => {
      const tipo = (mensagem as { type: string }).type;
      const data =
        tipo === "recortarImagem"
          ? transferencia
          : { stage: "concluida", bytes: 1, total: 1, object_id: id };
      return { contract: "ponte-mac/v1", ok: true, data };
    });
    const porta = criarRecorteDoMac({ postMessage: pedir }, "capa_projeto");
    const projeto = { id: transferencia, version: 3, cover_id: null, pending_cover_id: null };
    await porta.enviar(id, recorte, new AbortController().signal, () => {}, projeto);
    expect(pedir.mock.calls[0]?.[0]).toEqual({
      contract: "ponte-mac/v1",
      type: "recortarImagem",
      selection_id: id,
      ...recorte,
      purpose: "capa_projeto",
      project: projeto,
    });
  });
  it("manda o livro como a tela o via só na capa de livro", async () => {
    const pedir = vi.fn(async (mensagem: unknown) => {
      const tipo = (mensagem as { type: string }).type;
      const data =
        tipo === "recortarImagem"
          ? transferencia
          : { stage: "concluida", bytes: 1, total: 1, object_id: id };
      return { contract: "ponte-mac/v1", ok: true, data };
    });
    const porta = criarRecorteDoMac({ postMessage: pedir }, "capa_livro");
    const livro = { id: transferencia, version: 3, photo_id: null, pending_photo_id: null };
    await porta.enviar(id, recorte, new AbortController().signal, () => {}, livro);
    expect(pedir.mock.calls[0]?.[0]).toEqual({
      contract: "ponte-mac/v1",
      type: "recortarImagem",
      selection_id: id,
      ...recorte,
      purpose: "capa_livro",
      book: livro,
    });
  });
  it("descarta a seleção nativa ao sair antes do envio", async () => {
    const pedir = vi.fn(async () => ({ contract: "ponte-mac/v1", ok: true, data: null }));
    const porta = criarRecorteDoMac({ postMessage: pedir }, "foto_perfil");
    await porta.descartar(id);
    expect(pedir).toHaveBeenCalledWith({
      contract: "ponte-mac/v1",
      type: "descartarImagem",
      selection_id: id,
    });
  });
});

describe("interrupção da imagem", () => {
  it("cancela a transferência quando a conta sai durante o recorte nativo", async () => {
    let responder: (valor: unknown) => void = () => {
      throw new Error("recorte não iniciado");
    };
    const pedir = vi.fn((mensagem: unknown) => {
      const tipo = (mensagem as { type: string }).type;
      if (tipo === "recortarImagem")
        return new Promise<unknown>((resolve) => {
          responder = resolve;
        });
      return Promise.resolve({ contract: "ponte-mac/v1", ok: true, data: null });
    });
    const porta = criarRecorteDoMac({ postMessage: pedir }, "foto_perfil");
    const controle = new AbortController();
    const envio = porta.enviar(id, recorte, controle.signal, () => {});
    controle.abort();
    responder({ contract: "ponte-mac/v1", ok: true, data: transferencia });
    await expect(envio).rejects.toMatchObject({ name: "AbortError" });
    expect(pedir).toHaveBeenCalledWith({
      contract: "ponte-mac/v1",
      type: "cancelarTransferencia",
      transfer_id: transferencia,
    });
  });
  it("avisa e repete a mesma transferência quando falta rede", async () => {
    vi.useFakeTimers();
    try {
      let consultas = 0;
      const pedir = vi.fn(async (mensagem: unknown) => {
        const tipo = (mensagem as { type: string }).type;
        if (tipo === "recortarImagem" || tipo === "iniciarEnvio")
          return { contract: "ponte-mac/v1", ok: true, data: transferencia };
        if (tipo === "estadoDaTransferencia") {
          consultas++;
          return {
            contract: "ponte-mac/v1",
            ok: true,
            data:
              consultas === 1
                ? {
                    stage: "falhou",
                    bytes: 0,
                    total: 1,
                    error: { code: "sem_internet", message: "Sem internet." },
                  }
                : { stage: "concluida", bytes: 1, total: 1, object_id: id },
          };
        }
        return { contract: "ponte-mac/v1", ok: true, data: null };
      });
      const avisar = vi.fn();
      const porta = criarRecorteDoMac({ postMessage: pedir }, "foto_perfil");
      const envio = porta.enviar(id, recorte, new AbortController().signal, avisar);
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(envio).resolves.toEqual({ id, transferencia });
      expect(avisar).toHaveBeenCalledWith(expect.stringContaining("espera"));
      expect(pedir).toHaveBeenCalledWith({
        contract: "ponte-mac/v1",
        type: "iniciarEnvio",
        transfer_id: transferencia,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("imagem que parou", () => {
  function pontePorEstados(estados: unknown[]) {
    return vi.fn(async (mensagem: unknown) => {
      const tipo = (mensagem as { type: string }).type;
      const data =
        tipo === "recortarImagem" || tipo === "iniciarEnvio"
          ? transferencia
          : tipo === "estadoDaTransferencia"
            ? estados.shift()
            : null;
      return { contract: "ponte-mac/v1", ok: true, data };
    });
  }
  const falhou = (code: string, message: string) => ({
    stage: "falhou",
    bytes: 0,
    total: 1,
    error: { code, message },
  });
  const concluida = { stage: "concluida", bytes: 1, total: 1, object_id: id };
  const tipos = (pedir: ReturnType<typeof pontePorEstados>) =>
    pedir.mock.calls.map(([mensagem]) => (mensagem as { type: string }).type);
  // Capa de livro só sai com o livro como a tela o via.
  const livro = { id, version: 1, photo_id: null, pending_photo_id: null };
  const enviar = (porta: ReturnType<typeof criarRecorteDoMac>) =>
    porta.enviar(id, recorte, new AbortController().signal, () => {}, livro);

  it("diz conflito com a palavra que a tela do livro entende", async () => {
    const pedir = pontePorEstados([falhou("conflito", "Mudou em outro aparelho.")]);
    const porta = criarRecorteDoMac({ postMessage: pedir }, "capa_livro");
    await expect(enviar(porta)).rejects.toThrow(/^conflito$/);
  });
  it("ao tentar de novo, retoma a mesma transferência", async () => {
    const pedir = pontePorEstados([falhou("indisponivel", "Serviço indisponível."), concluida]);
    const porta = criarRecorteDoMac({ postMessage: pedir }, "capa_livro");
    await expect(enviar(porta)).rejects.toThrow("Serviço indisponível.");
    await expect(enviar(porta)).resolves.toEqual({ id, transferencia });
    expect(tipos(pedir)).toEqual([
      "recortarImagem",
      "estadoDaTransferencia",
      "iniciarEnvio",
      "estadoDaTransferencia",
    ]);
  });
});
