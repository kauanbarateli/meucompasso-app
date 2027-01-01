/** A sequência de publicação contra um banco de verdade, com oficina e hospedagem simuladas. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { conectar } from "../../banco/local.ts";
import { impressaoDoBanco, impressaoDoSegredo, travar } from "../alvo.ts";
import { conferirPendencia } from "../conferir-pendencia.ts";
import { consertar } from "../consertar.ts";
import { passouEm } from "../lib/aprovar.ts";
import { type Migrador, tomarPublicacao } from "../lib/banco-do-alvo.ts";
import { retratoDoEsquema } from "../lib/esquema.ts";
import {
  type Hospedagem,
  NadaPedido,
  NoArDesconhecido,
  type Publicacao,
} from "../lib/hospedagem.ts";
import { hospedagemLocal } from "../lib/hospedagem-local.ts";
import { hospedagemVercel } from "../lib/hospedagem-vercel.ts";
import type { Oficina } from "../lib/oficina.ts";
import { anotar } from "../lib/pendencia.ts";
import { portaLivre } from "../lib/processos.ts";
import { conferirSaude } from "../lib/saude.ts";
import { publicar } from "../publicar.ts";
import { voltar } from "../voltar.ts";
import { chaveDasConexoes } from "./chave-das-conexoes.ts";
import { instalarNext } from "./next-de-mentira.ts";
import { type Passo, vercelFalso } from "./vercel-falso.ts";

const BANCO_DO_REPOSITORIO = fileURLToPath(new URL("../../banco/", import.meta.url));
const admin = inject("banco");
/** Criar e apagar bases é de fora do modelo, que não aceita conexões. */
const manutencao = () => conectar(admin, admin.usuario, "postgres");
const temporarias: string[] = [];
let base: string;

/** Uma versão do repositório reduzida ao que a sequência lê: as migrações e quem as aplica. */
function copiaCom(migracoes: Record<string, string> = {}): string {
  const copia = mkdtempSync(join(tmpdir(), "versao-"));
  temporarias.push(copia);
  mkdirSync(join(copia, "infra/banco"), { recursive: true });
  cpSync(join(BANCO_DO_REPOSITORIO, "migrar.ts"), join(copia, "infra/banco/migrar.ts"));
  cpSync(join(BANCO_DO_REPOSITORIO, "migracoes"), join(copia, "infra/banco/migracoes"), {
    recursive: true,
  });
  for (const [nome, texto] of Object.entries(migracoes)) {
    writeFileSync(join(copia, "infra/banco/migracoes", nome), texto);
  }
  const git = (...argumentos: string[]) => spawnSync("git", ["-C", copia, ...argumentos]);
  git("init", "--quiet");
  git("add", "--all");
  git("-c", "user.name=E", "-c", "user.email=e@exemplo.invalid", "commit", "--quiet", "-m", "v");
  return copia;
}

/**
 * Migrações inventadas convivem com as do repositório: o horário é um que nenhuma vai ter, e
 * a tabela é só delas. Senão, uma migração real quebraria estes testes ao ser publicada.
 */
const PROVA = "999901010000_prova.sql";
const TABELA = { [PROVA]: "CREATE TABLE prova_de_publicacao (id integer PRIMARY KEY);\n" };

function mundo(versoes: Record<string, string>) {
  const passos: string[] = [];
  const historico: (Publicacao & { conferida: boolean })[] = [];
  let instaladas = 0;
  const hospedagem: Hospedagem = {
    atual: async () => historico.at(-1) ?? null,
    aprovacao: async (versao) =>
      historico.findLast((p) => p.versao === versao && p.conferida)?.implantacao ?? null,
    consertar: async () => null,
    nomesDasVariaveis: async () => [],
    async publicar({ versao }) {
      passos.push("publicar");
      return {
        endereco: "http://candidata.exemplo.invalid",
        cabecalhos: {},
        async promover() {
          passos.push("promover");
          instaladas += 1;
          historico.push({ versao, implantacao: `${versao}-${instaladas}`, conferida: false });
        },
        descartar: () => void passos.push("descartar"),
      };
    },
    async revogarConferencia(versao) {
      for (const publicacao of historico) {
        if (publicacao.versao === versao) publicacao.conferida = false;
      }
    },
    async marcarConferida() {
      passos.push("aprovar");
      const atual = historico.at(-1);
      if (atual) atual.conferida = true;
    },
    anterior: async () => historico.at(-2)?.versao ?? null,
    async voltar() {
      passos.push("voltar");
      historico.pop();
      return historico.at(-1) as Publicacao;
    },
    async retirar() {
      passos.push("tirar do ar");
      historico.length = 0;
    },
    responde: async () => historico.length > 0,
    // Troca deste processo, como na local: não sobra efeito atrasado.
    semEfeitoAtrasado: true,
    ultimaTroca: async () => null,
  };
  const oficina: Oficina = {
    resolver: (nome) => nome,
    obter: async (versao) => versoes[versao] as string,
    verificar: async () => void passos.push("verificar"),
    compilar: async () => void passos.push("compilar"),
    compatibilidade: async () => void passos.push("compatibilidade"),
  };
  return { passos, historico, hospedagem, oficina };
}

