import { expect, it, vi } from "vitest";
import {
  concluirCodigoDoSeletor,
  conferirSelecaoDoGoogle,
  consultarArquivoDoGoogle,
  enderecoDoSeletorDoGoogle,
  listarArquivosDoGoogle,
  listarUnidadesDoGoogle,
} from "../google/drive.ts";
import { criarDriveSimulado } from "../google/simulador-drive.ts";

const sinal = () => new AbortController().signal;
const arquivos = [
  { id: "a1", nome: "Relatório", tipo: "application/pdf", pasta: "root", unidade: null },
  { id: "a2", nome: "Relatório", tipo: "application/pdf", pasta: "root", unidade: null },
] as const;

it("separa duas contas e não vaza o nome de uma na resposta da outra", async () => {
  const fake = criarDriveSimulado([
    { acesso: "acesso-a", arquivos: [arquivos[0]], unidades: [], amplo: true, selecionados: [] },
    { acesso: "acesso-b", arquivos: [arquivos[1]], unidades: [], amplo: true, selecionados: [] },
  ]);
  const ler = (acesso: string) =>
    listarArquivosDoGoogle({
      acesso,
      modo: "amplo",
      sinal: sinal(),
      transportar: fake.transportar,
    });
  expect((await ler("acesso-a")).arquivos.map((item) => item.id)).toEqual(["a1"]);
  expect((await ler("acesso-b")).arquivos.map((item) => item.id)).toEqual(["a2"]);
  expect(fake.pedidos().every((pedido) => pedido.metodo === "GET")).toBe(true);
});

it("com escopo de seleção só lê arquivo autorizado e não habilita busca ampla", async () => {
  const fake = criarDriveSimulado([
    { acesso: "a", arquivos, unidades: [], amplo: false, selecionados: ["a1"] },
  ]);
  const pedido = { acesso: "a", sinal: sinal(), transportar: fake.transportar };
  await expect(consultarArquivoDoGoogle({ ...pedido, id: "a1" })).resolves.toMatchObject({
    situacao: "disponivel",
    arquivo: { id: "a1" },
  });
  await expect(consultarArquivoDoGoogle({ ...pedido, id: "a2" })).resolves.toEqual({
    situacao: "indisponivel",
  });
  await expect(listarArquivosDoGoogle({ ...pedido, modo: "selecionados" })).rejects.toThrow();
  await expect(listarUnidadesDoGoogle({ ...pedido, modo: "selecionados" })).rejects.toThrow();
});

it("uma revogação não afeta outra conta e não retorna nome antigo", async () => {
  const fake = criarDriveSimulado([
    { acesso: "a", arquivos: [arquivos[0]], unidades: [], amplo: true, selecionados: [] },
    { acesso: "b", arquivos: [arquivos[1]], unidades: [], amplo: true, selecionados: [] },
  ]);
  fake.revogar("a");
  await expect(
    consultarArquivoDoGoogle({
      acesso: "a",
      id: "a1",
      sinal: sinal(),
      transportar: fake.transportar,
    }),
  ).rejects.toThrow();
  await expect(
    consultarArquivoDoGoogle({
      acesso: "b",
      id: "a2",
      sinal: sinal(),
      transportar: fake.transportar,
    }),
  ).resolves.toMatchObject({ situacao: "disponivel", arquivo: { nome: "Relatório" } });
});

it("lista unidade compartilhada, pagina e escapa busca e pasta sem repassar nome no erro", async () => {
  const chamadas: Request[] = [];
  const transportar = vi.fn(async (pedido: Request) => {
    chamadas.push(pedido);
    if (new URL(pedido.url).pathname.endsWith("/drives"))
      return Response.json({ drives: [{ id: "d1", name: "Time" }], nextPageToken: "proxima" });
    return Response.json({ files: [], incompleteSearch: false });
  });
  const comum = { acesso: "segredo", modo: "amplo" as const, sinal: sinal(), transportar };
  await expect(listarUnidadesDoGoogle(comum)).resolves.toMatchObject({
    unidades: [{ id: "d1", nome: "Time" }],
    proxima: "proxima",
  });
  await listarArquivosDoGoogle({ ...comum, pasta: "folder-1", nome: "O'Brien\\x", unidade: "d1" });
  const segundaChamada = chamadas[1];
  if (!segundaChamada) throw new Error("A busca não foi enviada.");
  const url = new URL(segundaChamada.url);
  expect(url.searchParams.get("q")).toContain("name contains 'O\\'Brien\\\\x'");
  expect(url.searchParams.get("includeItemsFromAllDrives")).toBe("true");
  expect(url.searchParams.get("driveId")).toBe("d1");
  expect(chamadas.every((pedido) => pedido.method === "GET" && pedido.redirect === "error")).toBe(
    true,
  );
  const falha = async () => {
    throw new Error("segredo Relatório");
  };
  await expect(listarArquivosDoGoogle({ ...comum, transportar: falha })).rejects.toThrow(
    "Não foi possível consultar o Google Drive.",
  );
});

it("não apresenta busca incompleta como completa nem aceita link de origem insegura", async () => {
  const comum = { acesso: "a", modo: "amplo" as const, sinal: sinal() };
  await expect(
    listarArquivosDoGoogle({
      ...comum,
      transportar: async () => Response.json({ files: [], incompleteSearch: true }),
    }),
  ).rejects.toThrow();
  await expect(
    consultarArquivoDoGoogle({
      acesso: "a",
      id: "a1",
      sinal: sinal(),
      transportar: async () =>
        Response.json({
          id: "a1",
          name: "Teste",
          mimeType: "text/plain",
          webViewLink: "https://atacante.invalid/",
        }),
    }),
  ).resolves.toMatchObject({
    situacao: "disponivel",
    arquivo: { link: "https://drive.google.com/open?id=a1" },
  });
});

