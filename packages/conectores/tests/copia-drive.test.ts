import { expect, it } from "vitest";
import {
  baixarCopiaDoGoogle,
  exportarCopiaDoGoogle,
  metadadosParaCopia,
} from "../google/copia-drive.ts";
import { CredencialDoDriveRejeitada } from "../google/drive.ts";
import { criarSimuladorDeCopia } from "../google/simulador-copia-drive.ts";

const PDF = "application/pdf";
const DOC = "application/vnd.google-apps.document";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const bytes = (texto: string) => new TextEncoder().encode(texto);
function bancada() {
  const fake = criarSimuladorDeCopia([
    {
      acesso: "a",
      sub: "sub-a",
      hd: "organizacao.test",
      arquivos: [
        {
          id: "pdf-a",
          nome: "Nome privado",
          tipo: PDF,
          versao: "3",
          podeBaixar: true,
          bytes: bytes("primeiro"),
        },
        {
          id: "proibido",
          nome: "Não baixar",
          tipo: PDF,
          versao: "1",
          podeBaixar: false,
          bytes: bytes("segredo"),
        },
        {
          id: "documento",
          nome: "Documento",
          tipo: DOC,
          versao: "4",
          podeBaixar: true,
          bytes: bytes("fonte"),
          exportacoes: { [PDF]: bytes("pdf"), [DOCX]: bytes("editavel") },
        },
        {
          id: "grande",
          nome: "Grande",
          tipo: DOC,
          versao: "1",
          podeBaixar: true,
          bytes: bytes("fonte"),
          exportacoes: { [PDF]: new Uint8Array(10_000_001) },
        },
      ],
    },
    { acesso: "b", sub: "sub-b", arquivos: [] },
  ]);
  const pedido = {
    acesso: "a",
    conta: "conexao-a",
    identidadeGoogle: "sub-a",
    sinal: new AbortController().signal,
    transportar: fake.transportar,
  };
  return { fake, pedido };
}
const texto = async (fluxo: ReadableStream<Uint8Array>) => new Response(fluxo).text();

it("lê a versão pela conta certa e baixa em fluxo sem alterar a origem", async () => {
  const { fake, pedido } = bancada();
  const arquivo = await metadadosParaCopia({ ...pedido, id: "pdf-a" });
  expect(arquivo).toMatchObject({ conta: "conexao-a", versao: "3", tamanho: 8, podeBaixar: true });
  expect(await texto((await baixarCopiaDoGoogle({ ...pedido, arquivo, limite: 100 })).bytes)).toBe(
    "primeiro",
  );
  await expect(metadadosParaCopia({ ...pedido, acesso: "b", id: "pdf-a" })).rejects.toMatchObject({
    codigo: "sem_acesso",
  });
  expect(fake.chamadas()).toEqual([
    { metodo: "GET", acao: "metadados" },
    { metodo: "GET", acao: "userinfo" },
    { metodo: "GET", acao: "baixar" },
    { metodo: "GET", acao: "metadados" },
  ]);
  expect(JSON.stringify(fake.chamadas())).not.toMatch(/Nome privado|primeiro|conexao-a/);
});

it("recusa baixar quando o dono proíbe", async () => {
  const { fake, pedido } = bancada();
  const arquivo = await metadadosParaCopia({ ...pedido, id: "proibido" });
  await expect(baixarCopiaDoGoogle({ ...pedido, arquivo, limite: 100 })).rejects.toMatchObject({
    codigo: "download_proibido",
  });
  expect(fake.chamadas()).toHaveLength(2);
});

it("exporta o documento para PDF ou editável e explica o limite do Google", async () => {
  const { pedido } = bancada();
  const arquivo = await metadadosParaCopia({ ...pedido, id: "documento" });
  const pdf = await exportarCopiaDoGoogle({ ...pedido, arquivo, formato: "pdf" });
  const docx = await exportarCopiaDoGoogle({ ...pedido, arquivo, formato: "editavel" });
  expect(await texto(pdf.bytes)).toBe("pdf");
  expect(await texto(docx.bytes)).toBe("editavel");
  expect(docx).toMatchObject({ tipo: DOCX, extensao: ".docx" });
  const grande = await metadadosParaCopia({ ...pedido, id: "grande" });
  await expect(
    exportarCopiaDoGoogle({ ...pedido, arquivo: grande, formato: "pdf" }),
  ).rejects.toMatchObject({ codigo: "exportacao_grande" });
});

