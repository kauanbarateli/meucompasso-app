/** O que só vai sozinho sai do registro dos módulos; a tela e o app do Mac têm de concordar. */
import { readFileSync } from "node:fs";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import { consultaDaPerguntaLivre, moduloDoAssistente } from "@app/assistente/servidor";
import { criarClickupNoServidor } from "@app/clickup/servidor";
import { CONSULTAS_DE_FORA, CONSULTAS_NO_CORPO } from "@app/cliente/dados";
import { OBRIGATORIOS, PARAMETROS, recusaDoPedido } from "@app/cliente/mac";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { z } from "zod";
import { comConfigurados, MODULOS } from "../servidor/montagem.ts";

// Com provedores: há consulta que só existe quando o módulo recebe com quem falar. Declarar não
// chama nenhuma dessas portas.
const nada = {} as never;
const registro: readonly ModuloNoServidor[] = comConfigurados(MODULOS, [
  criarClickupNoServidor(async () => [], {
    portas: nada,
    ids: nada,
    transportar: nada,
    alteracao: nada,
  }),
  criarArquivosNoServidor({ gmail: nada }),
  moduloDoAssistente(
    { fontes: [], conexoes: [] },
    { perguntaLivre: consultaDaPerguntaLivre(nada) },
  ),
]);

const consultas = registro.flatMap((modulo) =>
  Object.entries(modulo.consultas).map(([name, consulta]) => ({
    name,
    reservada: Boolean(modulo.foraDoLote),
    sozinha: Boolean(consulta.entradaNoCorpo || consulta.deFora || consulta.carregarSemEfeito),
    comEstimativa: Boolean(consulta.sozinhaQuando),
  })),
);

const fonteDoMac = (arquivo: string) =>
  readFileSync(new URL(`../../mac/Packages/${arquivo}`, import.meta.url), "utf8");
const listaDoSwift = (nome: string) => {
  const swift = fonteDoMac("ShellKit/Sources/Ponte.swift");
  const lista = swift.match(new RegExp(`${nome}: Set<String> = \\[([\\s\\S]*?)\\]`))?.[1] ?? "";
  return new Set([...lista.matchAll(/"([A-Za-z]+)"/g)].map((achado) => achado[1] ?? ""));
};
/** As duas tabelas do app: o nome de cada consulta e o dos parâmetros dela. */
function tabelaDoSwift(nome: string): Record<string, string[]> {
  const swift = fonteDoMac("ShellKit/Sources/Ponte.swift");
  const bloco = swift.match(new RegExp(`${nome} = \\[\n([\\s\\S]*?)\n    \\]\n`))?.[1] ?? "";
  // Os formatos têm colchetes: saem antes, e sobram só os nomes.
  const nomes = bloco
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/#"[\s\S]*?"#/g, "0")
    .replace(/:\s*"(?:[^"\\\n]|\\.)*"/g, ": 0");
  return Object.fromEntries(
    [...nomes.matchAll(/"([A-Za-z]+)":\s*\[([^\]]*)\]/g)].map(([, consulta, dentro]) => [
      consulta,
      [...(dentro ?? "").matchAll(/"([A-Za-z]+)"/g)].map((achado) => achado[1] ?? "").sort(),
    ]),
  );
}
/** Os nomes que a entrada da consulta aceita, em qualquer das formas dela. */
function aceitos(entrada: unknown): string[] {
  type Forma = { properties?: object; anyOf?: Forma[]; oneOf?: Forma[] };
  const forma = z.toJSONSchema(entrada as z.ZodType, {
    io: "input",
    unrepresentable: "any",
  }) as Forma;
  return [forma, ...(forma.anyOf ?? []), ...(forma.oneOf ?? [])].flatMap((uma) =>
    Object.keys(uma.properties ?? {}),
  );
}
const noLote = (name: string, params?: Record<string, string>) =>
  recusaDoPedido({
    contract: "ponte-mac/v1",
    type: "consultarLote",
    queries: [{ name, ...(params && { params }) }],
  }) === null;

