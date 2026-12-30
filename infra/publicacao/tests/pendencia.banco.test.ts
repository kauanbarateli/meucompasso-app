/**
 * A regra das trocas de versão, linha por linha: cada passo de publicar e de voltar, cortado
 * antes, cortado depois, recusado, com a resposta perdida e com o efeito atrasado. Em todas, ou
 * a pendência está gravada e a próxima publicação recusa, ou o que está no ar é uma versão
 * aprovada e saudável. E toda pendência tem saída.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { conectar } from "../../banco/local.ts";
import { impressaoDoBanco, impressaoDoSegredo, travar } from "../alvo.ts";
import { consertar } from "../consertar.ts";
import { passouEm } from "../lib/aprovar.ts";
import { type Migrador, tomarPublicacao } from "../lib/banco-do-alvo.ts";
import { type Hospedagem, NadaPedido, NoArDesconhecido, type Troca } from "../lib/hospedagem.ts";
import type { Oficina } from "../lib/oficina.ts";
import { PRAZO_MS } from "../lib/pendencia.ts";
import { publicar } from "../publicar.ts";
import { voltar } from "../voltar.ts";
import { chaveDasConexoes } from "./chave-das-conexoes.ts";

const admin = inject("banco");
/** Criar e apagar bases é de fora do modelo, que não aceita conexões. */
const manutencao = () => conectar(admin, admin.usuario, "postgres");
const base = `pendencia_${randomBytes(6).toString("hex")}`;
let copia: string;

beforeAll(async () => {
  const conexao = await manutencao();
  await conexao.query(`CREATE DATABASE ${base} TEMPLATE ${admin.banco} OWNER app_migrator`);
  await conexao.end();
  // Sem migração nenhuma: o que se prova aqui é a troca de versão.
  copia = mkdtempSync(join(tmpdir(), "versao-"));
  mkdirSync(join(copia, "infra/banco/migracoes"), { recursive: true });
  writeFileSync(join(copia, "leia.md"), "versão de mentira\n");
  const git = (...argumentos: string[]) => spawnSync("git", ["-C", copia, ...argumentos]);
  git("init", "--quiet");
  git("add", "--all");
  git("-c", "user.name=E", "-c", "user.email=e@exemplo.invalid", "commit", "--quiet", "-m", "v");
});
afterAll(async () => {
  rmSync(copia, { recursive: true, force: true });
  const conexao = await manutencao();
  await conexao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
  await conexao.end();
});

const emBase = (papel: string) => `postgresql://${papel}@${admin.host}:${admin.porta}/${base}`;

function alvo(nome = "ensaio", depoisDe?: string) {
  const impressao = impressaoDoBanco(emBase("x"));
  const segredos = Object.fromEntries(
    ["SESSAO_SEGREDO", "RECIBO_CHAVE", "CRON_SECRET", "SAUDE_SEGREDO"].map((segredo) => [
      segredo,
      randomBytes(32).toString("base64url"),
    ]),
  );
  const chave = chaveDasConexoes(nome);
  const impressoes = Object.entries({ ...segredos, CONEXOES_CHAVES: chave }).map(
    ([segredo, valor]) => [segredo, impressaoDoSegredo(segredo, nome, valor)],
  );
  const ambiente = {
    ...(depoisDe ? { depoisDe } : {}),
    nome,
    origem: "http://127.0.0.1:1",
    regiao: "local",
    impressaoDoBanco: impressao,
    impressoesDosSegredos: Object.fromEntries(impressoes),
  };
  return travar({
    pedido: { alvo: nome, confirmar: nome },
    ambientes: new Map([[nome, ambiente]]),
    variaveis: {
      BANCO_MIGRADOR_URL: emBase("app_migrator"),
      BANCO_SERVICO_URL: emBase("app_service"),
      ...segredos,
      CONEXOES_CHAVES: `1:${chave}`,
    },
  });
}

async function noBanco<T>(trabalho: (conexao: Awaited<ReturnType<typeof conectar>>) => Promise<T>) {
  const conexao = await conectar(admin, admin.usuario, base);
  try {
    return await trabalho(conexao);
  } finally {
    await conexao.end();
  }
}
const pendencia = () =>
  noBanco(async (conexao) => {
    const existe = await conexao.query("SELECT to_regclass('publicacao.pendencia') AS tabela");
    if (!existe.rows[0]?.tabela) return null;
    const { rows } = await conexao.query("SELECT detalhe FROM publicacao.pendencia");
    return (rows[0]?.detalhe as string | undefined) ?? null;
  });
beforeEach(async () => {
  adiantado = 0;
  await noBanco(async (conexao) => {
    await conexao.query("DROP SCHEMA IF EXISTS publicacao CASCADE");
  });
});

/** O processo morre: a conexão que segura a publicação cai, e nada mais sai dele. */
const derrubarConexao = () =>
  noBanco((conexao) =>
    conexao.query(
      `SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity
        WHERE datname = $1 AND usename = 'app_migrator'`,
      [base],
    ),
  );

type Passo =
  "revogar" | "instalar" | "candidata" | "promover" | "saude" | "aprovar" | "voltar" | "retirar";
const COMO = [
  "cortado antes",
  "cortado depois",
  "recusado",
  "resposta perdida",
  "efeito atrasado",
] as const;
type Falha = [Passo, (typeof COMO)[number]];

interface Mundo {
  noAr: string | null;
  anterior: string | null;
  aprovadas: Set<string>;
  quebradas: Set<string>;
}

