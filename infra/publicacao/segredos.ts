/**
 * Procura segredo nos arquivos, no histórico do Git e no que é entregue ao navegador e ao Mac.
 * Diz onde e qual regra, e nunca o valor, nem um pedaço ou resumo dele.
 *
 * `node infra/publicacao/segredos.ts [raiz]`
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CABECALHO_DE_CHAVE, CORPO_DE_CHAVE, regraDaLinha } from "./lib/formatos.ts";

export interface Achado {
  /** Arquivo, precedido do commit quando veio do histórico. */
  onde: string;
  /** Zero quando o arquivo é recusado sem ser aberto. */
  linha: number;
  regra: string;
}

/**
 * Achado falso que já está no histórico e não se apaga sem reescrevê-lo. Só a linha exata, no
 * commit, no arquivo e pela regra anotados: não vale para os arquivos de hoje nem para o entregue.
 */
export interface Excecao {
  commit: string;
  arquivo: string;
  linha: number;
  regra: string;
  /** SHA-256 da linha inteira. */
  resumo: string;
  motivo: string;
}

const EXCECOES: Excecao[] = JSON.parse(
  readFileSync(new URL("./segredos-do-historico.json", import.meta.url), "utf8"),
);
const SEM_USO = "exceção de segredo que não casa mais com nada";

/** O que sai da máquina de quem compila: scripts, páginas prontas e mapas de código. */
const ENTREGUE: { pasta: string; extensoes: RegExp | null }[] = [
  { pasta: "apps/web/.next/static", extensoes: null },
  { pasta: "apps/web/.next/server", extensoes: /\.(map|html|rsc|body)$/ },
  { pasta: "apps/mac/pacote/dist", extensoes: null },
];

const AMBIENTE = "arquivo de ambiente no repositório";

/** `.env`, `.env.local` e semelhantes. O exemplo sem valores é feito para ser versionado. */
const deAmbiente = (arquivo: string) =>
  /^\.env(\..*)?$/.test(basename(arquivo)) && basename(arquivo) !== ".env.example";

