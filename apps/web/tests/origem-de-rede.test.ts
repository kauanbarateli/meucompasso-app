import { describe, expect, it } from "vitest";
import { origemDeRede, resumoDaOrigemDesconhecida } from "../servidor/origem-de-rede.ts";

const chave = "chave-sintetica-para-o-teste";
const dia = "2026-12-27";
const origem = (valor: string, extras: Record<string, string> = {}) =>
  origemDeRede(
    new Headers({ "x-rede-confiavel": valor, ...extras }),
    "x-rede-confiavel",
    chave,
    dia,
  );

describe("origem de rede confiável", () => {
  it("usa só o cabeçalho configurado e nunca retorna o endereço", () => {
    const primeira = origem("203.0.113.7", { "x-forwarded-for": "198.51.100.1" });
    expect(primeira).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(primeira).not.toContain("203.0.113.7");
    expect(origem("203.0.113.7", { "x-forwarded-for": "198.51.100.2" })).toBe(primeira);
    expect(origem("203.0.113.8")).not.toBe(primeira);
  });

  it("conta IPv6 pelo mesmo bloco /64 e reconhece IPv4 mapeado", () => {
    expect(origem("2001:db8:abcd:1234::1")).toBe(origem("2001:db8:abcd:1234:ffff::2"));
    expect(origem("2001:db8:abcd:1234::1")).not.toBe(origem("2001:db8:abcd:1235::1"));
    expect(origem("::ffff:203.0.113.7")).toBe(origem("203.0.113.7"));
  });

  it("não confia em configuração ausente, valor inválido ou lista de endereços", () => {
    expect(
      origemDeRede(new Headers({ "x-forwarded-for": "203.0.113.7" }), undefined, chave, dia),
    ).toBeNull();
    expect(origemDeRede(new Headers(), "inválido nome", chave, dia)).toBeNull();
    expect(origem("203.0.113.7, 198.51.100.1")).toBeNull();
    expect(origem("nome.exemplo.invalid")).toBeNull();
  });

  it("a origem desconhecida também muda ao trocar a chave diária", () => {
    const resumo = resumoDaOrigemDesconhecida(chave, dia);
    expect(resumo).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(resumoDaOrigemDesconhecida(`${chave}-outra`, dia)).not.toBe(resumo);
    expect(resumoDaOrigemDesconhecida(chave, "2026-12-28")).not.toBe(resumo);
  });

  it("separa os resumos por dia e por chave", () => {
    const headers = new Headers({ "x-rede-confiavel": "203.0.113.7" });
    expect(origemDeRede(headers, "x-rede-confiavel", chave, "2026-12-28")).not.toBe(
      origem("203.0.113.7"),
    );
    expect(origemDeRede(headers, "x-rede-confiavel", `${chave}-outra`, dia)).not.toBe(
      origem("203.0.113.7"),
    );
  });
});
