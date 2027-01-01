import { criarArmazenamentoEmMemoria, criarArmazenamentoS3 } from "@app/conectores/armazenamento";
import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import { expect, it } from "vitest";

it("recusa endereço de envio adulterado sem guardar os bytes", async () => {
  const agora = () => new Date("2026-01-01T12:00:00Z");
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const envio = await armazenamento.pedirEnvio({ chave: "objeto-aleatorio", tamanho: 3 });
  const aceito = await simulador.atender(
    new Request(envio.url, { method: "PUT", headers: envio.cabecalhos, body: "abc" }),
  );
  expect(aceito.status).toBe(200);
  const adulterado = new URL(envio.url);
  adulterado.pathname += "x";
  const resposta = await simulador.atender(
    new Request(adulterado, { method: "PUT", headers: envio.cabecalhos, body: "abc" }),
  );
  expect(resposta.status).toBe(403);
  expect(await armazenamento.ler("objeto-aleatoriox")).toBeNull();
});

it("recusa método, tamanho e prazo que não correspondem ao envio autorizado", async () => {
  let hora = new Date("2026-01-01T12:00:00Z");
  const agora = () => hora;
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const envio = await armazenamento.pedirEnvio({ chave: "outro-objeto", tamanho: 3 });
  expect(
    (await simulador.atender(new Request(envio.url, { method: "GET", headers: envio.cabecalhos })))
      .status,
  ).toBe(403);
  expect(
    (
      await simulador.atender(
        new Request(envio.url, { method: "PUT", headers: envio.cabecalhos, body: "ab" }),
      )
    ).status,
  ).toBe(400);
  hora = new Date("2026-01-01T12:15:00Z");
  expect(
    (
      await simulador.atender(
        new Request(envio.url, { method: "PUT", headers: envio.cabecalhos, body: "abc" }),
      )
    ).status,
  ).toBe(403);
  expect(await armazenamento.ler("outro-objeto")).toBeNull();
});

it("não sobrescreve a chegada quando a condição é aceita", async () => {
  const agora = () => new Date("2026-01-01T12:00:00Z");
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const envio = await armazenamento.pedirEnvio({ chave: "unico", tamanho: 3 });
  const pedido = (body: string) =>
    new Request(envio.url, { method: "PUT", headers: envio.cabecalhos, body });
  expect((await simulador.atender(pedido("abc"))).status).toBe(200);
  expect((await simulador.atender(pedido("xyz"))).status).toBe(412);
  const bytes = await armazenamento.ler("unico");
  expect(bytes).not.toBeNull();
  expect(await new Response(bytes).text()).toBe("abc");
});

it.each(["X-Amz-Algorithm", "X-Amz-Credential"])(
  "recusa alteração de um caractere em %s",
  async (campo) => {
    const agora = () => new Date("2026-01-01T12:00:00Z");
    const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
    const simulador = criarSimuladorS3({ acesso, agora });
    const armazenamento = criarArmazenamentoS3({
      acesso,
      agora,
      origem: "https://armazenamento.exemplo.invalid",
      regiao: "local",
      bucket: "privado",
      enviar: simulador.atender,
    });
    const envio = await armazenamento.pedirEnvio({ chave: "teste-alteracao", tamanho: 3 });
    const url = new URL(envio.url);
    const atual = url.searchParams.get(campo);
    if (atual === null) throw new Error("Parâmetro ausente.");
    const alterado =
      campo === "X-Amz-Algorithm"
        ? `${atual.slice(0, -1)}0`
        : atual.replace("20260101", "20260102");
    expect(alterado).not.toBe(atual);
    url.searchParams.set(campo, alterado);
    expect(
      (
        await simulador.atender(
          new Request(url, { method: "PUT", headers: envio.cabecalhos, body: "abc" }),
        )
      ).status,
    ).toBe(403);
  },
);

