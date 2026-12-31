import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { criarArmazenamentoS3 } from "@app/conectores/armazenamento";
import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { MODULO_DE_TESTE } from "@app/testes/modulo";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

it.each([
  { lado: undefined, esperado: 4096 },
  { lado: 1000, esperado: 1000 },
  { lado: 8000, esperado: 4096 },
])("limita o lado de uma imagem sem ampliá-lo: $lado", async ({ lado, esperado }) => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
    cabecalhosSeguros: true,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      foto: {
        tamanhoMaximo: 10_000_000,
        tipos: ["image/png"],
        imagem: true,
        ...(lado ? { ladoMaximo: lado } : {}),
      },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const bytes = readFileSync(new URL("./fixtures/imagem-larga.png", import.meta.url));
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "foto",
    name: "sintetica.png",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(pedido.status).toBe(200);
  const criado = (await pedido.json()).data;
  expect(
    (
      await simulador.atender(
        new Request(criado.upload_url, {
          method: "PUT",
          headers: criado.upload_headers,
          body: Uint8Array.from(bytes),
        }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: criado.id,
        version_id: criado.version_id,
      })
    ).status,
  ).toBe(200);
  const dados = (
    await (
      await api.tratar(
        new Request(`${ORIGEM}/api/v1/arquivos/${criado.id}`, { headers: pessoa.cabecalhos }),
      )
    ).json()
  ).data;
  const resultado = Buffer.from(
    await (await simulador.atender(new Request(dados.url))).arrayBuffer(),
  );
  expect(resultado.readUInt32BE(16)).toBe(esperado);
  expect(resultado.readUInt32BE(20)).toBe(1);
});

function pixelsPng(bytes: Buffer): { largura: number; altura: number; cores: string } {
  const largura = bytes.readUInt32BE(16);
  const altura = bytes.readUInt32BE(20);
  const canais = bytes[25] === 6 ? 4 : 3;
  expect(bytes[24]).toBe(8);
  expect([2, 6]).toContain(bytes[25]);
  const dados: Buffer[] = [];
  for (let posicao = 8; posicao + 12 <= bytes.length; ) {
    const tamanho = bytes.readUInt32BE(posicao);
    const tipo = bytes.toString("ascii", posicao + 4, posicao + 8);
    if (tipo === "IDAT") dados.push(bytes.subarray(posicao + 8, posicao + 8 + tamanho));
    posicao += tamanho + 12;
  }
  const comprimido = inflateSync(Buffer.concat(dados));
  const passo = largura * canais;
  function byte(dados: Buffer, posicao: number): number {
    const valor = dados[posicao];
    if (valor === undefined) throw new Error("PNG sintético incompleto.");
    return valor;
  }
  let anterior = Buffer.alloc(passo);
  let posicao = 0;
  let cores = "";
  const mapa: Record<string, string> = {
    "255,0,0": "A",
    "0,255,0": "B",
    "0,0,255": "C",
    "0,255,255": "D",
    "255,0,255": "E",
    "255,255,0": "F",
  };
  for (let y = 0; y < altura; y++) {
    const filtro = comprimido[posicao++];
    const atual = Buffer.alloc(passo);
    for (let x = 0; x < passo; x++) {
      const a = x >= canais ? byte(atual, x - canais) : 0;
      const b = byte(anterior, x);
      const c = x >= canais ? byte(anterior, x - canais) : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a),
        pb = Math.abs(p - b),
        pc = Math.abs(p - c);
      const predicao =
        filtro === 1
          ? a
          : filtro === 2
            ? b
            : filtro === 3
              ? Math.floor((a + b) / 2)
              : filtro === 4
                ? pa <= pb && pa <= pc
                  ? a
                  : pb <= pc
                    ? b
                    : c
                : 0;
      atual[x] = (byte(comprimido, posicao++) + predicao) & 255;
    }
    for (let x = 0; x < passo; x += canais)
      cores += mapa[`${atual[x]},${atual[x + 1]},${atual[x + 2]}`] ?? "?";
    anterior = atual;
  }
  return { largura, altura, cores };
}

