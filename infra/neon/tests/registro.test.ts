/** O registro de recuperação: o que sobra de uma execução que morreu, e o que se faz com isso. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Executar } from "../cli.ts";
import {
  type Pendente,
  REGISTRO_PADRAO,
  type Registro,
  registroEmArquivo,
  registroNaMemoria,
} from "../registro.ts";
import { abrirProjeto, type Fontes } from "../temporaria.ts";
import { NOME_DO_PROJETO, PRODUCAO, PROJETO, simuladorDoNeon } from "./simulador.ts";

const AGORA = new Date("2026-12-25T22:00:00Z");
const pasta = mkdtempSync(join(tmpdir(), "pr-03-registro-"));
afterAll(() => rmSync(pasta, { recursive: true, force: true }));

function execucao(executar: Executar, registro: Registro, extras: Partial<Fontes> = {}) {
  return abrirProjeto({
    projeto: PROJETO,
    nomeDoProjeto: NOME_DO_PROJETO,
    executar,
    registro,
    agora: () => AGORA,
    esperar: async () => {},
    ...extras,
  });
}

/** A primeira execução morre depois de o Neon ter feito o efeito do verbo, sem ver a resposta. */
function quemMorreEm(verbo: string, executar: Executar) {
  let morreu = () => {};
  const morte = new Promise<void>((resolver) => {
    morreu = resolver;
  });
  const executarAte: Executar = async (argumentos) => {
    const saida = await executar(argumentos);
    if (argumentos[1] !== verbo) return saida;
    morreu();
    return new Promise(() => {});
  };
  return { executar: executarAte, morte };
}

const pendente = (extras: Partial<Omit<Pendente, "ramos">> = {}) => ({
  projeto: PROJETO,
  nome: "pr-03-antiga",
  origem: PRODUCAO,
  em: "2026-12-25T21:00:00.000Z",
  expiraEm: "2026-12-26T00:00:00.000Z",
  processo: process.pid,
  ...extras,
});

it("antes do pedido de criação, o disco já tem projeto, nome e hora", async () => {
  const neon = simuladorDoNeon();
  const arquivo = join(pasta, "antes.json");
  let noPedido: Pendente[] = [];
  const projeto = execucao(async (argumentos) => {
    if (argumentos[1] === "create") noPedido = registroEmArquivo(arquivo).pendentes();
    return neon.executar(argumentos);
  }, registroEmArquivo(arquivo));

  const temporaria = await projeto.criar();

  expect(noPedido).toMatchObject([
    { projeto: PROJETO, nome: temporaria.nome, em: AGORA.toISOString(), origem: PRODUCAO },
  ]);
});

describe("a execução seguinte procura pelo nome e limpa", () => {
  it.each(["create", "restore"])("depois de uma morte durante o %s", async (verbo) => {
    const neon = simuladorDoNeon();
    const registro = registroNaMemoria();
    const { executar, morte } = quemMorreEm(verbo, neon.executar);
    const primeira = execucao(executar, registro);
    void primeira.criar().then((t) => t.voltarAte(AGORA));
    await morte;
    expect(neon.ramos.size).toBeGreaterThan(1);

    await execucao(neon.executar, registro).limpar();

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
    expect(registro.pendentes()).toEqual([]);
  });

  it("sozinha, antes de criar a dela", async () => {
    const neon = simuladorDoNeon();
    const registro = registroNaMemoria();
    const { executar, morte } = quemMorreEm("create", neon.executar);
    void execucao(executar, registro).criar();
    await morte;

    await execucao(neon.executar, registro).criar();

    expect([...neon.ramos.values()].map((ramo) => ramo.name)).toHaveLength(2);
    expect(registro.pendentes()).toHaveLength(1);
  });
});

it("guarda o que ainda não apareceu até o prazo dele passar", async () => {
  const neon = simuladorDoNeon();
  const registro = registroNaMemoria();
  registro.anotar(pendente());

  const antes = await execucao(neon.executar, registro).limpar();
  const depois = await execucao(neon.executar, registro, {
    agora: () => new Date("2026-12-26T00:00:01Z"),
  }).limpar();

  expect([antes.semConfirmacao.length, depois.semConfirmacao.length]).toEqual([1, 0]);
  expect(registro.pendentes()).toEqual([]);
});

describe("o registro é preso ao projeto", () => {
  it("não cria nem apaga com pendência de outro, e diz como resolver", async () => {
    const neon = simuladorDoNeon();
    neon.acrescentar("br-antiga", "pr-03-antiga");
    const registro = registroNaMemoria();
    registro.anotar(pendente({ projeto: "outro-projeto" }));
    const projeto = execucao(neon.executar, registro);

    await expect(projeto.criar()).rejects.toThrow(/outro projeto.*--limpar/);
    expect(neon.pedidos).toEqual([]);
    expect(await projeto.limpar()).toMatchObject({ deOutroProjeto: 1 });

    expect(neon.ramos.has("br-antiga")).toBe(true);
    expect(registro.pendentes()).toHaveLength(1);
  });

  it("conta as criações de cada um", () => {
    const registro = registroNaMemoria();
    registro.anotar(pendente());
    registro.anotar(pendente({ projeto: "outro-projeto", nome: "pr-03-b" }));

    expect([registro.criacoes(PROJETO), registro.criacoes("outro-projeto")]).toEqual([1, 1]);
  });
});

it("não mexe no que outra execução viva pediu", async () => {
  const neon = simuladorDoNeon();
  neon.acrescentar("br-antiga", "pr-03-antiga");
  const registro = registroNaMemoria();
  registro.anotar(pendente({ processo: 999_999 }));
  const projeto = execucao(neon.executar, registro, { vivo: () => true });

  await expect(projeto.criar()).rejects.toThrow(/em andamento/);
  await expect(projeto.limpar()).rejects.toThrow(/em andamento/);

  expect(neon.pedidos).toEqual([]);
});

it("um registro mexido, que aponta a produção, não apaga nada", async () => {
  const neon = simuladorDoNeon();
  const registro = registroNaMemoria();
  registro.anotar(pendente());
  registro.anotarRamo("pr-03-antiga", { id: PRODUCAO, nome: "production" });

  await expect(execucao(neon.executar, registro).limpar()).rejects.toThrow(/Recusado/);

  expect(neon.verbos()).not.toContain("delete");
});

it.each([
  ["de formato antigo", '{"ids":[],"criacoes":4}'],
  ["quebrado", "{"],
  [
    "com nome sem o prefixo",
    JSON.stringify({
      formato: 1,
      criacoes: {},
      pendentes: [{ ...pendente({ nome: "production" }), ramos: [] }],
    }),
  ],
])("recusa o registro %s, sem pedir nada", async (_caso, conteudo) => {
  const neon = simuladorDoNeon();
  const arquivo = join(pasta, "ruim.json");
  writeFileSync(arquivo, conteudo);

  await expect(execucao(neon.executar, registroEmArquivo(arquivo)).criar()).rejects.toThrow(
    /Recusado.*registro/,
  );

  expect(neon.pedidos).toEqual([]);
});

it("o registro do comando fica fora do Git", () => {
  const { status } = spawnSync("git", ["check-ignore", "--quiet", REGISTRO_PADRAO]);

  expect(status).toBe(0);
});
