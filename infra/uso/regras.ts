/** O que separa o ambiente de uso de tudo o mais: portas, nomes, pasta, ambiente e segredos. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { parseAllDocuments } from "yaml";
import { exigirBancoLocal } from "../../packages/testes/banco-local.ts";
import { lerChavesDoGoogle } from "./google.ts";
import { senhaDe } from "./senha.ts";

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
/** Onde as exclusões ficam anotadas, dentro da pasta do ambiente. */
export const ARQUIVO_DAS_EXCLUSOES = "exclusoes/exclusoes.jsonl";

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
  const senha = senhaDe(pasta, "app_service");
  const quem = senha ? `app_service:${senha}` : "app_service";
  const banco = `postgresql://${quem}@127.0.0.1:${PORTA_DO_BANCO}/${BASE}`;
  exigirBancoLocal(banco);
  // O registro de exclusões fica fora do banco e das cópias: restaurar uma cópia não o desfaz.
  const exclusoes = join(pasta, ARQUIVO_DAS_EXCLUSOES);
  mkdirSync(dirname(exclusoes), { recursive: true, mode: 0o700 });
  // Só as que o `uso:google` gravou na pasta: as do terminal de quem chama não entram.
  const google = lerChavesDoGoogle(pasta);
  return {
    ...ambienteBase(origem),
    ...segredos(pasta),
    NODE_ENV: "production" as const,
    USO_LOCAL: "1",
    USO_PASTA: pasta,
    EXCLUSOES_ARQUIVO: exclusoes,
    APP_ORIGEM: ORIGEM,
    BANCO_SERVICO_URL: banco,
    ...(google && {
      GOOGLE_CLIENT_ID: google.cliente,
      GOOGLE_CLIENT_SECRET: google.segredo,
      ...Object.fromEntries(google.ligar.map((variavel) => [variavel, "sim"])),
    }),
  };
}

/** O agendador só visita o serviço: a senha do banco e as chaves do Google não vão junto. */
export function ambienteDoAgendador(pasta: string) {
  const {
    BANCO_SERVICO_URL: _,
    GOOGLE_CLIENT_ID: __,
    GOOGLE_CLIENT_SECRET: ___,
    ...resto
  } = ambienteDoServico(pasta);
  return resto;
}

/** Deixada pela compilação que não manda ao Google a credencial de uma conta simulada. */
const MARCA_DO_GOOGLE = "aceita-google";

export function anotarGoogle(compilacao: string) {
  writeFileSync(join(compilacao, MARCA_DO_GOOGLE), "");
}

export const aceitaGoogle = (compilacao: string) => existsSync(join(compilacao, MARCA_DO_GOOGLE));

/**
 * O ambiente com que aquela compilação sobe.
 *
 * - **Ameaça:** uma compilação anterior ao `uso:google` receber as chaves e mandar ao Google a
 *   credencial das contas simuladas.
 * - **Limite:** sem a marca, o serviço sobe no simulado; as chaves ficam guardadas.
 */
