/**
 * O adaptador da Vercel contra a Vercel de mentira: o que manda ao programa e à API, o que faz
 * com cada erro, e o que continua no ar quando um passo falha.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Candidata, NoArDesconhecido, type Publicacao } from "../lib/hospedagem.ts";
import { hospedagemVercel } from "../lib/hospedagem-vercel.ts";
import { portaLivre } from "../lib/processos.ts";
import { conferirSaude } from "../lib/saude.ts";
import { copiaCompilada } from "./next-de-mentira.ts";
import { type Passo, type Resposta, vercelFalso } from "./vercel-falso.ts";

const sorteio = () => randomBytes(32).toString("base64url");
const token = sorteio();
const desvio = sorteio();
const variaveis = { SAUDE_SEGREDO: sorteio(), SESSAO_SEGREDO: sorteio() };
const conta = { token, organizacao: "team_exemplo", projeto: "prj_ensaio", desvio };

// Cada caso sobe o programa de mentira várias vezes, um processo por chamada.
vi.setConfig({ testTimeout: 60_000 });

/** Curto só onde se testa o tempo esgotado: com a máquina cheia, resposta certa demora. */
let prazoMs: number;
let pasta: string;
let origem: string;
let copia: string;
let vercel: Awaited<ReturnType<typeof vercelFalso>>;

beforeEach(async () => {
  prazoMs = 30_000;
  pasta = mkdtempSync(join(tmpdir(), "vercel-"));
  origem = `http://127.0.0.1:${await portaLivre()}`;
  copia = copiaCompilada(pasta);
  vercel = await vercelFalso({
    pasta: join(pasta, "vercel"),
    projetos: [{ id: conta.projeto, origem }],
    token,
    organizacao: conta.organizacao,
    desvio,
  });
  vi.stubEnv("PATH", `${vercel.bin}:${process.env.PATH}`);
  vi.stubEnv("BANCO_MIGRADOR_URL", "postgresql://app_migrator:x@127.0.0.1:1/app");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await vercel.fechar();
  rmSync(pasta, { recursive: true, force: true });
});

const adaptador = (outra: Partial<typeof conta> = {}) =>
  hospedagemVercel({
    origem,
    conta: { ...conta, ...outra, api: vercel.api },
    esperaMs: 500,
    prazoMs,
  });
const publicar = (versao: string) => adaptador().publicar({ versao, pasta: copia }, variaveis);
async function noAr(versao: string) {
  const candidata = await publicar(versao);
  await candidata.promover();
}
const noDominio = async () => {
  const resposta = await fetch(origem, { signal: AbortSignal.timeout(5_000) });
  return resposta.ok ? resposta.text() : resposta.status;
};
const conferirCandidata = (candidata: Candidata, versao: string) =>
  conferirSaude(candidata.endereco, versao, variaveis.SAUDE_SEGREDO, candidata.cabecalhos);

describe("publicar, conferir e promover", () => {
  it("instala sem pôr no ar, em um endereço que só abre com o segredo de desvio", async () => {
    await noAr("aaa111aaa111");

    const candidata = await publicar("bbb222bbb222");

    expect(await noDominio()).toBe("aaa111aaa111");
    expect((await fetch(`${candidata.endereco}/api/saude`)).status).toBe(401);
    await conferirCandidata(candidata, "bbb222bbb222");
    await candidata.promover();
    expect(await noDominio()).toBe("bbb222bbb222");
    expect((await adaptador().atual())?.versao).toBe("bbb222bbb222");
  });

  it("antes da primeira publicação não há nada no ar", async () => {
    expect(await adaptador().atual()).toBeNull();
    await expect(adaptador().voltar({})).rejects.toThrow(/Não há versão anterior/);
  });

  it("passa os segredos pela entrada, e o token só pelo ambiente", async () => {
    await noAr("aaa111aaa111");

    const escrito = vercel.chamadas.flatMap(({ argumentos }) => argumentos).join(" ");
    for (const segredo of [token, desvio, ...Object.values(variaveis)]) {
      expect(escrito).not.toContain(segredo);
    }
    const [primeira] = vercel.chamadas;
    expect(primeira?.argumentos).toEqual([
      ...["env", "add", "SAUDE_SEGREDO", "--environment", "production"],
      ...["--sensitive", "--force", "--yes"],
    ]);
    expect(primeira?.entrada).toBe(variaveis.SAUDE_SEGREDO);
    expect(vercel.variaveis(conta.projeto)).toEqual(variaveis);
    const deploy = vercel.chamadas.find(({ argumentos }) => argumentos[0] === "deploy");
    // A identidade é sorteada aqui, e vai para a publicação e para o serviço que responde.
    const propria = vercel.implantacoes.at(-1)?.meta.implantacao;
    expect(propria).toMatch(/^[0-9a-f-]{36}$/);
    expect(deploy?.argumentos).toEqual([
      ...["deploy", "--prod", "--skip-domain", "--yes"],
      ...["--meta", "versao=aaa111aaa111", "--meta", `implantacao=${propria}`],
      ...["--env", "APP_VERSAO=aaa111aaa111", "--env", `APP_IMPLANTACAO=${propria}`],
    ]);
    // O programa não recebe credencial de banco, mesmo que o comando a tenha.
    for (const { variaveis: nomes } of vercel.chamadas) {
      expect(nomes).not.toContain("BANCO_MIGRADOR_URL");
      expect(nomes).toContain("VERCEL_TOKEN");
    }
  });
});

