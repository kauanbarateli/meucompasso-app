import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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

async function guardar(bytes: Buffer) {
  const pessoa = await ambiente.pessoa();
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const agora = () => new Date(ambiente.relogio.agora());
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
      foto: { tamanhoMaximo: 10_000_000, tipos: ["image/jpeg"], imagem: true },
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
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "foto",
    name: "sintetica.jpg",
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
  return enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: criado.id,
    version_id: criado.version_id,
  });
}

// Amostras sintéticas fornecidas na revisão FN-05, sem dados reais.
it.each([
  ["canais em varreduras separadas acima do teto integral", "jpeg-varreduras-separadas.jpg"],
  ["quantidade excessiva de varreduras", "jpeg-varreduras-excessivas.jpg"],
])("recusa JPEG com %s", async (_descricao, arquivo) => {
  const bytes = readFileSync(new URL(`./fixtures/${arquivo}`, import.meta.url));
  const resposta = await guardar(bytes);
  expect(resposta.status).toBe(400);
});

it("aceita fotografia com muitos blocos de metadados vazios", async () => {
  const fotografia = readFileSync(new URL("./fixtures/imagem-progressiva.jpg", import.meta.url));
  const quantidade = 2_450_000;
  const bytes = Buffer.allocUnsafe(fotografia.length + quantidade * 4);
  fotografia.copy(bytes, 0, 0, 2);
  bytes.fill(Buffer.from([0xff, 0xe1, 0, 2]), 2, 2 + quantidade * 4);
  fotografia.copy(bytes, 2 + quantidade * 4, 2);
  const resposta = await guardar(bytes);
  expect(resposta.status).toBe(200);
});

it.each([
  { adicionais: 507, status: 200 },
  { adicionais: 508, status: 400 },
])(
  "limita os segmentos necessários com $adicionais tabelas adicionais",
  async ({ adicionais, status }) => {
    const base = readFileSync(new URL("./fixtures/jpeg-comum-sintetico.jpg", import.meta.url));
    const tabelas = Array.from({ length: adicionais }, (_, indice) => {
      const segmento = Buffer.alloc(69, (indice % 255) + 1);
      segmento.set([0xff, 0xdb, 0, 67, 0]);
      return segmento;
    });
    const resposta = await guardar(
      Buffer.concat([base.subarray(0, 2), ...tabelas, base.subarray(2)]),
    );
    expect(resposta.status).toBe(status);
  },
);

// Estrutura sintética equivalente às sondas de revisão FN-05, sem salvar a imagem gerada.
function jpegSequencial(varreduras: number[][], largura = 7070, altura = 7070): Buffer {
  const segmento = (marca: number, dados: Buffer) => {
    const cabecalho = Buffer.from([0xff, marca, 0, 0]);
    cabecalho.writeUInt16BE(dados.length + 2, 2);
    return Buffer.concat([cabecalho, dados]);
  };
  const canais = 4;
  const quadro = Buffer.alloc(6 + canais * 3);
  quadro[0] = 8;
  quadro.writeUInt16BE(altura, 1);
  quadro.writeUInt16BE(largura, 3);
  quadro[5] = canais;
  for (let i = 0; i < canais; i++) quadro.set([i + 1, 0x11, 0], 6 + i * 3);
  const huffman = (tabela: number) =>
    segmento(0xc4, Buffer.from([tabela, 1, ...Array(15).fill(0), 0]));
  const exif = Buffer.from([
    0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0,
    0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
  ]);
  const blocos = Math.ceil(largura / 8) * Math.ceil(altura / 8);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    exif,
    segmento(0xee, Buffer.from([65, 100, 111, 98, 101, 0, 100, 0, 0, 0, 0, 0])),
    segmento(0xdb, Buffer.from([0, ...Array(64).fill(1)])),
    huffman(0),
    huffman(0x10),
    segmento(0xc0, quadro),
    ...varreduras.flatMap((lista) => [
      segmento(0xda, Buffer.from([lista.length, ...lista.flatMap((i) => [i + 1, 0]), 0, 63, 0])),
      Buffer.alloc(Math.ceil((blocos * 2 * lista.length) / 8)),
    ]),
    Buffer.from([0xff, 0xd9]),
  ]);
}

it("recusa quadro grande com apenas o primeiro canal na primeira varredura", async () => {
  const resposta = await guardar(jpegSequencial([[0]]));
  expect(resposta.status).toBe(400);
});

it("recusa quadro grande quando há uma segunda varredura após todos os canais", async () => {
  const resposta = await guardar(jpegSequencial([[0, 1, 2, 3], [0]], 4097, 4096));
  expect(resposta.status).toBe(400);
});

it("recusa a 65ª varredura mesmo abaixo do teto de segmentos", async () => {
  const original = readFileSync(
    new URL("./fixtures/jpeg-varreduras-excessivas.jpg", import.meta.url),
  );
  let posicao = 0;
  for (let numero = 0; numero < 66; numero++) {
    posicao = original.indexOf(Buffer.from([0xff, 0xda]), posicao);
    expect(posicao).toBeGreaterThan(0);
    posicao += 2;
  }
  const jpeg = Buffer.concat([original.subarray(0, posicao - 2), Buffer.from([0xff, 0xd9])]);
  expect((await guardar(jpeg)).status).toBe(400);
});