/** A hospedagem de mentira, com o fornecedor sem registro nenhum das trocas: o pior caso. */
function mundo(inicio: Partial<Mundo>, falhas: Falha[]) {
  const estado: Mundo = {
    noAr: null,
    anterior: null,
    aprovadas: new Set(),
    quebradas: new Set(),
    ...inicio,
  };
  const porFalhar = new Map(falhas);
  /** Quantas vezes cada versão foi instalada de novo, e que implantação está aprovada. */
  const geracao = new Map<string, number>();
  const implantacaoDe = (versao: string) => `${versao}-${geracao.get(versao) ?? 1}`;
  const aprovadaEm = new Map([...estado.aprovadas].map((v) => [v, implantacaoDe(v)] as const));
  /** O que o fornecedor diz da última troca. Nada, no pior caso. */
  let troca: Troca | null = null;
  const atrasados: (() => void)[] = [];
  let morto = false;
  /** Com registro, o fornecedor anota cada troca que acontece, como a Vercel. */
  let contando = false;
  let pedidos = 0;
  /** O registro que passa a valer quando a promoção for pedida. */
  let aoPromover: Troca | null | undefined;

  /** Repetindo a que atende, a implantação de antes, até a promoção seguinte. */
  let substituida: number | null = null;

  const vivo = () => {
    if (morto) throw new Error("o processo morreu");
  };
  async function passar(passo: Passo, efeito: () => void) {
    vivo();
    const como = porFalhar.get(passo);
    porFalhar.delete(passo);
    if (!como) return efeito();
    if (como === "cortado depois" || como === "resposta perdida") efeito();
    if (como === "efeito atrasado") atrasados.push(efeito);
    if (como.startsWith("cortado")) {
      morto = true;
      await derrubarConexao();
    }
    throw new Error(`${passo}: ${como}`);
  }

  const anotarPedido = (tipo: Troca["tipo"], destino: string, origem: string | null) => {
    if (!contando) return;
    pedidos += 1;
    const marca = `pedido ${pedidos}`;
    troca = { emAndamento: false, falhou: false, marca, tipo, destino, origem };
  };
  const promover = (versao: string) => () => {
    const origem = estado.noAr;
    substituida = estado.noAr === versao ? (geracao.get(versao) ?? 1) : null;
    if (estado.noAr !== versao) estado.anterior = estado.noAr;
    estado.noAr = versao;
    geracao.set(versao, (geracao.get(versao) ?? 1) + 1);
    anotarPedido("promover", versao, origem);
  };
  const hospedagem: Hospedagem = {
    consertar: async () => {
      vivo();
      return null;
    },
    nomesDasVariaveis: async () => {
      vivo();
      return [];
    },
    atual: async () => {
      vivo();
      const versao = estado.noAr;
      return versao ? { versao, implantacao: implantacaoDe(versao) } : null;
    },
    aprovacao: async (versao) => {
      vivo();
      if (!estado.aprovadas.has(versao)) return null;
      return aprovadaEm.get(versao) ?? implantacaoDe(versao);
    },
    // Como os adaptadores: sem aprovação, não há o que pedir.
    async revogarConferencia(versao) {
      vivo();
      if (estado.aprovadas.has(versao)) {
        await passar("revogar", () => estado.aprovadas.delete(versao));
      }
    },
    async publicar({ versao }) {
      await passar("instalar", () => {});
      return {
        endereco: "http://127.0.0.1:1",
        cabecalhos: {},
        promover: () => {
          if (aoPromover !== undefined) troca = aoPromover;
          return passar("promover", promover(versao));
        },
        descartar() {},
      };
    },
    async marcarConferida({ versao, implantacao }) {
      vivo();
      if (estado.noAr !== versao || implantacaoDe(versao) !== implantacao) {
        throw new NadaPedido("O domínio não atende essa implantação.");
      }
      await passar("aprovar", () => {
        estado.aprovadas.add(versao);
        aprovadaEm.set(versao, implantacao);
      });
    },
    async anterior() {
      vivo();
      return substituida === null ? estado.anterior : estado.noAr;
    },
    async voltar() {
      vivo();
      const antes = substituida;
      const destino = antes === null ? estado.anterior : estado.noAr;
      if (!destino) throw new NadaPedido("Não há versão anterior para voltar.");
      await passar("voltar", () => {
        const origem = estado.noAr;
        if (antes !== null) geracao.set(destino, antes);
        substituida = null;
        estado.noAr = destino;
        estado.anterior = null;
        anotarPedido("voltar", destino, origem);
      });
      return { versao: destino, implantacao: implantacaoDe(destino) };
    },
    async retirar() {
      await passar("retirar", () => {
        estado.noAr = null;
      });
    },
    responde: async () => {
      vivo();
      return estado.noAr !== null;
    },
    ultimaTroca: async () => {
      vivo();
      return troca;
    },
  };

  /** A implantação que o domínio diz que responde, se for outra que a que a hospedagem conta. */
  let outraResponde: string | null = null;
  async function conferirSaude(versao: string, segundo?: object | string, terceiro?: string) {
    const candidata = typeof segundo === "object";
    const esperada = typeof segundo === "string" ? segundo : terceiro;
    await passar(candidata ? "candidata" : "saude", () => {});
    if (!candidata && (estado.noAr !== versao || estado.quebradas.has(versao))) {
      throw new Error("A conferência respondeu 503.");
    }
    if (esperada && esperada !== (outraResponde ?? implantacaoDe(versao))) {
      throw new Error("No endereço responde outra implantação.");
    }
  }

  const oficina: Oficina = {
    resolver: (nome) => nome,
    obter: async () => copia,
    verificar: async () => {},
    compilar: async () => {},
    compatibilidade: async () => {},
  };

  return {
    estado,
    hospedagem,
    oficina,
    conferirSaude,
    implantacaoDe,
    responderPor(implantacao: string | null) {
      outraResponde = implantacao;
    },
    /** A mesma versão instalada outra vez, por fora. */
    reinstalar(versao: string) {
      geracao.set(versao, (geracao.get(versao) ?? 1) + 1);
    },
    fornecedorDiz(nova: Troca | null) {
      troca = nova;
    },
    fornecedorAoPromover(nova: Troca | null) {
      aoPromover = nova;
    },
    contarOsPedidos() {
      contando = true;
    },
    /** As falhas plantadas que o comando nem chegou a encontrar. */
    naoAtingidas: () => [...porFalhar.keys()],
    passarOPrazo: () => {
      adiantado += PRAZO_MS + 1;
    },
    /** O que ficou pedido no fornecedor acaba acontecendo. */
    chegarOsAtrasados() {
      for (const efeito of atrasados.splice(0)) efeito();
    },
    /** Outra execução, com a hospedagem respondendo como deve. */
    renascer() {
      morto = false;
      porFalhar.clear();
    },
  };
}
type Cenario = ReturnType<typeof mundo>;

const comum = (cenario: Cenario) => ({
  hospedagem: cenario.hospedagem,
  variaveis: {},
  conferirSaude: cenario.conferirSaude,
  dizer: () => {},
  espera: { vezes: 2, intervaloMs: 1 },
});

/** Quanto o relógio do banco está adiante, para os prazos passarem sem esperar. */
let adiantado = 0;
const tomar: typeof tomarPublicacao = async (endereco) => {
  const registro = await tomarPublicacao(endereco);
  return { ...registro, agora: async () => (await registro.agora()) + adiantado };
};

async function comATrava<T>(trabalho: (registro: Migrador) => Promise<T>) {
  const registro = await tomar(emBase("app_migrator"));
  try {
    return await trabalho(registro);
  } finally {
    await registro.soltar();
  }
}

const publicarVersao = (cenario: Cenario, versao: string) =>
  publicar({
    ...comum(cenario),
    alvo: alvo(),
    versao,
    oficina: cenario.oficina,
    conferidaAntes: () => true,
    tomarTrava: tomar,
  });
const voltarVersao = (cenario: Cenario, extra: Record<string, unknown> = {}) =>
  comATrava((registro) =>
    voltar({ ...comum(cenario), registro, conferidaAntes: undefined, ...extra }),
  );
const consertarAlvo = (cenario: Cenario, extra: Record<string, unknown> = {}) =>
  comATrava((registro) =>
    consertar({ ...comum(cenario), registro, conferidaAntes: undefined, ...extra }),
  );