function git(raiz: string, argumentos: string[], entrada?: string): Buffer {
  const saida = spawnSync("git", ["-C", raiz, ...argumentos], {
    input: entrada,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (saida.status !== 0) throw new Error(`git ${argumentos[0]} falhou.`);
  return saida.stdout;
}

function examinar(onde: string, texto: string, valores: string[]): Achado[] {
  const linhas = texto.split("\n");
  return linhas.flatMap((conteudo, i) => {
    let regra = regraDaLinha(conteudo);
    if (valores.some((valor) => conteudo.includes(valor)))
      regra = "valor de um segredo deste ambiente";
    else if (CABECALHO_DE_CHAVE.test(conteudo) && CORPO_DE_CHAVE.test(linhas[i + 1] ?? "")) {
      regra = "chave privada";
    }
    return regra ? [{ onde, linha: i + 1, regra }] : [];
  });
}

/** O que está na pasta e o que um `git add` levaria. O que o Git ignora não é aberto. */
function nosArquivos(raiz: string, valores: string[]): Achado[] {
  const lista = git(raiz, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  return [...new Set(lista.toString().split("\0").filter(Boolean))].flatMap((arquivo) => {
    if (deAmbiente(arquivo)) return [{ onde: arquivo, linha: 0, regra: AMBIENTE }];
    const caminho = join(raiz, arquivo);
    if (!existsSync(caminho) || !statSync(caminho).isFile()) return [];
    return examinar(arquivo, readFileSync(caminho, "utf8"), valores);
  });
}

/** Cada conteúdo que já entrou em algum commit, uma vez, e as mensagens dos commits. */
function noHistorico(raiz: string, valores: string[], excecoes: Excecao[]): Achado[] {
  if (git(raiz, ["rev-parse", "--is-shallow-repository"]).toString().trim() === "true") {
    throw new Error("Falta histórico: baixe o repositório inteiro antes de buscar segredos.");
  }
  const registro = git(raiz, [
    ...["-c", "core.quotePath=false", "log", "--all", "--reverse", "-m", "--raw"],
    ...["--no-renames", "--no-abbrev", "--format=%x01%H%x02%B%x02"],
  ]).toString();

  const conteudos = new Map<string, { onde: string; ambiente: boolean }>();
  const commits = new Set<string>();
  const usadas = new Set<Excecao>();
  const achados: Achado[] = [];
  for (const bloco of registro.split("\x01").slice(1)) {
    const [hash = "", mensagem = "", mudancas = ""] = bloco.split("\x02");
    const commit = hash.slice(0, 12);
    commits.add(commit);
    achados.push(...examinar(`${commit}:mensagem`, mensagem, valores));
    for (const linha of mudancas.split("\n")) {
      const mudanca = /^:+\d+ \d+ [0-9a-f]+ ([0-9a-f]+) \w+\t(.+)$/.exec(linha);
      const [, objeto = "", arquivo = ""] = mudanca ?? [];
      if (!mudanca || /^0+$/.test(objeto)) continue;
      const ambiente = deAmbiente(arquivo);
      const anterior = conteudos.get(objeto);
      // Se o mesmo conteúdo já esteve em um arquivo de ambiente, ele não é aberto.
      if (!anterior || (ambiente && !anterior.ambiente)) {
        conteudos.set(objeto, { onde: `${commit}:${arquivo}`, ambiente });
      }
    }
  }

  const abrir = [...conteudos].filter(([, { ambiente }]) => !ambiente).map(([objeto]) => objeto);
  for (const [, { onde, ambiente }] of conteudos) {
    if (ambiente) achados.push({ onde, linha: 0, regra: AMBIENTE });
  }
  const lote = git(raiz, ["cat-file", "--batch"], abrir.map((objeto) => `${objeto}\n`).join(""));
  let posicao = 0;
  for (const objeto of abrir) {
    const fimDoCabecalho = lote.indexOf("\n", posicao);
    const [, tipo, tamanho] = lote.toString("utf8", posicao, fimDoCabecalho).split(" ");
    const fim = fimDoCabecalho + 1 + Number(tamanho);
    if (tipo === "blob") {
      const texto = lote.toString("utf8", fimDoCabecalho + 1, fim);
      const linhas = texto.split("\n");
      for (const achado of examinar(conteudos.get(objeto)?.onde ?? objeto, texto, valores)) {
        const resumo = createHash("sha256")
          .update(linhas[achado.linha - 1] ?? "")
          .digest("hex");
        const aceita = excecoes.find(
          (e) =>
            `${e.commit}:${e.arquivo}` === achado.onde &&
            e.linha === achado.linha &&
            e.regra === achado.regra &&
            e.resumo === resumo,
        );
        if (aceita) usadas.add(aceita);
        else achados.push(achado);
      }
    }
    posicao = fim + 1;
  }
  // Cobra só a de um commit que está aqui: numa fotografia de um commit só não há o que casar.
  for (const e of excecoes) {
    if (commits.has(e.commit) && !usadas.has(e)) {
      achados.push({ onde: `${e.commit}:${e.arquivo}`, linha: e.linha, regra: SEM_USO });
    }
  }
  return achados;
}

function noEntregue(raiz: string, valores: string[]): Achado[] {
  return ENTREGUE.flatMap(({ pasta, extensoes }) => {
    const caminho = join(raiz, pasta);
    if (!existsSync(caminho)) return [];
    return readdirSync(caminho, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile() && (!extensoes || extensoes.test(item.name)))
      .flatMap((item) => {
        const arquivo = join(item.parentPath, item.name);
        return examinar(relative(raiz, arquivo), readFileSync(arquivo, "utf8"), valores);
      });
  });
}

/**
 * `valores` são segredos que quem chama conhece, e são procurados como estão. `partes` limita a
 * busca: depois de compilar, só o entregue é novo.
 */
export function buscarSegredos(
  pasta: string,
  {
    valores = [] as string[],
    partes = ["arquivos", "historico", "entregue"],
    excecoes = EXCECOES,
  } = {},
): Achado[] {
  const raiz = resolve(pasta);
  // Valor curto demais casaria com qualquer texto.
  const exatos = valores.filter((valor) => valor.length >= 8);
  return [
    ...(partes.includes("arquivos") ? nosArquivos(raiz, exatos) : []),
    ...(partes.includes("historico") ? noHistorico(raiz, exatos, excecoes) : []),
    ...(partes.includes("entregue") ? noEntregue(raiz, exatos) : []),
  ];
}

if (import.meta.main) {
  const raiz = process.argv[2] ?? fileURLToPath(new URL("../../", import.meta.url));
  const achados = buscarSegredos(raiz);
  for (const { onde, linha, regra } of achados) console.error(`✖ ${onde}:${linha} ${regra}`);
  if (achados.length) process.exitCode = 1;
  else console.log("Segredos: nenhum achado.");
}
