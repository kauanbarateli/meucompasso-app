// @vitest-environment node
import { readFileSync } from "node:fs";
import { notasDoMac } from "@app/cliente/mac";
import { expect, it, vi } from "vitest";

const header = { contract: "ponte-mac/v1", type: "notas" };
const ok = (data: unknown) => ({ contract: header.contract, ok: true, data });
const soma = "a".repeat(64);
const caminho = "Caderno/Sol.md";
const nota = { caminho, bytes: 4, soma, modificado: 1_700_000_000_125 };

it("envia a mesma criação que o Swift lê no contrato local", async () => {
  const file = new URL("../../../contracts/ponte-mac/v1/notas.exemplos.json", import.meta.url);
  const postMessage = vi.fn().mockResolvedValue(ok({ soma }));
  await notasDoMac({ postMessage }).gravar("Oficina/Janela.md", "# Janela", null);
  expect(postMessage).toHaveBeenCalledWith(JSON.parse(readFileSync(file, "utf8")));
});

it("consulta, escolhe e mostra sem indicar uma pasta do Mac", async () => {
  const pasta = { estado: "disponivel", nome: "Notas", interna: false };
  const postMessage = vi.fn().mockResolvedValueOnce(ok(pasta)).mockResolvedValue(ok(null));
  const api = notasDoMac({ postMessage });
  expect(await api.situacao()).toEqual(pasta);
  expect(await api.escolher()).toBeNull();
  await api.mostrar();
  expect(postMessage.mock.calls).toEqual(
    ["situacao", "escolher", "mostrar"].map((action) => [{ ...header, action }]),
  );
});

it("lê a última página e preserva uma letra dividida entre dois blocos", async () => {
  const id = "01990000-0000-7000-8000-000000000011";
  const outra = { ...nota, caminho: ".excluidas/Outra.md" };
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok({ arquivos: [nota], proxima: id }))
    .mockResolvedValueOnce(ok({ arquivos: [outra], proxima: null }))
    .mockResolvedValueOnce(ok({ soma, bytes: 4, conteudo: "8J8=" }))
    .mockResolvedValueOnce(ok({ soma, bytes: 4, conteudo: "jIo=" }));
  const api = notasDoMac({ postMessage });
  expect(await api.listar()).toEqual([nota, outra]);
  expect(await api.ler(caminho)).toEqual({ texto: "🌊", soma, bytes: 4 });
  expect(postMessage.mock.calls.at(-1)).toEqual([
    { ...header, action: "ler", caminho, inicio: 2, soma },
  ]);
});

it("só cria com soma nula, move e apaga com a soma que viu", async () => {
  const postMessage = vi.fn().mockResolvedValueOnce(ok({ soma })).mockResolvedValue(ok(null));
  const api = notasDoMac({ postMessage });
  const destino = ".excluidas/Sol.md";
  expect(await api.gravar(caminho, "🌊", null)).toEqual({ soma });
  await api.mover(caminho, destino, soma);
  await api.apagar(destino, soma);
  expect(postMessage.mock.calls).toEqual([
    [{ ...header, action: "gravar", caminho, conteudo: "8J+Mig==", soma: null }],
    [{ ...header, action: "mover", caminho, destino, soma }],
    [{ ...header, action: "apagar", caminho: destino, soma }],
  ]);
});

it("recusa caminho externo, exclusão de ativa e escrita acima de 512 KiB antes da ponte", async () => {
  const postMessage = vi.fn();
  const api = notasDoMac({ postMessage });
  for (const path of ["../A.md", "/A.md", "a/../A.md", "c//A.md", "a.txt", ".obsidian/A.md"]) {
    await expect(api.ler(path)).rejects.toMatchObject({ codigo: "invalido" });
    await expect(api.mover(caminho, path, soma)).rejects.toMatchObject({ codigo: "invalido" });
  }
  await expect(api.apagar(caminho, soma)).rejects.toMatchObject({ codigo: "invalido" });
  await expect(api.gravar(caminho, "á".repeat(262145), soma)).rejects.toMatchObject({
    codigo: "somente_leitura",
  });
  expect(postMessage).not.toHaveBeenCalled();
});

