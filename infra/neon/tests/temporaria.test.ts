import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { ambienteDoCli, BANCO, PAPEL } from "../cli.ts";
import { type Registro, registroEmArquivo, registroNaMemoria } from "../registro.ts";
import { abrirProjeto, type Temporaria } from "../temporaria.ts";
import {
  type Defeitos,
  MARCADOR,
  NOME_DO_PROJETO,
  PRODUCAO,
  PROJETO,
  simuladorDoNeon,
} from "./simulador.ts";

const AGORA = new Date("2026-12-25T22:00:00Z");

function montar(defeitos: Defeitos = {}, registro: Registro = registroNaMemoria()) {
  const neon = simuladorDoNeon({ relogio: () => AGORA, ...defeitos });
  const projeto = abrirProjeto({
    projeto: PROJETO,
    nomeDoProjeto: NOME_DO_PROJETO,
    executar: neon.executar,
    agora: () => AGORA,
    esperar: async () => {},
    sorteio: () => "a1b2",
    registro,
  });
  return { neon, projeto, registro };
}

/** Os pedidos que escrevem ou revelam senha. Uma recusa não pode deixar nenhum passar. */
const SENSIVEIS = ["delete", "restore", "connection-string", "roles", "databases"];
const sensiveis = (verbos: string[]) => verbos.filter((verbo) => SENSIVEIS.includes(verbo));

/** Adultera o que a lista diz da temporária, depois de ela nascer. */
const aoConferir = (mudanca: object, aPartirDe = () => true): Defeitos => {
  let criada = false;
  return {
    adulterar: (verbo, resposta) => {
      if (verbo === "create") criada = true;
      if (verbo !== "list" || !criada || !aPartirDe()) return resposta;
      return (resposta as { id: string }[]).map((ramo) =>
        ramo.id === PRODUCAO ? ramo : { ...ramo, ...mudanca },
      );
    },
  };
};

/** Tudo o que o comando faz com uma branch, do papel de ensaio à limpeza. */
async function usarInteira(temporaria: Temporaria) {
  await temporaria.criarAcesso();
  await temporaria.enderecos();
  await temporaria.consumo();
  await temporaria.voltarAte(AGORA);
  await temporaria.apagar();
}

