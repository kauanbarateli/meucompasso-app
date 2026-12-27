/**
 * Única porta para o CLI do Neon. Os comandos que existem aqui são os autorizados em PR-03:
 * listar e ver branches, criar, criar um papel e um banco, ler o endereço, voltar no tempo e
 * apagar. Não há como pedir outro, e todos levam o projeto e a branch escritos.
 *
 * Armadilha: sem `--branch`, `roles create` e `databases create` agem na branch padrão, que é
 * a produção. Por isso a porta só monta uma escrita, ou um endereço, quando valem juntas: o
 * nome do projeto informado é o que o Neon dá ao `--projeto`; o id é de uma branch que esta
 * execução criou (ou, só para apagar, do registro de recuperação); e a lista atual do Neon
 * mostra essa branch com a cara do que a ferramenta cria (`divergencia`). Nenhum id de
 * produção fica escrito aqui.
 */
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { inspect } from "node:util";

export const PREFIXO = "pr-03-";
/** Data, hora e a parte sorteada; a cópia da volta no tempo leva `-antesN`. */
const FORMATO = /^pr-03-\d{8}-\d{4}-[0-9a-f]{4}(-antes\d+)?$/;
/** Folga para a diferença entre o relógio deste Mac e o do Neon. */
const FOLGA_DO_RELOGIO_MS = 60_000;
/**
 * O único papel e o único banco de que se pede endereço, criados na temporária. O herdado traz
 * a senha e os dados da produção, e ninguém o lê.
 */
export const PAPEL = "ensaio_pr03";
export const BANCO = "ensaio_pr03";

export class Recusa extends Error {
  constructor(motivo: string) {
    super(`Recusado: ${motivo}.`);
    this.name = "Recusa";
  }
}

/** Uma branch em que a porta pode escrever: a que esta execução criou, ou a do registro. */
export interface Posse {
  id: string;
  nome: string;
  /** Quando o pedido foi anotado: a branch não pode ser mais velha. */
  desde: string;
  /** O nome da criação a que pertence: a cópia da volta no tempo é da mesma. */
  familia: string;
  /** Os nomes que essa criação pediu ao Neon: fora deles, nada é dela. */
  pedidos: readonly string[];
  /** Veio do registro de recuperação: serve só para apagar. */
  soLimpar: boolean;
}

export interface Saida {
  codigo: number;
  saida: string;
  erro: string;
}

export type Executar = (argumentos: readonly string[]) => Promise<Saida>;

export interface Ramo {
  id: string;
  project_id?: string;
  name: string;
  default?: boolean;
  primary?: boolean;
  protected?: boolean;
  parent_id?: string;
  created_at?: string;
  compute_time_seconds?: number;
  active_time_seconds?: number;
  data_transfer_bytes?: number;
}

export interface Computador {
  id: string;
  autoscaling_limit_min_cu?: number;
  autoscaling_limit_max_cu?: number;
}

/** A temporária tem o nome sorteado; as cópias da volta no tempo, o nome e `-antesN`. */
export const daCriacao = (ramo: Ramo, nome: string) =>
  ramo.name === nome ||
  (ramo.name.startsWith(`${nome}-antes`) && /^\d+$/.test(ramo.name.slice(nome.length + 6)));

/**
 * O que separa a branch do que a ferramenta cria, ou `null` se nada separa. O nome tem de ter
 * sido pedido, e a corrente de mães tem de chegar à padrão da própria lista passando só por
 * nomes pedidos, seja qual for a mãe de quem. Não é defesa contra quem edita o registro de
 * propósito, e sim contra engano.
 */
