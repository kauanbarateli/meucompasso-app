import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { conteiner, type Docker, nomeDoProjeto } from "../conteiner.ts";

/** Docker de mentira: guarda o que foi pedido e responde pelo estado combinado. */
function dockerFalso({
  existe = false,
  noAr = false,
  porta = 54_321,
  dono = "/tmp/andar-um",
  volumes = [] as string[],
} = {}) {
  const pedidos: {
    comando: string;
    projeto: string;
    variaveis: NodeJS.ProcessEnv;
    composicoes: string[];
  }[] = [];
  const estado = { existe: existe || noAr, noAr };
  const docker: Docker = (argumentos, variaveis) => {
    if (argumentos[0] === "volume") {
      const filtro = argumentos.at(-1)?.split("=").at(-1);
      const meus = volumes.filter((projeto) => projeto === filtro);
      return { status: 0, stdout: meus.map(() => "volume\n").join(""), stderr: "" };
    }
    if (argumentos[0] === "ps") {
      return { status: 0, stdout: estado.existe ? "abc\n" : "", stderr: "" };
    }
    // O rótulo gravado no contêiner que existe.
    if (argumentos[0] === "inspect") {
      return { status: 0, stdout: `/nome-do-conteiner\t${dono}\n`, stderr: "" };
    }
    const comando = argumentos.slice(argumentos.lastIndexOf("-f") + 2).join(" ");
    const composicoes = argumentos.filter((_, i) => argumentos[i - 1] === "-f");
    const projeto = argumentos[argumentos.indexOf("--project-name") + 1] ?? "";
    pedidos.push({ comando, projeto, variaveis, composicoes });
    let saida = "";
    if (comando === "ps --all --quiet") saida = estado.existe ? "abc\n" : "";
    if (comando === "ps --status running --quiet") saida = estado.noAr ? "abc\n" : "";
    if (comando === "port banco 5432") saida = `127.0.0.1:${porta}\n`;
    if (comando.startsWith("up ")) Object.assign(estado, { existe: true, noAr: true });
    return { status: 0, stdout: saida, stderr: "" };
  };
  return { docker, pedidos, comandos: () => pedidos.map((pedido) => pedido.comando) };
}

describe("nome do projeto de cada cópia do repositório", () => {
  const um = nomeDoProjeto("/tmp/a/Meu App--fn_02.caminho único");

  it("é curto e só tem letras minúsculas, números e hífen", () => {
    expect(um).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(um.length).toBeLessThanOrEqual(40);
    expect(nomeDoProjeto(`/tmp/${"x".repeat(200)}`).length).toBeLessThanOrEqual(40);
    expect(nomeDoProjeto("/")).toMatch(/^[a-z][a-z0-9-]*[a-z0-9]$/);
  });

  it("é o mesmo para o mesmo caminho", () => {
    expect(nomeDoProjeto("/tmp/a/Meu App--fn_02.caminho único/")).toBe(um);
  });

  it("muda entre pastas de mesmo nome em lugares diferentes", () => {
    expect(nomeDoProjeto("/tmp/b/Meu App--fn_02.caminho único")).not.toBe(um);
  });
});

