/**
 * As travas de instalar e remover: quando o recibo e o app não batem, nada é tocado.
 *
 * `docker`, `pnpm` e `node` são de mentira e só anotam a chamada, para o teste não alcançar
 * banco nenhum. A instalação de verdade tem um ensaio próprio, `instalacao-real.test.ts`.
 */
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import identidade from "../identidade.json" with { type: "json" };

export const APP_DO_MAC = fileURLToPath(new URL("../", import.meta.url));
export const ARQUIVO = `${identidade.arquivo}-teste`;
export const IDENTIFICADOR = `${identidade.identificador}.teste`;

export const plist = (campos: Record<string, string>) =>
  `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${Object.entries(campos)
    .map(([chave, valor]) => `<key>${chave}</key><string>${valor}</string>`)
    .join("")}</dict></plist>`;

/** Todo arquivo abaixo da pasta, com o conteúdo: para dizer que nada mudou. */
export function retrato(pasta: string): Record<string, string> {
  if (!existsSync(pasta)) return {};
  return Object.fromEntries(
    readdirSync(pasta, { recursive: true, encoding: "utf8" })
      .map((caminho) => join(pasta, caminho))
      .filter((caminho) => statSync(caminho).isFile())
      .map((caminho) => [caminho, readFileSync(caminho, "utf8")]),
  );
}

// Cada instalação de mentira leva cerca de um segundo, e há casos com quatro.
export const DEMORA = { timeout: 30_000 };

/** Todo arquivo de travas usa o mesmo bloco, e cada caso tem a sua pasta e os seus processos. */
export function travas(corpo: () => void) {
  describe.skipIf(process.platform !== "darwin")("travas da instalação", DEMORA, () => {
    cadaCasoComSuaPasta();
    corpo();
  });
}

export let pasta: string;

export let destino: string;

export let dados: string;

export let app: string;

export const filhos: ChildProcess[] = [];

/** Uma cópia só com o que os scripts leem: a compilação de mentira escreve nela. */
export let copia: string;

export const script = (nome: string) => join(copia, "apps/mac/scripts", nome);

export const ler = (arquivo: string) =>
  existsSync(arquivo) ? readFileSync(arquivo, "utf8").trim().split("\n") : [];

export const chamadas = () => ler(join(pasta, "chamadas"));

// No macOS, a primeira execução de um arquivo recém-escrito custa cerca de 150 ms, porque o sistema
// o examina, e as seguintes, menos de 10 ms. Por isso há um arquivo por conteúdo, ligado na pasta de
// cada caso: nenhum conteúdo leva o caminho dela, e ninguém escreve por cima de um comando ligado.
const GUARDADOS = join(tmpdir(), "instalacao-executaveis");

export function executavel(caminho: string, conteudo: string) {
  const guardado = join(GUARDADOS, createHash("sha256").update(conteudo).digest("hex"));
  if (!existsSync(guardado)) {
    mkdirSync(GUARDADOS, { recursive: true });
    const provisorio = `${guardado}.${randomUUID()}`;
    writeFileSync(provisorio, conteudo, { mode: 0o755 });
    renameSync(provisorio, guardado);
  }
  rmSync(caminho, { force: true });
  linkSync(guardado, caminho);
}

/** A pasta do caso, dita por quem está em `bin`, a partir do próprio caminho. */
const NA_PASTA = `P="\${0%/bin/*}"`;

export function deMentira(caminho: string, nome: string, saida = 0) {
  executavel(caminho, `#!/bin/sh\n${NA_PASTA}\necho "${nome} $*" >>"$P/chamadas"\nexit ${saida}\n`);
}

// O app só roda pelos scripts, chamados com `ambiente()`, que diz a pasta do caso.
const APP_DE_MENTIRA = '#!/bin/sh\necho "app $*" >>"$PASTA_DO_CASO/chamadas"\nexit 0\n';

export function criarApp(valor: string, onde = app) {
  mkdirSync(join(onde, "Contents/MacOS"), { recursive: true });
  mkdirSync(join(onde, "Contents/Resources"), { recursive: true });
  writeFileSync(join(onde, "Contents/Info.plist"), plist({ CFBundleIdentifier: IDENTIFICADOR }));
  writeFileSync(join(onde, "Contents/Resources/recibo"), valor);
  executavel(join(onde, `Contents/MacOS/${ARQUIVO}`), APP_DE_MENTIRA);
}

export function criarRecibo(campos: Record<string, string> = {}) {
  mkdirSync(dados, { recursive: true });
  writeFileSync(
    join(dados, "recibo.plist"),
    plist({
      valor: "valor-certo",
      app,
      identificador: IDENTIFICADOR,
      porta: "3999",
      portaDoBanco: "3998",
      projeto: "app-de-teste-de-mentira",
      processo: "",
      comando: "",
      inicio: "",
      copia: pasta,
      compilacao: "",
      ...campos,
    }),
  );
}

