/** As nossas regras para o GitHub Actions, lidas do YAML. O GitHub não é consultado. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  CONFIGURACAO_DO_SERVICO,
  SEGREDO_DAS_CONEXOES,
  SEGREDO_DO_EMAIL,
  SEGREDOS_SORTEADOS,
} from "../alvo.ts";
import { configuracaoDoEnsaio } from "../lib/versoes-do-ensaio.ts";

interface Passo {
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Trabalho {
  uses?: string;
  if?: string;
  env?: Record<string, string>;
  secrets?: unknown;
  permissions?: unknown;
  steps?: Passo[];
}
interface Fluxo {
  on: Record<string, unknown>;
  env?: Record<string, string>;
  permissions?: unknown;
  jobs: Record<string, Trabalho>;
}

const SO_LER = JSON.stringify({ contents: "read" });
const FIXADA = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const comSegredo = (valor: unknown) => /secrets\s*[.[]/.test(JSON.stringify(valor ?? null));

/** O que um arquivo de workflow faz de errado. Vazio é o que se quer. */
function faltas(texto: string): string[] {
  const fluxo: Fluxo = parse(texto);
  const achadas: string[] = [];
  const falta = (frase: string) => achadas.push(frase);
  // Quem manda um pedido de mudança escolhe o código que roda nesses gatilhos.
  const deFora = "pull_request" in fluxo.on;
  for (const gatilho of ["pull_request_target", "workflow_run", "issue_comment"]) {
    if (gatilho in fluxo.on) falta(`gatilho ${gatilho}`);
  }
  if (JSON.stringify(fluxo.permissions) !== SO_LER) falta("permissão além de ler o conteúdo");
  if (comSegredo(fluxo.env)) falta("segredo no ambiente do arquivo inteiro");
  if (deFora && comSegredo(fluxo)) falta("segredo em arquivo que roda pedido de mudança");

  for (const [nome, trabalho] of Object.entries(fluxo.jobs)) {
    if (trabalho.permissions !== undefined) falta(`${nome}: permissão própria`);
    if (trabalho.secrets !== undefined) falta(`${nome}: repassa segredos`);
    if (comSegredo(trabalho.env)) falta(`${nome}: segredo no ambiente do trabalho inteiro`);
    if (comSegredo(trabalho.steps) && !trabalho.if?.includes("refs/heads/main")) {
      falta(`${nome}: usa segredo fora da branch principal`);
    }
    if (trabalho.uses && !trabalho.uses.startsWith("./")) falta(`${nome}: fluxo de fora`);
    for (const passo of trabalho.steps ?? []) {
      if (passo.uses && !FIXADA.test(passo.uses)) falta(`${nome}: ação sem hash, ${passo.uses}`);
      if (passo.uses?.startsWith("actions/checkout@")) {
        if (passo.with?.["persist-credentials"] !== false) falta(`${nome}: guarda a credencial`);
      }
      // Dentro do script, o que vem de fora vira código.
      if (passo.run?.includes("${{")) falta(`${nome}: expressão dentro do script`);
    }
  }
  return achadas;
}

const PASTA = new URL("../../../.github/workflows/", import.meta.url);
const ler = (arquivo: string) => readFileSync(new URL(arquivo, PASTA), "utf8");

