import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exigirBancoLocal } from "../../../packages/testes/banco-local.ts";
import {
  alvo,
  ambienteDoServico,
  PORTA,
  PORTA_DO_BANCO,
  PROJETO,
  pastaDeUso,
  segredos,
} from "../regras.ts";

const nova = () => join(mkdtempSync(join(tmpdir(), "uso-")), "pasta");

describe("ambiente de uso", () => {
  it("não divide porta nem nome com o app instalado", () => {
    expect([PORTA, PORTA_DO_BANCO]).toEqual([3227, 3228]);
    expect(PROJETO).not.toContain("app-de-teste");
    expect(pastaDeUso({}, "/casa")).toContain("organizador-uso");
  });

  it("não herda do terminal banco, chave nem serviço de fora", () => {
    const ambiente = ambienteDoServico(nova(), {
      PATH: "/bin",
      BANCO_SERVICO_URL: "postgresql://x@banco.exemplo.invalid/app",
      GOOGLE_CLIENT_ID: "de-fora",
      ARMAZENAMENTO_ORIGEM: "https://de-fora.exemplo.invalid",
    });

    expect(ambiente).not.toHaveProperty("GOOGLE_CLIENT_ID");
    expect(ambiente).not.toHaveProperty("ARMAZENAMENTO_ORIGEM");
    expect(exigirBancoLocal(ambiente.BANCO_SERVICO_URL)).toMatchObject({
      host: "127.0.0.1",
      porta: PORTA_DO_BANCO,
    });
  });

  it("completa os segredos de uma versão antiga sem trocar os que já valiam", () => {
    const pasta = nova();
    mkdirSync(pasta, { recursive: true });
    const antigos = { SESSAO_SEGREDO: "a", RECIBO_CHAVE: "b", CONEXOES_CHAVES: "1:c" };
    writeFileSync(join(pasta, "segredos.json"), JSON.stringify(antigos));

    const completos = segredos(pasta);

    expect(completos).toMatchObject(antigos);
    expect(completos.EMAIL_SEGREDO).toMatch(/^1:[0-9a-f]{64}$/);
    expect(completos.CRON_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(readFileSync(join(pasta, "segredos.json"), "utf8"))).toEqual(completos);
  });

  it("deixa o registro de exclusões numa pasta desta máquina, só do dono", () => {
    const pasta = nova();
    const { EXCLUSOES_ARQUIVO } = ambienteDoServico(pasta, {});

    expect(EXCLUSOES_ARQUIVO).toBe(join(pasta, "exclusoes", "exclusoes.jsonl"));
    expect(statSync(join(pasta, "exclusoes")).mode & 0o777).toBe(0o700);
  });

  it("cria os segredos uma vez, só para o dono", () => {
    const pasta = nova();
    const primeiros = segredos(pasta);

    expect(segredos(pasta)).toEqual(primeiros);
    expect(statSync(join(pasta, "segredos.json")).mode & 0o777).toBe(0o600);
    expect(statSync(pasta).mode & 0o777).toBe(0o700);
  });
});

describe("a prova não alcança o ambiente de uso", () => {
  it("troca projeto e portas juntos", () => {
    const uso = alvo({});
    const prova = alvo({ USO_PROVA: "1", USO_PASTA: "/tmp/prova" });
    expect(prova.projeto).not.toBe(uso.projeto);
    expect([prova.porta, prova.portaDoBanco]).not.toContain(uso.porta);
    expect([prova.porta, prova.portaDoBanco]).not.toContain(uso.portaDoBanco);
  });

  it("recusa começar sem pasta própria", () => {
    expect(() => alvo({ USO_PROVA: "1" })).toThrow(/pasta/);
    expect(() => alvo({ USO_PROVA: "1", USO_PASTA: pastaDeUso({}, "/casa") }, "/casa")).toThrow(
      /pasta/,
    );
  });
});