// A casa também é do teste: o app instalado de verdade neste Mac não pode entrar na conta.
export const ambiente = (mais: Record<string, string> = {}) => ({
  ...process.env,
  HOME: join(pasta, "casa"),
  PATH: `${join(pasta, "bin")}:${process.env.PATH}`,
  PASTA_DO_CASO: pasta,
  DESTINO: destino,
  DADOS: dados,
  ...mais,
});

export const rodar = (nome: string, mais: Record<string, string> = {}, ...argumentos: string[]) =>
  spawnSync("/bin/bash", [script(nome), ...argumentos], {
    encoding: "utf8",
    timeout: 30_000,
    env: ambiente(mais),
  });

// Nas fronteiras, um script encerrado no meio desfaz o que fazia e sai como se nada fosse: a lista
// de pontos ficaria menor, e o caso passaria provando menos. O prazo é folgado, e estourá-lo falha.
const PRAZO_DA_PASSAGEM = 120_000;

function rodarInteiro(nome: string, mais: Record<string, string> = {}, prazo = PRAZO_DA_PASSAGEM) {
  const saida = spawnSync("/bin/bash", [script(nome)], {
    encoding: "utf8",
    timeout: prazo,
    env: ambiente(mais),
  });
  if (saida.error) throw new Error(`${nome} foi encerrado pelo prazo de ${prazo} ms.`);
  return saida;
}

/** Como os ensaios apagam: sem terminal para responder, e dizendo isso. */
export const apagarTudo = (mais: Record<string, string> = {}) =>
  rodar("remover.sh", mais, "--apagar-dados", "--sem-perguntar");

/** Para, diz por quê e não toca em nada: nem arquivo, nem banco, nem processo. */
export function recusa(script: string, motivo: RegExp) {
  const antes = [retrato(destino), retrato(dados)];

  const saida = rodar(script);

  expect(saida.stderr).toMatch(motivo);
  expect(saida.stderr).toContain("Nada foi feito.");
  expect(saida.status).not.toBe(0);
  expect([retrato(destino), retrato(dados)]).toEqual(antes);
  expect(chamadas()).toEqual([]);
}

/** Um processo qualquer, com o comando e o início que o sistema diz dele. */
export function processoQualquer() {
  const filho = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
  filhos.push(filho);
  const dizer = (campo: string) =>
    execFileSync("/bin/ps", ["-o", `${campo}=`, "-p", String(filho.pid)], {
      encoding: "utf8",
      env: { LC_ALL: "C", TZ: "UTC0" },
    }).trim();
  return {
    filho,
    processo: String(filho.pid),
    comando: dizer("command"),
    inicio: dizer("lstart"),
  };
}

export const vivo = (filho: ChildProcess) =>
  spawnSync("/bin/ps", ["-p", String(filho.pid), "-o", "stat="], { encoding: "utf8" })
    .stdout.trim()
    .replace(/^Z.*/, "") !== "";

/**
 * Faz o instalar.sh chegar até o fim sem compilar nem subir nada de verdade: o banco
 * "responde", a compilação deixa a saída independente, o serviço é um processo que só espera e
 * o app "montado" é um arquivo com o recibo. Arquivos na pasta do teste provocam as falhas.
 */
