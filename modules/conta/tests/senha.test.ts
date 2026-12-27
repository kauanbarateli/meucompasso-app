import { describe, expect, it } from "vitest";
import { recusaDaSenha } from "../dominio.ts";

const vazadas = new Set(["password", "qwertyuiop"]);
/** Uma senha comprida que não se repete: os índices não têm período. */
const longa = (tamanho: number, letras = "kwmpzrtbn") =>
  Array.from(
    { length: tamanho },
    (_, i) => letras[(i * i + i * 3 + (i >> 4)) % letras.length],
  ).join("");
const recusa = (senha: string, email = "maria.silva@exemplo.invalid") =>
  recusaDaSenha(senha, email, vazadas);

describe("senha da conta", () => {
  it("aceita 8 caracteres ou mais, fora da lista", () => {
    expect(recusa("cavalo-7")).toBeNull();
    expect(recusa(longa(128))).toBeNull();
  });

  it.each(["", "1234567", "çãõéíóú", "😀😀😀😀😀😀😀"])("recusa %j, curta demais", (senha) => {
    expect(recusa(senha)).toBe("A senha precisa ter 8 caracteres ou mais.");
  });

  it("recusa mais de 128 caracteres", () => {
    expect(recusa("a".repeat(129))).toBe("A senha pode ter até 128 caracteres.");
  });

  it.each(["password", "PassWord", "QWERTYUIOP"])("recusa %s, que está na lista", (senha) => {
    expect(recusa(senha)).toBe("Essa senha é fácil de adivinhar ou já vazou. Escolha outra.");
  });

  it.each(["maria.silva@exemplo.invalid", "Maria.Silva@Exemplo.Invalid", "MARIA.SILVA"])(
    "recusa %s, que é o e-mail ou o começo dele",
    (senha) => {
      expect(recusa(senha)).toBe("Não use o seu e-mail como senha.");
    },
  );

  const CURTA = "A senha precisa ter 8 caracteres ou mais.";
  const FRACA = "Essa senha é fácil de adivinhar ou já vazou. Escolha outra.";

  // Conta o que a pessoa vê, e não as unidades em que o texto é guardado.
  it.each([
    ["quatro bandeiras", "🇧🇷🇵🇹🇦🇴🇲🇿"],
    ["quatro letras com o acento decomposto", "éàõç".normalize("NFD")],
    ["um emoji de família e uma letra", "👨\u200d👩\u200d👧\u200d👦a"],
  ])("recusa %s, curta demais", (_caso, senha) => {
    expect(recusa(senha)).toBe(CURTA);
  });

  it("aceita oito do que a pessoa vê", () => {
    expect(recusa("🇧🇷🇵🇹🇦🇴🇲🇿🇨🇻🇬🇼🇸🇹🇹🇱")).toBeNull();
    expect(recusa("éàõçíúâê".normalize("NFD"))).toBeNull();
    // Quatro ligaduras viram nove letras na forma que a biblioteca guarda.
    expect(recusa("\ufb01\ufb02\ufb00\ufb03")).toBeNull();
  });

  it("recusa a da lista escrita em largura inteira", () => {
    expect(recusa("ｐａｓｓｗｏｒｄ")).toBe(FRACA);
  });

  it.each(["        ", "\t\u00a0\u3000     "])("recusa %j, só de espaços", (senha) => {
    expect(recusa(senha)).toBe(FRACA);
  });

  it("mede o máximo na forma que a biblioteca guarda", () => {
    expect(recusa(longa(128, "éàõçíúâêô").normalize("NFD"))).toBeNull();
    expect(recusa("\ufb01".repeat(65))).toBe("A senha pode ter até 128 caracteres.");
  });

  it("compara o e-mail na mesma forma", () => {
    expect(recusa("ｍａｒｉａ.ｓｉｌｖａ")).toBe("Não use o seu e-mail como senha.");
  });

  it.each([
    "00000000",
    "aaaaaaaa",
    "AaAaAaAa",
    "🇧🇷".repeat(8),
    "12341234",
    "123123123",
    "12312312",
    "abababab",
    "asdasdasd",
    "123456123456",
    "87654321",
    "0987654321",
    "1234567890",
    "45678901",
    "abcdefgh",
    "ZYXWVUTS",
    "qwertyui",
    "asdfghjk",
    "lkjhgfds",
    "poiuytre",
    "１２３４５６７８",
  ])("recusa %s, que é só repetição ou sequência", (senha) => {
    expect(recusa(senha)).toBe(FRACA);
  });

  it.each([
    "o abcd do dia",
    "meu 12345678 secreto",
    "qwertyui-cavalo",
    "aaaaaaab",
    "12341235",
    "13572468",
    "1a2b3c4d",
    "cavalo-7cavalo-7",
  ])("não recusa %s, que só contém um padrão ou foge dele", (senha) => {
    expect(recusa(senha)).toBeNull();
  });
});