it("o que o serviço só atende sozinho, a tela não põe no lote", () => {
  const sozinhas = consultas.filter(({ sozinha }) => sozinha).map(({ name }) => name);
  expect([...new Set([...sozinhas, ...CONSULTAS_NO_CORPO])].filter((name) => noLote(name))).toEqual(
    [],
  );
});

it("a lista do app do Mac é a do registro, com toda a de texto digitado", () => {
  const noSwift = listaDoSwift("foraDoLote");
  const exigidas = consultas.filter(({ sozinha, reservada }) => sozinha || reservada);
  expect(
    [...exigidas.map(({ name }) => name), ...CONSULTAS_NO_CORPO].filter(
      (name) => !noSwift.has(name),
    ),
  ).toEqual([]);
  const registradas = new Set(consultas.map(({ name }) => name));
  expect([...noSwift].filter((name) => !registradas.has(name))).toEqual([]);
});

it("quem só vai sozinha com estimativa fica fora do lote na tela e no app", () => {
  const nomes = consultas.filter(({ comEstimativa }) => comEstimativa).map(({ name }) => name);
  const id = "019a1b2c-3d4e-7000-8000-000000000001";
  expect(nomes.filter((name) => noLote(name, { id, estimate: "1" }))).toEqual([]);
  expect(nomes.filter((name) => !noLote(name, { id }))).toEqual([]);
  expect([...listaDoSwift("foraDoLoteComEstimativa")].sort()).toEqual(nomes.sort());
});

it("a página deixa sair toda consulta com parâmetro que o app e o serviço conhecem", () => {
  const doSwift = tabelaDoSwift("parametrosDasConsultas");
  const daPagina = Object.fromEntries(
    Object.entries(PARAMETROS).map(([name, lista]) => [name, Object.keys(lista).sort()]),
  );
  expect(Object.keys(doSwift).length).toBeGreaterThan(40);
  const diferentes = (um: Record<string, string[]>, outro: Record<string, string[]>) =>
    [...new Set([...Object.keys(um), ...Object.keys(outro)])]
      .filter((name) => String(um[name]) !== String(outro[name]))
      .sort();
  // O nome que aparece aqui falta numa das duas, ou leva parâmetros diferentes.
  expect(diferentes(doSwift, daPagina)).toEqual([]);
  expect(
    diferentes(
      tabelaDoSwift("parametrosObrigatorios"),
      Object.fromEntries(
        Object.entries(OBRIGATORIOS).map(([name, lista]) => [name, [...lista].sort()]),
      ),
    ),
  ).toEqual([]);
  const registradas = new Set(consultas.map(({ name }) => name));
  expect(Object.keys(doSwift).filter((name) => !registradas.has(name))).toEqual([]);
  // O que o serviço aceita de cada consulta a página também deixa sair.
  const semSaida = registro.flatMap((modulo) =>
    Object.entries(modulo.consultas).flatMap(([name, consulta]) =>
      aceitos(consulta.entrada)
        .filter((parametro) => !daPagina[name]?.includes(parametro))
        .map((parametro) => `${name}.${parametro}`),
    ),
  );
  expect(semSaida).toEqual([]);
});

it("o app manda no corpo, e como leitura de fora, as mesmas consultas que a web", () => {
  const cliente = fonteDoMac("DadosLocais/Sources/ClienteDaAPI.swift");
  const nomesDe = (linha: RegExp) =>
    [...(cliente.match(linha)?.[1] ?? "").matchAll(/"([A-Za-z]+)"/g)].map((achado) => achado[1]);
  const deFora = nomesDe(/consultasDeFora: Set<String> = \[(.*)\]/);
  const maisNoCorpo = nomesDe(/consultasNoCorpo: Set<String> = consultasDeFora\.union\(\[(.*)\]\)/);
  expect([...deFora].sort()).toEqual([...CONSULTAS_DE_FORA].sort());
  expect([...deFora, ...maisNoCorpo].sort()).toEqual([...CONSULTAS_NO_CORPO].sort());
});

