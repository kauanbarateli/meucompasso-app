import { limparNomeDeArquivo } from "@app/base/nome-de-arquivo";
import sharp from "sharp";
import { expect, it } from "vitest";
import { reprocessarImagem } from "../lib/imagens.ts";

it.each([
  ["braille em branco", "\u2800"],
  ["preenchimento hangul", "\u3164"],
  ["seletor de variação", "\ufe0f"],
  ["os três juntos, com espaço", "\u2800 \u3164\ufe0f\u200d"],
])("recusa o nome que só tem invisíveis: %s", (_caso, nome) => {
  expect(limparNomeDeArquivo(nome)).toBe("");
});

it("o invisível que acompanha um nome visível fica", () => {
  expect(limparNomeDeArquivo("foto \u2764\ufe0f.jpg")).toBe("foto \u2764\ufe0f.jpg");
});

it("não lê orientação que o EXIF anuncia para além do próprio bloco", async () => {
  const foto = await sharp({
    create: { width: 3, height: 2, channels: 3, background: "#808080" },
  })
    .jpeg()
    .toBuffer();
  const segmento = (marca: number, dados: Buffer) =>
    Buffer.concat([Buffer.from([0xff, marca, 0, dados.length + 2]), dados]);
  // Três entradas anunciadas e nenhuma dentro do bloco.
  const exif = segmento(0xe1, Buffer.from("457869660000" + "49492a0008000000" + "0300", "hex"));
  // No segmento seguinte, bem onde estaria a segunda, uma orientação de 90 graus.
  const falsa = segmento(
    0xfe,
    Buffer.from("0000000000000000" + "120103000100000006000000" + "00".repeat(16), "hex"),
  );
  const adulterada = Buffer.concat([foto.subarray(0, 2), exif, falsa, foto.subarray(2)]);

  const { bytes } = await reprocessarImagem(adulterada, ["image/jpeg"]);

  expect(await sharp(bytes).metadata()).toMatchObject({ width: 3, height: 2 });
});