function alvo(nome = "ensaio", depoisDe?: string) {
  const em = (papel: string) => `postgresql://${papel}@${admin.host}:${admin.porta}/${base}`;
  const impressaoDoBancoDele = impressaoDoBanco(em("x"));
  const segredos = Object.fromEntries(
    ["SESSAO_SEGREDO", "RECIBO_CHAVE", "CRON_SECRET", "SAUDE_SEGREDO"].map((segredo) => [
      segredo,
      randomBytes(32).toString("base64url"),
    ]),
  );
  const chave = chaveDasConexoes(nome);
  return travar({
    pedido: { alvo: nome, confirmar: nome },
    ambientes: new Map([
      [
        nome,
        {
          nome,
          origem: "http://127.0.0.1:1",
          regiao: "local",
          impressaoDoBanco: impressaoDoBancoDele,
          impressoesDosSegredos: Object.fromEntries(
            Object.entries({ ...segredos, CONEXOES_CHAVES: chave }).map(([segredo, valor]) => [
              segredo,
              impressaoDoSegredo(segredo, nome, valor),
            ]),
          ),
          ...(depoisDe ? { depoisDe } : {}),
        },
      ],
    ]),
    variaveis: {
      BANCO_MIGRADOR_URL: em("app_migrator"),
      BANCO_SERVICO_URL: em("app_service"),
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
const retrato = () => noBanco(retratoDoEsquema);
const aplicacoes = (nome: string) =>
  noBanco(
    async (conexao) =>
      (await conexao.query("SELECT 1 FROM migrations.applied WHERE name = $1", [nome])).rowCount,
  );

const rodar = (
  cenario: ReturnType<typeof mundo>,
  versao: string,
  extra: Partial<Parameters<typeof publicar>[0]> = {},
) =>
  publicar({
    alvo: alvo(),
    versao,
    oficina: cenario.oficina,
    hospedagem: cenario.hospedagem,
    conferidaAntes: () => true,
    conferirSaude: async (_versao, candidata) =>
      void cenario.passos.push(candidata ? "conferir a candidata" : "conferir"),
    dizer: () => {},
    espera: { vezes: 10, intervaloMs: 100 },
    ...extra,
  });

let atual: string;
beforeAll(() => {
  atual = copiaCom();
});
beforeEach(async () => {
  base = `publicacao_${randomBytes(6).toString("hex")}`;
  const conexao = await manutencao();
  await conexao.query(`CREATE DATABASE ${base} TEMPLATE ${admin.banco} OWNER app_migrator`);
  await conexao.end();
});
afterAll(async () => {
  for (const pasta of temporarias) rmSync(pasta, { recursive: true, force: true });
  const conexao = await manutencao();
  const { rows } = await conexao.query(
    "SELECT datname FROM pg_database WHERE datname LIKE 'publicacao\\_%'",
  );
  for (const { datname } of rows) await conexao.query(`DROP DATABASE ${datname} WITH (FORCE)`);
  await conexao.end();
});

describe("publicar", () => {
  it("segue os passos na ordem, e só compara com versão anterior quando há migração", async () => {
    const cenario = mundo({ um: atual, dois: copiaCom(TABELA) });

    await rodar(cenario, "um");
    await rodar(cenario, "dois");

    // Depois de promover: a saúde, a de quem julga se aprova, e a de liberar a pendência.
    const noAr = [
      "publicar",
      "conferir a candidata",
      "promover",
      "conferir",
      "conferir",
      "aprovar",
      "conferir",
    ];
    expect(cenario.passos).toEqual([
      ...["verificar", "compilar", ...noAr],
      ...["verificar", "compilar", "compatibilidade", ...noAr],
    ]);
    expect(await aplicacoes(PROVA)).toBe(1);
    expect(cenario.historico.map(({ conferida }) => conferida)).toEqual([true, true]);
  });

  it("chave do Google pela metade na hospedagem para antes de qualquer passo", async () => {
    const cenario = mundo({ um: atual });
    cenario.hospedagem.nomesDasVariaveis = async () => ["GOOGLE_CLIENT_ID"];
    const antes = await retrato();

    await expect(rodar(cenario, "um")).rejects.toThrow(
      /passo variáveis do Google: há GOOGLE_CLIENT_ID sem GOOGLE_CLIENT_SECRET/,
    );

    expect(cenario.passos).toEqual([]);
    expect(await retrato()).toEqual(antes);
  });

  it("migração com defeito para antes de publicar e não muda o esquema", async () => {
    const defeito = {
      "999901010000_prova_ruim.sql":
        "CREATE TABLE prova_ruim (c integer);\nSELECT 'texto-de-alguem'::integer;\n",
    };
    const cenario = mundo({ um: atual, ruim: copiaCom(defeito) });
    await rodar(cenario, "um");
    const antes = await retrato();

    const erro = await rodar(cenario, "ruim").catch(String);

    // Diz o arquivo e o código, e não a mensagem do banco, que pode citar dado gravado.
    expect(erro).toMatch(/passo migrar: 999901010000_prova_ruim\.sql.*22P02/s);
    expect(erro).not.toContain("texto-de-alguem");
    expect(await retrato()).toEqual(antes);
    expect((await cenario.hospedagem.atual())?.versao).toBe("um");
  });

  it("depois da primeira publicação na produção, linha da lista não passa migração nova", async () => {
    const cenario = mundo({ um: atual, dois: atual });
    const producao = { alvo: alvo("producao", "ensaio") };
    await rodar(cenario, "um", producao);
    // A troca de regras da posse, aceita pela lista, volta a ficar pendente: como uma linha nova.
    await noBanco((conexao) =>
      conexao.query("DELETE FROM migrations.applied WHERE name = $1", [
        "202612260405_posse_arquivos.sql",
      ]),
    );
    const antes = await retrato();

    await expect(rodar(cenario, "dois", producao)).rejects.toThrow(
      /202612260405_posse_arquivos\.sql:\d+ [\s\S]*a lista de exceções fechou[\s\S]*202612260406_validar_posse/,
    );

    expect(await retrato()).toEqual(antes);
  });

  it("migração que apaga é recusada na prévia, com arquivo e linha", async () => {
    const apaga = {
      "999901010000_prova_apaga.sql": "-- limpa\nALTER TABLE tasks DROP COLUMN title;\n",
    };
    const cenario = mundo({ apaga: copiaCom(apaga) });
    const antes = await retrato();

    await expect(rodar(cenario, "apaga")).rejects.toThrow(/999901010000_prova_apaga\.sql:2 apaga/);

    expect(await retrato()).toEqual(antes);
    expect(cenario.passos).not.toContain("publicar");
  });

  it("caindo entre migrar e publicar, a antiga segue, e repetir termina sem migrar de novo", async () => {
    const cenario = mundo({ um: atual, dois: copiaCom(TABELA) });
    await rodar(cenario, "um");
    const publicarDeVerdade = cenario.hospedagem.publicar;
    cenario.hospedagem.publicar = async () => {
      throw new Error("a máquina caiu");
    };

    await expect(rodar(cenario, "dois")).rejects.toThrow(/publicar/);
    expect((await cenario.hospedagem.atual())?.versao).toBe("um");
    expect(await aplicacoes(PROVA)).toBe(1);

    cenario.hospedagem.publicar = publicarDeVerdade;
    const linhas: string[] = [];
    await rodar(cenario, "dois", { dizer: (linha) => linhas.push(linha) });

    expect((await cenario.hospedagem.atual())?.versao).toBe("dois");
    expect(linhas.join("\n")).toContain("nenhuma migração pendente");
    expect(await aplicacoes(PROVA)).toBe(1);
  });

  it("recusa a segunda publicação enquanto a primeira não termina", async () => {
    const cenario = mundo({ um: atual });
    const primeira = mundo({ um: atual });
    let soltar = () => {};
    let comecou = () => {};
    const noMeio = new Promise<void>((pronto) => {
      comecou = pronto;
    });
    primeira.oficina.verificar = () => {
      comecou();
      return new Promise<void>((pronto) => {
        soltar = pronto;
      });
    };
    const mesmoAlvo = alvo();
    const emCurso = rodar(primeira, "um", { alvo: mesmoAlvo });
    await noMeio;

    await expect(rodar(cenario, "um", { alvo: mesmoAlvo })).rejects.toThrow(/outra publicação/);

    expect(cenario.passos).toEqual([]);
    soltar();
    await emCurso;
    await rodar(cenario, "um", { alvo: mesmoAlvo });
  });

  it("antes de olhar o que está no ar, conserta uma troca pela metade", async () => {
    const cenario = mundo({ um: atual });
    const ordem: string[] = [];
    const { atual: noAr } = cenario.hospedagem;
    cenario.hospedagem.atual = () => {
      ordem.push("olhou");
      return noAr();
    };
    cenario.hospedagem.consertar = async () => {
      ordem.push("consertou");
      return "uma troca ficou pela metade";
    };
    const linhas: string[] = [];

    await rodar(cenario, "um", { dizer: (linha) => linhas.push(linha) });

    expect(ordem[0]).toBe("consertou");
    expect(linhas).toContain("  uma troca ficou pela metade");
  });

  it("produção só recebe o que passou no ensaio", async () => {
    const cenario = mundo({ um: atual });

    await expect(
      rodar(cenario, "um", { alvo: alvo("producao", "ensaio"), conferidaAntes: () => false }),
    ).rejects.toThrow(/ensaio/);

    expect(cenario.passos).toEqual([]);
  });

  it("se a saúde falha, volta à anterior e diz que falhou", async () => {
    const cenario = mundo({ um: atual, dois: atual });
    await rodar(cenario, "um");
    const linhas: string[] = [];

    await expect(
      rodar(cenario, "dois", {
        dizer: (linha) => linhas.push(linha),
        conferirSaude: async (versao, candidata) => {
          if (versao === "dois" && !candidata) {
            throw new Error("A conferência do banco respondeu 503.");
          }
        },
      }),
    ).rejects.toThrow(/saúde/);

    expect((await cenario.hospedagem.atual())?.versao).toBe("um");
    expect(linhas.join("\n")).toContain("voltou");
  });

  it("se a candidata não passa, ela não é promovida e o que estava no ar fica", async () => {
    const cenario = mundo({ um: atual, dois: atual });
    await rodar(cenario, "um");
    cenario.passos.length = 0;

    await expect(
      rodar(cenario, "dois", {
        conferirSaude: async () => {
          throw new Error("A conferência do banco respondeu 503.");
        },
      }),
    ).rejects.toThrow(/passo conferir a candidata/);

    expect(cenario.passos).toEqual(["verificar", "compilar", "publicar", "descartar"]);
    expect((await cenario.hospedagem.atual())?.versao).toBe("um");
  });

  it.each([
    ["antes de a nova atender: falha sem dano", false],
    ["com a nova já atendendo: confere e segue", true],
  ])("se promover falha %s", async (_caso, trocou) => {
    const cenario = mundo({ um: atual, dois: atual });
    await rodar(cenario, "um");
    const instalar = cenario.hospedagem.publicar;
    cenario.hospedagem.publicar = async (pacote, variaveis) => {
      const candidata = await instalar(pacote, variaveis);
      return {
        ...candidata,
        promover: async () => {
          if (trocou) await candidata.promover();
          throw new Error("a hospedagem não respondeu");
        },
      };
    };

    const tentativa = rodar(cenario, "dois");

    if (trocou) await tentativa;
    else await expect(tentativa).rejects.toThrow(/passo promover/);
    expect(cenario.passos).not.toContain("voltar");
    expect((await cenario.hospedagem.atual())?.versao).toBe(trocou ? "dois" : "um");
    expect(Boolean(await cenario.hospedagem.aprovacao("dois"))).toBe(trocou);
  });

  it("sem saber o que ficou no ar, avisa em vez de adivinhar", async () => {
    const cenario = mundo({ um: atual, dois: atual });
    await rodar(cenario, "um");
    const linhas: string[] = [];

    await expect(
      rodar(cenario, "dois", {
        dizer: (linha) => linhas.push(linha),
        conferirSaude: async (_versao, candidata) => {
          if (candidata) return;
          cenario.hospedagem.atual = async () => {
            throw new Error("a API não respondeu");
          };
          throw new Error("A conferência do banco respondeu 503.");
        },
      }),
    ).rejects.toThrow(/passo saúde/);

    expect(linhas.join("\n")).toContain("confira antes de repetir");
    expect(cenario.passos).not.toContain("voltar");
  });

  const pendencia = () =>
    noBanco(async (conexao) => {
      const { rows } = await conexao.query("SELECT detalhe FROM publicacao.pendencia");
      return (rows[0]?.detalhe as string | undefined) ?? null;
    });
  /** Roda o trabalho com a trava do banco, como os comandos fazem. */
  async function comATrava<T>(trabalho: (registro: Migrador) => Promise<T>) {
    const registro = await tomarPublicacao(alvo().migrador);
    try {
      return await trabalho(registro);
    } finally {
      await registro.soltar();
    }
  }
  const espera = { vezes: 2, intervaloMs: 10 };
  const comandoAvulso = { variaveis: {}, dizer: () => {}, espera };

  it("grava a pendência antes de promover e só a apaga depois de aprovar", async () => {
    const cenario = mundo({ um: atual });
    const vistas: (string | null)[] = [];
    const instalar = cenario.hospedagem.publicar;
    cenario.hospedagem.publicar = async (pacote, variaveis) => {
      const candidata = await instalar(pacote, variaveis);
      return {
        ...candidata,
        promover: async () => {
          vistas.push(await pendencia());
          await candidata.promover();
        },
      };
    };
    const aprovar = cenario.hospedagem.marcarConferida;
    cenario.hospedagem.marcarConferida = async (publicacao) => {
      vistas.push(await pendencia());
      await aprovar(publicacao);
    };

    await rodar(cenario, "um");

    expect(vistas.map(Boolean)).toEqual([true, true]);
    expect(await pendencia()).toBeNull();
  });

  it("versão que falha no domínio fica sem aprovação, mesmo que já tivesse", async () => {
    const cenario = mundo({ um: atual });
    await rodar(cenario, "um");
    expect(Boolean(await cenario.hospedagem.aprovacao("um"))).toBe(true);

    await expect(
      rodar(cenario, "um", {
        conferirSaude: async (_versao, candidata) => {
          if (!candidata) throw new Error("A conferência do banco respondeu 503.");
        },
      }),
    ).rejects.toThrow(/saúde/);

    expect(Boolean(await cenario.hospedagem.aprovacao("um"))).toBe(false);
  });

  it("com pendência gravada, recusa antes de qualquer passo, até consertar", async () => {
    const cenario = mundo({ um: atual, dois: atual });
    await rodar(cenario, "um");
    cenario.hospedagem.voltar = async () => {
      throw new Error("a hospedagem recusou o retorno");
    };
    await expect(
      rodar(cenario, "dois", {
        conferirSaude: async (versao, candidata) => {
          if (versao === "dois" && !candidata) throw new Error("A conferência respondeu 503.");
        },
      }),
    ).rejects.toThrow(/saúde/);
    expect(await pendencia()).toContain("dois");
    cenario.passos.length = 0;

    await expect(rodar(cenario, "um")).rejects.toThrow(/indeterminada.*consertar/s);
    expect(cenario.passos).toEqual([]);

    await comATrava((registro) =>
      consertar({
        ...comandoAvulso,
        conferidaAntes: undefined,
        hospedagem: cenario.hospedagem,
        registro,
        conferirSaude: async () => {},
      }),
    );
    expect(await pendencia()).toBeNull();
    await rodar(cenario, "um");
  });

  it("consertar não libera nada enquanto não der para saber", async () => {
    const cenario = mundo({ um: atual });
    await comATrava((registro) =>
      anotar(registro, cenario.hospedagem, { operacao: "publicar", alvo: "um" }),
    );
    cenario.hospedagem.atual = async () => {
      throw new Error("a API não respondeu");
    };

    await expect(
      comATrava((registro) =>
        consertar({
          ...comandoAvulso,
          conferidaAntes: undefined,
          hospedagem: cenario.hospedagem,
          registro,
          conferirSaude: async () => {},
        }),
      ),
    ).rejects.toThrow(/segue indeterminada/);

    expect(await pendencia()).toContain('"alvo":"um"');
  });

  it.each([
    ["sem versão anterior", "Não há versão anterior", /mandada sair do ar/],
    ["recusado sem nada mudar", "recusado", /mandada sair do ar/],
    ["com a saúde falhando", "", /não passa na saúde/],
  ])("retorno %s deixa pendência, com o que falta", async (_caso, recusa, falta) => {
    const cenario = mundo({ um: atual, dois: atual });
    await rodar(cenario, "um");
    await rodar(cenario, "dois");
    if (recusa) {
      cenario.hospedagem.voltar = async () => {
        throw new NadaPedido(recusa);
      };
    }

    await expect(
      comATrava((registro) =>
        voltar({
          ...comandoAvulso,
          conferidaAntes: undefined,
          hospedagem: cenario.hospedagem,
          registro,
          conferirSaude: async () => {
            if (!recusa) throw new Error("A conferência respondeu 503.");
          },
        }),
      ),
    ).rejects.toThrow(falta);

    expect(await pendencia()).not.toBeNull();
  });

  it("o retorno pedido à mão retira a aprovação da versão que saiu", async () => {
    const cenario = mundo({ um: atual, dois: atual });
    await rodar(cenario, "um");
    await rodar(cenario, "dois");
    const retiradas: string[] = [];
    const retirar = cenario.hospedagem.revogarConferencia;
    cenario.hospedagem.revogarConferencia = async (versao) => {
      retiradas.push(versao);
      await retirar(versao);
    };

    await comATrava((registro) =>
      voltar({
        ...comandoAvulso,
        conferidaAntes: undefined,
        hospedagem: cenario.hospedagem,
        registro,
        conferirSaude: async () => {},
      }),
    );

    expect(retiradas).toEqual(["dois"]);
    expect(await pendencia()).toBeNull();
  });

  it.each([
    ["a aprovação não grava", new Error("a hospedagem recusou")],
    ["não se sabe o que atende na hora de aprovar", new NoArDesconhecido("sem resposta")],
  ])("%s: falha, sem aprovação e com pendência", async (_caso, erro) => {
    const cenario = mundo({ um: atual });
    cenario.hospedagem.marcarConferida = async () => {
      throw erro;
    };

    await expect(rodar(cenario, "um")).rejects.toThrow(/passo aprovar.*indeterminada/s);

    expect(Boolean(await cenario.hospedagem.aprovacao("um"))).toBe(false);
    expect(await pendencia()).toContain('"alvo":"um"');
  });

  it("avisa pelo nome cada função pendente, na saída e no resumo do workflow", async () => {
    const funcao = "CREATE FUNCTION prova_de_publicacao() RETURNS int RETURN 1;\n";
    const cenario = mundo({ um: copiaCom({ [PROVA]: funcao }) });
    const pasta = mkdtempSync(join(tmpdir(), "resumo-"));
    const resumo = join(pasta, "resumo.md");
    vi.stubEnv("GITHUB_STEP_SUMMARY", resumo);
    const ditas: string[] = [];

    await rodar(cenario, "um", { dizer: (linha) => ditas.push(linha) });
    const noResumo = readFileSync(resumo, "utf8");
    rmSync(pasta, { recursive: true, force: true });
    vi.unstubAllEnvs();

    for (const saida of [ditas.join("\n"), noResumo]) {
      expect(saida).toContain(`${PROVA}:1 função prova_de_publicacao`);
      expect(saida).toContain("precisa de revisão de gente");
    }
  });

  it("segredo no repositório para a publicação, sem mostrar o valor", async () => {
    const valor = ["gh", "p_", randomBytes(18).toString("hex")].join("");
    const copia = copiaCom();
    writeFileSync(join(copia, "vazou.ts"), `// ${valor}\n`);
    const cenario = mundo({ um: copia });

    const erro = await rodar(cenario, "um").catch(String);

    expect(erro).toContain("vazou.ts:1");
    expect(erro).not.toContain(valor.slice(4, 14));
    expect(cenario.passos).toEqual(["verificar"]);
  });
});

// Um processo por chamada ao programa de mentira: com a máquina cheia, passa dos 20 s.
const COM_PROCESSOS = { timeout: 90_000 };

describe("publicar na Vercel de mentira, com a conferência de verdade", COM_PROCESSOS, () => {
  const [A, B] = ["aaa111aaa111", "bbb222bbb222"];
  const token = randomBytes(32).toString("base64url");
  const desvio = randomBytes(32).toString("base64url");
  let pasta: string;
  let copia: string;
  let vercel: Awaited<ReturnType<typeof vercelFalso>>;
  let origem: string;

  beforeEach(async () => {
    pasta = mkdtempSync(join(tmpdir(), "publicar-vercel-"));
    temporarias.push(pasta);
    copia = copiaCom();
    instalarNext(copia);
    origem = `http://127.0.0.1:${await portaLivre()}`;
    vercel = await vercelFalso({
      pasta,
      projetos: [{ id: "prj_ensaio", origem }],
      token,
      organizacao: "team_exemplo",
      desvio,
    });
    vi.stubEnv("PATH", `${vercel.bin}:${process.env.PATH}`);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await vercel.fechar();
  });

  const daVercel = () =>
    hospedagemVercel({
      origem,
      conta: {
        token,
        desvio,
        organizacao: "team_exemplo",
        projeto: "prj_ensaio",
        api: vercel.api,
      },
      esperaMs: 500,
    });

  function publicarNaVercel({ antesDePromover = () => {} } = {}) {
    const dela = daVercel();
    const hospedagem: Hospedagem = {
      ...dela,
      async publicar(pacote, variaveis) {
        const candidata = await dela.publicar(pacote, variaveis);
        return {
          ...candidata,
          promover: async () => {
            antesDePromover();
            await candidata.promover();
          },
        };
      },
    };
    const doAlvo = alvo();
    const cenario = mundo({ [A]: copia, [B]: copia });
    return (versao: string) =>
      rodar(cenario, versao, {
        alvo: doAlvo,
        hospedagem,
        conferirSaude: (v, candidata) =>
          conferirSaude(
            candidata?.endereco ?? origem,
            v,
            doAlvo.servico.SAUDE_SEGREDO as string,
            candidata?.cabecalhos,
          ),
      });
  }
  /** A cópia ganha uma migração depois de a primeira versão já estar no ar. */
  const instalarMigracao = (pasta: string) => {
    writeFileSync(join(pasta, "infra/banco/migracoes", PROVA), TABELA[PROVA] as string);
    spawnSync("git", ["-C", pasta, "add", "--all"]);
    spawnSync("git", [
      ...["-C", pasta, "-c", "user.name=E", "-c", "user.email=e@exemplo.invalid"],
      ...["commit", "--quiet", "-m", "m"],
    ]);
  };
  const noDominio = async () =>
    (await fetch(origem, { signal: AbortSignal.timeout(5_000) })).text();
  const pedidos = () => vercel.chamadas.map(({ argumentos }) => argumentos[0]);

  it("instala, confere, promove e confere de novo", async () => {
    const publicarVersao = publicarNaVercel();

    await publicarVersao(A);
    await publicarVersao(B);

    expect(await noDominio()).toBe(B);
    expect(pedidos()).not.toContain("rollback");
    // O projeto recebe o que o serviço usa, e nada de quem migra.
    expect(Object.keys(vercel.variaveis("prj_ensaio")).sort()).toEqual([
      ...["APP_ORIGEM", "BANCO_SERVICO_URL", "CONEXOES_CHAVES", "CRON_SECRET", "RECIBO_CHAVE"],
      ...["SAUDE_SEGREDO", "SESSAO_SEGREDO"],
    ]);
  });

  it("sem saber o que está no ar, para antes de migrar", async () => {
    const publicarVersao = publicarNaVercel();
    await publicarVersao(A);
    instalarMigracao(copia);
    vercel.responder("alias", { status: 200, corpo: "{}" });
    const instalados = vercel.implantacoes.length;

    await expect(publicarVersao(B)).rejects.toThrow(/Não dá para saber o que está no ar/);

    expect(await aplicacoes(PROVA)).toBe(0);
    expect(vercel.implantacoes).toHaveLength(instalados);
  });

  it.each<[Passo]>([["resposta da promoção perdida"], ["promoção tardia"]])(
    "com %s, vê que a nova está no ar, confere e aprova",
    async (passo) => {
      const publicarVersao = publicarNaVercel();
      await publicarVersao(A);
      vercel.falhar(passo);

      await publicarVersao(B);

      expect(await noDominio()).toBe(B);
      expect(Boolean(await daVercel().aprovacao(B))).toBe(true);
      expect(pedidos()).not.toContain("rollback");
    },
  );

  it("sem saber o que a promoção deixou: indeterminada, sem aprovação, e a próxima recusa", async () => {
    const publicarVersao = publicarNaVercel();
    await publicarVersao(A);
    const promover = publicarNaVercel({
      antesDePromover: () => {
        vercel.falhar("promote");
        vercel.responder("alias", { status: 500, corpo: "" });
      },
    });

    await expect(promover(B)).rejects.toThrow(/indeterminad/);

    vercel.normal();
    expect(Boolean(await daVercel().aprovacao(B))).toBe(false);
    await expect(publicarVersao(B)).rejects.toThrow(/indeterminada/);
  });

  it("volta que falha: indeterminada, e a próxima recusa", async () => {
    const publicarVersao = publicarNaVercel();
    await publicarVersao(A);
    vercel.falhar("saúde do domínio");
    vercel.falhar("rollback");

    await expect(publicarVersao(B)).rejects.toThrow(/saúde/);

    expect(await noDominio()).toBe(B);
    expect(Boolean(await daVercel().aprovacao(B))).toBe(false);
    await expect(publicarVersao(A)).rejects.toThrow(/indeterminada/);
  });

  it.each<[Passo, RegExp, boolean]>([
    ["env add", /passo publicar/, false],
    ["deploy", /passo publicar/, false],
    ["saúde da candidata", /passo conferir a candidata/, false],
    ["promote", /passo promover/, false],
    ["promoção sem efeito", /passo promover/, false],
    ["saúde do domínio", /passo saúde/, true],
    ["deploy vai ao ar", /passo publicar/, true],
  ])("com falha em %s, termina com a anterior no ar", async (passo, motivo, precisaVoltar) => {
    const publicarVersao = publicarNaVercel();
    await publicarVersao(A);
    vercel.falhar(passo);

    await expect(publicarVersao(B)).rejects.toThrow(motivo);

    expect(await noDominio()).toBe(A);
    expect(pedidos().includes("rollback")).toBe(precisaVoltar);
    // O estado ficou sabido: a próxima publicação segue.
    expect(Boolean(await daVercel().aprovacao(B))).toBe(false);
    await publicarVersao(B);
    expect(await noDominio()).toBe(B);
  });

  const comATrava = async <T>(trabalho: (registro: Migrador) => Promise<T>) => {
    const registro = await tomarPublicacao(alvo().migrador);
    try {
      return await trabalho(registro);
    } finally {
      await registro.soltar();
    }
  };
  const saude = (versao: string, implantacao?: string) =>
    conferirSaude(origem, versao, segredoDaSaude, {}, implantacao);
  let segredoDaSaude: string;
  /** O serviço de fora e o de dentro têm os mesmos segredos: são do mesmo projeto. */
  let servico: Record<string, string>;
  const publicarTodas = () => {
    const doAlvo = alvo();
    servico = doAlvo.servico;
    segredoDaSaude = doAlvo.servico.SAUDE_SEGREDO as string;
    const cenario = mundo({ [A]: copia, [B]: copia });
    return (versao: string) =>
      rodar(cenario, versao, {
        alvo: doAlvo,
        hospedagem: daVercel(),
        conferirSaude: (v, candidata, implantacao) =>
          conferirSaude(
            candidata?.endereco ?? origem,
            v,
            segredoDaSaude,
            candidata?.cabecalhos,
            implantacao,
          ),
      });
  };
  const avulso = () => ({
    hospedagem: daVercel(),
    variaveis: {},
    conferirSaude: saude,
    dizer: () => {},
    espera: { vezes: 2, intervaloMs: 10 },
    conferidaAntes: undefined,
  });
  type Extra = { conferidaAntes?: (v: string) => Promise<boolean>; liberarVersao?: string };
  const consertarNaVercel = (extra: Extra = {}) =>
    comATrava((registro) => consertar({ ...avulso(), registro, ...extra }));
  const voltarNaVercel = (extra: Extra = {}) =>
    comATrava((registro) => voltar({ ...avulso(), registro, ...extra }));
  const tiradas = () => comATrava((registro) => registro.tiradas());
  const anotada = () => comATrava((registro) => registro.pendencia());
  /** Instala e promove por fora do comando de publicar, como pelo painel. */
  const porFora = async (versao: string) => {
    const hospedagem = daVercel();
    const candidata = await hospedagem.publicar({ versao, pasta: copia }, servico);
    await candidata.promover();
    return hospedagem;
  };
  const aprovarPorFora = async () => {
    const atual = await daVercel().atual();
    await daVercel().marcarConferida(atual as Publicacao);
  };

  // As contraprovas da revisão, com o resultado seguro.
  it("retorno recusado: o conserto não aprova a que mandaram tirar, nem o anterior a aceita", async () => {
    const publicarVersao = publicarTodas();
    await publicarVersao(A);
    await publicarVersao(B);
    vercel.falhar("rollback");

    await expect(voltarNaVercel()).rejects.toThrow(/indeterminado/);
    await expect(consertarNaVercel()).rejects.toThrow(/mandada sair/);
    await expect(consertarNaVercel({ conferidaAntes: async () => false })).rejects.toThrow(
      /mandada sair/,
    );

    expect(await daVercel().aprovacao(B)).toBeNull();
    expect(await passouEm(daVercel(), B)).toBe(false);
    expect(await tiradas()).toContain(B);
    await expect(consertarNaVercel({ liberarVersao: A })).rejects.toThrow(/não está/);
  });

  it("retorno e revogação recusados: o anterior não entrega a que mandaram tirar", async () => {
    const publicarVersao = publicarTodas();
    await publicarVersao(A);
    await publicarVersao(B);
    vercel.falhar("rollback");
    vercel.falhar("alias remove");

    await expect(voltarNaVercel()).rejects.toThrow(/continua aprovada: não publique na produção/);

    expect(await daVercel().aprovacao(B)).not.toBeNull();
    expect(await passouEm(daVercel(), B)).toBe(false);
  });

  it("recusado sem virar pedido lá, quem segura a produção é a pendência anotada", async () => {
    const publicarVersao = publicarTodas();
    await publicarVersao(A);
    await publicarVersao(B);
    vercel.falhar("retorno sem registro");
    vercel.falhar("alias remove");

    await expect(voltarNaVercel()).rejects.toThrow(/continua aprovada/);

    // Com o banco errado, não haver pendência não prova nada.
    const outro = new URL(alvo().migrador);
    outro.pathname = "/outro";
    // A hospedagem não conta nada: é o passo do workflow que recusa.
    expect(await passouEm(daVercel(), B)).toBe(true);
    const doAlvo = alvo();
    const ambientes = mkdtempSync(join(tmpdir(), "ambientes-"));
    temporarias.push(ambientes);
    writeFileSync(join(ambientes, "ensaio.json"), JSON.stringify(doAlvo.ambiente));
    const argumentos = ["--alvo", "ensaio", "--confirmar", "ensaio", "--ambientes", ambientes];
    const conferir = (endereco: string) =>
      conferirPendencia(argumentos, { BANCO_MIGRADOR_URL: endereco });
    await expect(conferir(doAlvo.migrador)).rejects.toThrow(/indeterminada/);
    await expect(conferir(outro.href)).rejects.toThrow(/não é o banco/);
  });

  it("o conserto de um ambiente dependente recusa o que veio de fora, mesmo saudável", async () => {
    const publicarVersao = publicarTodas();
    await publicarVersao(A);
    await porFora(B);

    await expect(consertarNaVercel({ conferidaAntes: async () => false })).rejects.toThrow(
      /não passou no ambiente anterior/,
    );

    expect(await daVercel().aprovacao(B)).not.toBe((await daVercel().atual())?.implantacao);
  });

  it("o retorno de um ambiente dependente não aprova a anterior que nunca passou", async () => {
    publicarTodas();
    await porFora(B);
    await porFora(A);
    await aprovarPorFora();

    await expect(voltarNaVercel({ conferidaAntes: async () => false })).rejects.toThrow(
      /não passou no ambiente anterior/,
    );

    expect(await noDominio()).toBe(B);
    expect(await daVercel().aprovacao(B)).toBeNull();
  });

  it("o mesmo código em implantação nova não herda a aprovação", async () => {
    await publicarTodas()(A);

    await porFora(A);

    expect(await passouEm(daVercel(), A)).toBe(false);
  });

  it("item inválido na anotação é ilegível, e o conserto resolve", async () => {
    const publicarVersao = publicarTodas();
    await publicarVersao(A);
    const ruim = { operacao: "voltar", alvo: A, anterior: null, reprovadas: [], pedidos: [null] };
    await comATrava((registro) => registro.marcarPendencia(JSON.stringify(ruim)));

    await expect(publicarVersao(B)).rejects.toThrow(/não dá para ler/);
    expect(await consertarNaVercel()).toBe(A);

    expect(await anotada()).toBeNull();
  });

  it("código, mensagem e nome de campo da API não ecoam o que se mandou", async () => {
    await publicarTodas()(A);
    const marcador = randomBytes(16).toString("hex");
    for (const [corpo, esperado] of [
      [{ error: { code: marcador } }, /código fora/],
      [{ error: { code: "rate_limited", message: marcador } }, /rate_limited/],
      [{ error: { [marcador]: "oculto" } }, /respondeu 429/],
    ] as const) {
      vercel.responder("alias", { status: 429, corpo: JSON.stringify(corpo) });
      const saida = await daVercel()
        .atual()
        .catch((erro) => (erro as Error).message);
      expect(saida).toMatch(esperado);
      expect(saida).not.toContain(marcador);
    }
    vercel.responder("alias", { status: 429, corpo: JSON.stringify({ error: marcador }) });
    await expect(publicarTodas()(B)).rejects.toThrow(/Nada foi migrado/);
    expect(await anotada()).not.toContain(marcador);
  });

  it("a confirmação pelo nome libera uma nova publicação da mesma versão", async () => {
    const publicarVersao = publicarTodas();
    await publicarVersao(A);
    await publicarVersao(B);
    await voltarNaVercel();
    expect(await noDominio()).toBe(A);
    expect(await daVercel().aprovacao(B)).toBeNull();

    await expect(publicarVersao(B)).rejects.toThrow(/tirada do ar/);
    await consertarNaVercel({ liberarVersao: B });
    await publicarVersao(B);

    expect(await passouEm(daVercel(), B)).toBe(true);
    await daVercel().revogarConferencia(B);
    expect(await passouEm(daVercel(), B)).toBe(false);
  });

  it("retorno que dá certo com a revogação recusada não deixa a saída valer adiante", async () => {
    const publicarVersao = publicarTodas();
    await publicarVersao(A);
    await publicarVersao(B);
    vercel.falhar("alias remove");

    await expect(voltarNaVercel()).rejects.toThrow(/indeterminado/);

    expect(await noDominio()).toBe(A);
    expect(await anotada()).not.toBeNull();
    expect(await passouEm(daVercel(), B)).toBe(false);
  });

  it("promoção confirmada depois da espera deixa a pendência de pé", async () => {
    await publicarTodas()(A);
    const dela = daVercel();
    const tardia: Hospedagem = {
      ...dela,
      async publicar(...argumentos) {
        const candidata = await dela.publicar(...argumentos);
        return {
          ...candidata,
          async promover() {
            vercel.falhar("promoção tardia");
            await candidata.promover();
          },
        };
      },
    };
    const cenario = mundo({ [B]: copia });

    await expect(
      rodar(cenario, B, { hospedagem: tardia, espera: { vezes: 2, intervaloMs: 0 } }),
    ).rejects.toThrow(/passo promover/);

    await vi.waitFor(async () => expect(await noDominio()).toBe(B));
    expect(await daVercel().aprovacao(B)).toBeNull();
    expect(await anotada()).not.toBeNull();
  });

  it("primeira publicação doente com a resposta perdida sai do endereço", async () => {
    const publicarVersao = publicarNaVercel({
      antesDePromover: () => {
        vercel.falhar("resposta da promoção perdida");
        vercel.falhar("saúde do domínio");
      },
    });

    await expect(publicarVersao(B)).rejects.toThrow(/passo saúde/);

    expect(await daVercel().atual()).toBeNull();
    expect(await daVercel().responde()).toBe(false);
    expect(await daVercel().aprovacao(B)).toBeNull();
    expect(await anotada()).toBeNull();
  });

  it("respostas ambíguas não migram, e a dúvida dura enquanto a API não sabe", async () => {
    await publicarTodas()(A);
    instalarMigracao(copia);
    const hospedagem = hospedagemVercel({
      origem,
      conta: { token, desvio, organizacao: "team_exemplo", projeto: "prj_ensaio", api: vercel.api },
      esperaMs: 250,
      prazoMs: 250,
    });
    const cenario = mundo({ [B]: copia });
    const opcoes = { hospedagem, espera: { vezes: 2, intervaloMs: 0 } };
    const recusado = (code: string) => JSON.stringify({ error: { code } });
    for (const resposta of [
      { status: 401, corpo: recusado("unauthorized") },
      { status: 403, corpo: recusado("forbidden") },
      { status: 429, corpo: recusado("rate_limited") },
      { status: 500, corpo: "" },
      { status: 200, corpo: "" },
      { status: 200, corpo: "[]" },
      { status: 200, corpo: "{}" },
      { status: 200, corpo: '{"deploymentId":1}' },
      { status: 404, corpo: recusado("forbidden") },
      "mudo" as const,
    ]) {
      vercel.responder("alias", resposta);
      await expect(rodar(cenario, B, opcoes)).rejects.toThrow(/Nada foi migrado nem publicado/);
      await expect(rodar(cenario, B, opcoes)).rejects.toThrow(/indeterminada/);
      await expect(consertarNaVercel()).rejects.toThrow(/segue indeterminada/);
      vercel.normal();
      await consertarNaVercel();
      expect(await anotada()).toBeNull();
    }
    expect(await aplicacoes(PROVA)).toBe(0);
    expect(vercel.implantacoes).toHaveLength(1);
  });

  it("os papéis do produto não leem nem mudam o que se anota sobre o ambiente", async () => {
    await publicarTodas()(A);
    await noBanco(async (conexao) => {
      for (const papel of ["app_service", "app_person", "app_worker"]) {
        await conexao.query(`SET ROLE ${papel}`);
        for (const tabela of ["pendencia", "tiradas", "provadas", "retornos"]) {
          for (const comando of ["SELECT 1 FROM", "DELETE FROM"]) {
            const pedido = conexao.query(`${comando} publicacao.${tabela}`);
            await expect(pedido).rejects.toMatchObject({ code: "42501" });
          }
        }
      }
    });
  });

  it("republicar a mesma versão e falhar na saúde volta à implantação de antes", async () => {
    const publicarVersao = publicarTodas();
    await publicarVersao(A);
    const antes = await daVercel().atual();
    vercel.falhar("saúde do domínio");

    await expect(publicarVersao(A)).rejects.toThrow(/passo saúde/);

    expect(await daVercel().atual()).toEqual(antes);
    expect(await passouEm(daVercel(), A)).toBe(true);
    expect(await anotada()).toBeNull();
  });
});

describe.each(["local", "vercel"] as const)(
  "saúde que falha depois da promoção, na hospedagem %s",
  COM_PROCESSOS,
  (tipo) => {
    const [A, B] = ["aaa111aaa111", "bbb222bbb222"];
    let origem: string;
    let hospedagem: Hospedagem;
    let encerrar: () => unknown;
    let publicarVersao: (versao: string, outra?: Hospedagem) => Promise<unknown>;
    /** Quais conferências ligadas a uma implantação respondem 503, contando de 1. */
    let reprovar: (vez: number) => boolean;

    beforeEach(async () => {
      const pasta = mkdtempSync(join(tmpdir(), "depois-da-promocao-"));
      temporarias.push(pasta);
      const copia = copiaCom();
      instalarNext(copia);
      origem = `http://127.0.0.1:${await portaLivre()}`;
      if (tipo === "local") {
        const local = hospedagemLocal({ pasta: join(pasta, "estado"), origem });
        [hospedagem, encerrar] = [local, () => local.desligar()];
      } else {
        const token = randomBytes(32).toString("base64url");
        const desvio = randomBytes(32).toString("base64url");
        const vercel = await vercelFalso({
          pasta,
          projetos: [{ id: "prj_ensaio", origem }],
          token,
          organizacao: "team_exemplo",
          desvio,
        });
        vi.stubEnv("PATH", `${vercel.bin}:${process.env.PATH}`);
        const conta = { token, organizacao: "team_exemplo", projeto: "prj_ensaio" };
        hospedagem = hospedagemVercel({
          origem,
          conta: { ...conta, desvio, api: vercel.api },
          esperaMs: 500,
        });
        encerrar = () => vercel.fechar();
      }
      const doAlvo = alvo();
      const cenario = mundo({ [A]: copia, [B]: copia });
      let vezes = 0;
      reprovar = () => false;
      publicarVersao = (versao, outra = hospedagem) =>
        rodar(cenario, versao, {
          alvo: doAlvo,
          hospedagem: outra,
          conferirSaude: async (v, candidata, implantacao) => {
            if (implantacao && reprovar(++vezes)) throw new Error("A conferência respondeu 503.");
            const segredo = doAlvo.servico.SAUDE_SEGREDO as string;
            const onde = candidata?.endereco ?? origem;
            await conferirSaude(onde, v, segredo, candidata?.cabecalhos, implantacao);
          },
        });
    });
    afterEach(async () => {
      vi.unstubAllEnvs();
      await encerrar();
    });

    const anotada = async () => {
      const registro = await tomarPublicacao(alvo().migrador);
      try {
        return await registro.pendencia();
      } finally {
        await registro.soltar();
      }
    };

    it.each([
      ["outra versão", "na aprovação", B, 1],
      ["a mesma versão", "na aprovação", A, 1],
      ["outra versão", "na leitura que fecha", B, 2],
      ["a mesma versão", "na leitura que fecha", A, 2],
    ])(
      "publicando %s, com 503 %s, volta à implantação de antes",
      async (_q, _onde, versao, qual) => {
        await publicarVersao(A);
        const antes = await hospedagem.atual();
        let base: number | null = null;
        reprovar = (vez) => {
          base ??= vez - 1;
          return vez - base === qual;
        };

        await expect(publicarVersao(versao)).rejects.toThrow(/saúde|503/);

        expect(await hospedagem.atual()).toEqual(antes);
        expect(await passouEm(hospedagem, A)).toBe(true);
        expect(await anotada()).toBeNull();
      },
    );

    it("na primeira publicação, com 503 na aprovação, sai do endereço", async () => {
      reprovar = () => true;

      await expect(publicarVersao(A)).rejects.toThrow(/saúde|503/);

      expect(await hospedagem.atual()).toBeNull();
    });

    it("falhando também a conferência do retorno, fica a pendência que manda consertar", async () => {
      await publicarVersao(A);
      reprovar = () => true;

      await expect(publicarVersao(B)).rejects.toThrow(/indeterminada.*consertar/s);

      expect((await hospedagem.atual())?.versao).toBe(A);
      expect(await anotada()).not.toBeNull();
    });

    it("não gravando a aprovação, com a saúde certa, a nova fica e ela fica pendente", async () => {
      await publicarVersao(A);
      const semGravar: Hospedagem = {
        ...hospedagem,
        marcarConferida: async () => {
          throw new Error("A aprovação não foi gravada.");
        },
      };

      await expect(publicarVersao(B, semGravar)).rejects.toThrow(/passo aprovar/);

      expect((await hospedagem.atual())?.versao).toBe(B);
      expect(await anotada()).not.toBeNull();
    });
  },
);