it("para o fluxo sem confiar em Content-Length e não expõe o segredo no erro", async () => {
  const { pedido } = bancada();
  const arquivo = await metadadosParaCopia({ ...pedido, id: "pdf-a" });
  const semCabecalho = async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controle) {
          controle.enqueue(bytes("12345"));
          controle.enqueue(bytes("67890"));
          controle.close();
        },
      }),
    );
  const fluxo = await baixarCopiaDoGoogle({
    ...pedido,
    arquivo: { ...arquivo, tamanho: null },
    limite: 8,
    transportar: semCabecalho,
  });
  await expect(texto(fluxo.bytes)).rejects.toMatchObject({ codigo: "arquivo_grande" });
  await expect(
    metadadosParaCopia({
      ...pedido,
      id: "pdf-a",
      transportar: async () => {
        throw new Error("segredo-privado");
      },
    }),
  ).rejects.not.toThrow("segredo-privado");
});

it("identidade divergente é recusada e hd desconhecido não vira conta pessoal", async () => {
  const { pedido } = bancada();
  const organizacao = await metadadosParaCopia({ ...pedido, id: "pdf-a" });
  expect(organizacao.organizacao).toBe("sim");
  await expect(
    metadadosParaCopia({ ...pedido, id: "pdf-a", identidadeGoogle: "outra" }),
  ).rejects.toMatchObject({ codigo: "indisponivel" });
  const semHd = criarSimuladorDeCopia([
    {
      acesso: "c",
      sub: "sub-c",
      arquivos: [
        { id: "p", nome: "P", tipo: PDF, versao: "1", podeBaixar: true, bytes: bytes("p") },
      ],
    },
  ]);
  const incerta = await metadadosParaCopia({
    acesso: "c",
    conta: "c",
    identidadeGoogle: "sub-c",
    id: "p",
    sinal: new AbortController().signal,
    transportar: semHd.transportar,
  });
  expect(incerta.organizacao).toBe("desconhecida");
});

it("interrompe a leitura pendurada e esconde erro do transporte", async () => {
  const { pedido } = bancada();
  const arquivo = await metadadosParaCopia({ ...pedido, id: "pdf-a" });
  const controle = new AbortController();
  let cancelado = false;
  const pendurada = async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull() {
          return new Promise<void>(() => {});
        },
        cancel() {
          cancelado = true;
        },
      }),
    );
  const fluxo = await baixarCopiaDoGoogle({
    ...pedido,
    arquivo,
    limite: 100,
    sinal: controle.signal,
    transportar: pendurada,
  });
  const leitura = fluxo.bytes.getReader().read();
  controle.abort();
  await expect(leitura).rejects.toMatchObject({ codigo: "indisponivel" });
  expect(cancelado).toBe(true);
});

it("userinfo indisponível não é tratado como conta pessoal", async () => {
  const { fake, pedido } = bancada();
  const transportar = (requisicao: Request) =>
    new URL(requisicao.url).hostname === "openidconnect.googleapis.com"
      ? Promise.resolve(new Response(null, { status: 503 }))
      : fake.transportar(requisicao);
  const arquivo = await metadadosParaCopia({ ...pedido, id: "pdf-a", transportar });
  expect(arquivo.organizacao).toBe("desconhecida");
});

it("cada recusa do Google diz se é para renovar, para esperar ou para desistir", async () => {
  const { fake, pedido } = bancada();
  const com = (status: number, razao?: string) => async () =>
    Response.json({ error: { errors: razao ? [{ reason: razao }] : [] } }, { status });
  const ler = (transportar: (requisicao: Request) => Promise<Response>) =>
    metadadosParaCopia({ ...pedido, id: "pdf-a", transportar });

  await expect(ler(com(401))).rejects.toBeInstanceOf(CredencialDoDriveRejeitada);
  for (const [status, razao, codigo] of [
    [403, "insufficientFilePermissions", "sem_acesso"],
    [403, undefined, "sem_acesso"],
    [404, undefined, "sem_acesso"],
    [403, "cannotDownloadFile", "download_proibido"],
    [403, "userRateLimitExceeded", "indisponivel"],
    [429, undefined, "indisponivel"],
    [503, undefined, "indisponivel"],
  ] as const)
    await expect(ler(com(status, razao))).rejects.toMatchObject({ codigo });

  const arquivo = await metadadosParaCopia({ ...pedido, id: "pdf-a" });
  fake.revogar("a");
  await expect(baixarCopiaDoGoogle({ ...pedido, arquivo, limite: 100 })).rejects.toBeInstanceOf(
    CredencialDoDriveRejeitada,
  );
});

it("nome acima de 255 caracteres é recusado pelo próprio motivo", async () => {
  const { pedido } = bancada();
  const transportar = async () =>
    Response.json({
      id: "pdf-a",
      name: "n".repeat(256),
      mimeType: PDF,
      version: "1",
      size: "1",
      capabilities: { canDownload: true },
    });
  await expect(metadadosParaCopia({ ...pedido, id: "pdf-a", transportar })).rejects.toMatchObject({
    codigo: "nome_longo",
  });
});
