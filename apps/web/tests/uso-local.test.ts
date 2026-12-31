/** A chave do ambiente de uso: só vale em casa, e a produção a recusa. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { criarArmazenamentoDaWeb } from "../servidor/armazenamento.ts";
import {
  enviaEmail,
  guardarEmail,
  lerCaixa,
  objetosNoDisco,
  usoLocal,
} from "../servidor/uso-local.ts";

const PUBLICADO = "https://app.exemplo.invalid";
const BANCO = "postgresql://app_service@127.0.0.1:3228/app";
const agora = () => new Date("2026-03-10T12:00:00Z");

describe("uso local", () => {
  it.each([PUBLICADO, "http://localhost.exemplo.invalid", undefined])(
    "com a variável e o endereço %s, continua desligado",
    (origem) => {
      const ambiente = { USO_LOCAL: "1", BANCO_SERVICO_URL: BANCO };
      expect(usoLocal({ ...ambiente, ...(origem && { APP_ORIGEM: origem }) })).toBe(false);
    },
  );

  it("só liga em casa, com banco em casa e com a variável", () => {
    const casa = { APP_ORIGEM: "http://localhost:3227", BANCO_SERVICO_URL: BANCO };
    expect(usoLocal({ ...casa, USO_LOCAL: "1" })).toBe(true);
    expect(usoLocal(casa)).toBe(false);
  });

  it.each([
    "postgresql://app@banco.exemplo.invalid/app",
    "postgresql://app@127.0.0.1:3228/app?host=banco.exemplo.invalid",
    "postgresql://app@localhost.exemplo.invalid/app",
    undefined,
  ])("com o banco %s, continua desligado", (banco) => {
    expect(
      usoLocal({
        USO_LOCAL: "1",
        APP_ORIGEM: "http://localhost:3227",
        ...(banco && { BANCO_SERVICO_URL: banco }),
      }),
    ).toBe(false);
  });

  it("publicado não ganha armazenamento simulado", () => {
    const ambiente = { NODE_ENV: "production", USO_LOCAL: "1", BANCO_SERVICO_URL: BANCO };

    expect(criarArmazenamentoDaWeb(ambiente, PUBLICADO, agora)).toBeUndefined();
    expect(criarArmazenamentoDaWeb(ambiente, "http://localhost:3227", agora)?.simulador).toBe(true);
  });

  it("o roteiro liga só os arquivos, sem o resto do modo de uso", () => {
    const ambiente = {
      NODE_ENV: "production",
      ARQUIVOS_SIMULADOS: "1",
      BANCO_SERVICO_URL: BANCO,
      APP_ORIGEM: "http://localhost:3227",
    };

    expect(criarArmazenamentoDaWeb(ambiente, "http://localhost:3227", agora)?.simulador).toBe(true);
    expect(criarArmazenamentoDaWeb(ambiente, PUBLICADO, agora)).toBeUndefined();
    expect(usoLocal(ambiente)).toBe(false);
  });

  it("o roteiro liga só o envio de mentira, sem o resto do modo de uso", () => {
    const comum = { NODE_ENV: "production", BANCO_SERVICO_URL: BANCO };
    const casa = { ...comum, APP_ORIGEM: "http://localhost:3227" };

    expect(enviaEmail(casa)).toBe(false);
    expect(enviaEmail({ ...casa, EMAIL_SIMULADO: "1" })).toBe(true);
    expect(enviaEmail({ ...comum, APP_ORIGEM: PUBLICADO, EMAIL_SIMULADO: "1" })).toBe(false);
    expect(
      enviaEmail({
        ...casa,
        EMAIL_SIMULADO: "1",
        BANCO_SERVICO_URL: "postgresql://app@banco.exemplo.invalid/app",
      }),
    ).toBe(false);
    expect(usoLocal({ ...casa, EMAIL_SIMULADO: "1" })).toBe(false);
  });

  it("uma compilação comum, sem a variável, não ganha armazenamento simulado", () => {
    const ambiente = { NODE_ENV: "production", BANCO_SERVICO_URL: BANCO };
    expect(criarArmazenamentoDaWeb(ambiente, "http://localhost:3227", agora)).toBeUndefined();
  });

  it("o arquivo guardado continua lá para quem abrir depois", () => {
    const pasta = mkdtempSync(join(tmpdir(), "uso-arquivos-"));
    objetosNoDisco(pasta).set("chave_sintetica", new Uint8Array([1, 2, 3]));

    expect(objetosNoDisco(pasta).get("chave_sintetica")).toEqual(new Uint8Array([1, 2, 3]));
    expect(() => objetosNoDisco(pasta).get("../fora")).toThrow();
  });

  it("a caixa guarda as mensagens, a mais nova primeiro, só para o dono", () => {
    const pasta = mkdtempSync(join(tmpdir(), "uso-caixa-"));
    const ambiente = { USO_PASTA: pasta };
    const base = { para: "pessoa@exemplo.invalid", texto: "Texto sintético." };
    guardarEmail(
      { ...base, tipo: "recuperacao", assunto: "Primeira", link: "http://localhost:3227/a" },
      ambiente,
    );
    guardarEmail(
      {
        ...base,
        tipo: "confirmacao",
        assunto: "Segunda",
        link: "http://localhost:3227/b",
        codigo: "123456",
      },
      ambiente,
    );

    expect(lerCaixa(pasta).map((email) => [email.assunto, email.codigo])).toEqual([
      ["Segunda", "123456"],
      ["Primeira", undefined],
    ]);
    expect(statSync(join(pasta, "caixa.json")).mode & 0o777).toBe(0o600);
  });

  it.each(["USO_LOCAL", "ARQUIVOS_SIMULADOS", "EMAIL_SIMULADO"])(
    "a compilação de produção recusa %s",
    (nome) => {
      const conferidor = fileURLToPath(new URL("../verificar-producao.mjs", import.meta.url));
      const saida = spawnSync(process.execPath, [conferidor], {
        env: { PATH: process.env.PATH ?? "", NODE_ENV: "production", [nome]: "1" },
        encoding: "utf8",
      });

      expect(saida.status).not.toBe(0);
      expect(saida.stderr).toContain(`${nome} liga simuladores`);
    },
  );
});
