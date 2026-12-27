import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import { expect, test, vi } from "vitest";
import { criarArmazenamentoDaWeb } from "../servidor/armazenamento.ts";

const origem = "http://127.0.0.1:4321";
const agora = () => new Date("2026-12-26T12:00:00Z");

test("o compilado só liga armazenamento se a configuração estiver completa", () => {
  expect(criarArmazenamentoDaWeb({ NODE_ENV: "production" }, origem, agora)).toBeUndefined();
  expect(
    criarArmazenamentoDaWeb(
      {
        NODE_ENV: "production",
        ARMAZENAMENTO_ORIGEM: "https://arquivos.invalid",
      },
      origem,
      agora,
    ),
  ).toBeUndefined();
  const ambiente = {
    NODE_ENV: "production",
    ARMAZENAMENTO_ORIGEM: "https://arquivos.invalid",
    ARMAZENAMENTO_REGIAO: "teste",
    ARMAZENAMENTO_BUCKET: "sintetico",
    ARMAZENAMENTO_CHAVE: "chave-sintetica",
    ARMAZENAMENTO_SEGREDO: "segredo-sintetico",
    ARMAZENAMENTO_NOSNIFF: "1",
  };
  expect(criarArmazenamentoDaWeb(ambiente, origem, agora)).toBeUndefined();
  expect(
    criarArmazenamentoDaWeb(
      {
        ...ambiente,
        ARMAZENAMENTO_REMOCAO_CHAVE: ambiente.ARMAZENAMENTO_CHAVE,
        ARMAZENAMENTO_REMOCAO_SEGREDO: "segredo-de-remocao",
      },
      origem,
      agora,
    ),
  ).toBeUndefined();
  expect(
    criarArmazenamentoDaWeb(
      {
        ...ambiente,
        ARMAZENAMENTO_REMOCAO_CHAVE: "chave-de-remocao",
        ARMAZENAMENTO_REMOCAO_SEGREDO: "segredo-de-remocao",
      },
      origem,
      agora,
    ),
  ).toMatchObject({ simulador: false });
});

test("o simulador só é ligado para teste e desenvolvimento locais", () => {
  expect(criarArmazenamentoDaWeb({ NODE_ENV: "test" }, origem, agora)).toMatchObject({
    simulador: true,
  });
  expect(criarArmazenamentoDaWeb({ NODE_ENV: "development" }, origem, agora)).toMatchObject({
    simulador: true,
  });
  expect(
    criarArmazenamentoDaWeb({ NODE_ENV: "development" }, "https://app.invalid", agora),
  ).toBeUndefined();
});

test("a página local envia e lê no simulador em outra origem", async () => {
  const configurado = criarArmazenamentoDaWeb({ NODE_ENV: "test" }, origem, agora);
  if (!configurado) throw new Error("Simulador indisponível.");
  const { porta } = configurado;
  const { url } = await porta.pedirEnvio({ chave: "sintetico-web", tamanho: 3 });
  expect(new URL(url).origin).not.toBe(origem);
  expect(
    (
      await fetch(url, {
        method: "PUT",
        headers: { origin: "https://intruso.invalid" },
        body: "PDF",
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await fetch(url, {
        method: "PUT",
        headers: { origin: origem },
        body: "PDF",
      })
    ).status,
  ).toBe(200);
  const leitura = await porta.enderecoLeitura({
    chave: "sintetico-web",
    tipo: "application/pdf",
    imagemReprocessada: false,
  });
  const resposta = await fetch(leitura, { headers: { origin: origem } });
  expect(resposta.headers.get("x-content-type-options")).toBe("nosniff");
  expect(resposta.headers.get("access-control-allow-origin")).toBe(origem);
  expect(await resposta.text()).toBe("PDF");
});

test("a montagem usa a credencial de remoção somente para remover", async () => {
  const acesso = { accessKeyId: "gravacao-teste", secretAccessKey: "segredo-gravacao" };
  const acessoRemocao = { accessKeyId: "remocao-teste", secretAccessKey: "segredo-remocao" };
  const simulador = criarSimuladorS3({ acesso, acessoRemocao, agora });
  vi.stubGlobal("fetch", simulador.atender);
  try {
    const configurado = criarArmazenamentoDaWeb(
      {
        NODE_ENV: "production",
        ARMAZENAMENTO_ORIGEM: "https://arquivos.invalid",
        ARMAZENAMENTO_REGIAO: "teste",
        ARMAZENAMENTO_BUCKET: "sintetico",
        ARMAZENAMENTO_NOSNIFF: "1",
        ARMAZENAMENTO_CHAVE: acesso.accessKeyId,
        ARMAZENAMENTO_SEGREDO: acesso.secretAccessKey,
        ARMAZENAMENTO_REMOCAO_CHAVE: acessoRemocao.accessKeyId,
        ARMAZENAMENTO_REMOCAO_SEGREDO: acessoRemocao.secretAccessKey,
      },
      origem,
      agora,
    );
    if (!configurado) throw new Error("Armazenamento indisponível.");
    const { porta } = configurado;
    await porta.gravar({
      chave: "sintetico",
      tamanho: 1,
      bytes: new ReadableStream({
        start(controle) {
          controle.enqueue(Uint8Array.of(42));
          controle.close();
        },
      }),
    });
    expect(await porta.ler("sintetico")).not.toBeNull();
    await porta.remover("sintetico");
    expect(await porta.ler("sintetico")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});