describe("pedidos ao CLI", () => {
  it("cria na menor máquina, a partir da produção, com prazo e sem pedir senha", async () => {
    const { neon, projeto } = montar();

    const temporaria = await projeto.criar();

    const [criacao] = neon.pedidos.filter((argumentos) => argumentos[1] === "create");
    expect(criacao).toEqual([
      "branches",
      "create",
      "--name",
      "pr-03-20261225-2200-a1b2",
      "--parent",
      PRODUCAO,
      "--cu",
      "0.25",
      "--expires-at",
      "2026-12-26T01:00:00.000Z",
      "--no-secrets",
      "--project-id",
      PROJETO,
      "--output",
      "json",
      "--no-analytics",
      "--no-color",
      "--context-file",
      "/dev/null",
    ]);
    expect(temporaria.nome).toBe("pr-03-20261225-2200-a1b2");
  });

  it("aceita o prazo do uso de sete dias, e recusa prazo maior que oito", async () => {
    const { neon, projeto } = montar();

    await expect(projeto.criar({ horas: 8 * 24 + 1 })).rejects.toThrow(/Recusado.*prazo/);
    expect(neon.pedidos).toEqual([]);
    await projeto.criar({ horas: 7 * 24 });

    const [criacao = []] = neon.pedidos.filter((argumentos) => argumentos[1] === "create");
    expect(criacao[criacao.indexOf("--expires-at") + 1]).toBe("2027-01-01T22:00:00.000Z");
  });

  it("todo pedido leva o projeto, e só os comandos autorizados saem", async () => {
    const { neon, projeto } = montar();

    await usarInteira(await projeto.criar());

    for (const argumentos of neon.pedidos) {
      // `projects get` recebe o id no lugar da opção.
      const certo = argumentos[0] === "projects" ? `get ${PROJETO}` : `--project-id ${PROJETO}`;
      expect(argumentos.join(" ")).toContain(certo);
    }
    // `get` é só a leitura do contador.
    expect([...new Set(neon.verbos())].sort()).toEqual(
      [...SENSIVEIS, "create", "get", "list", "projects"].sort(),
    );
    // A produção só aparece como origem.
    for (const argumentos of neon.pedidos) {
      argumentos.forEach((argumento, i) => {
        if (argumento.includes(PRODUCAO)) expect(argumentos[i - 1]).toBe("--parent");
      });
    }
  });

  it("cria o papel e o banco só na temporária, conferida logo antes de cada um", async () => {
    const { neon, projeto } = montar();
    const temporaria = await projeto.criar();
    const antes = neon.pedidos.length;

    await temporaria.criarAcesso();

    const pedidos = neon.pedidos.slice(antes).map((argumentos) => argumentos.slice(0, 8));
    expect(pedidos).toEqual([
      expect.arrayContaining(["branches", "list"]),
      ["roles", "create", "--branch", temporaria.id, "--name", PAPEL, "--project-id", PROJETO],
      expect.arrayContaining(["branches", "list"]),
      ["databases", "create", "--branch", temporaria.id, "--name", BANCO, "--owner-name", PAPEL],
    ]);
    expect(neon.ramos.get(PRODUCAO)?.papeis).toEqual(["neondb_owner"]);
    expect(neon.ramos.get(PRODUCAO)?.bancos).toEqual(["neondb"]);
  });

  it("pede o endereço só do papel e do banco que criou", async () => {
    const { neon, projeto } = montar();
    const temporaria = await projeto.criar();
    await temporaria.criarAcesso();

    const { direta, compartilhada } = await temporaria.enderecos();

    const pedidos = neon.pedidos.filter((argumentos) => argumentos[0] === "connection-string");
    expect(pedidos).toHaveLength(2);
    for (const argumentos of pedidos) {
      expect(argumentos.join(" ")).toContain(`--role-name ${PAPEL} --database-name ${BANCO}`);
    }
    expect([direta.usuario, direta.banco]).toEqual([PAPEL, BANCO]);
    expect(compartilhada.revelar().host).toContain("-pooler.");
  });

  it("o CLI recebe um ambiente mínimo, que não deixa ele abrir login sozinho", () => {
    const ambiente = ambienteDoCli({
      PATH: "/bin",
      HOME: "/casa",
      NEON_API_KEY: "x",
      NEON_PROFILE: "x",
      NEON_PROJECT_ID: "x",
      DEBUG: "1",
      DATABASE_URL: "x",
      PGPASSWORD: "x",
    });

    expect(ambiente).toEqual({ PATH: "/bin", HOME: "/casa", CI: "true", NO_COLOR: "1" });
  });
});

