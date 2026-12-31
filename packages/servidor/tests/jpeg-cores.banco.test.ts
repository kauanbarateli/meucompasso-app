import { createHash } from "node:crypto";
import { criarArmazenamentoS3 } from "@app/conectores/armazenamento";
import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ORIGEM } from "../../testes/ambiente.ts";
import { MODULO_DE_TESTE } from "../../testes/modulo.ts";
import { criarApiDeArquivos } from "../arquivos.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Awaited<ReturnType<typeof abrirAnotacoes>>;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

async function gravar(bytes: Buffer) {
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
    inventario: [],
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
  const { data: criado } = (await pedido.json()) as {
    data: {
      id: string;
      version_id: string;
      upload_url: string;
      upload_headers: Record<string, string>;
    };
  };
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
  const leitura = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/${criado.id}`, { headers: pessoa.cabecalhos }),
  );
  expect(leitura.status).toBe(200);
  const {
    data: { url },
  } = (await leitura.json()) as { data: { url: string } };
  return Buffer.from(await (await simulador.atender(new Request(url))).arrayBuffer());
}

it.each([
  {
    caso: "comum",
    progressiva: false,
    perfil: false,
    cmyk: false,
    orientacao: false,
    metadados: false,
  },
  {
    caso: "progressiva orientada",
    progressiva: true,
    perfil: false,
    cmyk: false,
    orientacao: true,
    metadados: false,
  },
  {
    caso: "com perfil de cor",
    progressiva: false,
    perfil: true,
    cmyk: false,
    orientacao: true,
    metadados: false,
  },
  {
    caso: "CMYK",
    progressiva: false,
    perfil: false,
    cmyk: true,
    orientacao: true,
    metadados: false,
  },
  {
    caso: "com muitos metadados",
    progressiva: false,
    perfil: false,
    cmyk: false,
    orientacao: true,
    metadados: true,
  },
])(
  "preserva cores e orientação de fotografia $caso",
  async ({ progressiva, perfil, cmyk, orientacao, metadados }) => {
    const largura = 24,
      altura = 16;
    const pixels = Buffer.alloc(largura * altura * 3);
    for (let y = 0; y < altura; y++)
      for (let x = 0; x < largura; x++) {
        const i = (y * largura + x) * 3;
        pixels[i] = x < largura / 2 ? 220 : 30;
        pixels[i + 1] = 40;
        pixels[i + 2] = x < largura / 2 ? 30 : 220;
      }
    let entrada = sharp(pixels, { raw: { width: largura, height: altura, channels: 3 } });
    if (cmyk) entrada = entrada.toColourspace("cmyk");
    if (perfil) entrada = entrada.withIccProfile("srgb");
    if (orientacao && !cmyk) entrada = entrada.withMetadata({ orientation: 6 });
    let jpeg = await entrada
      .jpeg({ quality: 100, chromaSubsampling: "4:4:4", progressive: progressiva })
      .toBuffer();
    if (cmyk && orientacao) {
      const exif = Buffer.from([
        0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0,
        0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0,
      ]);
      jpeg = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
    }
    if (perfil) expect(jpeg.includes(Buffer.from("ICC_PROFILE\0"))).toBe(true);
    if (cmyk) {
      expect((await sharp(jpeg).metadata()).channels).toBe(4);
      expect(jpeg.includes(Buffer.from("Adobe"))).toBe(true);
    }
    if (metadados) {
      const bloco = Buffer.alloc(65_000, 0x78);
      bloco.set([0xff, 0xe1, 0xfd, 0xe6]);
      jpeg = Buffer.concat([jpeg.subarray(0, 2), ...Array(140).fill(bloco), jpeg.subarray(2)]);
    }
    const resultado = await gravar(jpeg);
    expect(resultado.includes(Buffer.from("Exif\0\0"))).toBe(false);
    const { data, info } = await sharp(resultado)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual(orientacao ? [altura, largura] : [largura, altura]);
    const cor = (x: number, y: number) => [
      ...data.subarray(
        (y * info.width + x) * info.channels,
        (y * info.width + x) * info.channels + 3,
      ),
    ];
    const primeira = orientacao
      ? cor(Math.floor(info.width / 2), Math.floor(info.height / 4))
      : cor(Math.floor(info.width / 4), Math.floor(info.height / 2));
    const segunda = orientacao
      ? cor(Math.floor(info.width / 2), Math.floor((info.height * 3) / 4))
      : cor(Math.floor((info.width * 3) / 4), Math.floor(info.height / 2));
    expect(primeira[0]).toBeGreaterThan((primeira[2] ?? 0) + 80);
    expect(segunda[2]).toBeGreaterThan((segunda[0] ?? 0) + 80);
  },
);

it("aplica orientação EXIF mesmo sem ponteiro para o próximo IFD", async () => {
  const jpeg = await sharp({ create: { width: 24, height: 16, channels: 3, background: "red" } })
    .jpeg()
    .toBuffer();
  const exif = Buffer.from([
    0xff, 0xe1, 0, 30, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0,
    0, 1, 0, 6, 0, 0,
  ]);
  const saida = await gravar(Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]));
  const imagem = await sharp(saida).metadata();
  expect([imagem.width, imagem.height]).toEqual([16, 24]);
});

it("preserva a interpretação Adobe de JPEG de quatro canais", async () => {
  const pixels = Buffer.alloc(24 * 16 * 3);
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = 220;
    pixels[i + 1] = 40;
    pixels[i + 2] = 30;
  }
  const jpeg = await sharp(pixels, { raw: { width: 24, height: 16, channels: 3 } })
    .toColourspace("cmyk")
    .jpeg({ quality: 95 })
    .toBuffer();
  const adobe = jpeg.indexOf(Buffer.from("Adobe"));
  expect(adobe).toBeGreaterThan(0);
  jpeg[adobe + 11] = 2;
  const esperado = await sharp(await sharp(jpeg).rotate().jpeg().toBuffer())
    .raw()
    .toBuffer();
  const recebido = await sharp(await gravar(jpeg))
    .raw()
    .toBuffer();
  expect(recebido.equals(esperado)).toBe(true);
});