/** O que este comando já tinha aprovado aqui, antes do cenário começar. */
const provar = (cenario: Cenario, ...versoes: (string | null | undefined)[]) =>
  comATrava(async (registro) => {
    for (const versao of versoes) {
      if (versao) await registro.provar(versao, cenario.implantacaoDe(versao));
    }
  });

/** O que não pode acontecer sem pendência. */
function violacoes({ noAr, aprovadas, quebradas }: Mundo): string[] {
  const achadas: string[] = [];
  if (noAr && !aprovadas.has(noAr)) achadas.push(`${noAr} atende sem aprovação`);
  if (noAr && quebradas.has(noAr)) achadas.push(`${noAr} atende sem passar na saúde`);
  // `bbb` é a versão posta à prova, ou recusada, em todos os cenários.
  if (noAr !== "bbb" && aprovadas.has("bbb")) achadas.push("bbb ficou aprovada sem atender");
  return achadas;
}

const SOBRE_AAA = { noAr: "aaa", aprovadas: new Set(["aaa"]) };
type Linha = [string, () => Partial<Mundo>, "publicar" | "voltar", Falha[]];

const cada = (
  nome: string,
  inicio: () => Partial<Mundo>,
  operacao: Linha[2],
  passos: Passo[],
  antes: Falha[] = [],
): Linha[] =>
  passos.flatMap((passo) =>
    COMO.map((como): Linha => {
      const falhas: Falha[] = [...antes, [passo, como]];
      return [`${nome} · ${passo} ${como}`, inicio, operacao, falhas];
    }),
  );

const sobre = () => ({ ...SOBRE_AAA, aprovadas: new Set(["aaa"]) });
const primeira = () => ({});
const deNovo = () => ({ noAr: "bbb", aprovadas: new Set(["bbb"]) });
const comDefeito = (inicio: () => Partial<Mundo>) => () => ({
  ...inicio(),
  quebradas: new Set(["bbb"]),
});
/** Como na Vercel, onde a aprovação é uma só: aprovar `bbb` tirou a de `aaa`. */
const paraVoltar = () => ({ noAr: "bbb", anterior: "aaa", aprovadas: new Set(["bbb"]) });

const PUBLICAR: Passo[] = ["instalar", "candidata", "promover", "saude", "aprovar"];
const TABELA: Linha[] = [
  ...cada("publicar sobre aaa", sobre, "publicar", PUBLICAR),
  ...cada("primeira publicação", primeira, "publicar", PUBLICAR),
  ...cada("publicar de novo a que atende", deNovo, "publicar", ["revogar", ...PUBLICAR]),
  ...cada("com defeito sobre aaa", comDefeito(sobre), "publicar", ["promover", "voltar"]),
  ...cada("com defeito, a primeira", comDefeito(primeira), "publicar", ["promover", "retirar"]),
  ...cada(
    "resposta perdida e defeito sobre aaa",
    comDefeito(sobre),
    "publicar",
    ["voltar"],
    [["promover", "resposta perdida"]],
  ),
  ...cada(
    "resposta perdida, a primeira",
    primeira,
    "publicar",
    ["saude", "aprovar"],
    [["promover", "resposta perdida"]],
  ),
  ...cada(
    "resposta perdida e defeito, a primeira",
    comDefeito(primeira),
    "publicar",
    ["retirar"],
    [["promover", "resposta perdida"]],
  ),
  [
    "primeira publicação, resposta perdida e saúde final falhando",
    primeira,
    "publicar",
    [
      ["promover", "resposta perdida"],
      ["saude", "recusado"],
    ],
  ],
  ...cada("voltar de bbb", paraVoltar, "voltar", ["voltar", "saude", "aprovar", "revogar"]),
];

/** Depois do que se publica aqui, o ambiente anterior já recebeu a versão seguinte. */
const adiante = { conferidaAntes: async () => false };

describe.each<[string, Record<string, unknown>, boolean]>([
  ["ambiente sozinho", {}, false],
  ["depois de outro que já andou adiante", adiante, false],
  ["com a hospedagem contando os pedidos", {}, true],
])("cada passo, cortado, recusado, sem resposta ou atrasado (%s)", (_modo, extra, conta) => {
  it.each(TABELA)("%s", async (_caso, inicio, operacao, falhas) => {
    const cenario = mundo(inicio(), falhas);
    if (conta) cenario.contarOsPedidos();
    const { aprovadas, anterior } = cenario.estado;
    await provar(cenario, ...aprovadas, anterior);

    const rodada =
      operacao === "publicar" ? publicarVersao(cenario, "bbb") : voltarVersao(cenario, extra);
    await rodada.catch(() => {});
    // Linha que não encontra a sua falha não prova nada.
    expect(cenario.naoAtingidas()).toEqual([]);
    cenario.chegarOsAtrasados();
    cenario.renascer();

    if ((await pendencia()) === null) {
      expect(violacoes(cenario.estado)).toEqual([]);
      expect(await tiradas()).not.toContain(cenario.estado.noAr);
      return;
    }
    const antes = structuredClone(cenario.estado);
    await expect(publicarVersao(cenario, "ccc")).rejects.toThrow(/indeterminada/);
    expect(cenario.estado).toEqual(antes);

    // Toda pendência tem saída: passado o prazo, consertar resolve, com um retorno se preciso
    // e, se o retorno não tiver para onde ir, com a confirmação pelo nome.
    cenario.passarOPrazo();
    const consertarAqui = (mais: Record<string, unknown> = {}) =>
      consertarAlvo(cenario, { ...extra, ...mais });
    await consertarAqui().catch(async () => {
      await voltarVersao(cenario, extra).catch(() => {});
      cenario.passarOPrazo();
      await consertarAqui().catch(() => consertarAqui({ liberarVersao: cenario.estado.noAr }));
    });
    expect(await pendencia()).toBeNull();
    expect(violacoes(cenario.estado)).toEqual([]);
    expect(await tiradas()).not.toContain(cenario.estado.noAr);
  });
});

const sobreAaa = (falhas: Falha[]) => mundo(sobre(), falhas);
const publicarBbb = (cenario: Cenario) => publicarVersao(cenario, "bbb");

const registroDe = (
  marca: string,
  tipo: Troca["tipo"],
  destino: string,
  emAndamento = false,
): Troca => ({ emAndamento, falhou: false, marca, tipo, destino, origem: null });

