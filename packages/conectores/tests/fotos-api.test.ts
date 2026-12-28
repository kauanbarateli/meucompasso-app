import { expect, it, vi } from "vitest";
import { fotosDosContatosDoGoogle } from "../google/fotos-api.ts";

/** Respostas sintéticas no formato de `people.connections.list`. */
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const FOTO = "https://lh3.googleusercontent.com/contacts/sintetica=s100";
const pessoa = (nome: string, endereco: string, foto: object | null) => ({
  resourceName: `people/c${nome.length}`,
  names: [{ metadata: { primary: true }, displayName: nome }],
  emailAddresses: [{ value: endereco }],
  photos: foto ? [{ metadata: { primary: true }, ...foto }] : [],
});
const sinal = () => new AbortController().signal;

function bancada(
  paginas: object[],
  { imagem = () => new Response(PNG, { headers: { "content-type": "image/png" } }) } = {},
) {
  const pedidos: { url: URL; credencial: string | null }[] = [];
  let momento = 0;
  const buscar = fotosDosContatosDoGoogle(
    async (requisicao) => {
      const url = new URL(requisicao.url);
      pedidos.push({ url, credencial: requisicao.headers.get("authorization") });
      if (url.hostname !== "people.googleapis.com") return imagem();
      const pagina = Number(url.searchParams.get("pageToken") ?? 0);
      return Response.json(paginas[pagina] ?? {});
    },
    () => momento,
  );
  return { buscar, pedidos, avancar: (ms: number) => (momento += ms) };
}

it("acha o contato pelo endereço, em qualquer página, e busca a imagem sem a credencial", async () => {
  const { buscar, pedidos, avancar } = bancada([
    { connections: [pessoa("Outra Pessoa", "outra@exemplo.invalid", null)], nextPageToken: "1" },
    { connections: [pessoa("Ana Silva", "Ana@exemplo.invalid", { url: FOTO })] },
  ]);
  const pedir = () => buscar("acesso-sintetico", "Ana", "ana@exemplo.invalid", sinal());

  const [primeira, junta] = await Promise.all([pedir(), pedir()]);

  expect(primeira).toEqual({ tipo: "image/png", imagem: PNG });
  expect(junta).toEqual(primeira);
  const daLista = () => pedidos.filter(({ url }) => url.hostname === "people.googleapis.com");
  // Uma leitura só para os dois pedidos, com os campos que se usam.
  expect(daLista()).toHaveLength(2);
  expect(daLista()[0]?.url.searchParams.get("personFields")).toBe("names,emailAddresses,photos");
  expect(daLista()[0]?.credencial).toBe("Bearer acesso-sintetico");
  expect(pedidos.filter(({ url }) => url.href === FOTO).map((p) => p.credencial)).toEqual([
    null,
    null,
  ]);

  // Passados os minutos, a lista é lida de novo.
  avancar(5 * 60_000);
  await pedir();
  expect(daLista()).toHaveLength(4);
});

it.each([
  [
    "a imagem padrão do Google",
    [pessoa("Ana", "ana@exemplo.invalid", { url: FOTO, default: true })],
  ],
  [
    "dois contatos com o mesmo nome",
    [
      pessoa("Ana", "ana@exemplo.invalid", { url: FOTO }),
      pessoa("ana", "outra@exemplo.invalid", null),
    ],
  ],
  [
    "um endereço de imagem fora do Google",
    [pessoa("Ana", "ana@exemplo.invalid", { url: "https://imagem.exemplo.invalid/a.png" })],
  ],
])("não associa foto com %s", async (_caso, connections) => {
  const { buscar, pedidos } = bancada([{ connections }]);

  expect(await buscar("acesso-sintetico", "Ana", "ana@exemplo.invalid", sinal())).toBeNull();
  expect(pedidos.every(({ url }) => url.hostname === "people.googleapis.com")).toBe(true);
});

it("recusa imagem grande ou de outro tipo", async () => {
  const connections = [pessoa("Ana", "ana@exemplo.invalid", { url: FOTO })];
  for (const imagem of [
    () => new Response(new Uint8Array(300_000), { headers: { "content-type": "image/png" } }),
    () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }),
    () => new Response(null, { status: 404 }),
  ]) {
    const { buscar } = bancada([{ connections }], { imagem });

    expect(await buscar("acesso-sintetico", "Ana", "ana@exemplo.invalid", sinal())).toBeNull();
  }
});

it("com mais contatos do que se lê, não prova que o nome é único e não associa", async () => {
  const connections = [pessoa("Ana", "ana@exemplo.invalid", { url: FOTO })];
  const { buscar, pedidos } = bancada(
    [1, 2, 3, 4, 5].map((proxima) => ({ connections, nextPageToken: String(proxima) })),
  );

  expect(await buscar("acesso-sintetico", "Ana", "ana@exemplo.invalid", sinal())).toBeNull();
  expect(pedidos).toHaveLength(5);
});

it("depois de uma recusa, espera antes de ler os contatos outra vez", async () => {
  let chamadas = 0;
  let momento = 0;
  const buscar = fotosDosContatosDoGoogle(
    async () => {
      chamadas++;
      return new Response(null, { status: 429 });
    },
    () => momento,
  );
  const pedir = () => buscar("acesso-sintetico", "Ana", "ana@exemplo.invalid", sinal());

  await expect(pedir()).rejects.toThrow();
  await expect(pedir()).rejects.toThrow();
  expect(chamadas).toBe(1);
  momento += 60_000;
  await expect(pedir()).rejects.toThrow();
  expect(chamadas).toBe(2);
});

it("a lista sai da memória sozinha em cinco minutos, e na hora quando mandam esquecer", async () => {
  vi.useFakeTimers();
  try {
    const { buscar } = bancada([{ connections: [] }]);
    const pedir = (acesso: string) => buscar(acesso, "Ana", "ana@exemplo.invalid", sinal());

    await pedir("acesso-a");
    expect(buscar.guardadas()).toBe(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(buscar.guardadas()).toBe(0);

    await pedir("acesso-a");
    buscar.esquecer();
    expect(buscar.guardadas()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it("há teto de listas guardadas e de tamanho de cada uma", async () => {
  const muitas = bancada([{ connections: [] }]);
  for (let i = 0; i < 25; i++)
    await muitas.buscar(`acesso-${i}`, "Ana", "ana@exemplo.invalid", sinal());
  expect(muitas.buscar.guardadas()).toBe(20);

  const ana = pessoa("Ana Silva", "ana@exemplo.invalid", { url: FOTO });
  const enorme = bancada([
    { connections: [ana, pessoa("x".repeat(2_100_000), "x@exemplo.invalid", null)] },
  ]);
  expect(await enorme.buscar("a", "Ana", "ana@exemplo.invalid", sinal())).toBeNull();
});
