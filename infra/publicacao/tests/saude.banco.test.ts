/** A rota de saúde, pedido e resposta reais, contra o Postgres do contêiner. */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../../../apps/web/legal/textos.ts";
import { CONTA, MODULOS } from "../../../apps/web/servidor/montagem.ts";
import { aceitar } from "../../../modules/conta/servidor.ts";
import { type Ambiente, abrirAmbiente } from "../../../packages/testes/ambiente.ts";
import { ACORDAR_MS, bancoDormindo } from "../dormindo.ts";
import { conferirSaude } from "../lib/saude.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => ambiente?.fechar());

const SEGREDO = "segredo-sintetico-de-saude";
const VERSAO = "abc123def456";

/** As rotas como o Next as carrega, com o ambiente do serviço publicado. */
async function rotas(endereco?: string) {
  const { host, port, database } = ambiente.configuracao("app_service");
  vi.stubEnv(
    "BANCO_SERVICO_URL",
    endereco ?? `postgresql://app_service@${host}:${port}/${database}`,
  );
  vi.stubEnv("SAUDE_SEGREDO", SEGREDO);
  vi.stubEnv("APP_VERSAO", VERSAO);
  vi.resetModules();
  const dePe = await import("../../../apps/web/app/api/saude/route.ts");
  const doBanco = await import("../../../apps/web/app/api/saude/banco/route.ts");
  return {
    dePe: () => dePe.GET(),
    banco: (autorizacao?: string) =>
      doBanco.GET(
        new Request("http://localhost/api/saude/banco", {
          headers: autorizacao ? { authorization: autorizacao } : {},
        }),
      ),
  };
}

/** Nada escuta nesta porta. */
const SEM_BANCO = "postgresql://app_service@127.0.0.1:1/app";