describe("a troca pedida e não vista", () => {
  it("só libera depois do prazo escrito e de nova leitura", async () => {
    const cenario = sobreAaa([["promover", "recusado"]]);

    await expect(publicarBbb(cenario)).rejects.toThrow(/espere mais 15 minutos/);
    await expect(consertarAlvo(cenario)).rejects.toThrow(/ainda pode terminar/);
    expect(await pendencia()).not.toBeNull();

    cenario.passarOPrazo();
    await consertarAlvo(cenario);
    expect(await pendencia()).toBeNull();
  });

  const antes = registroDe("antes", "promover", "bbb");
  it.each<[string, Troca | null, boolean]>([
    [
      "outro pedido, do mesmo tipo e destino, já final",
      registroDe("novo", "promover", "bbb"),
      true,
    ],
    ["o mesmo pedido de antes", antes, false],
    ["outro pedido para outro destino", registroDe("novo", "promover", "aaa"), false],
    ["outro pedido de outro tipo", registroDe("novo", "voltar", "bbb"), false],
    ["pedido nenhum", null, false],
  ])("a hospedagem mostrando %s", async (_caso, depois, libera) => {
    const cenario = sobreAaa([["promover", "recusado"]]);
    cenario.fornecedorDiz(antes);
    cenario.fornecedorAoPromover(depois);

    await expect(publicarBbb(cenario)).rejects.toThrow(/passo promover/);

    expect((await pendencia()) === null).toBe(libera);
  });

  it("em andamento segura sem prazo, e manda olhar o painel", async () => {
    const cenario = sobreAaa([]);
    cenario.fornecedorDiz(registroDe("de fora", "promover", "ccc", true));
    await expect(publicarBbb(cenario)).rejects.toThrow(/troca em andamento/);
    cenario.passarOPrazo();
    cenario.passarOPrazo();

    await expect(consertarAlvo(cenario)).rejects.toThrow(/em andamento.*painel/s);

    expect(await pendencia()).not.toBeNull();
  });

  it("com a hospedagem trocando, a promoção nem é pedida, e o voltar segue", async () => {
    const cenario = mundo(paraVoltar(), []);
    cenario.fornecedorDiz(registroDe("de fora", "promover", "ccc", true));

    await expect(publicarVersao(cenario, "ccc")).rejects.toThrow(/troca em andamento/);
    expect(cenario.estado.noAr).toBe("bbb");

    await voltarVersao(cenario).catch(() => {});
    expect(cenario.estado.noAr).toBe("aaa");
  });

  it("de dois pedidos iguais, só o prazo do último libera", async () => {
    const cenario = sobreAaa([]);
    await provar(cenario, "aaa");
    await comATrava(async (registro) => {
      const agora = await registro.agora();
      const pedido = (haMinutos: number) => ({
        tipo: "promover",
        destino: "bbb",
        retrato: null,
        pedidoEm: agora - haMinutos * 60_000,
      });
      const anotacao = {
        ...{ operacao: "publicar", alvo: "bbb", anterior: "aaa", reprovadas: ["bbb"] },
        pedidos: [pedido(16), pedido(6)],
      };
      await registro.marcarPendencia(JSON.stringify(anotacao));
    });
    cenario.fornecedorDiz(registroDe("novo", "promover", "bbb"));

    await expect(consertarAlvo(cenario)).rejects.toThrow(/ainda pode terminar/);
    await expect(consertarAlvo(cenario)).rejects.toThrow(/ainda pode terminar/);

    cenario.passarOPrazo();
    await consertarAlvo(cenario);
    expect(await pendencia()).toBeNull();
  });

  it.each([-10, 10])("com o relógio desta máquina %i minutos fora, dá no mesmo", async (fora) => {
    const real = Date.now.bind(Date);
    const relogio = vi.spyOn(Date, "now").mockImplementation(() => real() + fora * 60_000);
    try {
      const cenario = sobreAaa([["promover", "recusado"]]);

      await expect(publicarBbb(cenario)).rejects.toThrow(/espere mais 15 minutos/);
      await expect(consertarAlvo(cenario)).rejects.toThrow(/ainda pode terminar/);
      cenario.passarOPrazo();
      await consertarAlvo(cenario);

      expect(await pendencia()).toBeNull();
    } finally {
      relogio.mockRestore();
    }
  });
});

describe("o que a pendência guarda", () => {
  it("só o que é nosso: nem a mensagem de quem falhou", async () => {
    const cenario = sobreAaa([]);
    const resposta = "valor-sintetico-que-veio-de-fora";
    cenario.hospedagem.atual = async () => {
      throw new NoArDesconhecido(resposta);
    };

    await publicarBbb(cenario).catch(() => {});

    const anotada = await pendencia();
    expect(anotada).not.toBeNull();
    expect(anotada).not.toContain(resposta);
  });
});

describe("o banco voltou de uma cópia, e a pendência se perdeu", () => {
  const apagar = () => noBanco((conexao) => conexao.query("DELETE FROM publicacao.pendencia"));

  it("conferir o ambiente antes de publicar a encontra de novo, e resolve", async () => {
    const cenario = sobreAaa([["aprovar", "recusado"]]);
    await publicarBbb(cenario).catch(() => {});
    await apagar();

    // Mesmo sem o roteiro, publicar não passa por cima.
    await expect(publicarVersao(cenario, "ccc")).rejects.toThrow(/bbb atende sem aprovação/);
    await apagar();
    cenario.passarOPrazo();
    await consertarAlvo(cenario);

    expect(violacoes(cenario.estado)).toEqual([]);
    expect(await pendencia()).toBeNull();
  });

  it("num ambiente são, conferir não deixa nada pendente", async () => {
    const cenario = sobreAaa([]);

    await consertarAlvo(cenario);

    expect(await pendencia()).toBeNull();
  });
});

describe("o ambiente seguinte", () => {
  it("só aceita a versão aprovada que ainda atende", async () => {
    const cenario = sobreAaa([["revogar", "recusado"]]);
    await publicarBbb(cenario);
    expect(await passouEm(cenario.hospedagem, "bbb")).toBe(true);
    expect(await passouEm(cenario.hospedagem, "aaa")).toBe(false);

    // O retorno não consegue retirar a aprovação de bbb.
    await voltarVersao(cenario).catch(() => {});

    expect(cenario.estado.aprovadas.has("bbb")).toBe(true);
    expect(await passouEm(cenario.hospedagem, "bbb")).toBe(false);
    expect(await pendencia()).not.toBeNull();
  });

  it.each([
    ["com troca em andamento", "promover" as const, true, false],
    ["com um retorno que falhou", "voltar" as const, false, true],
  ])("não aceita a aprovada e no ar %s", async (_caso, tipo, emAndamento, falhou) => {
    const cenario = sobreAaa([]);
    expect(await passouEm(cenario.hospedagem, "aaa")).toBe(true);

    cenario.fornecedorDiz({ ...registroDe("outro", tipo, "bbb", emAndamento), falhou });

    expect(await passouEm(cenario.hospedagem, "aaa")).toBe(false);
  });

  it("sem o banco, o retorno que não se prova diz que nada ficou anotado", async () => {
    const cenario = mundo(paraVoltar(), [["revogar", "recusado"]]);

    await expect(
      voltar({ ...comum(cenario), registro: null, conferidaAntes: undefined }),
    ).rejects.toThrow(/nada ficou anotado/);
  });

  it("sem o banco e já no destino, manda consertar, e não voltar de novo", async () => {
    const cenario = mundo({ ...paraVoltar(), quebradas: new Set(["aaa"]) }, []);

    const dito = await voltar({
      ...comum(cenario),
      registro: null,
      conferidaAntes: undefined,
    }).then(
      () => "",
      (erro: Error) => erro.message,
    );

    expect(cenario.estado.noAr).toBe("aaa");
    expect(dito).toMatch(/Quando o banco voltar, rode o consertar/);
    expect(dito).not.toMatch(/rode voltar de novo antes/);
  });
});