describe("o que está no ar tem três respostas, e não sei não é nada no ar", () => {
  const json = (status: number, corpo: unknown): Resposta => ({
    status,
    corpo: JSON.stringify(corpo),
  });
  const NAO_SEI: [string, Resposta][] = [
    ["corpo vazio", { status: 200, corpo: "" }],
    ["página no lugar de JSON", { status: 200, corpo: "<html></html>" }],
    ["campo ausente", json(200, { alias: "x" })],
    ["campo nulo", json(200, { deploymentId: null })],
    ["tipo errado", json(200, { deploymentId: 7 })],
    ["erro do lado de lá", json(500, { error: { code: "internal", message: "x" } })],
    ["indisponível, sem corpo", { status: 503, corpo: "" }],
    ["404 que não é o documentado", { status: 404, corpo: "Not Found" }],
    ["404 com outro código", json(404, { error: { code: "forbidden", message: "x" } })],
    ["tempo esgotado", "mudo"],
  ];

  it.each(NAO_SEI)("alias com %s: não sei", async (_caso, resposta) => {
    await noAr("aaa111aaa111");
    vercel.responder("alias", resposta);
    if (resposta === "mudo") prazoMs = 500;

    await expect(adaptador().atual()).rejects.toThrow(NoArDesconhecido);
    // E não se instala por cima do que não se sabe.
    const instalados = vercel.implantacoes.length;
    await expect(publicar("bbb222bbb222")).rejects.toThrow(NoArDesconhecido);
    expect(vercel.implantacoes).toHaveLength(instalados);
  });

  it.each<[string, Resposta]>([
    ["corpo vazio", { status: 200, corpo: "" }],
    ["sem identificador", json(200, { meta: { versao: "aaa111aaa111" } })],
    ["sem metadados", json(200, { id: "dpl_1" })],
    ["versão de tipo errado", json(200, { id: "dpl_1", meta: { versao: 1 } })],
    ["versão que não é um commit", json(200, { id: "dpl_1", meta: { versao: "a principal" } })],
    ["o 404 documentado", json(404, { error: { code: "not_found", message: "x" } })],
    ["tempo esgotado", "mudo"],
  ])("a publicação apontada com %s: não sei", async (_caso, resposta) => {
    await noAr("aaa111aaa111");
    vercel.responder("deployment", resposta);
    if (resposta === "mudo") prazoMs = 500;

    await expect(adaptador().atual()).rejects.toThrow(NoArDesconhecido);
  });

  it("nada no ar é só o 404 com o código documentado", async () => {
    vercel.responder("alias", json(404, { error: { code: "not_found", message: "x" } }));

    expect(await adaptador().atual()).toBeNull();
  });
});

describe("o que a Vercel diz não sai nem vai para o erro", () => {
  const eco = "valor-sintetico-que-a-resposta-repetiu";
  const erroCom = async (rota: "alias" | "project", code: string) => {
    await noAr("aaa111aaa111");
    vercel.responder(rota, {
      status: 500,
      corpo: JSON.stringify({ error: { code, message: eco } }),
    });
    const chamada = rota === "alias" ? adaptador().atual() : adaptador().ultimaTroca();
    return ((await chamada.catch((falha) => falha)) as Error).message;
  };

  it.each<["alias" | "project"]>([["alias"], ["project"]])(
    "erro em %s sai com o número e um código conhecido",
    async (rota) => {
      expect(await erroCom(rota, "internal_server_error")).toBe(
        "Não dá para saber o que está no ar: a Vercel respondeu 500 internal_server_error.",
      );
    },
  );

  it("um código fora da lista não sai, ainda que pareça código", async () => {
    expect(await erroCom("alias", "valor_sintetico_que_voltou")).toBe(
      "Não dá para saber o que está no ar: a Vercel respondeu 500 (código fora da lista conhecida).",
    );
  });
});