describe("saúde", () => {
  it("diz que o serviço está de pé e a versão, sem tocar no banco", async () => {
    const resposta = await (await rotas(SEM_BANCO)).dePe();

    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({ versao: "abc123def456", servico: "ok" });
    expect(resposta.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["commit curto", "abc1234", "abc1234"],
    ["commit inteiro", "0123456789".repeat(4), "0123456789".repeat(4)],
    ["número de versão", "v1.4.2", "v1.4.2"],
    ["texto qualquer", "postgresql://app@banco/app", "desconhecida"],
    ["versão com sufixo livre", "1.0.0-segredo-sintetico", "desconhecida"],
    ["commit com sobra", "abc1234 e mais", "desconhecida"],
  ])("só diz commit ou versão: %s", async (_caso, posto, dito) => {
    const chamar = await rotas(SEM_BANCO);
    vi.stubEnv("APP_VERSAO", posto);

    expect(await (await chamar.dePe()).json()).toEqual({ versao: dito, servico: "ok" });
  });

  it("diz que o banco responde, a quem tem o segredo", async () => {
    const resposta = await (await rotas()).banco(`Bearer ${SEGREDO}`);

    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({ versao: "abc123def456", banco: "ok" });
  });

  it.each([
    ["identidade", "0f8fad5b-d9cb-469f-a165-70867728950e", true],
    ["texto qualquer", "postgresql://app@banco/app", false],
  ])("diz qual instalação respondeu, só sendo uma %s", async (_caso, posta, sai) => {
    const chamar = await rotas();
    vi.stubEnv("APP_IMPLANTACAO", posta);

    const resposta = await (await chamar.banco(`Bearer ${SEGREDO}`)).json();

    expect(resposta.implantacao).toBe(sai ? posta : undefined);
    expect(await (await chamar.dePe()).json()).not.toHaveProperty("implantacao");
  });

  it.each([undefined, "Bearer outro", SEGREDO])(
    "sem o segredo certo (%s), recusa antes de chegar ao banco",
    async (autorizacao) => {
      // Se chegasse ao banco que não existe, seria 503.
      const resposta = await (await rotas(SEM_BANCO)).banco(autorizacao);

      expect(resposta.status).toBe(401);
      expect(await resposta.json()).toEqual({});
    },
  );

  it.each([
    ["sem banco", SEM_BANCO],
    ["com o papel que migra", "migrador"],
  ])("%s, responde indisponível sem detalhe nenhum", async (_caso, endereco) => {
    const { host, port, database } = ambiente.configuracao("app_migrator");
    const migrador = `postgresql://app_migrator@${host}:${port}/${database}`;
    const chamar = await rotas(endereco === "migrador" ? migrador : endereco);

    const resposta = await chamar.banco(`Bearer ${SEGREDO}`);

    expect(resposta.status).toBe(503);
    expect(await resposta.json()).toEqual({ versao: "abc123def456", banco: "indisponivel" });
  });
});

describe("com o banco dormindo", () => {
  /** O endereço do serviço passando por um banco que demora a acordar, como o medido. */
  async function dormindo() {
    const { host, port, database } = ambiente.configuracao("app_service");
    const banco = await bancoDormindo({ porta: port as number });
    return { banco, endereco: `postgresql://app_service@${host}:${banco.porta}/${database}` };
  }

  it("a saúde do serviço responde e deixa o banco dormindo", async () => {
    const { banco, endereco } = await dormindo();
    try {
      const chamar = await rotas(endereco);
      banco.adormecer();

      const resposta = await chamar.dePe();
      // Uma consulta disparada sem esperar resposta também acordaria: dá tempo de ela chegar.
      await new Promise((pronto) => setTimeout(pronto, 200));

      expect(resposta.status).toBe(200);
      expect(banco.dorme()).toBe(true);
    } finally {
      await banco.fechar();
    }
  });

  it("o primeiro pedido de saúde do banco espera e responde", async () => {
    const { banco, endereco } = await dormindo();
    try {
      const chamar = await rotas(endereco);
      banco.adormecer();
      const inicio = Date.now();

      const resposta = await chamar.banco(`Bearer ${SEGREDO}`);

      expect(resposta.status).toBe(200);
      expect(Date.now() - inicio).toBeGreaterThanOrEqual(ACORDAR_MS);
    } finally {
      await banco.fechar();
    }
  });

  it("o primeiro pedido de uma pessoa também, pela montagem do serviço", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
    const { banco, endereco } = await dormindo();
    try {
      vi.stubEnv("BANCO_SERVICO_URL", endereco);
      vi.stubEnv("APP_ORIGEM", "http://localhost:3000");
      vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
      vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
      vi.resetModules();
      const { api } = await import("../../../apps/web/servidor/montagem.ts");
      banco.adormecer();
      const inicio = Date.now();

      const resposta = await api().tratar(
        new Request("http://localhost:3000/api/v1/consultas/listaDeTarefas", {
          headers: pessoa.cabecalhos,
        }),
      );

      expect(resposta.status).toBe(200);
      expect(Date.now() - inicio).toBeGreaterThanOrEqual(ACORDAR_MS);
    } finally {
      await banco.fechar();
    }
  });
});

describe("a conferência pelo domínio confere a implantação", () => {
  const ESPERADA = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const dominio = (implantacao?: string) =>
    vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        Response.json(
          String(url).endsWith("/banco") ? { versao: VERSAO, implantacao } : { versao: VERSAO },
        ),
      );

  it.each<[string, string | undefined]>([
    ["outra implantação da mesma versão", "7c9e6679-7425-40de-944b-e07fc1f90ae7"],
    ["quem não diz qual é", undefined],
  ])("saudável, mas respondida por %s, é recusada", async (_caso, respondeu) => {
    const espiao = dominio(respondeu);
    try {
      const pedir = conferirSaude("http://exemplo.invalid", VERSAO, SEGREDO, {}, ESPERADA);
      await expect(pedir).rejects.toThrow(/outra implantação/);
    } finally {
      espiao.mockRestore();
    }
  });

  it("respondida pela implantação esperada, passa", async () => {
    const espiao = dominio(ESPERADA);
    try {
      await conferirSaude("http://exemplo.invalid", VERSAO, SEGREDO, {}, ESPERADA);
    } finally {
      espiao.mockRestore();
    }
  });
});
