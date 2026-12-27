/**
 * O que o comando faz quando não dá para ter certeza: efeito que chega atrasado, resposta que
 * não bate com a lista e branch que não tem a cara do que a ferramenta criou.
 */
import { describe, expect, it } from "vitest";
import type { Executar } from "../cli.ts";
import { registroNaMemoria } from "../registro.ts";
import { abrirProjeto, type Fontes } from "../temporaria.ts";
import { type Defeitos, NOME_DO_PROJETO, PRODUCAO, PROJETO, simuladorDoNeon } from "./simulador.ts";

const AGORA = new Date("2026-12-25T22:00:00Z");
const antes = (ms: number) => new Date(AGORA.getTime() - ms).toISOString();
/** Os pedidos que escrevem ou revelam senha. */
const SENSIVEIS = ["delete", "restore", "connection-string", "roles", "databases"];
const sensiveis = (verbos: string[]) => verbos.filter((verbo) => SENSIVEIS.includes(verbo));

function montar(defeitos: Defeitos = {}) {
  const neon = simuladorDoNeon({ relogio: () => AGORA, ...defeitos });
  const registro = registroNaMemoria();
  const abrir = (extras: Partial<Fontes> = {}) =>
    abrirProjeto({
      projeto: PROJETO,
      nomeDoProjeto: NOME_DO_PROJETO,
      executar: neon.executar,
      registro,
      agora: () => AGORA,
      esperar: async () => {},
      ...extras,
    });
  return { neon, registro, abrir };
}

const nomes = (neon: ReturnType<typeof simuladorDoNeon>) =>
  [...neon.ramos.values()].map((ramo) => ramo.name);
/** O CLI morre com o pedido já no Neon, e o efeito só aparece depois. */
const morreEAtrasa = (alvo: string): Defeitos => ({
  atrasar: (verbo) => verbo === alvo,
  falhar: (verbo) => (verbo === alvo ? { erro: "sinal", depois: true } : undefined),
});

describe("a cópia que aparece depois da limpeza", () => {
  it("a que chega durante a espera também é apagada, e só então a pendência sai", async () => {
    const { neon, registro, abrir } = montar(morreEAtrasa("restore"));
    const temporaria = await abrir({ esperar: async () => neon.chegar() }).criar();

    await expect(temporaria.voltarAte(AGORA)).rejects.toThrow(/restore falhou/);
    await temporaria.apagar();

    expect(nomes(neon)).toEqual(["production"]);
    expect(registro.pendentes()).toEqual([]);
  });

  it.each([
    ["o CLI morre", morreEAtrasa("restore"), /restore falhou/],
    ["o Neon responde sucesso", { atrasar: (v: string) => v === "restore" }, /cópia/],
  ])("quando %s e ela só chega depois, a pendência fica", async (_caso, defeitos, motivo) => {
    const { neon, registro, abrir } = montar(defeitos);
    const temporaria = await abrir().criar();
    await expect(temporaria.voltarAte(AGORA)).rejects.toThrow(motivo);

    await expect(temporaria.apagar()).rejects.toThrow(/--limpar/);
    expect(registro.pendentes()).toMatchObject([{ nome: temporaria.nome }]);

    neon.chegar();
    expect(nomes(neon)).toHaveLength(2);
    const { semConfirmacao } = await abrir().limpar();

    expect(semConfirmacao).toEqual([]);
    expect(nomes(neon)).toEqual(["production"]);
    expect(registro.pendentes()).toEqual([]);
  });

  it("vale para a criação: sem sinal dela, a pendência fica e o erro manda limpar", async () => {
    const { neon, registro, abrir } = montar(morreEAtrasa("create"));

    await expect(abrir().criar()).rejects.toThrow(/create falhou.*--limpar/s);
    expect(registro.pendentes()).toHaveLength(1);

    neon.chegar();
    await abrir().limpar();

    expect(nomes(neon)).toEqual(["production"]);
    expect(registro.pendentes()).toEqual([]);
  });

  it("a pendência só sai depois de uma espera e de mais uma leitura", async () => {
    const { neon, registro } = montar();
    const passos: string[] = [];
    const executar: Executar = (argumentos) => {
      passos.push(argumentos[0] === "branches" ? (argumentos[1] ?? "") : (argumentos[0] ?? ""));
      return neon.executar(argumentos);
    };
    const projeto = abrirProjeto({
      projeto: PROJETO,
      nomeDoProjeto: NOME_DO_PROJETO,
      executar,
      registro,
      agora: () => AGORA,
      esperar: async () => {
        passos.push(`espera com ${registro.pendentes().length} pendente`);
      },
    });
    const temporaria = await projeto.criar();

    await temporaria.apagar();

    expect(passos.slice(-4)).toEqual(["delete", "list", "espera com 1 pendente", "list"]);
    expect(registro.pendentes()).toEqual([]);
  });

  it("com uma pendência em dúvida, não cria outra", async () => {
    const { neon, abrir } = montar(morreEAtrasa("create"));
    await expect(abrir().criar()).rejects.toThrow();
    const pedidos = neon.pedidos.length;

    await expect(abrir().criar()).rejects.toThrow(/sem confirmação.*--limpar/s);

    expect(neon.verbos().slice(pedidos)).not.toContain("create");
  });

  it("passado o prazo, uma leitura sem o nome encerra a dúvida", async () => {
    const { registro, abrir } = montar(morreEAtrasa("create"));
    await expect(abrir().criar()).rejects.toThrow();

    const depois = new Date(AGORA.getTime() + 4 * 3_600_000);
    const { semConfirmacao } = await abrir({ agora: () => depois }).limpar();

    expect(semConfirmacao).toEqual([]);
    expect(registro.pendentes()).toEqual([]);
  });
});