export function instalacaoDeMentira() {
  const bin = join(pasta, "bin");
  const escrever = (nome: string, corpo: string) =>
    executavel(
      join(bin, nome),
      `#!/bin/sh\n${NA_PASTA}\necho "${nome} $*" >>"$P/chamadas"\n${corpo}\n`,
    );
  // O app que a montagem de mentira liga dentro de cada pacote que ela escreve.
  executavel(join(pasta, "app-de-mentira"), APP_DE_MENTIRA);
  // O banco de mentira é um arquivo, com o esquema numa linha e uma tarefa por linha. Cada versão
  // compilada leva o esquema que o repositório tinha: ela serve um banco do mesmo esquema, e um
  // mais novo enquanto o arquivo `quebra` não existir.
  const esquema = `esquema() { n=$(sed -n 's/^esquema //p' "$1" 2>/dev/null | tail -1); echo "\${n:-1}"; }
serve() {
  v=$(cat "$1/esquema" 2>/dev/null || echo 1); s=$(esquema "$2")
  [ "$v" -eq "$s" ] || { [ "$v" -lt "$s" ] && [ ! -e "$P/quebra" ]; }
}`;
  escrever(
    "node",
    `${esquema}
case "$*" in
*server.js)
  no_recibo() { plutil -extract "$1" raw -o - "$P/dados/recibo.plist" 2>/dev/null; }
  echo "$PORT $NEXT_TELEMETRY_DISABLED $(no_recibo versao) $(no_recibo porta)" >>"$P/subidas"
  pwd -P >>"$P/servidores"
  if { [ -e "$P/falha-servidor" ] && [ "$(wc -l <"$P/servidores")" -ge "$(cat "$P/falha-servidor")" ]; } ||
    { [ "$PORT" -lt 4000 ] && [ -e "$P/porta-real-falha" ]; }; then
    echo "999999|-|-" >"$P/porta-$PORT"; echo 999999 >>"$P/pids"; exit 1
  fi
  [ -e "$P/surdo" ] && trap '' TERM
  echo "$$ $(LC_ALL=C TZ=UTC0 ps -o lstart= -p $$ | sed 's/ *$//')" >>"$P/inicios"
  echo "$$|$(pwd -P)|$BANCO_SERVICO_URL" >"$P/porta-$PORT"
  echo $$ >>"$P/pids"
  # Ao receber TERM, vira outro comando com o mesmo número: não é mais o que se mandou encerrar.
  if [ -e "$P/muda" ]; then trap 'exec /bin/sleep 61' TERM; while :; do /bin/sleep 0.1; done; fi
  exec /bin/sleep 60 ;;
*conferir-servico.ts*)
  # O arquivo diz quantas conferências ainda falham.
  n=$(cat "$P/falha-conferencia" 2>/dev/null || echo 0)
  [ "$n" -gt 0 ] && { echo $((n - 1)) >"$P/falha-conferencia"; exit 1; }
  IFS='|' read -r pid pasta url <"$P/porta-\${2##*:}"
  [ -n "$url" ] || { echo "Conferência: /api/entrar respondeu 500." >&2; exit 1; }
  case "$url" in */prova) base="$P/prova" ;; *) base="$P/banco" ;; esac
  [ -e "$P/nova-nao-entra" ] && [ "$(cat "$pasta/server.js")" = "$(cat "$P/montagens")" ] && exit 1
  serve "$pasta" "$base" || exit 1
  case "$*" in *--gravar) echo "tarefa da conferência" >>"$base" ;; esac ;;
*"app-de-teste.ts restaurar "*)
  [ -e "$P/falha-restauracao" ] && exit 1
  [ -e "$P/dados/troca.plist" ] && echo "restaurou com o diário" >>"$P/chamadas"
  for copia; do :; done
  sed '1d;$d' "$copia" | grep . >"$P/banco"; : ;;
*"app-de-teste.ts ligar")
  [ -e "$P/sem-endereco" ] && exit 1
  echo "Serviço: postgresql://local" ;;
*"app-de-teste.ts copiar-para-prova")
  cp "$P/banco" "$P/prova" 2>/dev/null || : >"$P/prova"; echo "Serviço: postgresql://local/prova" ;;
*"app-de-teste.ts fim-da-prova") rm -f "$P/prova" ;;
*"app-de-teste.ts conferir")
  if [ -e "$P/conferencia" ]; then cat "$P/conferencia"
  elif [ "$(cat "$P/repo" 2>/dev/null || echo 1)" -gt "$(esquema "$P/banco")" ]; then
    echo "FALTA: 999999999999_m$(cat "$P/repo").sql"
  fi ;;
*"app-de-teste.ts apagar")
  [ -e "$P/interrompe-limpeza" ] && { kill -INT 0; kill -HUP 0; sleep 1; }; : ;;
*"app-de-teste.ts atualizar")
  [ -e "$P/falha-migracao" ] && { echo "MIGRACAO: 999999999999_quebrada.sql" >&2; exit 1; }
  echo "diário na migração: $(plutil -extract copia raw -o - "$P/dados/troca.plist" 2>/dev/null)" >>"$P/chamadas"
  { grep -v '^esquema ' "$P/banco" 2>/dev/null; echo "esquema $(cat "$P/repo" 2>/dev/null || echo 1)"; } >"$P/banco.novo"
  mv "$P/banco.novo" "$P/banco"
  echo "Serviço: postgresql://local" ;;
*app-de-teste.ts*) echo "Serviço: postgresql://local" ;;
esac`,
  );
  escrever(
    "pnpm",
    `pid=$(plutil -extract processo raw -o - "$P/dados/recibo.plist" 2>/dev/null)
[ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && echo "compilou com o serviço no ar" >>"$P/chamadas"
[ -e "$P/falha-compilacao" ] && { echo "erro de sintaxe provocado"; exit 1; }
[ -e "$P/interrompe" ] && { kill -INT 0; sleep 2; }
echo "telemetria na compilação: $NEXT_TELEMETRY_DISABLED" >>"$P/chamadas"
mkdir -p .next/standalone/apps/web/.next .next/static
# Cada compilação tem um número, que vai no serviço e no app montado.
n=$(($(cat "$P/montagens" 2>/dev/null || echo 0) + 1))
echo $n >"$P/montagens"
echo $n >.next/standalone/apps/web/server.js
cat "$P/repo" 2>/dev/null >.next/standalone/apps/web/esquema || echo 1 >.next/standalone/apps/web/esquema
echo estatico >.next/static/a.js
[ -e "$P/fora" ] && ln -s /etc/hosts .next/standalone/apps/web/fora
exit 0`,
  );
  // Atende quando o serviço daquela porta já se registrou e segue vivo. Na porta de verdade, uma
  // pessoa grava assim que ele atende: nada disso pode sumir depois.
  escrever(
    "curl",
    `${esquema}
for origem; do :; done
porta=\${origem##*:}; porta=\${porta%%/*}
[ -e "$P/mudo" ] && { /bin/sleep 0.05; exit 1; }
i=0
while [ $i -lt 100 ]; do
  if IFS='|' read -r pid pasta url 2>/dev/null <"$P/porta-$porta"; then
    [ "$pid" = 999999 ] && exit 1
    case "$(ps -o command= -p "$pid" 2>/dev/null)" in
    *"sleep 6"*) break ;;
    ?*) [ -e "$P/muda" ] && break ;;
    esac
  fi
  /bin/sleep 0.02; i=$((i + 1))
done
[ $i -lt 100 ] || exit 1
if [ "$porta" -lt 4000 ] && [ -n "$url" ] && serve "$pasta" "$P/banco"; then
  echo "tarefa gravada na porta $porta por $pid" | tee -a "$P/gravadas" >>"$P/banco"
fi`,
  );
  escrever("open", "exit 0");
  escrever(
    "docker",
    `case "$*" in
*pg_dump*)
  echo 'começo da cópia'
  [ -e "$P/falha-copia" ] && exit 1
  [ -e "$P/interrompe-copia" ] && { kill -INT 0; sleep 2; }
  cat "$P/banco" 2>/dev/null
  echo; echo fim ;;
*pg_restore*--file=-*) cat ;;
*pg_restore*) cat >/dev/null ;;
*psql*) echo 3 ;;
esac`,
  );
  // O construir.sh é chamado como `bash construir.sh ... --identificador I ... --destino D`.
  escrever(
    "bash",
    `while [ $# -gt 0 ]; do case "$1" in --conta) c=$2;; --recibo) v=$2;; --destino) d=$2;; --identificador) i=$2;; esac; shift; done
mkdir -p "$d/${ARQUIVO}.app/Contents/Resources" "$d/${ARQUIVO}.app/Contents/MacOS"
ln -f "$P/app-de-mentira" "$d/${ARQUIVO}.app/Contents/MacOS/${ARQUIVO}"
cp "$P/montagens" "$d/${ARQUIVO}.app/Contents/Resources/montagem"
cp "$c" "$d/${ARQUIVO}.app/Contents/Resources/ensaio.json"
printf '%s' "$v" >"$d/${ARQUIVO}.app/Contents/Resources/recibo"
printf '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>%s</string></dict></plist>' "$i" >"$d/${ARQUIVO}.app/Contents/Info.plist"`,
  );
}