describe("recusas", () => {
  it.each([
    ["é a padrão do projeto", { default: true }],
    ["é a principal do projeto", { primary: true }],
    ["está protegida", { protected: true }],
    ["não diz se é a padrão", { default: undefined }],
    ["não diz se está protegida", { protected: undefined }],
    ["é de outro projeto", { project_id: "outro-projeto" }],
    ["é filha de outra", { parent_id: "br-de-outra-pessoa" }],
    ["mudou de nome", { name: "production" }],
  ])("não toca na branch que %s", async (_caso, mudanca) => {
    let adulterando = false;
    const { neon, projeto } = montar(aoConferir(mudanca, () => adulterando));
    const temporaria = await projeto.criar();
    adulterando = true;

    await expect(temporaria.criarAcesso()).rejects.toThrow(/Recusado/);
    await expect(temporaria.enderecos()).rejects.toThrow(/Recusado/);
    await expect(temporaria.voltarAte(AGORA)).rejects.toThrow(/Recusado/);
    await expect(temporaria.apagar()).rejects.toThrow(/Recusado|Sobraram/);

    expect(sensiveis(neon.verbos())).toEqual([]);
  });

  it("confere de novo entre o papel e o banco", async () => {
    const pedidos: string[] = [];
    const { neon, projeto } = montar({
      adulterar: (verbo, resposta) => {
        pedidos.push(verbo);
        return verbo === "list" && pedidos.includes("roles")
          ? (resposta as object[]).map((ramo) => ({ ...ramo, default: true }))
          : resposta;
      },
    });
    const temporaria = await projeto.criar();

    await expect(temporaria.criarAcesso()).rejects.toThrow(/Recusado/);

    expect(sensiveis(neon.verbos())).toEqual(["roles"]);
  });

  it("não pede endereço antes de o papel de ensaio existir", async () => {
    const { neon, projeto } = montar();
    const temporaria = await projeto.criar();

    await expect(temporaria.enderecos()).rejects.toThrow(/Recusado/);

    expect(sensiveis(neon.verbos())).toEqual([]);
  });

  it("depois de apagada, a branch deixa de ser aceita, sem perguntar nada", async () => {
    const { neon, projeto } = montar();
    const temporaria = await projeto.criar();
    await temporaria.apagar();
    const antes = neon.pedidos.length;

    await expect(temporaria.criarAcesso()).rejects.toThrow(/não criou/);
    await expect(temporaria.voltarAte(AGORA)).rejects.toThrow(/não criou/);

    expect(neon.pedidos.slice(antes)).toEqual([]);
  });

  it.each([
    ["neondb_owner", `postgresql://neondb_owner:x@HOST/${BANCO}`],
    ["outro papel", `postgresql://app_service:x@HOST/${BANCO}`],
    ["o banco herdado", `postgresql://${PAPEL}:x@HOST/neondb`],
    [
      "um computador que não é o da branch",
      `postgresql://${PAPEL}:x@ep-da-producao.neon.tech/${BANCO}`,
    ],
    ["fora do Neon", `postgresql://${PAPEL}:x@ep-temporaria-1.exemplo.invalid/${BANCO}`],
    [
      "um computador de nome parecido",
      `postgresql://${PAPEL}:x@ep-temporaria-10.neon.tech/${BANCO}`,
    ],
  ])("recusa endereço com %s", async (_caso, endereco) => {
    const { projeto } = montar({
      adulterar: (verbo, resposta) => {
        if (verbo !== "connection-string") return resposta;
        const host = new URL(resposta as string).hostname;
        return endereco.replace("HOST", host);
      },
    });
    const temporaria = await projeto.criar();
    await temporaria.criarAcesso();

    await expect(temporaria.enderecos()).rejects.toThrow(/Recusado/);
  });

  it.each([
    ["não marcar nenhuma padrão", { default: false }],
    ["não disser se é a padrão", { default: undefined }],
    ["marcar duas padrão", "duas" as const],
  ])("não cria nada se o Neon %s", async (_caso, marca) => {
    const { neon, projeto } = montar({
      adulterar: (verbo, resposta) => {
        if (verbo !== "list") return resposta;
        const ramos = resposta as object[];
        return marca === "duas"
          ? [...ramos, { ...ramos[0], id: "br-segunda", name: "segunda" }]
          : ramos.map((ramo) => ({ ...ramo, ...marca }));
      },
    });

    await expect(projeto.criar()).rejects.toThrow(/Recusado/);

    expect(neon.verbos()).toEqual(["projects", "list"]);
  });

  it("não cria se faltar vaga para a temporária e a cópia da volta no tempo", async () => {
    const { neon, projeto } = montar();
    for (let n = 0; n < 8; n++) neon.acrescentar(`br-alheia-${n}`, `alheia-${n}`);

    await expect(projeto.criar()).rejects.toThrow(/vaga/);

    expect(neon.verbos()).toEqual(["projects", "list"]);
  });

  it("não apaga o que outra pessoa criou, mesmo com nome pr-03-", async () => {
    const { neon, projeto } = montar();
    const temporaria = await projeto.criar();
    neon.acrescentar("br-alheia", "pr-03-de-outra-pessoa");

    await temporaria.apagar();

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO, "br-alheia"]);
  });

  it.each([
    ["padrão", { default: true }],
    ["protegida", { protected: true }],
  ])("desfaz a criação que responde com uma branch %s", async (_caso, marca) => {
    const { projeto, neon } = montar({
      adulterar: (verbo, resposta) => {
        if (verbo !== "create") return resposta;
        const { branch, ...resto } = resposta as { branch: object };
        return { ...resto, branch: { ...branch, ...marca } };
      },
    });

    await expect(projeto.criar()).rejects.toThrow(/Recusado.*não é a pedida/);

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
  });

  it("apaga na hora a branch que não nasceu na menor máquina", async () => {
    const { neon, projeto } = montar({
      adulterar: (verbo, resposta) =>
        verbo === "create"
          ? {
              ...(resposta as object),
              endpoints: [
                { id: "ep-x", autoscaling_limit_min_cu: 0.25, autoscaling_limit_max_cu: 2 },
              ],
            }
          : resposta,
    });

    await expect(projeto.criar()).rejects.toThrow(/menor máquina/);

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
  });
});