it("interrompe um fluxo assim que ultrapassa o tamanho declarado", async () => {
  const agora = () => new Date("2026-01-01T12:00:00Z");
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const envio = await armazenamento.pedirEnvio({ chave: "fluxo-longo", tamanho: 3 });
  let leituras = 0;
  const corpo = new ReadableStream<Uint8Array>({
    pull(controle) {
      leituras += 1;
      if (leituras <= 100) controle.enqueue(new Uint8Array(1024));
      else controle.close();
    },
  });
  const pedido = new Request(envio.url, {
    method: "PUT",
    headers: envio.cabecalhos,
    body: corpo,
    ...({ duplex: "half" } as RequestInit),
  });
  expect((await simulador.atender(pedido)).status).toBe(400);
  expect(leituras).toBeLessThanOrEqual(2);
});

it("assina a leitura de acordo com vetor SigV4 calculado independentemente", async () => {
  let endereco: URL | null = null;
  const armazenamento = criarArmazenamentoS3({
    acesso: { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" },
    agora: () => new Date("2026-01-01T12:00:00Z"),
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: async (pedido) => {
      endereco = new URL(pedido.url);
      return new Response(null, { status: 404 });
    },
  });
  expect(await armazenamento.ler("objeto-aleatorio")).toBeNull();
  expect((endereco as URL | null)?.searchParams.get("X-Amz-Signature")).toBe(
    "2ae8ab921a1a094200ba5a9be640f738f3de3650846a846a11a5242ff25c5347",
  );
});

it("assina tamanho e condição do envio conforme vetor SigV4 independente", async () => {
  const armazenamento = criarArmazenamentoS3({
    acesso: { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" },
    agora: () => new Date("2026-01-01T12:00:00Z"),
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: async () => new Response(null, { status: 404 }),
  });
  const envio = await armazenamento.pedirEnvio({ chave: "objeto-aleatorio", tamanho: 3 });
  const url = new URL(envio.url);
  expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;host;if-none-match");
  expect(url.searchParams.get("X-Amz-Signature")).toBe(
    "8a8d1f24d01e761e495cd7b2972885323a5fd6860a9d99a7dee351552b58ed87",
  );
});

it("o adaptador em memória aceita um envio e devolve os mesmos bytes", async () => {
  const agora = () => new Date("2026-01-01T12:00:00Z");
  const armazenamento = criarArmazenamentoEmMemoria({ agora });
  const envio = await armazenamento.pedirEnvio({ chave: "entrada", tamanho: 3 });
  const resposta = await armazenamento.atender(
    new Request(envio.url, {
      method: "PUT",
      headers: envio.cabecalhos,
      body: "abc",
    }),
  );
  expect(resposta.status).toBe(200);
  const bytes = await armazenamento.ler("entrada");
  expect(bytes).not.toBeNull();
  expect(await new Response(bytes).text()).toBe("abc");
});

it("grava os bytes finais em fluxo numa chave separada", async () => {
  const agora = () => new Date("2026-01-01T12:00:00Z");
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const bytes = new ReadableStream<Uint8Array>({
    start(controle) {
      controle.enqueue(new TextEncoder().encode("a"));
      controle.enqueue(new TextEncoder().encode("bc"));
      controle.close();
    },
  });
  await armazenamento.gravar({ chave: "definitiva", tamanho: 3, bytes });
  const lido = await armazenamento.ler("definitiva");
  expect(lido).not.toBeNull();
  expect(await new Response(lido).text()).toBe("abc");
});

it("a leitura assinada de PDF fixa o tipo, força anexo e impede farejamento", async () => {
  const agora = () => new Date("2026-01-01T12:00:00Z");
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
  });
  const bytes = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode("abc"));
      c.close();
    },
  });
  await armazenamento.gravar({ chave: "definitiva", tamanho: 3, bytes });
  const endereco = await armazenamento.enderecoLeitura({
    chave: "definitiva",
    tipo: "application/pdf",
    imagemReprocessada: false,
  });
  const resposta = await simulador.atender(new Request(endereco));
  expect(resposta.status).toBe(200);
  expect(resposta.headers.get("content-type")).toBe("application/pdf");
  expect(resposta.headers.get("content-disposition")).toBe("attachment; filename=documento.pdf");
  expect(resposta.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await resposta.text()).toBe("abc");
  const adulterado = new URL(endereco);
  adulterado.searchParams.set("response-content-disposition", "attachment; filename=outro.pdf");
  expect((await simulador.atender(new Request(adulterado))).status).toBe(403);
});