export const provocar = (nome: string, conteudo = "") => writeFileSync(join(pasta, nome), conteudo);

/**
 * Só no teste, o laço com que o encerrar do comum.sh espera dez segundos pelo TERM passa a dar
 * um décimo das voltas. O prazo de verdade tem o seu caso, que cronometra o remover.sh.
 * Devolve como voltar ao de verdade.
 */
export function encurtarEsperaDoEncerrar() {
  const seq = join(pasta, "bin/seq");
  executavel(
    seq,
    '#!/bin/sh\n[ "$1 $2" = "1 170" ] && exec /usr/bin/seq 1 17\nexec /usr/bin/seq "$@"\n',
  );
  return () => rmSync(seq);
}

/** A troca do app falha, com o resto já feito. */
export function falharNaTroca() {
  executavel(
    join(pasta, "bin/mv"),
    '#!/bin/sh\ncase "$1" in */.*.novo) echo "falha provocada" >&2; exit 1;; esac\nexec /bin/mv "$@"\n',
  );
}

export const semPortas = { PORTA: "3991", PORTA_DO_BANCO: "3992" };

export const noRecibo = (chave: string) =>
  execFileSync(
    "/usr/bin/plutil",
    ["-extract", chave, "raw", "-o", "-", join(dados, "recibo.plist")],
    { encoding: "utf8" },
  ).trim();

export const noAr = (pid: string) => spawnSync("/bin/ps", ["-p", pid, "-o", "pid="]).status === 0;

export const versoes = () => readdirSync(join(dados, "versoes")).sort();

export const paradas = () => chamadas().filter((c) => c === "compilou com o serviço no ar").length;

