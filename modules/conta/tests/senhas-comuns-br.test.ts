import { describe, expect, it } from "vitest";
import { recusaDaSenha } from "../dominio.ts";
import { ehComumNoBrasil } from "../lib/senhas-comuns-br.ts";

const recusa = (senha: string) =>
  recusaDaSenha(senha, "clara@exemplo.invalid", { has: ehComumNoBrasil }) !== null;

describe("senhas comuns no Brasil", () => {
  it.each([
    "mudar123",
    "Brasil123",
    "trocar123",
    "brasil2026",
    "senha1234",
    "maria1990",
    "João2024",
    "joao2024",
    "flamengo123",
  ])("recusa %s", (senha) => {
    expect(recusa(senha)).toBe(true);
  });

  it.each([
    "Mudar@123",
    "Brasil#2024",
    "brasil 2024",
    "trocar_-123",
    "S3nh@123",
    "$enha@2025",
    "Br@s1l123",
    "r0dr!go2024",
    "Senh@123",
    "mudar!@1234",
  ])("recusa %s, a mesma com outra escrita", (senha) => {
    expect(recusa(senha)).toBe(true);
  });

  it.each([
    "Mudar123!",
    "Brasil2024!",
    "Senha@123!",
    "!Mudar123",
    "#brasil2024",
    "**Senha@123**",
    "$enha123.",
  ])("recusa %s, com sinal sobrando no começo ou no fim", (senha) => {
    expect(recusa(senha)).toBe(true);
  });

  it.each([
    "Este ano eu volto a morar no Brasil, em 2026!",
    "(o gato da maria nasceu em 2019.)",
    "brasil123-cavalo",
    "maria-pedalou-7",
    "cavalo-brasil123",
    "Mudar@123-de-casa-nova",
    "meu brasil 2024",
    "brasileiros2024",
    "mudar@5678",
    "mudar1123",
  ])("não recusa %s, que só contém uma palavra comum ou um número", (senha) => {
    expect(recusa(senha)).toBe(false);
  });

  it.each([
    "brasil12345",
    "senha123456",
    "mariana12",
    "brasil99",
    "Corinthians@10",
    "janeiro2024",
    "Março1234",
    "dezembro123",
    "thiago123",
    "chapecoense2019",
    "botafogo07",
  ])("recusa %s, com os outros finais, nomes, times e meses", (senha) => {
    expect(recusa(senha)).toBe(true);
  });

  it.each([
    "senhasenha",
    "amoramor",
    "BrasilBrasil",
    "Senh@senh@!",
    "senhasenha123",
    "flamengoflamengo",
    "anaanaana",
  ])("recusa %s, que é a palavra repetida", (senha) => {
    expect(recusa(senha)).toBe(true);
  });

  it.each([
    "#$%&*ana)(*&2024!?",
    "!!!!!!ana!!!!2024",
    "{}[]<>amor()=+;:10",
    "()#%&senha^~|senha*+=?",
  ])("não recusa %s, em que os sinais são a maior parte", (senha) => {
    expect(recusa(senha)).toBe(false);
  });

  it.each(["senhacavalo", "amorcavalo", "cavalo-amor-amor", "mariana1"])(
    "não recusa %s, que não tem a forma de senha comum",
    (senha) => {
      expect(recusa(senha)).toBe(false);
    },
  );
});