describe("resposta de sucesso que não traz o que devia", () => {
  it.each([
    ["vazia", () => ({})],
    ["nula", () => null],
    ["com a branch nula", () => ({ branch: null, endpoints: [] })],
    ["com a branch vazia", () => ({ branch: {}, endpoints: [] })],
    ["sem a branch, só o computador", () => ({ endpoints: [] })],
    ["com os computadores fora de uma lista", (certa: object) => ({ ...certa, endpoints: {} })],
    ["com um computador nulo", (certa: object) => ({ ...certa, endpoints: [null] })],
  ])("desfaz a criação quando a resposta vem %s", async (_caso, trocar) => {
    const { neon, projeto } = montar({
      adulterar: (verbo, resposta) => (verbo === "create" ? trocar(resposta as object) : resposta),
    });

    await expect(projeto.criar()).rejects.toThrow(/Recusado/);

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
  });
});

describe("quantas criações", () => {
  it("uma de cada vez: a segunda espera a primeira e a cópia dela sumirem", async () => {
    const { neon, projeto } = montar();
    const primeira = await projeto.criar();
    await primeira.voltarAte(AGORA);

    await expect(projeto.criar()).rejects.toThrow(/apague antes/);
    await primeira.apagar();
    await expect(projeto.criar()).resolves.toMatchObject({ id: "br-temporaria-3" });

    expect(neon.ramos.size).toBe(2);
  });

  it("não cria enquanto a lista mostrar uma pr-03- que o registro não conhece", async () => {
    const { neon, projeto } = montar();
    neon.acrescentar("br-sobra", "pr-03-sobra-antes1");

    await expect(projeto.criar()).rejects.toThrow(/apague antes/);

    expect(neon.verbos()).toEqual(["projects", "list"]);
  });

  it("para na quinta, contando as que falharam e as de outra execução", async () => {
    let falhando = true;
    const registro = registroNaMemoria();
    const defeitos: Defeitos = {
      falhar: (verbo) =>
        verbo === "create" && falhando ? { erro: "timeout", depois: true } : undefined,
    };
    const primeira = montar(defeitos, registro);
    await expect(primeira.projeto.criar()).rejects.toThrow(/create falhou/);
    falhando = false;
    const segunda = montar({}, registro);
    for (let n = 0; n < 3; n++) await (await segunda.projeto.criar()).apagar();
    const antes = segunda.neon.pedidos.length;

    await expect(segunda.projeto.criar()).rejects.toThrow(/4 criações/);

    expect(segunda.neon.verbos().slice(antes)).not.toContain("create");
  });
});

describe("limpeza", () => {
  it("apaga a temporária e a cópia da volta no tempo, na ordem que o Neon aceita", async () => {
    const { neon, projeto } = montar();
    const temporaria = await projeto.criar();
    await temporaria.voltarAte(AGORA);
    expect(neon.ramos.size).toBe(3);

    await temporaria.apagar();

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
    expect(await projeto.listar()).toEqual([{ id: PRODUCAO, nome: "production", padrao: true }]);
  });

  it("apaga a branch criada quando a resposta da criação se perde", async () => {
    const { neon, projeto } = montar({
      falhar: (verbo) => (verbo === "create" ? { erro: "timeout", depois: true } : undefined),
    });

    await expect(projeto.criar()).rejects.toThrow(/create falhou/);

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
  });

  it("apaga também a cópia quando a volta no tempo falha no meio", async () => {
    const { neon, projeto } = montar({
      falhar: (verbo) => (verbo === "restore" ? { erro: "timeout", depois: true } : undefined),
    });
    const temporaria = await projeto.criar();

    await expect(temporaria.voltarAte(AGORA)).rejects.toThrow(/restore falhou/);
    await temporaria.apagar();

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
  });

  it("diz o que sobrou quando não consegue apagar, e tenta de novo se pedirem", async () => {
    let quebrado = true;
    const { neon, projeto } = montar({
      falhar: (verbo) => (verbo === "delete" && quebrado ? { erro: "locked" } : undefined),
    });
    const temporaria = await projeto.criar();

    await expect(temporaria.apagar()).rejects.toThrow(/br-temporaria-1/);

    quebrado = false;
    await temporaria.apagar();

    expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
  });
});