describe("o banco que falha no meio não segura a volta", () => {
  it("publicar volta à anterior mesmo sem conseguir anotar", async () => {
    const cenario = sobreAaa([]);

    await expect(
      publicar({
        ...comum(cenario),
        // O banco cai na saúde pelo domínio: é a causa mais provável de ela falhar.
        conferirSaude: async (_versao: string, candidata?: unknown) => {
          if (candidata) return;
          await derrubarConexao();
          throw new Error("503");
        },
        alvo: alvo(),
        versao: "bbb",
        oficina: cenario.oficina,
        conferidaAntes: () => true,
        tomarTrava: tomar,
      }),
    ).rejects.toThrow(/passo saúde/);

    expect(cenario.estado.noAr).toBe("aaa");
    expect(await pendencia()).not.toBeNull();
  });

  it("voltar volta mesmo com o banco recusando a escrita", async () => {
    const cenario = mundo(paraVoltar(), []);
    const ditas: string[] = [];
    const recusar = async () => {
      throw new Error("disco cheio");
    };

    await comATrava((registro) =>
      voltar({
        ...comum(cenario),
        conferidaAntes: undefined,
        registro: { ...registro, marcarPendencia: recusar },
        dizer: (linha) => ditas.push(linha),
      }),
    );

    expect(cenario.estado.noAr).toBe("aaa");
    expect(ditas.join("\n")).toContain("o banco não aceitou a anotação");
  });
});

describe("a primeira publicação sem prova sai do endereço", () => {
  it("quando a aprovação não grava", async () => {
    const cenario = mundo(primeira(), [["aprovar", "recusado"]]);

    await expect(publicarBbb(cenario)).rejects.toThrow(/passo aprovar/);

    expect(cenario.estado.noAr).toBeNull();
    expect(violacoes(cenario.estado)).toEqual([]);
  });

  it("mesmo depois de alguém tentar voltar, que não tem para onde", async () => {
    const cenario = mundo(comDefeito(primeira)(), [["retirar", "recusado"]]);
    await publicarBbb(cenario).catch(() => {});
    expect(cenario.estado.noAr).toBe("bbb");

    await expect(voltarVersao(cenario)).rejects.toThrow(/anterior/);
    cenario.passarOPrazo();
    await consertarAlvo(cenario);

    expect(cenario.estado.noAr).toBeNull();
    expect(await pendencia()).toBeNull();
  });
});

const tiradas = () =>
  noBanco(async (conexao) => {
    const existe = await conexao.query("SELECT to_regclass('publicacao.tiradas') AS tabela");
    if (!existe.rows[0]?.tabela) return [];
    const { rows } = await conexao.query(
      "SELECT versao FROM publicacao.tiradas WHERE confirmada_em IS NULL ORDER BY versao",
    );
    return rows.map(({ versao }) => versao as string);
  });

/** O retorno de bbb que a hospedagem recusa: a troca não acontece. */
async function retornoRecusado(mais: Falha[] = []) {
  const cenario = mundo(paraVoltar(), [["voltar", "recusado"], ...mais]);
  await expect(voltarVersao(cenario)).rejects.toThrow(/O retorno ficou indeterminado/);
  cenario.passarOPrazo();
  return cenario;
}

/**
 * A publicação cai no meio e, na hora de fechar, falta saber uma coisa. A pendência fica: nada é
 * promovido nem devolvido sem uma decisão registrada.
 */
describe("queda no meio: a pendência não sai sem resposta", () => {
  const desconhecido = async (): Promise<never> => {
    throw new NoArDesconhecido("a hospedagem não respondeu.");
  };
  /** A publicação seguinte é recusada, e o que atende não muda. */
  async function nadaSeMove(cenario: Cenario) {
    const antes = cenario.estado.noAr;
    await expect(publicarVersao(cenario, "ccc")).rejects.toThrow(/indeterminada/);
    expect(cenario.estado.noAr).toBe(antes);
  }

  it("sem saber o que está no ar", async () => {
    const cenario = mundo(primeira(), [["promover", "cortado antes"]]);
    await publicarBbb(cenario).catch(() => {});
    cenario.renascer();
    cenario.passarOPrazo();
    const { atual } = cenario.hospedagem;
    cenario.hospedagem.atual = desconhecido;

    await expect(voltarVersao(cenario)).rejects.toThrow(/indeterminado/);

    cenario.hospedagem.atual = atual;
    expect(await pendencia()).not.toBeNull();
    await nadaSeMove(cenario);
  });

  it("nada consta no ar e o endereço ainda responde", async () => {
    const cenario = mundo(comDefeito(primeira)(), []);
    cenario.hospedagem.responde = async () => true;
    await publicarBbb(cenario).catch(() => {});
    cenario.passarOPrazo();

    await expect(consertarAlvo(cenario)).rejects.toThrow(/o endereço ainda responde/);

    expect(await pendencia()).not.toBeNull();
    await nadaSeMove(cenario);
  });

  it("um retorno mandou tirar o que atendia, sem saber o nome", async () => {
    const cenario = mundo(paraVoltar(), []);
    await provar(cenario, "aaa", "bbb");
    const { atual, ultimaTroca, voltar: retornoDeVerdade } = cenario.hospedagem;
    // Cego até o retorno terminar; o fornecedor recusa antes de pedir a troca.
    let recusou = false;
    let cego = true;
    cenario.hospedagem.atual = () => (cego ? desconhecido() : atual());
    cenario.hospedagem.voltar = async () => {
      recusou = true;
      throw new NadaPedido("o fornecedor não aceitou o pedido.");
    };
    cenario.hospedagem.ultimaTroca = () => {
      if (recusou) cego = false;
      return ultimaTroca();
    };

    await expect(voltarVersao(cenario)).rejects.toThrow(/não se soube qual versão era/);

    expect(await pendencia()).not.toBeNull();
    expect(await tiradas()).toEqual([]);
    await nadaSeMove(cenario);
    // O conserto registra quem atendia como tirada, e não a devolve nem a aceita por conta.
    cego = false;
    await expect(consertarAlvo(cenario)).rejects.toThrow(/bbb foi mandada sair do ar/);
    expect(await tiradas()).toEqual(["bbb"]);
    expect(cenario.estado.noAr).toBe("bbb");
    // A decisão é de quem opera: voltar de novo, agora sabendo o nome.
    cenario.hospedagem.voltar = retornoDeVerdade;
    await voltarVersao(cenario);
    expect(cenario.estado.noAr).toBe("aaa");
    expect(await pendencia()).toBeNull();
    await expect(publicarBbb(cenario)).rejects.toThrow(/foi tirada do ar/);
  });
});