export function divergencia(
  ramo: Ramo,
  ramos: readonly Ramo[],
  posse: Pick<Posse, "nome" | "desde" | "pedidos">,
  projeto: string,
): string | null {
  if (ramo.project_id !== projeto) return "o Neon não diz que ela é do projeto em uso";
  if (ramo.default !== false || ramo.primary === true) return "é, ou pode ser, a padrão do projeto";
  if (ramo.protected !== false) return "está, ou pode estar, protegida";
  if (ramo.name !== posse.nome) return "o nome não é o que foi anotado";
  if (!FORMATO.test(ramo.name)) return "o nome está fora do formato desta ferramenta";
  if (!posse.pedidos.includes(ramo.name)) return "esta criação nunca pediu este nome";
  if (ramos.filter((outro) => outro.name === ramo.name).length !== 1) {
    return "há mais de uma com esse nome";
  }
  const [padrao, ...outras] = ramos.filter((outro) => outro.default !== false);
  if (padrao?.default !== true || outras.length) {
    return "o Neon não marca exatamente uma branch padrão";
  }
  const vistas = new Set([ramo.id]);
  for (let atual = ramo; atual.parent_id !== padrao.id; ) {
    const mae = ramos.find((outro) => outro.id === atual.parent_id);
    if (!mae || vistas.has(mae.id)) {
      return `não é filha da esperada: a corrente de mães para em ${atual.name} e não chega à padrão`;
    }
    if (!posse.pedidos.includes(mae.name)) {
      return `não é filha da esperada: a corrente de mães passa por ${mae.name}, que não pedimos`;
    }
    vistas.add(mae.id);
    atual = mae;
  }
  const nasceu = Date.parse(ramo.created_at ?? "");
  if (!(nasceu >= Date.parse(posse.desde) - FOLGA_DO_RELOGIO_MS)) {
    return "nasceu antes do pedido anotado, ou não diz quando nasceu";
  }
  return null;
}

/**
 * Esconde os dados da inspeção e do JSON sem mudar os campos: a cópia entre processos, que
 * só leva os campos, segue inteira.
 */
export function oculto<T extends object>(dados: T): T {
  const esconder = () => "[oculto]";
  return Object.defineProperties(
    { ...dados },
    { toJSON: { value: esconder }, [inspect.custom]: { value: esconder } },
  );
}

/**
 * Nada do ambiente de quem chama vai junto: chave, perfil, projeto ou depuração mudariam o
 * destino ou imprimiriam segredo. `CI` faz o CLI falhar em vez de abrir um login.
 */
export function ambienteDoCli(ambiente: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const passam = ["PATH", "HOME"].flatMap((nome) =>
    ambiente[nome] ? [[nome, ambiente[nome]]] : [],
  );
  return { ...Object.fromEntries(passam), CI: "true", NO_COLOR: "1" };
}

/** O que só o CLI de mentira dos testes responde a `--version`. O de verdade dá um número. */
export const VERSAO_DE_MENTIRA = "neon-de-mentira";

/** Pergunta que o CLI responde sozinho, sem falar com o Neon. */
export async function ehCliDeMentira(executar: Executar) {
  const { codigo, saida } = await executar(["--version", "--no-analytics"]);
  return codigo === 0 && saida.trim() === VERSAO_DE_MENTIRA;
}

export const executarNeon: Executar = (argumentos) =>
  new Promise((resolver) => {
    execFile(
      "neon",
      [...argumentos],
      // Fora do repositório: o CLI não sobe pastas atrás de um `.neon` nem de um `neon.ts`.
      { cwd: tmpdir(), env: ambienteDoCli(process.env), encoding: "utf8", timeout: 120_000 },
      (falha, saida, erro) => {
        const codigo = falha ? (typeof falha.code === "number" ? falha.code : 1) : 0;
        resolver({ codigo, saida, erro });
      },
    );
  });

