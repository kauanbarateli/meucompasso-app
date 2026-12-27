/**
 * O contêiner do Postgres desta cópia do repositório. Todo comando do Docker passa por aqui,
 * para cada cópia agir só no próprio: o nome do projeto sai da pasta, e a porta, sem
 * `BANCO_PORTA`, é a que o Docker escolher.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type BancoLocal, exigirBancoLocal } from "../../packages/testes/banco-local.ts";

const RAIZ = fileURLToPath(new URL("../../", import.meta.url));
const COMPOSICAO = fileURLToPath(new URL("./compose.yaml", import.meta.url));
/** Rótulo do contêiner com a raiz da cópia que o criou. */
const ROTULO = "banco.raiz";

export type Docker = (
  argumentos: string[],
  variaveis: NodeJS.ProcessEnv,
) => { status: number | null; stdout: string; stderr: string };

const dockerDaMaquina: Docker = (argumentos, variaveis) => {
  const saida = spawnSync("docker", argumentos, { encoding: "utf8", env: variaveis });
  return {
    status: saida.status,
    stdout: saida.stdout,
    stderr: saida.stderr ?? String(saida.error),
  };
};

/** O fim do nome da pasta, para reconhecer, e um resumo do caminho inteiro, para não repetir. */
export function nomeDoProjeto(raiz: string): string {
  const caminho = resolve(raiz);
  const pasta = basename(caminho)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(-24)
    .replace(/^-+|-+$/g, "");
  const resumo = createHash("sha256").update(caminho).digest("hex").slice(0, 8);
  return ["banco", pasta, resumo].filter(Boolean).join("-");
}

export function conteiner({
  raiz = RAIZ,
  ambiente = process.env,
  docker = dockerDaMaquina,
  /** Arquivos do Compose que acrescentam ao de sempre, como um volume com nome. */
  composicoes = [] as string[],
} = {}) {
  const copia = resolve(raiz);
  const projeto = ambiente.BANCO_PROJETO || nomeDoProjeto(copia);
  const portaPedida = ambiente.BANCO_PORTA ?? "";
  const variaveis = {
    ...ambiente,
    BANCO_PROJETO: projeto,
    BANCO_PORTA: portaPedida,
    BANCO_RAIZ: copia,
  };

  function rodar(argumentos: string[]): string {
    const saida = docker(argumentos, variaveis);
    if (saida.status !== 0) {
      throw new Error(`docker ${argumentos[0]} falhou no projeto ${projeto}:\n${saida.stderr}`);
    }
    return saida.stdout;
  }

  // `--env-file` vazio: o Compose não lê arquivo de ambiente nenhum.
  const compose = (...argumentos: string[]) =>
    rodar([
      "compose",
      "--env-file",
      "/dev/null",
      "--project-name",
      projeto,
      ...[COMPOSICAO, ...composicoes].flatMap((arquivo) => ["-f", arquivo]),
      ...argumentos,
    ]);

  /**
   * Uma regra só: nada se faz com contêiner que não traga o rótulo desta cópia. Com o mesmo
   * `BANCO_PROJETO` em duas, uma usaria ou apagaria o banco da outra. O nome não prova nada.
   */
  function conferirDono() {
    // Ao Docker, e não ao `compose ps`, que esconde contêiner sem os rótulos internos dele.
    const filtro = `label=com.docker.compose.project=${projeto}`;
    const ids = rodar(["ps", "--all", "--quiet", "--filter", filtro]).split("\n").filter(Boolean);
    for (const id of ids) {
      const formato = `{{.Name}}\t{{index .Config.Labels "${ROTULO}"}}`;
      const [nome = "", dono = ""] = rodar(["inspect", "--format", formato, id])
        .replace(/\r?\n$/, "")
        .split("\t");
      if (dono === copia) continue;
      const conteiner = nome.replace(/^\//, "");
      throw new Error(
        dono
          ? `Recusado: o contêiner ${conteiner}, do projeto ${projeto}, é da cópia em ${dono}. ` +
              "Rode o comando naquela pasta, ou escolha outro BANCO_PROJETO: sem a variável, cada cópia tem o seu."
          : `Recusado: o contêiner ${conteiner}, do projeto ${projeto}, não diz de qual cópia é. ` +
              "Escolha outro BANCO_PROJETO. Se ele é seu e os dados não importam, apague-o você: " +
              `docker rm --force --volumes ${conteiner}`,
      );
    }
  }

  /** Todo comando do Compose passa por aqui, depois de conferido o dono. */
  function composicao(...argumentos: string[]): string {
    conferirDono();
    return compose(...argumentos);
  }

  const listar = (...filtro: string[]) => composicao("ps", ...filtro, "--quiet").trim() !== "";

  /** Onde o contêiner atende agora, ou `null` se não está no ar. A porta muda a cada subida. */
  function endereco(): BancoLocal | null {
    if (!listar("--status", "running")) return null;
    const porta = composicao("port", "banco", "5432").trim().split(":").at(-1);
    return exigirBancoLocal(`postgresql://postgres@127.0.0.1:${porta}/postgres`);
  }

  /** Liga, ou espera ficar pronto, e devolve o endereço. */
  function ligar(...opcoes: string[]): BancoLocal {
    composicao("up", "--detach", "--wait", ...opcoes);
    const banco = endereco();
    if (!banco) throw new Error(`O contêiner do projeto ${projeto} não ficou no ar.`);
    return banco;
  }

  /** Se há contêiner deste projeto, no ar ou parado. */
  const existe = () => listar("--all");
  /** Se ficou volume deste projeto: os dados sobrevivem a um contêiner apagado. */
  const temVolume = () => {
    const filtro = `label=com.docker.compose.project=${projeto}`;
    return rodar(["volume", "ls", "--quiet", "--filter", filtro]).trim() !== "";
  };
  const parar = () => void composicao("stop");
  /** Remove o contêiner, a rede e os dados. */
  const apagar = () => void composicao("down", "--volumes");
  const recriar = () => {
    apagar();
    return ligar();
  };

  /**
   * Para quem usa e devolve, como a suíte: `desligar` desfaz só o que esta chamada fez.
   * Contêiner que já existia pode guardar o ambiente de desenvolvimento, então só para.
   */
  function usar(): { banco: BancoLocal; desligar: (() => void) | null } {
    const noAr = endereco();
    if (noAr) {
      if (portaPedida && String(noAr.porta) !== portaPedida) {
        throw new Error(
          `O contêiner ${projeto} está no ar na porta ${noAr.porta}, e BANCO_PORTA pede ${portaPedida}. ` +
            "Pare-o com `pnpm banco:parar` ou tire a variável.",
        );
      }
      return { banco: ligar("--no-recreate"), desligar: null };
    }
    const existia = listar("--all");
    const desligar = existia ? parar : apagar;
    return { banco: ligar(), desligar };
  }

  return { projeto, composicao, endereco, existe, temVolume, ligar, usar, parar, apagar, recriar };
}