describe("a versão que alguém mandou tirar", () => {
  it("o conserto não a aprova de novo, e o ambiente seguinte não a aceita", async () => {
    const cenario = await retornoRecusado();

    await expect(consertarAlvo(cenario)).rejects.toThrow(/mandada sair.*--liberar-versao bbb/s);

    expect(cenario.estado.aprovadas.has("bbb")).toBe(false);
    expect(await passouEm(cenario.hospedagem, "bbb")).toBe(false);
    expect(await pendencia()).not.toBeNull();
  });

  it("nem a aprovação que ela ainda tem libera", async () => {
    const cenario = await retornoRecusado([["revogar", "recusado"]]);
    expect(cenario.estado.aprovadas.has("bbb")).toBe(true);

    await expect(consertarAlvo(cenario)).rejects.toThrow(/mandada sair/);

    expect(await pendencia()).not.toBeNull();
  });

  it("voltar de novo resolve", async () => {
    const cenario = await retornoRecusado();

    await voltarVersao(cenario);

    expect(cenario.estado.noAr).toBe("aaa");
    expect(await pendencia()).toBeNull();
    expect(await tiradas()).toEqual(["bbb"]);
  });

  it("a confirmação com o nome exato resolve, e o registro diz que foi assim", async () => {
    const cenario = await retornoRecusado();
    const ditas: string[] = [];
    const dizer = (linha: string) => ditas.push(linha);

    await expect(consertarAlvo(cenario, { liberarVersao: "bb" })).rejects.toThrow(/não está/);
    await consertarAlvo(cenario, { liberarVersao: "bbb", dizer });

    expect(ditas.join("\n")).toContain("bbb aceita de novo por confirmação explícita");
    expect(cenario.estado.aprovadas.has("bbb")).toBe(true);
    expect(await tiradas()).toEqual([]);
    expect(await pendencia()).toBeNull();
  });

  it("a lista atravessa as pendências seguintes", async () => {
    const cenario = mundo(paraVoltar(), []);
    await voltarVersao(cenario);

    await expect(publicarBbb(cenario)).rejects.toThrow(/bbb foi tirada do ar/);
    await publicarVersao(cenario, "ccc");
    await expect(publicarBbb(cenario)).rejects.toThrow(/bbb foi tirada do ar/);

    expect(cenario.estado.noAr).toBe("ccc");
  });

  it("outra operação por cima não a apaga", async () => {
    const cenario = await retornoRecusado();

    await expect(publicarVersao(cenario, "ccc")).rejects.toThrow(/indeterminada/);
    await expect(consertarAlvo(cenario)).rejects.toThrow(/mandada sair/);

    expect(await tiradas()).toEqual(["bbb"]);
  });

  it("sem saber o nome na hora do retorno, o que ficar no ar pede confirmação", async () => {
    const cenario = mundo(paraVoltar(), []);
    const { atual } = cenario.hospedagem;
    let cego = true;
    cenario.hospedagem.atual = async () => {
      if (cego) throw new NoArDesconhecido("sem resposta");
      return atual();
    };
    cenario.hospedagem.voltar = async () => {
      cego = false;
      throw new Error("recusado");
    };

    await expect(voltarVersao(cenario)).rejects.toThrow(/recusado/);
    cenario.passarOPrazo();

    await expect(consertarAlvo(cenario)).rejects.toThrow(/mandada sair/);
    expect(await tiradas()).toEqual(["bbb"]);
  });

  it("voltar para a mesma versão publicada antes não a põe na lista", async () => {
    const cenario = mundo({ ...paraVoltar(), anterior: "bbb" }, []);

    await voltarVersao(cenario);

    expect(await tiradas()).toEqual([]);
    expect(await pendencia()).toBeNull();
  });

  it("a troca pela metade desfeita pelo retorno não lista a versão que ficou", async () => {
    const cenario = mundo(sobre(), []);
    cenario.hospedagem.consertar = async () => "troca pela metade desfeita";

    await voltarVersao(cenario);

    expect(await tiradas()).toEqual([]);
    expect(cenario.estado.aprovadas.has("aaa")).toBe(true);
    expect(await pendencia()).toBeNull();
  });
});

describe("ambiente que depende de outro", () => {
  it("o conserto não aprova o que não passou no anterior", async () => {
    const cenario = mundo(sobre(), []);
    cenario.estado.noAr = "zzz"; // posto no ar por fora

    await expect(consertarAlvo(cenario, adiante)).rejects.toThrow(
      /zzz não passou no ambiente anterior.*voltar.*publi/s,
    );
    await expect(consertarAlvo(cenario, { ...adiante, liberarVersao: "zzz" })).rejects.toThrow(
      /não está/,
    );

    expect(cenario.estado.aprovadas.has("zzz")).toBe(false);
    expect(await pendencia()).not.toBeNull();
  });

  it("aprova o que o anterior confirma", async () => {
    const cenario = mundo(sobre(), []);
    cenario.estado.noAr = "zzz";

    await consertarAlvo(cenario, { conferidaAntes: async (v: string) => v === "zzz" });

    expect(cenario.estado.aprovadas.has("zzz")).toBe(true);
  });

  const dependente = { conferidaAntes: async () => true };

  it("a aprovação que não grava não vira prova: com o anterior já adiante, só voltando", async () => {
    const cenario = mundo(sobre(), [["aprovar", "recusado"]]);
    await provar(cenario, "aaa");
    await expect(publicarBbb(cenario)).rejects.toThrow(/passo aprovar/);
    cenario.passarOPrazo();

    await expect(consertarAlvo(cenario, adiante)).rejects.toThrow(/não passou no ambiente/);
    await voltarVersao(cenario, adiante);

    expect(cenario.estado.noAr).toBe("aaa");
    expect(await pendencia()).toBeNull();
  });

  it("a aprovação cortada depois de gravada na hospedagem ganha a prova", async () => {
    const cenario = mundo(sobre(), [["aprovar", "cortado depois"]]);
    await publicarBbb(cenario).catch(() => {});
    cenario.renascer();
    cenario.passarOPrazo();

    await consertarAlvo(cenario, adiante);

    expect(await comATrava((r) => r.provada("bbb", cenario.implantacaoDe("bbb")))).toBe(true);
    expect(await pendencia()).toBeNull();
  });

  it("e não ganha se a aprovação de lá é de outra implantação", async () => {
    const cenario = mundo(sobre(), [["aprovar", "cortado depois"]]);
    await publicarBbb(cenario).catch(() => {});
    cenario.renascer();
    cenario.passarOPrazo();
    const antiga = cenario.implantacaoDe("bbb");
    cenario.reinstalar("bbb");

    await expect(consertarAlvo(cenario, adiante)).rejects.toThrow(/não passou no ambiente/);

    expect(await comATrava((r) => r.provada("bbb", antiga))).toBe(true);
    expect(await comATrava((r) => r.provada("bbb", cenario.implantacaoDe("bbb")))).toBe(false);
  });

  it("aprovação de outra identidade não prova a que foi pedida", async () => {
    const cenario = mundo(sobre(), [["aprovar", "cortado antes"]]);
    await publicarBbb(cenario).catch(() => {});
    cenario.renascer();
    cenario.passarOPrazo();
    const pedida = cenario.implantacaoDe("bbb");
    // Alguém aprovou por fora outra implantação do mesmo código.
    cenario.reinstalar("bbb");
    cenario.estado.aprovadas.add("bbb");

    await consertarAlvo(cenario, adiante);

    expect(await comATrava((r) => r.provada("bbb", pedida))).toBe(false);
  });

  it("outra implantação da mesma versão pede prova nova", async () => {
    const cenario = mundo(sobre(), []);
    await provar(cenario, "aaa");
    cenario.reinstalar("aaa");

    await expect(consertarAlvo(cenario, adiante)).rejects.toThrow(/aaa não passou no ambiente/);
    await consertarAlvo(cenario, dependente);

    expect(await pendencia()).toBeNull();
  });

  it("o retorno sem prova do destino troca assim mesmo, e não aprova", async () => {
    const cenario = mundo(paraVoltar(), []);

    await expect(voltarVersao(cenario, adiante)).rejects.toThrow(/aaa não passou no ambiente/);

    expect(cenario.estado.noAr).toBe("aaa");
    expect(cenario.estado.aprovadas.has("aaa")).toBe(false);
    expect(cenario.estado.aprovadas.has("bbb")).toBe(false);
    expect(await pendencia()).not.toBeNull();
  });

  it("a promoção não é pedida se o anterior mudou enquanto se compilava", async () => {
    const cenario = sobreAaa([]);
    let vezes = 0;

    await expect(
      publicar({
        ...comum(cenario),
        alvo: alvo("producao", "ensaio"),
        versao: "bbb",
        oficina: cenario.oficina,
        conferidaAntes: () => {
          vezes += 1;
          return vezes === 1;
        },
        tomarTrava: tomar,
      }),
    ).rejects.toThrow(/passo promover.*já não atende bbb/s);

    expect(cenario.estado.noAr).toBe("aaa");
    expect(await pendencia()).toBeNull();
  });
});

