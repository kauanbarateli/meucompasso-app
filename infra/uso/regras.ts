/** O que separa o ambiente de uso de tudo o mais: portas, nomes, pasta, ambiente e segredos. */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseAllDocuments } from "yaml";
import { exigirBancoLocal } from "../../packages/testes/banco-local.ts";

/**
 * Onde o ambiente mora. A prova (`USO_PROVA=1`) troca os três juntos e exige outra pasta.
 *
 * - **Ameaça:** uma prova ligar, migrar ou restaurar o banco que a pessoa usa.
 * - **Limite:** separa nomes, portas e pasta. A compilação fica na cópia do repositório: a prova
 *   roda em outra cópia.
 */
export function alvo(ambiente: NodeJS.ProcessEnv = process.env, casa = homedir()) {
  if (ambiente.USO_PROVA !== "1") {
    return { porta: 3227, portaDoBanco: 3228, projeto: "uso-local" };
  }
  if (!ambiente.USO_PASTA || ambiente.USO_PASTA === pastaDeUso({}, casa)) {
    throw new Error("A prova pede USO_PASTA própria, diferente da pasta de uso.");
  }
  return { porta: 3247, portaDoBanco: 3248, projeto: "uso-prova" };
}

export const { porta: PORTA, portaDoBanco: PORTA_DO_BANCO, projeto: PROJETO } = alvo();
export const ORIGEM = `http://localhost:${PORTA}`;
export const BASE = "app";

export function pastaDeUso(ambiente: NodeJS.ProcessEnv = process.env, casa = homedir()): string {
  if (ambiente.USO_PASTA) return ambiente.USO_PASTA;
  return process.platform === "darwin"
    ? join(casa, "Library", "Application Support", "organizador-uso")
    : join(casa, ".local", "share", "organizador-uso");
}

export interface Segredos {
  SESSAO_SEGREDO: string;
  RECIBO_CHAVE: string;
  CONEXOES_CHAVES: string;
  EMAIL_SEGREDO: string;
  CRON_SECRET: string;
}

const NOVOS: { [Nome in keyof Segredos]: () => string } = {
  SESSAO_SEGREDO: () => randomBytes(32).toString("hex"),
  RECIBO_CHAVE: () => randomBytes(32).toString("hex"),
  CONEXOES_CHAVES: () => `1:${randomBytes(32).toString("base64")}`,
  EMAIL_SEGREDO: () => `1:${randomBytes(32).toString("hex")}`,
  CRON_SECRET: () => randomBytes(32).toString("hex"),
};

/**
 * Nascem na primeira vez e ficam: trocá-los derrubaria sessões e conexões guardadas. O que uma
 * versão mais nova passa a pedir entra ao lado dos que já existem.
 */
export function segredos(pasta: string): Segredos {
  mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const arquivo = join(pasta, "segredos.json");
  const guardados = existsSync(arquivo)
    ? (JSON.parse(readFileSync(arquivo, "utf8")) as Partial<Segredos>)
    : {};
  const faltam = Object.entries(NOVOS).filter(([nome]) => !guardados[nome as keyof Segredos]);
  if (faltam.length === 0) return guardados as Segredos;
  const completos = {
    ...guardados,
    ...Object.fromEntries(faltam.map(([nome, novo]) => [nome, novo()])),
  } as Segredos;
  // De uma vez: um corte no meio não pode levar os segredos que já valiam.
  writeFileSync(`${arquivo}.novo`, JSON.stringify(completos), { mode: 0o600 });
  renameSync(`${arquivo}.novo`, arquivo);
  return completos;
}

/** Só o que o sistema pede para rodar: nada de banco, chave ou serviço de fora vem do terminal. */
const DA_MAQUINA = ["PATH", "HOME", "USER", "LANG", "LC_ALL", "TMPDIR", "SHELL"] as const;

export function ambienteBase(origem: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return Object.fromEntries(
    DA_MAQUINA.flatMap((nome) => (origem[nome] ? [[nome, origem[nome] as string]] : [])),
  );
}

export function ambienteDoServico(pasta: string, origem: NodeJS.ProcessEnv = process.env) {
  const banco = `postgresql://app_service@127.0.0.1:${PORTA_DO_BANCO}/${BASE}`;
  exigirBancoLocal(banco);
  // O registro de exclusões fica fora do banco e das cópias: restaurar uma cópia não o desfaz.
  const exclusoes = join(pasta, "exclusoes");
  mkdirSync(exclusoes, { recursive: true, mode: 0o700 });
  return {
    ...ambienteBase(origem),
    ...segredos(pasta),
    NODE_ENV: "production" as const,
    USO_LOCAL: "1",
    USO_PASTA: pasta,
    EXCLUSOES_ARQUIVO: join(exclusoes, "exclusoes.jsonl"),
    APP_ORIGEM: ORIGEM,
    BANCO_SERVICO_URL: banco,
  };
}

/**
 * Se o que está instalado saiu do `pnpm-lock.yaml` de agora. O pnpm guarda o que instalou em
 * `node_modules/.pnpm/lock.yaml`, com o mesmo conteúdo do último documento do arquivo travado.
 *
 * - **Ameaça:** compilar e trocar de versão com peças de outra, com o serviço já parado.
 * - **Limite:** confere o registro do pnpm, não os arquivos de cada pacote.
 */
export function dependenciasEmDia(raiz: string): boolean {
  const ler = (arquivo: string) =>
    existsSync(arquivo) ? parseAllDocuments(readFileSync(arquivo, "utf8")).at(-1)?.toJS() : null;
  const instalado = ler(join(raiz, "node_modules", ".pnpm", "lock.yaml"));
  return instalado !== null && isDeepStrictEqual(instalado, ler(join(raiz, "pnpm-lock.yaml")));
}

/**
 * Os comandos que devolvem o banco, os arquivos e a compilação anteriores. Só quem está na
 * máquina os roda: nada restaura sozinho. Os arquivos de agora são guardados ao lado, e não
 * apagados.
 */
export function comoVoltar({
  pasta,
  copia,
  compilacao,
  comArquivos,
}: {
  pasta: string;
  copia: string;
  compilacao: string;
  comArquivos: boolean;
}): string {
  const banco = `${PROJETO}-banco-1`;
  const arquivos = join(pasta, "arquivos");
  return [
    `docker cp "${copia}" ${banco}:/tmp/volta.dump`,
    `docker exec ${banco} dropdb -U postgres --force ${BASE}`,
    `docker exec ${banco} pg_restore -U postgres -C -d postgres /tmp/volta.dump`,
    ...(comArquivos
      ? [
          `mv "${arquivos}" "${copia.replace(/\.dump$/, "")}-arquivos-substituidos"`,
          `cp -R "${copia.replace(/\.dump$/, "")}-arquivos" "${arquivos}"`,
        ]
      : []),
    `printf %s ${compilacao} > "${join(pasta, "compilacao-atual")}"`,
    "pnpm uso:subir",
  ]
    .map((linha) => `    ${linha}`)
    .join("\n");
}