describe("o que o programa vercel diz também não sai", () => {
  it("o erro traz o comando e o número, sem a saída dele", async () => {
    const eco = "valor-sintetico-que-o-programa-repetiu";
    vercel.falhar("alias remove", `Error: ${eco}`);
    await noAr("aaa111aaa111");

    const erro = (await adaptador()
      .retirar()
      .catch((falha) => falha)) as Error;

    expect(erro.message).toBe(
      "O programa vercel falhou em alias remove (saída 1). O motivo está no painel da Vercel.",
    );
  });
});

describe("a última troca, pelo projeto", () => {
  const diz = (lastAliasRequest: unknown) =>
    vercel.responder("project", {
      status: 200,
      corpo: JSON.stringify({ id: conta.projeto, lastAliasRequest }),
    });

  const PEDIDO = {
    jobStatus: "succeeded",
    type: "rollback",
    fromDeploymentId: null,
    toDeploymentId: "dpl_fora",
    requestedAt: 7,
  };

  it("não há nenhuma antes da primeira promoção, e há a terminada depois", async () => {
    expect(await adaptador().ultimaTroca()).toBeNull();

    await noAr("aaa111aaa111");

    expect(await adaptador().ultimaTroca()).toMatchObject({
      emAndamento: false,
      tipo: "promover",
      destino: "aaa111aaa111",
    });
  });

  it.each(["constructor", "toString", "redeploy"])(
    "o tipo %s não é promoção nem retorno: indeterminado",
    async (type) => {
      diz({ ...PEDIDO, type });

      await expect(adaptador().ultimaTroca()).rejects.toThrow(/não se lê/);
    },
  );

  it("cada pedido tem a sua marca, e a mesma leitura dá a mesma", async () => {
    await noAr("aaa111aaa111");
    const primeira = await adaptador().ultimaTroca();
    expect((await adaptador().ultimaTroca())?.marca).toBe(primeira?.marca);

    await noAr("bbb222bbb222");

    expect((await adaptador().ultimaTroca())?.marca).not.toBe(primeira?.marca);
  });

  it.each([
    ["pending", true],
    ["in-progress", true],
    ["succeeded", false],
    ["failed", false],
    ["skipped", false],
  ])("%s", async (jobStatus, emAndamento) => {
    diz({ ...PEDIDO, jobStatus });

    expect(await adaptador().ultimaTroca()).toMatchObject({
      emAndamento,
      falhou: jobStatus === "failed" || jobStatus === "skipped",
      tipo: "voltar",
      destino: null,
      origem: null,
    });
  });

  it("guarda só o resumo dos campos, e diz de que versão o retorno saiu", async () => {
    await noAr("aaa111aaa111");
    const { id } = vercel.implantacoes.at(-1) as { id: string };
    diz({ ...PEDIDO, fromDeploymentId: id });

    const troca = await adaptador().ultimaTroca();

    expect(troca?.marca).toMatch(/^[0-9a-f]{64}$/);
    expect(troca?.origem).toBe("aaa111aaa111");
  });

  it.each([
    ["estado que não se conhece", { jobStatus: "outra coisa" }],
    ["tipo que não se conhece", { type: "outra coisa" }],
    ["destino que não é identificador", { toDeploymentId: "valor com espaço" }],
    ["destino que falta", { toDeploymentId: null }],
    ["origem que não é identificador", { fromDeploymentId: 7 }],
    ["hora que não é número", { requestedAt: "ontem" }],
  ])("%s é não saber", async (_caso, pedido) => {
    diz({ ...PEDIDO, ...pedido });

    await expect(adaptador().ultimaTroca()).rejects.toThrow(NoArDesconhecido);
  });
});

describe("tirar do domínio", () => {
  it("deixa o endereço sem resposta, e a próxima promoção volta a usá-lo", async () => {
    await noAr("aaa111aaa111");
    expect(await adaptador().responde()).toBe(true);

    await adaptador().retirar();

    expect(await adaptador().atual()).toBeNull();
    expect(await adaptador().responde()).toBe(false);
    await noAr("bbb222bbb222");
    expect(await adaptador().responde()).toBe(true);
  });

  it("recusado pela Vercel, sai como erro", async () => {
    await noAr("aaa111aaa111");
    vercel.falhar("alias remove");

    await expect(adaptador().retirar()).rejects.toThrow(/falhou em alias remove/);

    expect(await noDominio()).toBe("aaa111aaa111");
  });
});