/** Troca o que a lista mostra da temporária, depois de ela ser pedida. */
function aoListar(trocar: (ramo: { id: string; name: string }) => object[]): Defeitos {
  let pedida = false;
  return {
    adulterar: (verbo, resposta) => {
      if (verbo === "create") pedida = true;
      if (verbo !== "list" || !pedida) return resposta;
      return (resposta as { id: string; name: string }[]).flatMap((ramo) =>
        ramo.id === PRODUCAO ? [ramo] : trocar(ramo),
      );
    },
  };
}

describe("resposta de sucesso que não bate com a lista", () => {
  it("com um id novo que não existe, não assume a posse e limpa pelo nome", async () => {
    const { neon, registro, abrir } = montar({
      adulterar: (verbo, resposta) => {
        if (verbo !== "create") return resposta;
        const { branch, ...resto } = resposta as { branch: object };
        return { ...resto, branch: { ...branch, id: "br-inventada" } };
      },
    });

    await expect(abrir().criar()).rejects.toThrow(/não confirma/);

    expect(nomes(neon)).toEqual(["production"]);
    expect(registro.pendentes()).toEqual([]);
  });

  it("com branch e também branches de duas entradas, é ambígua: não assume e limpa", async () => {
    const { neon, registro, abrir } = montar({
      adulterar: (verbo, resposta) => {
        if (verbo !== "create") return resposta;
        const { branch } = resposta as { branch: object };
        return {
          ...(resposta as object),
          branches: [branch, { ...branch, id: "br-outra", name: "outra" }],
        };
      },
    });

    await expect(abrir().criar()).rejects.toThrow(/ambígua/);

    expect(sensiveis(neon.verbos())).toEqual(["delete"]);
    expect(nomes(neon)).toEqual(["production"]);
    expect(registro.pendentes()).toEqual([]);
  });

  it.each([
    ["duas com o nome", aoListar((ramo) => [ramo, { ...ramo, id: "br-gemea" }])],
    ["outra mãe", aoListar((ramo) => [{ ...ramo, parent_id: "br-outra" }])],
    ["nascimento anterior", aoListar((ramo) => [{ ...ramo, created_at: antes(86_400_000) }])],
    ["nenhuma data", aoListar((ramo) => [{ ...ramo, created_at: undefined }])],
    ["nada dela", aoListar(() => [])],
  ])("com %s na lista, não assume a posse, não apaga e fica pendente", async (_caso, defeito) => {
    const { neon, registro, abrir } = montar(defeito);

    await expect(abrir().criar()).rejects.toThrow(/não confirma/);

    expect(sensiveis(neon.verbos())).toEqual([]);
    expect(registro.pendentes()).toHaveLength(1);
  });

  it("aceita alguns segundos de diferença entre o relógio daqui e o do Neon", async () => {
    const { abrir } = montar(aoListar((ramo) => [{ ...ramo, created_at: antes(20_000) }]));

    await expect(abrir().criar()).resolves.toMatchObject({ id: "br-temporaria-1" });
  });

  it("na volta no tempo, a cópia que não bate não vira posse", async () => {
    let voltou = false;
    const { neon, abrir } = montar({
      adulterar: (verbo, resposta) => {
        if (verbo === "restore") voltou = true;
        if (verbo !== "list" || !voltou) return resposta;
        return (resposta as { name: string }[]).map((ramo) =>
          ramo.name.endsWith("-antes1") ? { ...ramo, parent_id: "br-outra" } : ramo,
        );
      },
    });
    const temporaria = await abrir().criar();

    await expect(temporaria.voltarAte(AGORA)).rejects.toThrow(/cópia/);
    await expect(temporaria.apagar()).rejects.toThrow(/Recusado.*antes1/);

    expect(sensiveis(neon.verbos())).toEqual(["restore"]);
  });
});