it("aplica as oito orientações, inclusive espelhamentos, e remove o EXIF", async () => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
    cabecalhosSeguros: true,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      foto: { tamanhoMaximo: 10_000_000, tipos: ["image/png"], imagem: true },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const esperado = ["ABCDEF", "CBAFED", "FEDCBA", "DEFABC", "ADBECF", "DAEBFC", "FCEBDA", "CFBEAD"];
  for (let orientacao = 1; orientacao <= 9; orientacao++) {
    const arquivo =
      orientacao === 9 ? "imagem-metadados-pequenos.png" : `orientacao-${orientacao}.png`;
    const bytes = readFileSync(new URL(`./fixtures/${arquivo}`, import.meta.url));
    const pedido = await enviar("pedir", {
      operation_id: ambiente.novoId(),
      purpose: "foto",
      name: "sintetica.png",
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(pedido.status).toBe(200);
    const criado = (await pedido.json()).data;
    expect(
      (
        await simulador.atender(
          new Request(criado.upload_url, {
            method: "PUT",
            headers: criado.upload_headers,
            body: Uint8Array.from(bytes),
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await enviar("finalizar", {
          operation_id: ambiente.novoId(),
          id: criado.id,
          version_id: criado.version_id,
        })
      ).status,
    ).toBe(200);
    const dados = (
      await (
        await api.tratar(
          new Request(`${ORIGEM}/api/v1/arquivos/${criado.id}`, { headers: pessoa.cabecalhos }),
        )
      ).json()
    ).data;
    const resultado = Buffer.from(
      await (await simulador.atender(new Request(dados.url))).arrayBuffer(),
    );
    expect(resultado.includes(Buffer.from("eXIf"))).toBe(false);
    if (orientacao === 9) {
      expect(resultado.includes(Buffer.from("zTXt"))).toBe(false);
      expect([resultado.readUInt32BE(16), resultado.readUInt32BE(20)]).toEqual([1, 1]);
    } else {
      const pixels = pixelsPng(resultado);
      expect([pixels.largura, pixels.altura]).toEqual(orientacao < 5 ? [3, 2] : [2, 3]);
      expect(pixels.cores).toBe(esperado[orientacao - 1]);
    }
  }
});

it("admite uma só imagem por processo e permite repetir a outra", async () => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const base = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
    cabecalhosSeguros: true,
  });
  let liberar!: () => void;
  let comecar!: () => void;
  const bloqueio = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  const iniciada = new Promise<void>((resolver) => {
    comecar = resolver;
  });
  let leituras = 0;
  const armazenamento = {
    ...base,
    ler: async (chave: string) => {
      const bytes = await base.ler(chave);
      if (!bytes || ++leituras !== 1) return bytes;
      return bytes.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          async transform(parte, controle) {
            comecar();
            await bloqueio;
            controle.enqueue(parte);
          },
        }),
      );
    },
  };
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      foto: { tamanhoMaximo: 10_000_000, tipos: ["image/png"], imagem: true },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const bytes = readFileSync(new URL("./fixtures/imagem-valida.png", import.meta.url));
  async function preparar() {
    const resposta = await enviar("pedir", {
      operation_id: ambiente.novoId(),
      purpose: "foto",
      name: "sintetica.png",
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(resposta.status).toBe(200);
    const criado = (await resposta.json()).data;
    expect(
      (
        await simulador.atender(
          new Request(criado.upload_url, {
            method: "PUT",
            headers: criado.upload_headers,
            body: Uint8Array.from(bytes),
          }),
        )
      ).status,
    ).toBe(200);
    return { operation_id: ambiente.novoId(), id: criado.id, version_id: criado.version_id };
  }
  const primeira = await preparar();
  const segunda = await preparar();
  const ocupada = enviar("finalizar", primeira);
  await iniciada;
  let recusada: Response | undefined;
  try {
    recusada = await enviar("finalizar", segunda);
  } finally {
    liberar();
  }
  expect(recusada.status).toBe(503);
  expect((await ocupada).status).toBe(200);
  expect((await enviar("finalizar", segunda)).status).toBe(200);
});

it.each([
  ["lado excede 16.384", "imagem-lado-excedido.png"],
  ["tamanho aberto excede o limite", "imagem-aberta-grande.png"],
  ["metadados comprimidos excedem o limite", "imagem-metadados-grandes.png"],
  ["texto internacional comprimido excede o limite", "imagem-itxt-grande.png"],
])("recusa imagem cujo %s antes de decodificar, com orientação clara", async (_caso, arquivo) => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
    cabecalhosSeguros: true,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      foto: { tamanhoMaximo: 10_000_000, tipos: ["image/png"], imagem: true },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const bytes = readFileSync(new URL(`./fixtures/${arquivo}`, import.meta.url));
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "foto",
    name: "sintetica.png",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(pedido.status).toBe(200);
  const criado = (await pedido.json()).data;
  expect(
    (
      await simulador.atender(
        new Request(criado.upload_url, {
          method: "PUT",
          headers: criado.upload_headers,
          body: Uint8Array.from(bytes),
        }),
      )
    ).status,
  ).toBe(200);
  const dados = { operation_id: ambiente.novoId(), id: criado.id, version_id: criado.version_id };
  const resposta = await enviar("finalizar", dados);
  expect(resposta.status).toBe(400);
  const erro = (await resposta.json()).error;
  expect(erro.message).toMatch(/16[. ]?384/);
  expect(erro.message).toMatch(/reduz|menor|dimens/i);
  const repetida = await enviar("finalizar", dados);
  expect(repetida.status).toBe(400);
  expect((await repetida.json()).error).toEqual(erro);
  const novaOperacao = await enviar("finalizar", { ...dados, operation_id: ambiente.novoId() });
  expect(novaOperacao.status).toBe(400);
  expect((await novaOperacao.json()).error).toEqual(erro);
});
