import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ARQUIVO_DAS_SENHAS,
  completarSenhas,
  confiaPelaRede,
  ESCREVER_INTEIRO,
  exigirSenhaNaRede,
  ligarSenha,
  type NoBanco,
  senhaDe,
  verificadorScram,
} from "../senha.ts";

const nova = () => join(mkdtempSync(join(tmpdir(), "uso-senha-")), "pasta");
const HBA = [
  "# TYPE  DATABASE  USER  ADDRESS  METHOD",
  "local   all       all            trust",
  "host    all       all   127.0.0.1/32   trust",
  "host all all all trust",
  "",
].join("\n");

/** O contêiner de mentira: guarda o `pg_hba.conf` e o que o banco recebeu. */
function mentira() {
  const banco = { hba: HBA, recebido: [] as string[], argumentos: [] as string[] };
  const noBanco: NoBanco = (comando, entrada = "") => {
    banco.argumentos.push(comando.join(" "));
    banco.recebido.push(entrada);
    if (comando[0] === "cat") return banco.hba;
    if (comando[0] === "sh") banco.hba = entrada;
    if (entrada === "SHOW hba_file") return "/dados/pg_hba.conf\n";
    if (entrada.includes("pg_hba_file_rules")) return "0\n";
    if (entrada.includes("rolcanlogin")) return "app_migrator\napp_service\npostgres\n";
    return "";
  };
  return { banco, noBanco };
}

const esperar = async () => {};

describe("senha do banco de uso", () => {
  it("nasce uma por papel, fica, e o arquivo é só do usuário", () => {
    const pasta = nova();
    const antes = completarSenhas(pasta, ["postgres", "app_service"]);
    const depois = completarSenhas(pasta, ["postgres", "app_service", "app_migrator"]);

    expect(antes.postgres).toMatch(/^[0-9a-f]{64}$/);
    expect(antes.app_service).not.toBe(antes.postgres);
    expect(depois).toMatchObject(antes);
    expect(senhaDe(pasta, "app_migrator")).toBe(depois.app_migrator);
    expect(statSync(join(pasta, ARQUIVO_DAS_SENHAS)).mode & 0o777).toBe(0o600);
  });

  it("manda ao banco o verificador, no formato que o Postgres lê, e não a senha", () => {
    expect(verificadorScram("segredo", Buffer.alloc(16))).toMatch(
      /^SCRAM-SHA-256\$4096:A{22}==\$[A-Za-z0-9+/]{43}=:[A-Za-z0-9+/]{43}=$/,
    );
  });

  it("tira a confiança só das regras de rede", () => {
    const fechado = exigirSenhaNaRede(HBA);

    expect(confiaPelaRede(HBA)).toBe(true);
    expect(confiaPelaRede(fechado)).toBe(false);
    expect(fechado).toContain("local   all       all            trust");
    expect(fechado).toContain("host all all all scram-sha-256");
  });

  it("liga a senha sem a pôr em argumento nem em comando", async () => {
    const pasta = nova();
    const { banco, noBanco } = mentira();

    await ligarSenha({
      pasta,
      noBanco,
      esperar,
      entra: async (papel, senha) => senha === senhaDe(pasta, papel),
    });

    expect(confiaPelaRede(banco.hba)).toBe(false);
    const guardadas = Object.values(
      JSON.parse(readFileSync(join(pasta, ARQUIVO_DAS_SENHAS), "utf8")) as Record<string, string>,
    );
    expect(guardadas).toHaveLength(3);
    const visto = [...banco.argumentos, ...banco.recebido].join("\n");
    for (const senha of guardadas) expect(visto).not.toContain(senha);
  });

  it("só troca o arquivo de regras quando o texto chega inteiro", () => {
    const arquivo = join(mkdtempSync(join(tmpdir(), "uso-hba-")), "pg_hba.conf");
    writeFileSync(arquivo, HBA);
    const escrever = (entrada: string, tamanho: number) =>
      spawnSync("sh", ["-c", ESCREVER_INTEIRO, "sh", arquivo, String(tamanho)], { input: entrada });

    expect(escrever("", 20).status).not.toBe(0);
    expect(escrever("pela metade", 20).status).not.toBe(0);
    expect(readFileSync(arquivo, "utf8")).toBe(HBA);
    expect(escrever("inteiro\n", 8).status).toBe(0);
    expect(readFileSync(arquivo, "utf8")).toBe("inteiro\n");
  });

  it("recusa o arquivo corrompido sem repetir nada dele, e devolve o 0600", () => {
    const pasta = nova();
    completarSenhas(pasta, ["postgres"]);
    const arquivo = join(pasta, ARQUIVO_DAS_SENHAS);
    chmodSync(arquivo, 0o644);
    senhaDe(pasta, "postgres");
    expect(statSync(arquivo).mode & 0o777).toBe(0o600);

    writeFileSync(arquivo, '{"postgres":"segredo-pela-metade');

    expect(() => senhaDe(pasta, "postgres")).toThrow(/corrompido.*Mova-o.*uso:subir/);
    expect(() => senhaDe(pasta, "postgres")).not.toThrow(/segredo/);
  });

  it("devolve as regras de antes quando a conferência falha", async () => {
    const { banco, noBanco } = mentira();

    await expect(
      ligarSenha({ pasta: nova(), noBanco, esperar, entra: async () => true }),
    ).rejects.toThrow("sem senha");

    expect(banco.hba).toBe(HBA);
  });
});