describe("só apaga o que tem a cara do que a ferramenta criou", () => {
  const NOME = "pr-03-20261225-2100-beef";
  const anotada = {
    projeto: PROJETO,
    nome: NOME,
    origem: PRODUCAO,
    em: "2026-12-25T21:00:00.000Z",
    expiraEm: "2026-12-26T00:00:00.000Z",
    processo: process.pid,
  };
  function sobra(marcas: object = {}, nome = NOME, registrada: Partial<typeof anotada> = {}) {
    const cenario = montar();
    cenario.registro.anotar({ ...anotada, nome, ...registrada });
    cenario.neon.acrescentar("br-sobra", nome, marcas);
    return cenario;
  }

  const COPIA = `${NOME}-antes1`;
  /** A temporária e a cópia na lista, cada uma com a mãe dada. */
  function comCopia(
    maes: { temporaria: string; copia: string | undefined },
    nomeDaCopia = COPIA,
    pedida = true,
  ) {
    const cenario = montar();
    cenario.registro.anotar(anotada);
    if (pedida) cenario.registro.anotarPedido(NOME, COPIA);
    cenario.neon.acrescentar("br-temp", NOME, { parent_id: maes.temporaria });
    cenario.neon.acrescentar("br-copia", nomeDaCopia, { parent_id: maes.copia } as object);
    cenario.neon.acrescentar("br-dev", "dev");
    return cenario;
  }

  it.each([
    ["a temporária é filha da cópia", { temporaria: "br-copia", copia: PRODUCAO }],
    ["a cópia é filha da temporária", { temporaria: PRODUCAO, copia: "br-temp" }],
    ["as duas são filhas da padrão", { temporaria: PRODUCAO, copia: PRODUCAO }],
  ])("pedidas as duas, apaga as duas quando %s", async (_caso, maes) => {
    const { neon, registro, abrir } = comCopia(maes);

    await abrir().limpar();

    expect(nomes(neon)).toEqual(["production", "dev"]);
    expect(registro.pendentes()).toEqual([]);
  });

  it.each([
    [
      "a -antes1 nunca foi pedida",
      () => comCopia({ temporaria: PRODUCAO, copia: PRODUCAO }, COPIA, false),
      COPIA,
    ],
    [
      "a corrente passa por uma -antes2 que não pedimos",
      () => comCopia({ temporaria: "br-copia", copia: PRODUCAO }, `${NOME}-antes2`),
      `${NOME}-antes2`,
    ],
    [
      "a corrente passa por uma branch de outra pessoa",
      () => comCopia({ temporaria: "br-dev", copia: PRODUCAO }),
      "dev",
    ],
    [
      "as duas são mãe uma da outra",
      () => comCopia({ temporaria: "br-copia", copia: "br-temp" }),
      NOME,
    ],
    ["a cópia não tem mãe", () => comCopia({ temporaria: "br-copia", copia: undefined }), COPIA],
  ])("para sem apagar nada quando %s, e diz o nome", async (_caso, montarCaso, culpada) => {
    const { neon, registro, abrir } = montarCaso();

    const erro = await abrir()
      .limpar()
      .catch((falha: Error) => falha);

    expect(String(erro)).toMatch(/Recusado: não apago/);
    expect(String(erro)).toContain(culpada);
    expect(neon.verbos()).not.toContain("delete");
    expect(registro.pendentes()).toHaveLength(1);
  });

  it("apagar não leva uma -antes1 que esta criação não pediu", async () => {
    const { neon, abrir } = montar();
    const temporaria = await abrir().criar();
    neon.acrescentar("br-alheia", `${temporaria.nome}-antes1`);

    await expect(temporaria.apagar()).rejects.toThrow(/antes1: esta criação nunca pediu/);

    expect(neon.verbos()).not.toContain("delete");
  });

  it("apaga a que bate em tudo", async () => {
    const { neon, abrir } = sobra();

    await abrir().limpar();

    expect(nomes(neon)).toEqual(["production"]);
  });

  it.each([
    ["tem homônima", () => sobra(), /mais de uma/],
    ["tem nome fora do formato", () => sobra({}, "pr-03-antiga"), /formato/],
    [
      "é filha de quem o registro diz, e não da padrão da lista",
      () => sobra({ parent_id: "br-dev" }, NOME, { origem: "br-dev" }),
      /filha/,
    ],
    ["nasceu antes da anotação", () => sobra({ created_at: antes(86_400_000) }), /antes/],
    ["não diz quando nasceu", () => sobra({ created_at: undefined }), /antes|quando/],
  ])("não apaga a que %s, mostra o nome e para", async (caso, montarCaso, motivo) => {
    const { neon, registro, abrir } = montarCaso();
    if (caso === "tem homônima") neon.acrescentar("br-gemea", NOME);
    const nome = registro.pendentes()[0]?.nome as string;

    const erro = await abrir()
      .limpar()
      .catch((falha: Error) => falha);

    expect(String(erro)).toContain(nome);
    expect(String(erro)).toMatch(motivo);
    expect(neon.verbos()).not.toContain("delete");
    expect(registro.pendentes()).toHaveLength(1);
  });
});

describe("escrever pede o nome do projeto", () => {
  it.each([
    ["sem o nome", undefined],
    ["com outro nome", "producao-de-verdade"],
  ])("%s, não cria, não conta criação e não grava no registro", async (_caso, nomeDoProjeto) => {
    const { neon, registro, abrir } = montar();

    await expect(abrir({ nomeDoProjeto } as Partial<Fontes>).criar()).rejects.toThrow(
      /nome-do-projeto/,
    );

    expect(neon.verbos().filter((verbo) => verbo !== "projects")).toEqual([]);
    expect([registro.criacoes(PROJETO), registro.pendentes()]).toEqual([0, []]);
  });

  it("com outro nome, --limpar não apaga o que o registro aponta", async () => {
    const { neon, abrir } = montar();
    await abrir().criar();

    await expect(abrir({ nomeDoProjeto: "outro" }).limpar()).rejects.toThrow(/nome-do-projeto/);

    expect(neon.verbos()).not.toContain("delete");
  });
});