/** Uma instalação pronta, e o que dela uma atualização que falha não pode mudar. */
export function instalada() {
  instalacaoDeMentira();
  const saida = rodar("instalar.sh", semPortas);
  expect(saida.status, saida.stderr).toBe(0);
  const antes = {
    destino: retrato(destino),
    versao: noRecibo("versao"),
    porta: noRecibo("porta"),
    processo: noRecibo("processo"),
  };
  expect(noAr(antes.processo)).toBe(true);
  return antes;
}

/** Três linhas, sem rastro: o que falhou, que nada se perdeu e se a anterior voltou. */
export function falhou(
  saida: { status: number | null; stderr: string },
  antes: ReturnType<typeof instalada>,
  etapa: RegExp,
  volta: RegExp,
) {
  expect(saida.status).not.toBe(0);
  const linhas = saida.stderr.trim().split("\n");
  expect(linhas, saida.stderr).toHaveLength(3);
  expect(linhas[0]).toMatch(etapa);
  expect(linhas[0]).toContain(join(dados, "falha.log"));
  expect(linhas[1]).toMatch(/^Nada foi perdido/);
  expect(linhas[2]).toMatch(volta);
  expect(retrato(destino)).toEqual(antes.destino);
  expect(readdirSync(destino)).toEqual([`${ARQUIVO}.app`]);
  expect([noRecibo("versao"), noRecibo("porta")]).toEqual([antes.versao, antes.porta]);
  expect(versoes()).toEqual([antes.versao]);
  expect(chamadas().filter((c) => c.endsWith("apagar"))).toEqual([]);
}

export const registro = () => readFileSync(join(dados, "falha.log"), "utf8");

export const copias = () =>
  existsSync(join(dados, "copias")) ? readdirSync(join(dados, "copias")).sort() : [];

export const migracaoAplicada = () =>
  chamadas().some((c) => c.endsWith("app-de-teste.ts atualizar"));

export const comMigracaoNova = () => provocar("conferencia", "FALTA: 999999999999_nova.sql\n");

export const pedidosAoBanco = () =>
  chamadas()
    .filter((c) => /app-de-teste\.ts (criar|apagar)$/.test(c))
    .map((c) => c.split(" ").at(-1));

/** O identificador que a instalação gravou no recibo e no app. */
export function identificadorInstalado(onde: { destino: string; dados: string }) {
  const ler = (arquivo: string, chave: string) =>
    execFileSync("/usr/bin/plutil", ["-extract", chave, "raw", "-o", "-", arquivo], {
      encoding: "utf8",
    }).trim();
  const noRecibo = ler(join(onde.dados, "recibo.plist"), "identificador");
  const info = join(onde.destino, `${ARQUIVO}.app/Contents/Info.plist`);
  expect(ler(info, "CFBundleIdentifier")).toBe(noRecibo);
  return noRecibo;
}

/** O Docker perdeu o contêiner, e o volume, com as tarefas, ficou. */
export function soOVolume() {
  executavel(
    join(pasta, "bin/node"),
    `#!/bin/sh\n${NA_PASTA}\necho "node $*" >>"$P/chamadas"\ncase "$*" in *situacao) echo "só o volume";; esac\n`,
  );
  criarApp("valor-certo");
  criarRecibo();
  mkdirSync(join(dados, "copias"));
  writeFileSync(join(dados, "copias", "20270101T000000Z-1.dump"), "cópia");
}

export const apagou = () => chamadas().filter((c) => c.endsWith("app-de-teste.ts apagar")).length;

/** A troca falha depois de o banco já ter sido migrado. */
export function migradaEFalha() {
  const antes = instalada();
  comMigracaoNova();
  falharNaTroca();
  return antes;
}

export const conferencias = () => chamadas().filter((c) => c.includes("conferir-servico.ts"));

export const restauracoes = () =>
  chamadas().filter((c) => c.includes("app-de-teste.ts restaurar "));

/** Duas tarefas da pessoa: nenhuma falha e nenhum corte pode levá-las. */
export const comTarefas = () => {
  provocar("banco", "tarefa um\ntarefa dois\nesquema 1\n");
  provocar("gravadas");
};

export const esquemaDoBanco = () =>
  Number(
    ler(join(pasta, "banco"))
      .findLast((linha) => linha.startsWith("esquema "))
      ?.slice(8) ?? 1,
  );

/** O repositório ganha uma migração que o banco ainda não tem. */
export const migracaoNova = () => provocar("repo", String(esquemaDoBanco() + 1));

/** O endereço que o banco de mentira dá ao serviço, e o que ele recebeu na porta. */
export const BANCO_DO_SERVICO = "postgresql://local";
export const bancoDoServico = () =>
  readFileSync(join(pasta, `porta-${noRecibo("porta")}`), "utf8")
    .trim()
    .split("|")[2];

