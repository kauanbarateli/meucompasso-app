// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { localStore } from "../local/pagina/armazem.ts";

const revision = "01990000-0000-7000-8000-000000000011";
const other = "01990000-0000-7000-8000-000000000012";
const contract = "ponte-mac/v1";
const data = (value: unknown) => ({ contract, ok: true, data: value });
const row = {
  id: `copia.prova~${revision}`,
  valor: { type: "prova", entity_id: revision, version: 1, fields: { title: "Exemplo" } },
};

describe("porta do app sem conta", () => {
  it("lê uma revisão inteira e só usa as duas operações do motor", async () => {
    const postMessage = vi
      .fn()
      .mockResolvedValueOnce(data({ revisao: revision, linhas: [row], proxima: row.id }))
      .mockResolvedValueOnce(data({ revisao: revision, linhas: [], proxima: null }))
      .mockResolvedValueOnce(data({ revisao: other }));
    const store = localStore({ postMessage });
    expect(await store.carregar()).toEqual({ revisao: revision, linhas: [row] });
    const changes = [{ tipo: "gravar" as const, ...row }];
    expect(await store.gravar(revision, changes)).toBe(other);
    const header = { contract, type: "copia" };
    expect(postMessage.mock.calls).toEqual([
      [{ ...header, action: "motorLer", revisao: null, depois: null }],
      [{ ...header, action: "motorLer", revisao: revision, depois: row.id }],
      [{ ...header, action: "motorGravar", revisao: revision, mudancas: changes }],
    ]);
  });

  it("descarta a leitura se a revisão mudar no meio", async () => {
    const postMessage = vi
      .fn()
      .mockResolvedValueOnce(data({ revisao: revision, linhas: [row], proxima: row.id }))
      .mockResolvedValueOnce(data({ revisao: other, linhas: [], proxima: null }));
    await expect(localStore({ postMessage }).carregar()).rejects.toMatchObject({
      codigo: "copia_mudou",
    });
  });

  it.each(["chave_perdida", "versao_mais_nova", "banco_ilegivel"])(
    "avisa a janela antes do executor sobre %s",
    async (code) => {
      const onIssue = vi.fn();
      const postMessage = vi
        .fn()
        .mockResolvedValue({ contract, ok: false, error: { code, message: "Aviso" } });
      await expect(localStore({ postMessage }, onIssue).carregar()).rejects.toMatchObject({
        codigo: code,
      });
      expect(onIssue).toHaveBeenCalledWith(code);
    },
  );

  it("propaga o aviso da chave e não promete gravação sem resposta", async () => {
    const postMessage = vi
      .fn()
      .mockResolvedValueOnce({
        contract,
        ok: false,
        error: { code: "chave_perdida", message: "Falta a chave." },
      })
      .mockRejectedValueOnce(new Error("interrompido"));
    const store = localStore({ postMessage });
    await expect(store.carregar()).rejects.toMatchObject({
      codigo: "chave_perdida",
      message: "Falta a chave.",
    });
    await expect(store.gravar(revision, [{ tipo: "gravar", ...row }])).rejects.toMatchObject({
      codigo: "sem_resposta",
    });
  });
});