export function cliDoNeon(
  projeto: string,
  executar: Executar,
  posses: () => readonly Posse[],
  nomeDoProjeto?: string,
) {
  const comuns = [
    "--output",
    "json",
    "--no-analytics",
    "--no-color",
    "--context-file",
    "/dev/null",
  ];
  const fixos = ["--project-id", projeto, ...comuns];

  /**
   * O erro leva o verbo e o código de saída, e nada do que o CLI escreveu: ali podem vir
   * endereço, senha e id do projeto, em qualquer formato.
   */
  async function pedir(verbo: string, argumentos: string[], opcoes = fixos): Promise<string> {
    const { codigo, saida } = await executar([...argumentos, ...opcoes]);
    if (codigo !== 0) {
      throw new Error(
        `neon ${verbo} falhou (saída ${codigo}). A saída do CLI não é repetida aqui.`,
      );
    }
    return saida;
  }

  async function ler<T>(verbo: string, argumentos: string[], opcoes = fixos): Promise<T> {
    const saida = await pedir(verbo, argumentos, opcoes);
    try {
      return JSON.parse(saida) as T;
    } catch {
      // O erro do `JSON.parse` repete um pedaço do texto.
      throw new Error(`neon ${verbo}: a resposta não é JSON.`);
    }
  }

  async function listar(): Promise<Ramo[]> {
    const ramos = await ler<unknown>("branches list", ["branches", "list"]);
    const inteira =
      Array.isArray(ramos) &&
      ramos.every((ramo) => typeof ramo?.id === "string" && typeof ramo.name === "string");
    if (!inteira) throw new Recusa("a lista de branches do Neon veio em formato inesperado");
    return ramos as Ramo[];
  }

  let confirmado = false;
  /** A autorização que não vem de id nem de arquivo: quem manda sabe o nome do projeto. */
  async function confirmarProjeto() {
    if (confirmado) return;
    const dados = await ler<{ id?: unknown; name?: unknown } | null>(
      "projects get",
      ["projects", "get", projeto],
      comuns,
    );
    if (!nomeDoProjeto || dados?.id !== projeto || dados.name !== nomeDoProjeto) {
      throw new Recusa(
        "--nome-do-projeto não é o nome que o Neon dá a este --projeto: nada foi escrito",
      );
    }
    confirmado = true;
  }

  /** A condição que não precisa perguntar nada: de quem é a branch, e para quê. */
  function exigirPosse(verbo: string, id: string): Posse {
    if (!id?.startsWith("br-")) throw new Recusa("falta o id da branch temporária");
    const posse = posses().find((outra) => outra.id === id);
    if (!posse) {
      throw new Recusa("esta execução não criou a branch, e ela não está no registro");
    }
    if (posse.soLimpar && verbo !== "branches delete") {
      throw new Recusa("a branch veio do registro de recuperação: só serve para apagar");
    }
    return posse;
  }

  /** As outras, sobre a lista que o Neon acaba de dar. Na dúvida, recusa. */
  async function exigirSituacao(posse: Posse) {
    const ramos = await listar();
    const [ramo, ...repetidos] = ramos.filter((outro) => outro.id === posse.id);
    if (!ramo || repetidos.length) {
      throw new Recusa("a lista do Neon não mostra a branch, ou a mostra mais de uma vez");
    }
    const motivo = divergencia(ramo, ramos, posse, projeto);
    if (motivo) throw new Recusa(`a branch ${ramo.name} não é a que foi criada: ${motivo}`);
  }

  const ver = (id: string) => ler<Ramo>("branches get", ["branches", "get", id]);

  /** Para o que escreve em uma branch ou revela uma senha. A resposta não volta a quem pediu. */
  async function naTemporaria(verbo: string, id: string, argumentos: string[]): Promise<string> {
    const posse = exigirPosse(verbo, id);
    await confirmarProjeto();
    await exigirSituacao(posse);
    return pedir(verbo, argumentos);
  }

  return {
    listar,
    ver,
    confirmarProjeto,
    async criar(dados: { nome: string; pai: string; maquina: number; expiraEm: string }) {
      if (!dados.nome.startsWith(PREFIXO)) throw new Recusa(`o nome não começa por ${PREFIXO}`);
      await confirmarProjeto();
      // Pela lista, para não mandar comando nenhum à branch que só serve de origem.
      const origem = (await listar()).find((ramo) => ramo.id === dados.pai);
      if (origem?.default !== true || origem.project_id !== projeto) {
        throw new Recusa("a origem tem de ser a branch padrão do projeto em uso");
      }
      return ler<{ branch: Ramo; endpoints?: Computador[] }>("branches create", [
        "branches",
        "create",
        "--name",
        dados.nome,
        "--parent",
        dados.pai,
        "--cu",
        String(dados.maquina),
        "--expires-at",
        dados.expiraEm,
        "--no-secrets",
      ]);
    },
    /** A resposta traz a senha do papel: é descartada aqui. */
    async criarPapel(id: string) {
      await naTemporaria("roles create", id, ["roles", "create", "--branch", id, "--name", PAPEL]);
    },
    async criarBanco(id: string) {
      await naTemporaria("databases create", id, [
        "databases",
        "create",
        "--branch",
        id,
        "--name",
        BANCO,
        "--owner-name",
        PAPEL,
      ]);
    },
    endereco: (id: string, { compartilhada }: { compartilhada: boolean }) =>
      naTemporaria("connection-string", id, [
        "connection-string",
        id,
        "--role-name",
        PAPEL,
        "--database-name",
        BANCO,
        ...(compartilhada ? ["--pooled"] : []),
      ]),
    async voltar(id: string, instante: Date, guardarComo: string) {
      await naTemporaria("branches restore", id, [
        "branches",
        "restore",
        id,
        `^self@${instante.toISOString()}`,
        "--preserve-under-name",
        guardarComo,
      ]);
    },
    async apagar(id: string) {
      await naTemporaria("branches delete", id, ["branches", "delete", id]);
    },
  };
}
