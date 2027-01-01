/** A regra de aprovar, em todas as combinações dos fatos, e quem pode chamar a aprovação. */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Fatos, julgar, type Motivo } from "../lib/aprovacao.ts";

const BOM: Fatos = {
  versao: "bbb",
  emAndamento: false,
  aberto: null,
  tiradas: ["aaa"],
  provaAqui: false,
  noAnterior: null,
  saudavel: true,
};

/** O que cada fato tem de ruim, na ordem em que a regra responde. */
const RUINS: [Motivo["causa"], (fatos: Fatos) => boolean, RegExp][] = [
  ["troca", (f) => f.emAndamento, /em andamento.*painel/],
  ["pedido", (f) => f.aberto !== null, /espere mais 3 minutos/],
  ["prova", (f) => f.noAnterior === false && !f.provaAqui, /não passou no ambiente anterior/],
  ["saude", (f) => !f.saudavel, /não passa na saúde/],
  ["tirada", (f) => f.tiradas.includes(f.versao), /mandada sair.*--liberar-versao bbb/],
];

const TODAS: Fatos[] = [false, true].flatMap((emAndamento) =>
  [null, "um pedido: espere mais 3 minutos"].flatMap((aberto) =>
    [["aaa"], ["aaa", "bbb"]].flatMap((tiradas) =>
      [false, true].flatMap((provaAqui) =>
        [null, true, false].flatMap((noAnterior) =>
          [true, false].map((saudavel) => ({
            versao: "bbb",
            emAndamento,
            aberto,
            tiradas,
            provaAqui,
            noAnterior,
            saudavel,
          })),
        ),
      ),
    ),
  ),
);

describe("julgar", () => {
  it("são todas as combinações", () => {
    expect(new Set(TODAS.map((fatos) => JSON.stringify(fatos))).size).toBe(96);
  });

  it.each(TODAS.map((fatos) => [JSON.stringify(fatos), fatos] as const))("%s", (_nome, fatos) => {
    const [primeiro] = RUINS.filter(([, ruim]) => ruim(fatos));
    const motivo = julgar(fatos);

    expect(motivo?.causa ?? null).toBe(primeiro?.[0] ?? null);
    if (primeiro) expect(motivo?.frase).toMatch(primeiro[2]);
  });

  it.each<[string, Partial<Fatos>, boolean]>([
    ["no primeiro ambiente, a saúde basta", {}, true],
    ["no que depende, a prova daqui basta", { noAnterior: false, provaAqui: true }, true],
    ["no que depende, o anterior basta", { noAnterior: true }, true],
    ["no que depende, sem as duas não", { noAnterior: false }, false],
  ])("%s", (_caso, fatos, pode) => {
    expect(julgar({ ...BOM, ...fatos }) === null).toBe(pode);
  });
});

describe("quem aprova", () => {
  const PASTA = fileURLToPath(new URL("../", import.meta.url));
  /** Fora dos testes, quem chama um método com esse nome. A definição não tem o ponto. */
  const chamam = () =>
    readdirSync(PASTA, { recursive: true, encoding: "utf8" })
      .filter((nome) => nome.endsWith(".ts") && !nome.startsWith("tests"))
      .filter((nome) => /(\.|\?\.|\[["'])marcarConferida/.test(readFileSync(PASTA + nome, "utf8")))
      .sort();

  it("só um lugar chama a aprovação", () => {
    expect(chamam()).toEqual(["lib/aprovar.ts"]);
  });
});