// O sinal 0 só pergunta se o número existe, sem abrir processo. A lista de serviços já ligados
// cresce a cada corte, e um `ps` por linha custava mais que o próprio corte.
function existe(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

/** Os serviços de mentira que estão rodando agora: o número existe e o início é o que se anotou. */
export const vivos = () =>
  ler(join(pasta, "inicios")).flatMap((linha) => {
    const corte = linha.indexOf(" ");
    const pid = linha.slice(0, corte);
    return existe(Number(pid)) && inicioDe(pid) === linha.slice(corte + 1) ? [pid] : [];
  });

/**
 * O que vale depois de qualquer falha ou corte: app, serviço, recibo e banco na mesma versão, um
 * serviço só, e nenhuma tarefa a menos, inclusive as gravadas pela porta de verdade.
 */
export function quatroVersoes() {
  const versao = noRecibo("versao");
  const texto = (arquivo: string) => readFileSync(arquivo, "utf8").trim();
  const servico = join(dados, "versoes", versao, "apps/web");
  expect(texto(join(app, "Contents/Resources/montagem")), "app").toBe(
    texto(join(servico, "server.js")),
  );
  const doApp = JSON.parse(texto(join(app, "Contents/Resources/ensaio.json"))) as { api: string };
  expect(doApp.api, "a porta que o app chama").toBe(`http://127.0.0.1:${noRecibo("porta")}`);
  const processo = noRecibo("processo");
  expect(vivos(), "um serviço só, o do recibo").toEqual([processo]);
  const [pid, deOnde, banco] = texto(join(pasta, `porta-${noRecibo("porta")}`)).split("|");
  expect([pid, deOnde], "serviço").toEqual([processo, realpathSync(servico)]);
  expect(banco, "o banco do serviço").toBe(BANCO_DO_SERVICO);
  expect(esquemaDoBanco(), "banco").toBe(Number(texto(join(servico, "esquema"))));
  const linhas = ler(join(pasta, "banco"));
  for (const tarefa of ["tarefa um", "tarefa dois", ...ler(join(pasta, "gravadas"))]) {
    if (tarefa) expect(linhas, "tarefas").toContain(tarefa);
  }
  expect(readdirSync(destino)).toEqual([`${ARQUIVO}.app`]);
  expect(existsSync(join(dados, "troca.plist")), "diário").toBe(false);
}

/** O script morre sem aviso bem na hora de pôr o app novo no lugar. */
export function cortarNaTroca() {
  executavel(
    join(pasta, "bin/mv"),
    '#!/bin/sh\ncase "$1" in */.*.novo) kill -9 $PPID ;; esac\nexec /bin/mv "$@"\n',
  );
}

type Sinal = "TERM" | "KILL";
/** Onde cortar: antes da enésima vez que o instalar.sh chega a esta linha, contada da marca. */
export interface Ponto {
  vez: number;
  comando: string;
}

/**
 * O gancho DEBUG que o shell roda antes de cada comando do instalar.sh, de dentro e de fora das
 * funções, a partir da marca: a parada do serviço, na ida, ou o começo da arrumação, na volta.
 */
function comGancho(marca: string, porta: string, antes: string, corpo: string, prazo?: number) {
  const gancho = join(pasta, "gancho.sh");
  writeFileSync(
    gancho,
    `set -T
corte_nl=$'\\n' corte_armado=""
${antes}
trap 'if [ "$BASH_SUBSHELL" = 0 ]; then
  case "$BASH_COMMAND" in *"${marca}"*) corte_armado=1;; esac
  if [ -n "$corte_armado" ]; then
    corte_linha="\${BASH_COMMAND%%$corte_nl*}"
    ${corpo}
  fi
fi' DEBUG
`,
  );
  return rodarInteiro("instalar.sh", { ...semPortas, PORTA: porta, BASH_ENV: gancho }, prazo);
}

/**
 * Roda uma atualização inteira anotando onde cortar: um ponto a cada vez que muda o que um corte
 * deixaria para trás. É o disco, o banco e os serviços no ar e, no TERM, também o que a arrumação
 * lê das variáveis do shell. Entre dois pontos anotados, cortar é o mesmo teste. Ninguém escolhe.
 */
export function pontosDeCorte(sinal: Sinal, marca: string, porta: string, prazo?: number): Ponto[] {
  const variaveis =
    sinal === "TERM"
      ? 'echo "$' +
        "{pronto-}|$" +
        "{parou-}|$" +
        "{criou_app-}|$" +
        "{copia:+copia}|$" +
        "{endereco:+endereco}|$" +
        '{servico_ligado:+ligado}"'
      : ":";
  rmSync(join(pasta, "pontos"), { force: true });
  rmSync(join(pasta, "ditos"), { force: true });
  comGancho(
    marca,
    porta,
    `corte_ultimo=""
corte_estado() {
  # O que não existe ainda não pode derrubar o script que roda com set -e e pipefail.
  {
    set +e
    cd "${pasta}" || return
    cat dados/recibo.plist dados/troca.plist banco Aplicativos/*.app/Contents/Resources/montagem \\
      Aplicativos/.*/Contents/Resources/montagem
    ls -A Aplicativos dados dados/versoes dados/copias dados/montagem
    [ -e prova ] && echo prova
    corte_processo=$(plutil -extract processo raw -o - dados/recibo.plist)
    for corte_pid in $corte_processo \${servico_ligado-}; do ps -o stat= -p "$corte_pid" | grep -v "^Z" >/dev/null && echo vivo; done
    ${variaveis}
    cd - >/dev/null
  } 2>/dev/null | cksum
}`,
    `printf "%s\\n" "$corte_linha" >>"${pasta}/ditos"
    corte_agora=$(corte_estado)
    if [ "$corte_agora" != "$corte_ultimo" ]; then
      corte_ultimo="$corte_agora"
      printf "%s\\t%s\\n" "$(grep -cxF -- "$corte_linha" "${pasta}/ditos")" "$corte_linha" >>"${pasta}/pontos"
    fi`,
    prazo,
  );
  return ler(join(pasta, "pontos")).map((linha) => {
    const corte = linha.indexOf("\t");
    return { vez: Number(linha.slice(0, corte)), comando: linha.slice(corte + 1) };
  });
}

/** Roda a atualização e manda o sinal no ponto pedido. */
export function interromper(sinal: Sinal, ponto: Ponto, marca: string, porta: string) {
  rmSync(join(pasta, "interrompeu"), { force: true });
  writeFileSync(join(pasta, "alvo"), ponto.comando);
  const saida = comGancho(
    marca,
    porta,
    `corte_vezes=0 corte_alvo="$(cat "${pasta}/alvo")"`,
    `if [ "$corte_linha" = "$corte_alvo" ]; then
      corte_vezes=$((corte_vezes + 1))
      if [ "$corte_vezes" = ${ponto.vez} ]; then corte_armado=""; : >"${pasta}/interrompeu"; kill -${sinal} $$; fi
    fi`,
  );
  return { saida, interrompeu: existsSync(join(pasta, "interrompeu")) };
}

/**
 * Faz o que a tela mandou depois de um corte. Sem tela, como num Mac desligado, a pessoa abre o
 * app; se abrir.sh mandar terminar com instalar.sh, ela termina.
 */
export function seguirATela(saida: { stdout: string; stderr: string }) {
  const tela = `${saida.stdout}${saida.stderr}`;
  if (tela.includes("voltou ao ar")) return;
  if (!tela.includes("instalar.sh")) {
    const aberto = rodarInteiro("abrir.sh");
    if (aberto.status === 0) return;
    expect(aberto.stderr).toContain("instalar.sh");
  }
  const terminado = rodarInteiro("instalar.sh", { PORTA_DO_BANCO: "3992" });
  if (terminado.status !== 0) expect(terminado.stderr).toContain("voltou ao ar");
}

const PROVA_DA_NOVA = 'passo "conferir a versão nova" conferir_em_prova "$nova"';

/**
 * Os cenários da troca do app: o sinal, a marca do instalar.sh de onde começa a contar e em
 * quantas fatias os cortes se dividem. Cada fatia tem o seu arquivo, em `troca/`, para rodarem ao
 * mesmo tempo; o número segue o peso do cenário, e a retomada roda uma instalação a mais por corte.
 */
export const CENARIOS = {
  "TERM na ida": ["TERM", "parar o serviço anterior", 4],
  "KILL na ida": ["KILL", "parar o serviço anterior", 3],
  "TERM na volta": ["TERM", "INT TERM HUP PIPE", 3],
  "KILL na volta": ["KILL", "INT TERM HUP PIPE", 3],
  "TERM na retomada": ["TERM", "exigir_destino_sem_link", 6],
  "KILL na retomada": ["KILL", "exigir_destino_sem_link", 6],
  "TERM na volta da retomada": ["TERM", "INT TERM HUP PIPE", 4],
  "KILL na volta da retomada": ["KILL", "INT TERM HUP PIPE", 4],
} as const;

export function fronteiraDaTroca(cenario: keyof typeof CENARIOS, fatia: number) {
  const [sinal, marca, fatias] = CENARIOS[cenario];
  const sentido = cenario.slice(cenario.indexOf(" ") + 1);
  const nome = `${sinal} em qualquer comando ${sentido}, fatia ${fatia} de ${fatias}`;
  it(`${nome}: o que a tela manda rodar deixa as quatro versões iguais`, {
    timeout: 300_000,
  }, () => {
    instalada();
    comTarefas();
    // A anterior não funciona no banco migrado: na volta, a cópia é restaurada.
    provocar("quebra");
    /** Uma atualização nova, sempre com migração pendente e porta diferente da de agora. */
    const preparar = () => {
      migracaoNova();
      const outra = () => (noRecibo("porta") === "3991" ? "3995" : "3991");
      if (sentido.includes("retomada")) {
        // Uma atualização cortada depois de migrar: é a execução seguinte que se corta.
        const depois = { vez: 1, comando: PROVA_DA_NOVA };
        expect(interromper("KILL", depois, "parar o serviço anterior", outra()).interrompeu).toBe(
          true,
        );
      }
      if (sentido.includes("volta")) provocar("nova-nao-entra");
      return outra();
    };
    const pontos = pontosDeCorte(sinal, marca, preparar());
    quatroVersoes();
    let cortes = 0;
    for (const ponto of pontos.filter((_, indice) => indice % fatias === fatia - 1)) {
      const porta = preparar();
      const { saida, interrompeu } = interromper(sinal, ponto, marca, porta);
      // Quem roda o que a tela mandou já tem a versão corrigida.
      rmSync(join(pasta, "nova-nao-entra"), { force: true });
      if (!interrompeu) continue;
      cortes += 1;
      try {
        seguirATela(saida);
        quatroVersoes();
      } catch (erro) {
        const onde = `antes de "${ponto.comando}", vez ${ponto.vez}`;
        throw new Error(`${onde}: ${saida.stderr}\n${(erro as Error).message}`);
      }
    }
    appendFileSync(
      join(tmpdir(), "fronteiras-da-troca.log"),
      `${cenario} ${fatia}/${fatias}: ${pontos.length} pontos, ${cortes} cortes\n`,
    );
    // A marca armou e a passagem seguiu até o fim.
    expect(pontos.length).toBeGreaterThan(15);
    expect(cortes).toBeGreaterThan(3);
  });
}

/** O remover.sh num terminal de verdade, respondendo o que a pessoa digitaria. */
export function noTerminal(resposta: string) {
  const roteiro = join(pasta, "responder.exp");
  writeFileSync(
    roteiro,
    `set timeout 20
spawn /bin/bash [lindex $argv 0] --apagar-dados
expect "digite"
send -- "[lindex $argv 1]\\r"
expect eof
exit [lindex [wait] 3]
`,
  );
  return spawnSync("/usr/bin/expect", [roteiro, script("remover.sh"), resposta], {
    encoding: "utf8",
    env: ambiente(),
  });
}

/** O início de um processo, como o `ps` o diz; vazio quando ele não existe. */
export const inicioDe = (pid: string) =>
  spawnSync("/bin/ps", ["-o", "lstart=", "-p", pid], {
    encoding: "utf8",
    env: { LC_ALL: "C", TZ: "UTC0" },
  }).stdout.trim();

/**
 * Encerra os serviços de mentira que o caso deixou no ar. O número de um processo é reusado, e
 * neste Mac pode já ser de outro programa: só sai o que tem o início que o próprio serviço anotou.
 */
export function encerrarOsDeMentira(onde: string) {
  for (const linha of ler(join(onde, "inicios"))) {
    const pid = linha.slice(0, linha.indexOf(" "));
    if (existe(Number(pid)) && inicioDe(pid) === linha.slice(linha.indexOf(" ") + 1)) {
      try {
        process.kill(Number(pid), "SIGKILL");
      } catch {
        // Saiu entre a conferência e o sinal.
      }
    }
  }
}

function cadaCasoComSuaPasta() {
  beforeEach(() => {
    pasta = mkdtempSync(join(tmpdir(), "instalacao-"));
    destino = join(pasta, "Aplicativos");
    dados = join(pasta, "dados");
    app = join(destino, `${ARQUIVO}.app`);
    copia = join(pasta, "copia");
    mkdirSync(join(copia, "apps/web"), { recursive: true });
    cpSync(join(APP_DO_MAC, "scripts"), join(copia, "apps/mac/scripts"), { recursive: true });
    copyFileSync(join(APP_DO_MAC, "identidade.json"), join(copia, "apps/mac/identidade.json"));
    // A cópia do repositório, com as dependências instaladas.
    mkdirSync(join(copia, "node_modules"));
    mkdirSync(join(pasta, "bin"), { recursive: true });
    deMentira(join(pasta, "bin/docker"), "docker");
    deMentira(join(pasta, "bin/node"), "node");
    deMentira(join(pasta, "bin/pnpm"), "pnpm", 1);
  });

  afterEach(() => {
    for (const filho of filhos.splice(0)) filho.kill("SIGKILL");
    encerrarOsDeMentira(pasta);
    rmSync(pasta, { recursive: true, force: true });
  });
}