describe("os nomes das variáveis que já estão lá", () => {
  const nomes = () => adaptador().nomesDasVariaveis();
  const responder = (corpo: unknown) =>
    vercel.responder("env", { status: 200, corpo: JSON.stringify(corpo) });

  it("lista só as de produção, sem olhar o valor", async () => {
    vercel.colar(conta.projeto, "GOOGLE_CLIENT_ID", sorteio());
    vercel.colar(conta.projeto, "GOOGLE_CLIENT_SECRET", sorteio());

    expect((await nomes()).sort()).toEqual(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  });

  it("aceita a lista solta, e deixa de fora o que é só de outro ambiente", async () => {
    responder([
      { key: "GOOGLE_CLIENT_ID", target: ["production", "preview"] },
      { key: "GOOGLE_CLIENT_SECRET", target: ["preview"] },
      { key: "GOOGLE_GMAIL_ENVIO", target: "development" },
    ]);

    expect(await nomes()).toEqual(["GOOGLE_CLIENT_ID"]);
  });

  it.each([
    ["em partes", { envs: [], pagination: { count: 0, next: 1, prev: null } }],
    ["com nome escondido", { envs: [], hiddenProductionEnvCount: 1 }],
    ["de outro jeito", { total: 0 }],
  ])("recusa a lista que veio %s", async (_caso, corpo) => {
    responder(corpo);

    await expect(nomes()).rejects.toThrow(/não listou todas as variáveis/);
  });
});

describe("a aprovação é gravada à parte, e é só ela que vale", () => {
  const conferida = async (versao: string) => Boolean(await adaptador().aprovacao(versao));
  const aprovarOQueAtende = async () => {
    const publicacao = await adaptador().atual();
    await adaptador().marcarConferida(publicacao as Publicacao);
  };

  it("a retirada da aprovação não espera o limite dos outros comandos", async () => {
    await noAr("aaa111aaa111");
    await aprovarOQueAtende();
    vercel.falhar("alias remove demorado");
    const hospedagem = hospedagemVercel({
      origem,
      conta: { ...conta, api: vercel.api },
      limiteDaAprovacaoMs: 3_000,
    });

    const retirar = hospedagem.revogarConferencia("aaa111aaa111");

    await expect(retirar).rejects.toThrow(/alias remove/);
  });

  it("atender no domínio não é ter passado", async () => {
    await noAr("aaa111aaa111");

    expect(await conferida("aaa111aaa111")).toBe(false);
    await aprovarOQueAtende();
    expect(await conferida("aaa111aaa111")).toBe(true);
    expect(await conferida("bbb222bbb222")).toBe(false);
  });

  it("continua valendo com outra no ar, até a próxima aprovada tomar o lugar", async () => {
    await noAr("aaa111aaa111");
    await aprovarOQueAtende();

    await noAr("bbb222bbb222");

    expect(await conferida("aaa111aaa111")).toBe(true);
    await aprovarOQueAtende();
    expect(await conferida("bbb222bbb222")).toBe(true);
    expect(await conferida("aaa111aaa111")).toBe(false);
  });

  it("é retirada só para a versão pedida", async () => {
    await noAr("aaa111aaa111");
    await aprovarOQueAtende();

    await adaptador().revogarConferencia("bbb222bbb222");
    expect(await conferida("aaa111aaa111")).toBe(true);
    await adaptador().revogarConferencia("aaa111aaa111");
    expect(await conferida("aaa111aaa111")).toBe(false);
  });

  it("não se aprova o que o domínio não atende", async () => {
    await noAr("aaa111aaa111");

    const outra = { versao: "bbb222bbb222", implantacao: "nenhuma" };
    await expect(adaptador().marcarConferida(outra)).rejects.toThrow(/não atende/);

    expect(await conferida("bbb222bbb222")).toBe(false);
  });

  it("outra implantação da mesma versão não herda a aprovação", async () => {
    await noAr("aaa111aaa111");
    await aprovarOQueAtende();
    const aprovada = await adaptador().aprovacao("aaa111aaa111");

    await noAr("aaa111aaa111");

    expect((await adaptador().atual())?.implantacao).not.toBe(aprovada);
    await expect(
      adaptador().marcarConferida({ versao: "aaa111aaa111", implantacao: aprovada as string }),
    ).rejects.toThrow(/não atende/);
  });

  it("sem saber se passou, não responde que não nem que sim", async () => {
    await noAr("aaa111aaa111");
    await aprovarOQueAtende();
    vercel.responder("alias", { status: 500, corpo: "" });

    await expect(conferida("aaa111aaa111")).rejects.toThrow(/Não dá para saber se/);
  });
});

describe("retorno", () => {
  it("volta à que atendia antes, e o plano gratuito não desce mais um degrau", async () => {
    await noAr("aaa111aaa111");
    await noAr("bbb222bbb222");
    await noAr("ccc333ccc333");

    expect((await adaptador().voltar({})).versao).toBe("bbb222bbb222");

    expect(await noDominio()).toBe("bbb222bbb222");
    await expect(adaptador().voltar({})).rejects.toThrow(
      /o plano gratuito só volta à publicação imediatamente anterior/,
    );
    expect(await noDominio()).toBe("bbb222bbb222");
  });
});

describe("cada passo que falha deixa no ar o que estava", () => {
  it.each<[Passo, RegExp]>([
    ["env add", /falhou em env add \(saída 1\)/],
    ["deploy", /falhou em deploy \(saída 1\)/],
    ["alias", /429 rate_limited/],
    ["deployment", /429 rate_limited/],
    ["deploy vai ao ar", /não ficou esperando a promoção/],
  ])("publicar, com falha em %s", async (passo, motivo) => {
    await noAr("aaa111aaa111");
    vercel.falhar(passo);

    await expect(publicar("bbb222bbb222")).rejects.toThrow(motivo);

    // Quando o deploy ignora a opção, a nova já está no ar: o erro é o aviso para voltar.
    const esperado = passo === "deploy vai ao ar" ? "bbb222bbb222" : "aaa111aaa111";
    expect(await noDominio()).toBe(esperado);
  });

  it("a conferência da candidata falha e o domínio não muda", async () => {
    await noAr("aaa111aaa111");
    const candidata = await publicar("bbb222bbb222");
    vercel.falhar("saúde da candidata");

    await expect(conferirCandidata(candidata, "bbb222bbb222")).rejects.toThrow(/503/);

    expect(await noDominio()).toBe("aaa111aaa111");
  });

  it.each<[Passo, RegExp]>([
    ["promote", /falhou em promote \(saída 1\)/],
    ["promoção sem efeito", /não apareceu no endereço/],
  ])("promover, com falha em %s", async (passo, motivo) => {
    await noAr("aaa111aaa111");
    const candidata = await publicar("bbb222bbb222");
    vercel.falhar(passo);

    await expect(candidata.promover()).rejects.toThrow(motivo);

    expect(await noDominio()).toBe("aaa111aaa111");
  });

  it("voltar, com o retorno recusado", async () => {
    await noAr("aaa111aaa111");
    await noAr("bbb222bbb222");
    vercel.falhar("rollback");

    await expect(adaptador().voltar({})).rejects.toThrow(/falhou em rollback \(saída 1\)/);

    expect(await noDominio()).toBe("bbb222bbb222");
  });

  it.each<[string, Partial<typeof conta>]>([
    ["token errado", { token: "outro" }],
    ["outro projeto", { projeto: "prj_de_outro" }],
  ])("com %s, nada é instalado", async (_caso, outra) => {
    const tentativa = adaptador(outra).publicar(
      { versao: "aaa111aaa111", pasta: copia },
      variaveis,
    );

    await expect(tentativa).rejects.toThrow(/respondeu 40[34]|falhou em env add/);

    expect(vercel.implantacoes).toEqual([]);
  });

  it("no ar há uma publicação feita por fora: para e diz", async () => {
    // Assíncrono: o simulador atende neste mesmo processo.
    await promisify(execFile)(join(vercel.bin, "vercel"), ["deploy", "--prod"], {
      cwd: copia,
      env: {
        PATH: process.env.PATH,
        VERCEL_TOKEN: token,
        VERCEL_ORG_ID: conta.organizacao,
        VERCEL_PROJECT_ID: conta.projeto,
      },
    });

    await expect(adaptador().atual()).rejects.toThrow(/não veio deste comando/);
  });
});

describe("o simulador recusa o que o programa recusaria", () => {
  it.each([
    [["deploy", "--prod", "--token", "x"]],
    [["env", "add", "NOME", "production"]],
    [["promote"]],
    [["apagar"]],
  ])("%j sai com erro de uso", async (argumentos) => {
    const rodar = promisify(execFile)(join(vercel.bin, "vercel"), argumentos, {
      env: { PATH: process.env.PATH, VERCEL_TOKEN: token },
    });
    rodar.child.stdin?.end();

    await expect(rodar).rejects.toMatchObject({ code: 2 });
  });
});