describe("workflows", () => {
  it.each(readdirSync(PASTA))("%s cumpre as regras", (arquivo) => {
    expect(faltas(ler(arquivo))).toEqual([]);
  });

  it("as regras acusam o que devem", () => {
    const ruim = `
on: { pull_request_target: {}, pull_request: {} }
permissions: write-all
jobs:
  x:
    env: { T: "\${{ secrets.T }}" }
    steps:
      - uses: actions/checkout@v4
      - run: echo "\${{ github.event.pull_request.title }}"
        env: { U: "\${{ secrets.U }}" }
`;

    expect(faltas(ruim)).toEqual([
      "gatilho pull_request_target",
      "permissão além de ler o conteúdo",
      "segredo em arquivo que roda pedido de mudança",
      "x: segredo no ambiente do trabalho inteiro",
      "x: usa segredo fora da branch principal",
      "x: ação sem hash, actions/checkout@v4",
      "x: guarda a credencial",
      "x: expressão dentro do script",
    ]);
  });

  const publicacao = () =>
    parse(ler("publicar.yml")) as Fluxo & {
      jobs: Record<string, Trabalho & { needs?: string | string[] }>;
    };

  /** O que a produção exige, tudo ao mesmo tempo. Desligada a publicação, nenhum roda. */
  const TRAVAS = [
    "github.event_name == 'workflow_dispatch'",
    "github.ref == 'refs/heads/main'",
    "inputs.confirmar == 'producao'",
    "vars.PUBLICACAO_LIGADA == 'sim'",
  ];
  /** Só conta condição ligada por `&&`: com um `||`, nenhuma trava segura sozinha. */
  const travasQueFaltam = (condicao: string) => {
    const termos = condicao.includes("||") ? [] : condicao.split("&&").map((t) => t.trim());
    return TRAVAS.filter((trava) => !termos.includes(trava));
  };

  it("produção exige, juntos, evento manual, a branch principal e o nome escrito", () => {
    expect(travasQueFaltam(publicacao().jobs.producao?.if ?? "")).toEqual([]);
  });

  it.each(TRAVAS)("tirar %s da produção é percebido", (trava) => {
    const condicao = publicacao().jobs.producao?.if ?? "";

    expect(travasQueFaltam(condicao.replace(trava, "true"))).toEqual([trava]);
    expect(travasQueFaltam(condicao.replace("&&", "||"))).toEqual(TRAVAS);
  });

  it("a verificação comum não liga a folga de prazo, que é só do publicador", () => {
    expect(ler("verificar.yml")).not.toContain("VERIFICAR_COM_FOLGA");
  });

  it("publicar só acontece depois de verificar", () => {
    const { jobs, on } = publicacao();

    expect(jobs.verificar?.uses).toBe("./.github/workflows/verificar.yml");
    expect(jobs.ensaio?.needs).toBe("verificar");
    expect(jobs.producao?.needs).toEqual(["verificar", "ensaio-sem-pendencia"]);
    expect(jobs.ensaio?.if).toContain("vars.PUBLICACAO_LIGADA == 'sim'");
    expect(Object.keys(on)).toEqual(["push", "workflow_dispatch"]);
    // O ensaio não vê segredo da produção, nem a produção o do ensaio.
    expect(JSON.stringify(jobs.ensaio)).not.toContain("secrets.PRODUCAO_");
    expect(JSON.stringify(jobs.producao)).not.toContain("secrets.ENSAIO_");
  });

  it("ensaio e produção nunca rodam juntos, e nada em curso é cancelado", () => {
    const fluxo = publicacao() as Fluxo & { concurrency?: unknown };

    expect(fluxo.concurrency).toEqual({ group: "publicar", "cancel-in-progress": false });
    // Grupo próprio em um trabalho o deixaria rodar ao lado do outro.
    expect(Object.values(fluxo.jobs).filter((t) => "concurrency" in t)).toEqual([]);
  });

  it("a produção exige o ensaio sem pendência, lido só com o segredo de lá", () => {
    const { jobs } = publicacao();
    const conferencia = jobs["ensaio-sem-pendencia"];
    const passos = conferencia?.steps ?? [];
    const confere = passos.find(({ run }) => run?.includes("conferir-pendencia.ts"));

    expect(conferencia?.if).toBe(jobs.producao?.if);
    expect(confere?.run).toContain("--alvo ensaio --confirmar ensaio");
    expect(confere?.env).toEqual({
      BANCO_MIGRADOR_URL: `\${{ secrets.ENSAIO_BANCO_MIGRADOR_URL }}`,
    });
    expect(JSON.stringify(conferencia)).not.toContain("secrets.PRODUCAO_");
  });

  it.each([
    ["ensaio", "ENSAIO"],
    ["producao", "PRODUCAO"],
  ])("%s dá ao comando tudo o que ele exige, do próprio ambiente", (trabalho, prefixo) => {
    const passos = publicacao().jobs[trabalho]?.steps ?? [];
    const publica = passos.findIndex(({ run }) => run?.includes("publicar.ts"));
    const variaveis = passos[publica]?.env ?? {};
    const exigidas = [
      ...["BANCO_MIGRADOR_URL", "BANCO_SERVICO_URL", ...SEGREDOS_SORTEADOS, SEGREDO_DO_EMAIL],
      ...[SEGREDO_DAS_CONEXOES, ...CONFIGURACAO_DO_SERVICO],
      ...["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID"],
      "VERCEL_AUTOMATION_BYPASS_SECRET",
    ];

    expect(Object.keys(variaveis).sort()).toEqual(exigidas.sort());
    for (const [nome, valor] of Object.entries(variaveis)) {
      expect(valor).toBe(`\${{ secrets.${prefixo}_${nome} }}`);
    }
    // O programa da hospedagem é instalado antes, em versão fixa e sem segredo à mão.
    const instala = passos.findIndex(({ run }) =>
      /^npm install --global vercel@\d+\.\d+\.\d+$/.test(run ?? ""),
    );
    expect(instala).toBeGreaterThanOrEqual(0);
    expect(instala).toBeLessThan(publica);
    expect(passos[instala]?.env).toBeUndefined();
  });

  it("a verificação olha o histórico inteiro, as migrações e o que vai ao navegador", () => {
    const passos = (parse(ler("verificar.yml")) as Fluxo).jobs.verificar?.steps ?? [];
    const roteiro = passos.map(({ run }) => run ?? "").join("\n");

    expect(passos[0]?.with?.["fetch-depth"]).toBe(0);
    expect(roteiro).toMatch(
      /migracoes\.ts[\s\S]*pnpm verificar[\s\S]*@app\/web build[\s\S]*segredos\.ts/,
    );
  });
});

it("o ensaio tem um valor, mesmo vazio, para cada segredo que o fluxo pede", () => {
  const fluxo = parse(ler("publicar.yml")) as {
    jobs: Record<string, { steps?: { env?: Record<string, string> }[] }>;
  };
  const pedidos = Object.values(fluxo.jobs).flatMap(({ steps = [] }) =>
    steps.flatMap(({ env = {} }) => Object.keys(env)),
  );
  const tem = new Set([
    ...["BANCO_MIGRADOR_URL", "BANCO_SERVICO_URL"],
    ...[...SEGREDOS_SORTEADOS, SEGREDO_DO_EMAIL, SEGREDO_DAS_CONEXOES],
    ...["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID", "VERCEL_AUTOMATION_BYPASS_SECRET"],
    ...Object.keys(configuracaoDoEnsaio("ensaio")),
  ]);
  expect(pedidos.filter((nome) => !tem.has(nome))).toEqual([]);
  // Como na publicação de verdade: o agendador do ensaio fica desligado.
  expect(configuracaoDoEnsaio("ensaio").AGENDADOR).toBe("desligado");
  expect(configuracaoDoEnsaio("producao").AGENDADOR).toBe("");
});