describe("uma troca pendente não se encerra pelo fim de outra", () => {
  it("B pendente, retorno a zzz concluído, B chega depois: é uma versão mandada sair", async () => {
    const cenario = mundo({ noAr: "aaa", anterior: "zzz", aprovadas: new Set(["aaa", "zzz"]) }, [
      ["promover", "efeito atrasado"],
    ]);

    await expect(publicarBbb(cenario)).rejects.toThrow(/passo promover/);
    await expect(voltarVersao(cenario)).rejects.toThrow(/ainda pode terminar/);
    expect(await tiradas()).toEqual(["aaa", "bbb"]);
    await expect(consertarAlvo(cenario)).rejects.toThrow(/ainda pode terminar/);

    cenario.chegarOsAtrasados();
    expect(cenario.estado.noAr).toBe("bbb");
    cenario.passarOPrazo();

    await expect(consertarAlvo(cenario)).rejects.toThrow(/bbb foi mandada sair/);
    expect(await pendencia()).not.toBeNull();
  });
});

describe("anotação que não dá para ler", () => {
  it.each(["promovendo um", "", "null", "{}", "[1]", '{"operacao":"publicar","trocaPedidaEm":1}'])(
    "%j bloqueia a publicação, e o consertar resolve pelas mesmas provas",
    async (texto) => {
      const cenario = sobreAaa([]);
      await publicarVersao(cenario, "aaa");
      await noBanco((conexao) =>
        conexao.query("INSERT INTO publicacao.pendencia (detalhe) VALUES ($1)", [texto]),
      );

      await expect(publicarBbb(cenario)).rejects.toThrow(/indeterminada.*não dá para ler/s);
      await consertarAlvo(cenario);

      expect(await pendencia()).toBeNull();
    },
  );
});

describe("cada prova tem quem a segure", () => {
  it("versão desconhecida não libera, mesmo com o endereço em silêncio", async () => {
    const cenario = sobreAaa([]);
    const { atual, marcarConferida } = cenario.hospedagem;
    let cego = false;
    cenario.hospedagem.marcarConferida = async (publicacao) => {
      await marcarConferida(publicacao);
      cego = true;
    };
    cenario.hospedagem.atual = async () => {
      if (cego) throw new NoArDesconhecido("sem resposta");
      return atual();
    };
    cenario.hospedagem.responde = async () => false;

    await expect(publicarBbb(cenario)).rejects.toThrow(/indeterminada/);

    expect(await pendencia()).not.toBeNull();
  });

  it("a recusada que continua aprovada não libera, com a outra saudável no ar", async () => {
    const cenario = mundo(paraVoltar(), []);
    cenario.hospedagem.revogarConferencia = async () => {
      throw new NadaPedido("recusada");
    };

    await expect(voltarVersao(cenario)).rejects.toThrow(/bbb continua aprovada/);

    expect(cenario.estado.noAr).toBe("aaa");
    expect(await pendencia()).not.toBeNull();
  });
});