it("seleção feita em outra conta é só palpite: a credencial verificada rejeita o arquivo alheio", async () => {
  const fake = criarDriveSimulado([
    {
      acesso: "verificada-a",
      arquivos: [arquivos[0]],
      unidades: [],
      amplo: false,
      selecionados: ["a1"],
    },
    {
      acesso: "verificada-b",
      arquivos: [arquivos[1]],
      unidades: [],
      amplo: false,
      selecionados: ["a2"],
    },
  ]);
  const resultado = await conferirSelecaoDoGoogle({
    acesso: "verificada-a",
    ids: ["a2", "a1", "a1"],
    sinal: sinal(),
    transportar: fake.transportar,
  });
  expect(resultado.aceitos.map((item) => item.id)).toEqual(["a1"]);
  expect(resultado.recusados).toEqual(["a2"]);
  expect(fake.pedidos()).toHaveLength(2);
  expect(fake.pedidos().every((pedido) => pedido.metodo === "GET")).toBe(true);
});

it("o seletor usa só drive.file, PKCE e estado e nunca recebe token", () => {
  const endereco = new URL(
    enderecoDoSeletorDoGoogle({
      cliente: "cliente-sintetico",
      retorno: "https://app.exemplo.invalid/retorno",
      estado: "e".repeat(43),
      desafio: "d".repeat(43),
    }),
  );
  expect(endereco.origin).toBe("https://accounts.google.com");
  expect(endereco.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/drive.file");
  expect(endereco.searchParams.get("trigger_onepick")).toBe("true");
  expect(endereco.searchParams.get("code_challenge_method")).toBe("S256");
  expect(endereco.searchParams.has("access_token")).toBe(false);
  expect(() =>
    enderecoDoSeletorDoGoogle({
      cliente: "c",
      retorno: "http://fora.invalid/retorno",
      estado: "e".repeat(43),
      desafio: "d".repeat(43),
    }),
  ).toThrow();
});

it("cursor do simulador pertence à conta e à mesma busca", async () => {
  const fake = criarDriveSimulado(
    [
      { acesso: "a", arquivos, unidades: [], amplo: true, selecionados: [] },
      { acesso: "b", arquivos, unidades: [], amplo: true, selecionados: [] },
    ],
    1,
  );
  const primeiro = await listarArquivosDoGoogle({
    acesso: "a",
    modo: "amplo",
    sinal: sinal(),
    transportar: fake.transportar,
  });
  expect(primeiro.arquivos.map((item) => item.id)).toEqual(["a1"]);
  if (!primeiro.proxima) throw new Error("Faltou a segunda página.");
  const pagina = primeiro.proxima;
  const segundo = await listarArquivosDoGoogle({
    acesso: "a",
    modo: "amplo",
    pagina,
    sinal: sinal(),
    transportar: fake.transportar,
  });
  expect(segundo.arquivos.map((item) => item.id)).toEqual(["a2"]);
  await expect(
    listarArquivosDoGoogle({
      acesso: "b",
      modo: "amplo",
      pagina,
      sinal: sinal(),
      transportar: fake.transportar,
    }),
  ).rejects.toThrow();
});

it("troca o código do seletor no servidor e descarta a credencial sem revogar", async () => {
  const pedidos: Request[] = [];
  const transportar = async (pedido: Request) => {
    pedidos.push(pedido);
    return Response.json({
      access_token: "token-descartado",
      refresh_token: "renovacao-descartada",
    });
  };
  const resultado = await concluirCodigoDoSeletor({
    cliente: "cliente",
    segredo: "segredo",
    retorno: "https://app.exemplo.invalid/retorno",
    codigo: "codigo",
    verificador: "v".repeat(43),
    sinal: sinal(),
    transportar,
  });
  expect(resultado).toBeUndefined();
  expect(pedidos).toHaveLength(1);
  expect(pedidos[0]?.url).toBe("https://oauth2.googleapis.com/token");
  expect(pedidos[0]?.method).toBe("POST");
  expect(pedidos[0]?.redirect).toBe("error");
});

it("a navegação, a pesquisa e a seleção nunca alteram o Drive do Google", async () => {
  const fake = criarDriveSimulado([
    {
      acesso: "a",
      amplo: true,
      selecionados: ["a1"],
      arquivos: [
        ...arquivos,
        {
          id: "pasta",
          nome: "Pasta",
          tipo: "application/vnd.google-apps.folder",
          pasta: "root",
          unidade: null,
        },
        {
          id: "compartilhado",
          nome: "Dentro",
          tipo: "text/plain",
          pasta: "pasta",
          unidade: "equipe",
        },
      ],
      unidades: [{ id: "equipe", nome: "Equipe" }],
    },
  ]);
  const comum = {
    acesso: "a",
    modo: "amplo" as const,
    sinal: sinal(),
    transportar: fake.transportar,
  };
  await listarUnidadesDoGoogle(comum);
  await listarArquivosDoGoogle({ ...comum, pasta: "pasta", unidade: "equipe", nome: "Dentro" });
  await consultarArquivoDoGoogle({ ...comum, id: "a1" });
  await conferirSelecaoDoGoogle({ ...comum, ids: ["a1", "ausente"] });
  expect(fake.pedidos().length).toBeGreaterThan(0);
  expect(fake.pedidos().every(({ metodo }) => metodo === "GET")).toBe(true);
});