it("não estende o prazo persistido se o relógio avança durante a assinatura", async () => {
  let chamadas = 0;
  const inicio = Date.parse("2026-01-01T12:00:00Z");
  const agora = () => new Date(inicio + chamadas++ * 10_000);
  const armazenamento = criarArmazenamentoS3({
    acesso: { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" },
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: async () => new Response(null, { status: 404 }),
  });
  const expiraEm = new Date(inicio + 900_000);
  const envio = await armazenamento.pedirEnvio({ chave: "teste", tamanho: 3, expiraEm });
  const url = new URL(envio.url);
  const momento = url.searchParams.get("X-Amz-Date");
  if (momento === null) throw new Error("Data ausente.");
  const data = Date.parse(
    `${momento.slice(0, 4)}-${momento.slice(4, 6)}-${momento.slice(6, 8)}T${momento.slice(9, 11)}:${momento.slice(11, 13)}:${momento.slice(13, 15)}Z`,
  );
  expect(data + Number(url.searchParams.get("X-Amz-Expires")) * 1000).toBeLessThanOrEqual(
    expiraEm.getTime(),
  );
});

it("a leitura em memória expira e mantém tipo e disposição fixos", async () => {
  let instante = Date.parse("2026-01-01T12:00:00Z");
  const armazenamento = criarArmazenamentoEmMemoria({ agora: () => new Date(instante) });
  const bytes = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode("abc"));
      c.close();
    },
  });
  await armazenamento.gravar({ chave: "definitiva", tamanho: 3, bytes });
  const url = await armazenamento.enderecoLeitura({
    chave: "definitiva",
    tipo: "application/pdf",
    imagemReprocessada: false,
  });
  const resposta = await armazenamento.atender(new Request(url));
  expect(resposta.status).toBe(200);
  expect(resposta.headers.get("content-type")).toBe("application/pdf");
  expect(resposta.headers.get("content-disposition")).toBe("attachment; filename=documento.pdf");
  expect(resposta.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await resposta.text()).toBe("abc");
  instante += 60_000;
  expect((await armazenamento.atender(new Request(url))).status).toBe(403);
});

it.each([
  ["image/jpeg", "attachment; filename=imagem.jpg"],
  ["image/png", "attachment; filename=imagem.png"],
])("a leitura de %s sai como anexo, sem depender de nosniff", async (tipo, disposicao) => {
  const agora = () => new Date("2026-01-01T12:00:00Z");
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const s3 = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: criarSimuladorS3({ acesso, agora }).atender,
  });
  const leitura = { chave: "definitiva", tipo, imagemReprocessada: true };
  const assinado = new URL(await s3.enderecoLeitura(leitura));
  expect(assinado.searchParams.get("response-content-disposition")).toBe(disposicao);

  const memoria = criarArmazenamentoEmMemoria({ agora });
  const resposta = await memoria.atender(new Request(await memoria.enderecoLeitura(leitura)));
  expect(resposta.status).toBe(404);
  await memoria.gravar({
    chave: "definitiva",
    tamanho: 3,
    bytes: new Blob(["abc"]).stream(),
  });
  const lida = await memoria.atender(new Request(await memoria.enderecoLeitura(leitura)));
  expect(lida.headers.get("content-disposition")).toBe(disposicao);
});