it("o contrato proíbe no lote o mesmo que o app", () => {
  const esquema = JSON.parse(
    readFileSync(
      new URL("../../../contracts/ponte-mac/v1/pedido.schema.json", import.meta.url),
      "utf8",
    ),
  );
  const doContrato: string[] =
    esquema.$defs.consultarLote.properties.queries.items.properties.name.not.enum;
  expect([...doContrato].sort()).toEqual([...listaDoSwift("foraDoLote")].sort());
});

type Regra = {
  if: { properties: { name: { const?: string; enum?: string[]; not?: { enum: string[] } } } };
  then: {
    required?: string[];
    properties: {
      params:
        | false
        | {
            additionalProperties: boolean;
            minProperties: number;
            required?: string[];
            properties: Record<string, { $ref?: string; const?: string; pattern?: string }>;
          };
    };
  };
};

it("o contrato leva parâmetros nas consultas da ponte, com os mesmos formatos e obrigatórios", () => {
  const { $defs } = JSON.parse(
    readFileSync(
      new URL("../../../contracts/ponte-mac/v1/pedido.schema.json", import.meta.url),
      "utf8",
    ),
  );
  const formato = ({
    $ref,
    const: fixo,
    pattern,
  }: {
    $ref?: string;
    const?: string;
    pattern?: string;
  }) => ($ref === "#/$defs/id" ? $defs.id.pattern : fixo ? `^${fixo}$` : pattern);
  const doContrato: Record<string, unknown> = {};
  const aceitas: string[] = [];
  let recusadas: string[] = [];
  for (const { if: quando, then } of $defs.parametrosDaConsulta.allOf as Regra[]) {
    const { name } = quando.properties;
    const { params } = then.properties;
    if (params === false) {
      recusadas = name.not?.enum ?? [];
      continue;
    }
    expect([params.additionalProperties, params.minProperties]).toEqual([false, 1]);
    // `params` é obrigatório no pedido quando, e só quando, há campo obrigatório dentro dele.
    expect(then.required?.includes("params") ?? false).toBe(Boolean(params.required?.length));
    for (const consulta of name.enum ?? [name.const ?? ""]) {
      aceitas.push(consulta);
      doContrato[consulta] = {
        params: Object.fromEntries(
          Object.entries(params.properties).map(([campo, regra]) => [campo, formato(regra)]),
        ),
        obrigatorios: [...(params.required ?? [])].sort(),
      };
    }
  }
  const daPonte = Object.fromEntries(
    Object.entries(PARAMETROS).map(([name, lista]) => [
      name,
      {
        params: Object.fromEntries(
          Object.entries(lista).map(([campo, regra]) => [campo, regra.source]),
        ),
        obrigatorios: [...(OBRIGATORIOS[name] ?? [])].sort(),
      },
    ]),
  );
  const diferentes = [...new Set([...aceitas, ...Object.keys(daPonte)])]
    .filter((name) => {
      try {
        expect(doContrato[name]).toEqual(daPonte[name]);
        return false;
      } catch {
        return true;
      }
    })
    .sort();
  // O nome que aparece aqui foi esquecido num dos lados, ou leva parâmetros diferentes.
  expect(diferentes).toEqual([]);
  // Uma regra por consulta, e a que recusa `params` deixa de fora exatamente essas.
  expect(aceitas).toHaveLength(new Set(aceitas).size);
  expect([...recusadas].sort()).toEqual(Object.keys(PARAMETROS).sort());
  // Quem não vai sem parâmetros é o mesmo na página e no app.
  const semNada = Object.keys(PARAMETROS).filter(
    (name) => recusaDoPedido({ contract: "ponte-mac/v1", type: "consultar", name }) !== null,
  );
  const noSwift = fonteDoMac("ShellKit/Sources/Ponte.swift").match(
    /return \[([^\]]*)\]\.contains\(consulta\) \? nil/,
  )?.[1];
  expect(semNada.sort()).toEqual(
    [...(noSwift ?? "").matchAll(/"([A-Za-z]+)"/g)].map((achado) => achado[1]).sort(),
  );
});