it("não converte pasta ausente em lista vazia nem repete a gravação em conflito", async () => {
  const postMessage = vi.fn();
  const api = notasDoMac({ postMessage });
  for (const code of ["pasta_ausente", "arquivo_mudou"]) {
    postMessage.mockResolvedValueOnce({
      contract: header.contract,
      ok: false,
      error: { code, message: "Aviso" },
    });
    await expect(
      code === "pasta_ausente" ? api.listar() : api.gravar(caminho, "Outra", soma),
    ).rejects.toMatchObject({ codigo: code });
  }
  expect(postMessage).toHaveBeenCalledTimes(2);
});

it("descarta lista inválida e blocos de duas versões", async () => {
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok({ arquivos: [{ ...nota, caminho: "/A.md" }], proxima: null }))
    .mockResolvedValueOnce(ok({ soma, bytes: 4, conteudo: "8J8=" }))
    .mockResolvedValueOnce(ok({ soma: "b".repeat(64), bytes: 4, conteudo: "jIo=" }));
  const api = notasDoMac({ postMessage });
  await expect(api.listar()).rejects.toMatchObject({ codigo: "sem_resposta" });
  await expect(api.ler(caminho)).rejects.toMatchObject({ codigo: "arquivo_mudou" });
});

it("avisa a mudança e encerra uma só observação ao sair", () => {
  const events = new EventTarget();
  vi.stubGlobal("addEventListener", events.addEventListener.bind(events));
  vi.stubGlobal("removeEventListener", events.removeEventListener.bind(events));
  try {
    const postMessage = vi.fn().mockResolvedValue(ok(null));
    const changed = vi.fn();
    const stop = notasDoMac({ postMessage }).observar(changed);
    events.dispatchEvent(new Event("casca:notasAlteradas"));
    stop();
    stop();
    events.dispatchEvent(new Event("casca:notasAlteradas"));
    expect(changed).toHaveBeenCalledTimes(1);
    const id = postMessage.mock.calls[0]?.[0].id;
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(postMessage.mock.calls).toEqual([
      [{ ...header, action: "observar", id }],
      [{ ...header, action: "parar", id }],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("um nome incompatível na resposta antiga não impede a leitura das outras notas", async () => {
  const antiga = { caminho, bytes: 4, soma };
  const arquivos = [antiga, { ...antiga, caminho: "A:B.md" }, { ...antiga, caminho: "C\\D.md" }];
  const postMessage = vi.fn().mockResolvedValue(ok({ arquivos, proxima: null }));
  expect((await notasDoMac({ postMessage }).listar()).map((item) => item.caminho)).toEqual([
    caminho,
  ]);
});

it("percorre as pastas, cria, renomeia, remove e pede o editor padrão", async () => {
  const cursor = "01990000-0000-7000-8000-000000000011";
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok({ pastas: ["Dia", "Dia/Filho"], proxima: cursor }))
    .mockResolvedValueOnce(ok({ pastas: ["Vazia"], proxima: null }))
    .mockResolvedValue(ok(null));
  const api = notasDoMac({ postMessage });
  expect(await api.pastas()).toEqual(["Dia", "Dia/Filho", "Vazia"]);
  await api.criarPasta("Nova");
  await api.renomearPasta("Nova", "Outra");
  await api.removerPasta("Outra");
  await api.abrirFora(caminho);
  expect(postMessage.mock.calls).toEqual([
    [{ ...header, action: "pastas", cursor: null }],
    [{ ...header, action: "pastas", cursor }],
    [{ ...header, action: "criarPasta", nome: "Nova" }],
    [{ ...header, action: "renomearPasta", nome: "Nova", novo: "Outra" }],
    [{ ...header, action: "removerPasta", nome: "Outra" }],
    [{ ...header, action: "abrirFora", caminho }],
  ]);
});

it("barra nomes externos, ocultos e inválidos antes de pedir ao Mac", async () => {
  const postMessage = vi.fn();
  const api = notasDoMac({ postMessage });
  const invalid = { codigo: "invalido" };
  for (const name of [
    "",
    ".excluidas",
    ".oculto",
    "..",
    "/a",
    "a/../b",
    "a:b",
    "a\\b",
    "a\u2028b",
  ]) {
    await expect(api.criarPasta(name)).rejects.toMatchObject(invalid);
    await expect(api.removerPasta(name)).rejects.toMatchObject(invalid);
    await expect(api.renomearPasta(name, "Ok")).rejects.toMatchObject(invalid);
    await expect(api.renomearPasta("Ok", name)).rejects.toMatchObject(invalid);
  }
  await expect(api.criarPasta("Dia/Filho")).rejects.toMatchObject(invalid);
  for (const path of ["../A.md", "/A.md", "A.txt", ".obsidian/A.md", "A:B.md"]) {
    await expect(api.abrirFora(path)).rejects.toMatchObject(invalid);
  }
  expect(postMessage).not.toHaveBeenCalled();
});

it("recusa horários inválidos, pastas ocultas e cursores repetidos", async () => {
  const page = { pastas: ["A"], proxima: "01990000-0000-7000-8000-000000000011" };
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok({ arquivos: [{ ...nota, modificado: "ontem" }], proxima: null }))
    .mockResolvedValueOnce(ok({ pastas: [".excluidas"], proxima: null }))
    .mockResolvedValue(ok(page));
  const api = notasDoMac({ postMessage });
  await expect(api.listar()).rejects.toMatchObject({ codigo: "sem_resposta" });
  await expect(api.pastas()).rejects.toMatchObject({ codigo: "sem_resposta" });
  await expect(api.pastas()).rejects.toMatchObject({ codigo: "sem_resposta" });
  expect(postMessage).toHaveBeenCalledTimes(4);
});

it("distingue Latin-1 e UTF-8 truncado de falha no transporte", async () => {
  const postMessage = vi.fn();
  const api = notasDoMac({ postMessage });
  for (const bytes of ["Caf\xe9\n", "Caf\xc3"]) {
    postMessage.mockResolvedValueOnce(ok({ soma, bytes: bytes.length, conteudo: btoa(bytes) }));
    await expect(api.ler(caminho)).rejects.toMatchObject({ codigo: "invalido" });
  }
  postMessage
    .mockResolvedValueOnce(ok({ soma, bytes: 1, conteudo: "!" }))
    .mockResolvedValueOnce(ok({ soma, bytes: 2, conteudo: btoa("Caf\xe9\n") }))
    .mockRejectedValueOnce(new Error("canal fechado"));
  for (let i = 0; i < 3; i++) {
    await expect(api.ler(caminho)).rejects.toMatchObject({ codigo: "sem_resposta" });
  }
});

it("lê notas, pastas e caminhos sem acesso na mesma varredura paginada", async () => {
  const cursor = "01990000-0000-7000-8000-000000000011";
  const inicio = { arquivos: [], pastas: [], inacessiveis: ["Caderno/A.md"], proxima: cursor };
  const fim = {
    arquivos: [nota],
    pastas: ["Caderno"],
    inacessiveis: [".excluidas", "Outra"],
    proxima: null,
  };
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok(inicio))
    .mockResolvedValueOnce(ok(fim))
    .mockResolvedValueOnce(ok(fim));
  const api = notasDoMac({ postMessage });
  expect(await api.inventario()).toEqual({
    arquivos: [nota],
    pastas: ["Caderno"],
    inacessiveis: ["Caderno/A.md", ".excluidas", "Outra"],
  });
  expect(postMessage.mock.calls).toEqual(
    [null, cursor].map((cursor) => [{ ...header, action: "listar", cursor }]),
  );
  expect(await api.listar()).toEqual([nota]);
});

it("recusa lacunas inválidas e páginas que mudam de formato", async () => {
  const page = { arquivos: [nota], pastas: [], inacessiveis: [], proxima: null };
  const postMessage = vi.fn();
  const api = notasDoMac({ postMessage });
  for (const inacessiveis of [["../Outra"], [".excluidas/../A"], Array(100).fill("A"), null]) {
    postMessage.mockResolvedValueOnce(ok({ ...page, inacessiveis }));
    await expect(api.inventario()).rejects.toMatchObject({ codigo: "sem_resposta" });
  }
  postMessage
    .mockResolvedValueOnce(ok({ ...page, proxima: "01990000-0000-7000-8000-000000000011" }))
    .mockResolvedValueOnce(ok({ arquivos: [], proxima: null }));
  await expect(api.inventario()).rejects.toMatchObject({ codigo: "sem_resposta" });
});

it("lê cadernos separadamente só com o formato antigo", async () => {
  const postMessage = vi
    .fn()
    .mockResolvedValueOnce(ok({ arquivos: [nota], proxima: null }))
    .mockResolvedValueOnce(ok({ pastas: ["Caderno"], proxima: null }));
  expect(await notasDoMac({ postMessage }).inventario()).toEqual({
    arquivos: [nota],
    pastas: ["Caderno"],
    inacessiveis: [],
  });
});