it("apagar espera a volta no tempo em curso, e não deixa a cópia para trás", async () => {
  const neon = simuladorDoNeon();
  let soltar = () => {};
  const presa = new Promise<void>((resolver) => {
    soltar = resolver;
  });
  let apagandoJa = false;
  const projeto = abrirProjeto({
    projeto: PROJETO,
    nomeDoProjeto: NOME_DO_PROJETO,
    registro: registroNaMemoria(),
    esperar: async () => {},
    executar: async (argumentos) => {
      if (argumentos[1] === "restore") await presa;
      const saida = await neon.executar(argumentos);
      // Se `apagar` não esperar, a cópia nasce logo depois de ele ler a lista.
      if (argumentos[1] === "list" && apagandoJa) {
        soltar();
        await new Promise((resolver) => setTimeout(resolver, 10));
      }
      return saida;
    },
  });
  const temporaria = await projeto.criar();

  const voltando = temporaria.voltarAte(AGORA);
  apagandoJa = true;
  const apagando = temporaria.apagar();
  setTimeout(soltar, 50);
  const [, apagou] = await Promise.allSettled([voltando, apagando]);

  expect(apagou.status).toBe("fulfilled");
  expect([...neon.ramos.keys()]).toEqual([PRODUCAO]);
});

describe("o que não pode ser mostrado", () => {
  const pasta = mkdtempSync(join(tmpdir(), "pr-03-"));
  afterEach(() => rmSync(pasta, { recursive: true, force: true }));

  it("a senha não vai para argumento, texto, JSON, inspeção nem arquivo", async () => {
    const arquivo = join(pasta, "estado.json");
    const { neon, projeto } = montar({}, registroEmArquivo(arquivo));
    const temporaria = await projeto.criar();

    // A resposta de `roles create` traz a senha: nada dela volta.
    expect(await temporaria.criarAcesso()).toBeUndefined();
    const { direta, compartilhada } = await temporaria.enderecos();

    expect(direta.revelar().senha).toBe(MARCADOR);
    for (const texto of [
      JSON.stringify(neon.pedidos),
      JSON.stringify({ direta, compartilhada, temporaria }),
      `${direta} ${compartilhada}`,
      inspect({ direta, compartilhada, temporaria }, { depth: 6, showHidden: true }),
    ]) {
      expect(texto).not.toContain(MARCADOR);
      const semOsPedidos = texto
        .replaceAll(`"--project-id","${PROJETO}"`, "")
        .replaceAll(`"get","${PROJETO}"`, "");
      expect(semOsPedidos).not.toContain(PROJETO);
    }
    // O registro é preso ao projeto, mas não leva senha nem endereço.
    const gravado = readFileSync(arquivo, "utf8");
    expect(gravado).toContain(temporaria.nome);
    expect(gravado).not.toMatch(/npg_|neon\.tech|postgres|ep-/);
  });

  it.each(["create", "get", "roles", "databases", "connection-string", "restore", "delete"])(
    "nem a senha nem o id do projeto aparecem no erro quando %s falha",
    async (verbo) => {
      const { projeto } = montar({
        falhar: (pedido) =>
          pedido === verbo
            ? {
                erro: `/projects/${PROJETO}: postgresql://x:${MARCADOR}@ep-x.neon.tech/db e ${MARCADOR}`,
              }
            : undefined,
      });

      const erro = await (async () => usarInteira(await projeto.criar()))().catch(
        (falha: unknown) => falha,
      );

      expect(erro).toBeInstanceOf(Error);
      expect(inspect(erro, { depth: 6 })).not.toContain(MARCADOR);
      expect(inspect(erro, { depth: 6 })).not.toContain(PROJETO);
    },
  );
});

describe("a espera para confirmar a limpeza", () => {
  it("é de 5 s quando ninguém a encurta", async () => {
    const esperas: number[] = [];
    const neon = simuladorDoNeon({ relogio: () => AGORA });
    const temporaria = await abrirProjeto({
      projeto: PROJETO,
      nomeDoProjeto: NOME_DO_PROJETO,
      executar: neon.executar,
      agora: () => AGORA,
      esperar: async (ms) => {
        esperas.push(ms);
      },
      registro: registroNaMemoria(),
    }).criar();

    await temporaria.apagar();

    expect(esperas).toEqual([5_000]);
  });
});