export function ambienteDaCompilacao(pasta: string, compilacao: string) {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ...resto } = ambienteDoServico(pasta);
  return {
    ...resto,
    ...(aceitaGoogle(compilacao) && { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET }),
    ...versaoDaCompilacao(compilacao),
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

/** A anotação de uma atualização que ainda não terminou. */
export const ANOTACAO = "atualizacao-em-curso.json";

/**
 * O bloco que devolve o banco, os arquivos e a compilação anteriores, para colar inteiro. Cada
 * linha só roda se a anterior deu certo. A cópia entra AO LADO, em `app_volta`, e só toma o lugar
 * depois de lida até o fim. Nada é apagado: o banco substituído fica em `app_substituida`.
 *
 * - **Ameaça:** apagar o banco de agora por uma cópia que não abre, ou ligar a versão antiga
 *   sobre o banco migrado porque um passo falhou e o seguinte rodou.
 * - **Limite:** quem cola é a pessoa. Nada restaura sozinho.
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
}): { banco: string; codigo: string } {
  const banco = `${PROJETO}-banco-1`;
  const semExtensao = copia.replace(/\.dump$/, "");
  const arquivos = join(pasta, "arquivos");
  const anotacao = join(pasta, ANOTACAO);
  const noBanco = `docker exec ${banco}`;
  // Versão de antes da senha não a manda: para ela, a rede volta a confiar.
  const semSenha =
    'f="$PGDATA/pg_hba.conf"; test ! -e "$f.sem-senha" || { cp "$f.sem-senha" "$f" && psql -U postgres -qc "SELECT pg_reload_conf()"; }';
  const ligar = [
    `docker start ${banco}`,
    `until ${noBanco} pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done`,
  ];
  // Com o código de agora, que sabe reaplicar as exclusões.
  const restaurar = [
    // Só lê: o que impediria a volta aparece antes de parar o serviço.
    `node infra/uso/volta.ts --conferir "${pasta}"`,
    "pnpm uso:parar",
    ...ligar,
    `docker cp "${copia}" ${banco}:/tmp/volta.dump`,
    `${noBanco} createdb -U postgres -O app_migrator ${BASE}_volta`,
    `${noBanco} pg_restore -U postgres --exit-on-error -d ${BASE}_volta /tmp/volta.dump`,
    ...(comArquivos
      ? [`test ! -e "${arquivos}.volta"`, `cp -R "${semExtensao}-arquivos" "${arquivos}.volta"`]
      : []),
    // Antes de valer: a conta apagada depois da cópia não pode reaparecer.
    `node infra/uso/volta.ts "${pasta}"`,
    // Os dois nomes mudam juntos, ou nenhum.
    `${noBanco} psql -v ON_ERROR_STOP=1 -U postgres -d postgres --single-transaction -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${BASE}'" -c "ALTER DATABASE ${BASE} RENAME TO ${BASE}_substituida" -c "ALTER DATABASE ${BASE}_volta RENAME TO ${BASE}"`,
    ...(comArquivos
      ? [
          `mv "${arquivos}" "${semExtensao}-arquivos-substituidos"`,
          `mv "${arquivos}.volta" "${arquivos}"`,
        ]
      : []),
    `{ test ! -e "${anotacao}" || mv "${anotacao}" "${semExtensao}-em-curso.json"; }`,
    `printf %s ${compilacao} > "${join(pasta, "compilacao-atual")}"`,
  ];
  // Com o código da versão anterior já de volta.
  const religar = [
    "pnpm install --frozen-lockfile",
    ...ligar,
    `{ test -f infra/uso/senha.ts || docker exec -u postgres ${banco} sh -c '${semSenha}'; }`,
    "pnpm uso:subir",
  ];
  const bloco = (passos: string[]) => passos.map((passo) => `    ${passo}`).join(" &&\n");
  return { banco: bloco(restaurar), codigo: bloco(religar) };
}

const COMMIT = /^[0-9a-f]{40}$/;

/** Anota de que commit a compilação saiu: é o que o serviço dela responde em `/api/saude`. */
export function anotarVersao(compilacao: string, raiz: string) {
  const { stdout } = spawnSync("git", ["-C", raiz, "rev-parse", "HEAD"], { encoding: "utf8" });
  const commit = stdout?.trim() ?? "";
  if (COMMIT.test(commit)) writeFileSync(join(compilacao, "commit"), commit);
}

/** Vazio numa compilação sem anotação: o serviço diz "desconhecida". */
export function versaoDaCompilacao(compilacao: string): { APP_VERSAO?: string } {
  const arquivo = join(compilacao, "commit");
  const commit = existsSync(arquivo) ? readFileSync(arquivo, "utf8") : "";
  return COMMIT.test(commit) ? { APP_VERSAO: commit } : {};
}