describe("contêiner desta cópia", () => {
  const raiz = "/tmp/andar-um";

  it("sem variáveis, todo comando leva o projeto da pasta e deixa a porta para o Docker", () => {
    const falso = dockerFalso();
    const meu = conteiner({ raiz, ambiente: {}, docker: falso.docker });

    meu.composicao("stop");
    meu.composicao("down", "--volumes");

    for (const pedido of falso.pedidos) {
      expect(pedido.projeto).toBe(nomeDoProjeto(raiz));
      expect(pedido.variaveis.BANCO_PROJETO).toBe(nomeDoProjeto(raiz));
      expect(pedido.variaveis.BANCO_PORTA).toBe("");
    }
  });

  it("com BANCO_PROJETO e BANCO_PORTA, valem os informados", () => {
    const falso = dockerFalso();
    const ambiente = { BANCO_PROJETO: "mc-fn-02", BANCO_PORTA: "55402" };

    conteiner({ raiz, ambiente, docker: falso.docker }).composicao("stop");

    expect(falso.pedidos[0]?.projeto).toBe("mc-fn-02");
    expect(falso.pedidos[0]?.variaveis.BANCO_PORTA).toBe("55402");
  });

  it("composição a mais entra depois da de sempre, também na hora de apagar", () => {
    const falso = dockerFalso();
    const opcoes = { raiz, ambiente: {}, docker: falso.docker, composicoes: ["/tmp/volume.yaml"] };

    conteiner(opcoes).apagar();

    expect(falso.pedidos[0]?.composicoes).toEqual([
      expect.stringMatching(/infra\/banco\/compose\.yaml$/),
      "/tmp/volume.yaml",
    ]);
  });

  it("diz se há contêiner, no ar ou parado", () => {
    const com = (estado: Parameters<typeof dockerFalso>[0]) =>
      conteiner({ raiz, ambiente: {}, docker: dockerFalso(estado).docker }).existe();

    expect([com({}), com({ existe: true }), com({ noAr: true })]).toEqual([false, true, true]);
  });

  it("diz se o volume deste projeto ficou, mesmo sem contêiner", () => {
    const falso = dockerFalso({ volumes: ["um-projeto"] });
    const com = (projeto: string) =>
      conteiner({ raiz, ambiente: { BANCO_PROJETO: projeto }, docker: falso.docker });

    expect(com("um-projeto").temVolume()).toBe(true);
    expect(com("outro-projeto").temVolume()).toBe(false);
  });

  it("descobre no Docker a porta que foi escolhida", () => {
    const meu = conteiner({ raiz, ambiente: {}, docker: dockerFalso({ noAr: true }).docker });

    expect(meu.endereco()).toMatchObject({ host: "127.0.0.1", porta: 54_321, usuario: "postgres" });
  });

  it("sem contêiner no ar, não inventa endereço", () => {
    const meu = conteiner({ raiz, ambiente: {}, docker: dockerFalso({ existe: true }).docker });

    expect(meu.endereco()).toBeNull();
  });

  it("não desliga nem recria o que já estava no ar", () => {
    const falso = dockerFalso({ noAr: true });

    const { desligar } = conteiner({ raiz, ambiente: {}, docker: falso.docker }).usar();

    expect(desligar).toBeNull();
    expect(falso.comandos()).toContain("up --detach --wait --no-recreate");
  });

  it.each([
    ["parado, só para de novo e guarda os dados", { existe: true }, "stop"],
    ["que não existia, remove", {}, "down --volumes"],
  ])("contêiner %s", (_caso, estado, esperado) => {
    const falso = dockerFalso(estado);

    const { desligar } = conteiner({ raiz, ambiente: {}, docker: falso.docker }).usar();
    desligar?.();

    expect(falso.comandos().at(-1)).toBe(esperado);
  });

  it("acusa BANCO_PORTA diferente da porta do contêiner que está no ar", () => {
    const falso = dockerFalso({ noAr: true });
    const meu = conteiner({ raiz, ambiente: { BANCO_PORTA: "55402" }, docker: falso.docker });

    expect(() => meu.usar()).toThrow(/54321.*55402/);
    expect(falso.comandos().filter((comando) => comando.startsWith("up "))).toEqual([]);
  });

  it("diz o que o Docker respondeu quando um comando falha", () => {
    const docker: Docker = () => ({ status: 1, stdout: "", stderr: "porta ocupada" });

    expect(() => conteiner({ raiz, ambiente: {}, docker }).composicao("up")).toThrow(
      /porta ocupada/,
    );
  });
});

describe("só se usa o contêiner que traz o rótulo desta cópia", () => {
  const raiz = "/tmp/andar-um";
  type Meu = ReturnType<typeof conteiner>;
  const operacoes: [string, (meu: Meu) => unknown][] = [
    ["usar", (meu) => meu.usar()],
    ["ligar", (meu) => meu.ligar()],
    ["parar", (meu) => meu.parar()],
    ["recriar", (meu) => meu.recriar()],
    ["apagar", (meu) => meu.apagar()],
    ["ver o endereço", (meu) => meu.endereco()],
  ];
  const casos = [
    // Sem rótulo, mesmo com o nome que sai do caminho desta cópia: outra pode tê-lo usado.
    { caso: "sem rótulo", dono: "", motivo: /não diz de qual cópia é.*docker rm/s },
    { caso: "de outra cópia", dono: "/tmp/andar-dois", motivo: /é da cópia em \/tmp\/andar-dois/ },
  ];

  describe.each(casos)("contêiner $caso", ({ dono, motivo }) => {
    describe.each([
      ["no ar", { noAr: true }],
      ["parado", { existe: true }],
    ])("%s", (_estado, estado) => {
      it.each(operacoes)("recusa %s, sem pedir nada ao Docker além de olhar", (_nome, operacao) => {
        const falso = dockerFalso({ ...estado, dono });

        expect(() => operacao(conteiner({ raiz, ambiente: {}, docker: falso.docker }))).toThrow(
          motivo,
        );
        expect(falso.comandos().filter((comando) => !comando.startsWith("ps "))).toEqual([]);
      });
    });
  });

  it("grava a raiz desta cópia no que sobe", () => {
    const falso = dockerFalso();

    conteiner({ raiz, ambiente: {}, docker: falso.docker }).ligar();

    for (const pedido of falso.pedidos) expect(pedido.variaveis.BANCO_RAIZ).toBe(raiz);
  });
});

describe("comandos do repositório", () => {
  const scripts: Record<string, string> = JSON.parse(
    readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
  ).scripts;

  it("nenhum banco:* chama o Docker por fora do código que escolhe o projeto", () => {
    const comandos = Object.entries(scripts).filter(([nome]) => nome.startsWith("banco:"));

    expect(comandos.map(([nome]) => nome).sort()).toEqual([
      "banco:apagar",
      "banco:parar",
      "banco:recriar",
      "banco:subir",
    ]);
    for (const [, comando] of comandos) expect(comando).toMatch(/^node infra\/banco\/[a-z]+\.ts/);
  });

  it("o arquivo do Compose, usado à mão sem projeto, se recusa em vez de agir em outro", () => {
    const composicao = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8");

    expect(composicao).toMatch(/^name: \$\{BANCO_PROJETO:\?/m);
    expect(composicao).toContain("banco.raiz=${BANCO_RAIZ");
  });
});