describe("o que não se identifica não se dá por terminado", () => {
  it("sem conseguir ler a hospedagem, a promoção não é pedida", async () => {
    const cenario = sobreAaa([]);
    const { ultimaTroca } = cenario.hospedagem;
    // A primeira leitura é a da reconciliação; a segunda, a que grava o pedido e decide.
    let leituras = 0;
    cenario.hospedagem.ultimaTroca = async () => {
      leituras += 1;
      if (leituras !== 2) return ultimaTroca();
      throw new NoArDesconhecido("sem resposta");
    };

    await expect(publicarBbb(cenario)).rejects.toThrow(/passo promover/);

    expect(cenario.estado.noAr).toBe("aaa");
  });

  it("sem o retrato de antes, o registro não prova o fim do retorno", async () => {
    const cenario = mundo(paraVoltar(), [["voltar", "recusado"]]);
    const { ultimaTroca, voltar: pedir } = cenario.hospedagem;
    let semLeitura = true;
    cenario.hospedagem.ultimaTroca = async () => {
      if (semLeitura) throw new NoArDesconhecido("sem resposta");
      return ultimaTroca();
    };
    cenario.hospedagem.voltar = async (variaveis) => {
      semLeitura = false;
      cenario.fornecedorDiz(registroDe("novo", "voltar", "aaa"));
      return pedir(variaveis);
    };

    await expect(voltarVersao(cenario)).rejects.toThrow(/indeterminado/);

    const anotada = JSON.parse((await pendencia()) as string);
    expect(anotada.pedidos.map((p: { tipo: string }) => p.tipo)).toContain("voltar");
  });

  // Uma leitura só grava o pedido e decide: o que ela viu é o que valeu.
  it.each([2, 3])("troca que aparece na leitura %i não é promovida por cima", async (desde) => {
    const cenario = sobreAaa([]);
    const { publicar: instalar } = cenario.hospedagem;
    let leituras = 0;
    let lida: Troca | null = null;
    let aoPromover: Troca | null = null;
    cenario.hospedagem.ultimaTroca = async () => {
      leituras += 1;
      lida = leituras >= desde ? registroDe("de fora", "promover", "ccc", true) : null;
      return lida;
    };
    cenario.hospedagem.publicar = async (pacote, variaveis) => {
      const candidata = await instalar(pacote, variaveis);
      const promover = () => {
        aoPromover = lida;
        return candidata.promover();
      };
      return { ...candidata, promover };
    };

    await publicarBbb(cenario).catch(() => {});

    expect((aoPromover as Troca | null)?.emAndamento ?? false).toBe(false);
    const anotada = JSON.parse((await pendencia()) ?? '{"pedidos":[]}');
    // Recusada antes do envio, não sobra pedido de promoção que não existiu.
    if (desde === 2) expect(anotada.pedidos).toEqual([]);
  });

  it("sem saber o destino do retorno, um registro sem destino não serve", async () => {
    const cenario = mundo(paraVoltar(), [["voltar", "recusado"]]);
    const { voltar: pedir } = cenario.hospedagem;
    cenario.hospedagem.anterior = async () => {
      throw new NoArDesconhecido("sem resposta");
    };
    cenario.hospedagem.voltar = async (variaveis) => {
      cenario.fornecedorDiz({ ...registroDe("novo", "voltar", ""), destino: null });
      return pedir(variaveis);
    };

    await expect(voltarVersao(cenario)).rejects.toThrow(/ainda pode terminar/);
  });

  it("o que a hospedagem ainda está fazendo na hora do retorno é mandado sair", async () => {
    const cenario = mundo({ noAr: "aaa", anterior: "zzz", aprovadas: new Set(["aaa", "zzz"]) }, [
      ["promover", "recusado"],
    ]);
    cenario.fornecedorAoPromover(registroDe("novo", "promover", "bbb", true));
    await expect(publicarBbb(cenario)).rejects.toThrow(/indeterminada/);

    await expect(voltarVersao(cenario)).rejects.toThrow(/em andamento/);

    expect(await tiradas()).toEqual(["aaa", "bbb"]);
  });
});

describe("um registro que serve a dois pedidos", () => {
  it("não encerra nenhum: os dois saem pelo prazo", async () => {
    const cenario = mundo(paraVoltar(), [["voltar", "recusado"]]);
    await expect(voltarVersao(cenario)).rejects.toThrow(/indeterminado/);
    // Repetir o retorno urgente continua permitido; o fornecedor agora anota um só, final.
    const { voltar: pedir } = cenario.hospedagem;
    cenario.hospedagem.voltar = async () => {
      cenario.fornecedorDiz(registroDe("novo", "voltar", "aaa"));
      throw new Error("recusado de novo");
    };
    await expect(voltarVersao(cenario)).rejects.toThrow(/ainda pode terminar/);
    cenario.hospedagem.voltar = pedir;

    const anotada = JSON.parse((await pendencia()) as string);
    expect(anotada.pedidos.filter((p: { tipo: string }) => p.tipo === "voltar")).toHaveLength(2);
    cenario.passarOPrazo();
  });
});

describe("a anotação é lida com esquema fechado", () => {
  const boa = { operacao: "voltar", alvo: "bbb", anterior: null, reprovadas: [], pedidos: [] };
  const pedido = { tipo: "voltar", destino: "aaa", pedidoEm: 1 };

  it.each<[string, object]>([
    ["pedido nulo", { pedidos: [null] }],
    ["campo a mais", { provadas: ["aaa"] }],
    ["campo a mais no pedido", { pedidos: [{ ...pedido, extra: 1 }] }],
    ["tipo desconhecido", { pedidos: [{ ...pedido, tipo: "apagar" }] }],
    ["hora que não é número", { pedidos: [{ ...pedido, pedidoEm: "1" }] }],
    ["destino que falta", { pedidos: [{ tipo: "voltar", pedidoEm: 1 }] }],
    ["reprovada que não é texto", { reprovadas: [7] }],
    ["operação desconhecida", { operacao: "apagar" }],
  ])("%s é ilegível, e o consertar resolve", async (_caso, parte) => {
    const cenario = sobreAaa([]);
    await publicarVersao(cenario, "aaa");
    await noBanco((conexao) =>
      conexao.query("INSERT INTO publicacao.pendencia (detalhe) VALUES ($1)", [
        JSON.stringify({ ...boa, ...parte }),
      ]),
    );

    await expect(publicarBbb(cenario)).rejects.toThrow(/não dá para ler/);
    await consertarAlvo(cenario);

    expect(await pendencia()).toBeNull();
  });
});

describe("o banco caiu durante um retorno que deu certo", () => {
  it("o comando seguinte lê na hospedagem o que saiu, uma vez só", async () => {
    const cenario = mundo(paraVoltar(), []);
    cenario.contarOsPedidos();
    await voltar({ ...comum(cenario), registro: null, conferidaAntes: undefined }).catch(() => {});
    expect(cenario.estado.noAr).toBe("aaa");

    await expect(publicarBbb(cenario)).rejects.toThrow(/bbb foi tirada do ar/);
    await consertarAlvo(cenario, { liberarVersao: "bbb" }).catch(() => {});

    // O mesmo retorno não a devolve à lista depois de confirmada.
    await publicarVersao(cenario, "aaa").catch(() => {});
    expect(await tiradas()).toEqual([]);
  });

  it("um voltar com o banco de volta também lê", async () => {
    const cenario = mundo(paraVoltar(), []);
    cenario.contarOsPedidos();
    await voltar({ ...comum(cenario), registro: null, conferidaAntes: undefined }).catch(() => {});

    // Não há mais para onde descer, e mesmo assim o que saiu fica anotado.
    await voltarVersao(cenario).catch(() => {});

    expect(await tiradas()).toContain("bbb");
  });
});

describe("o domínio responde saudável por outra implantação", () => {
  it("ninguém aprova nem libera, no primeiro ambiente", async () => {
    const cenario = sobreAaa([["aprovar", "recusado"]]);
    await publicarBbb(cenario).catch(() => {});
    cenario.passarOPrazo();
    cenario.responderPor("outra");

    await expect(consertarAlvo(cenario)).rejects.toThrow(/bbb não passa na saúde/);
    expect(cenario.estado.aprovadas.has("bbb")).toBe(false);

    cenario.responderPor(null);
    cenario.passarOPrazo();
    await consertarAlvo(cenario);
    expect(await pendencia()).toBeNull();
  });

  it("nem libera a que já está aprovada", async () => {
    const cenario = sobreAaa([]);
    cenario.responderPor("outra");

    await expect(consertarAlvo(cenario)).rejects.toThrow(/aaa não passa na saúde/);

    expect(await pendencia()).not.toBeNull();
  });
});
