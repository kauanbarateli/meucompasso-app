/**
 * A branch temporária do Neon, do nascimento ao fim. Nasce da branch que o Neon marca como
 * padrão. Quem a criou a usa; outra execução, pelo registro de recuperação, só a apaga. A
 * porta (`cli.ts`) confere tudo antes de cada escrita.
 *
 * Um pedido sem resposta, ou com resposta que não bate, pode fazer efeito depois. Por isso a
 * pendência só sai do registro quando, passada uma espera, uma nova leitura não mostra o que
 * foi pedido; na dúvida ela fica, e o comando falha mandando rodar `--limpar`.
 */
import { randomBytes } from "node:crypto";
import { setTimeout as dormir } from "node:timers/promises";
import {
  BANCO,
  type Computador,
  cliDoNeon,
  daCriacao,
  divergencia,
  type Executar,
  PAPEL,
  type Posse,
  PREFIXO,
  type Ramo,
  Recusa,
} from "./cli.ts";
import type { Pendente, Registro } from "./registro.ts";

/** Menor máquina do Neon, em unidades de computação. */
export const MAQUINA = 0.25;
/**
 * Se o comando morrer sem limpar, o Neon apaga a branch sozinho depois deste prazo. O uso de
 * sete dias pede um maior, até o teto.
 */
const VALIDADE_HORAS = 3;
const VALIDADE_MAXIMA_HORAS = 8 * 24;
/** Branches por projeto no plano gratuito. */
const LIMITE_DE_BRANCHES = 10;
/** Teto de criações por projeto, contando as que falham. */
const MAXIMO_DE_CRIACOES = 4;
/** Entre apagar e ler de novo, para o que o Neon ainda está fazendo aparecer. */
export const ESPERA_PARA_CONFIRMAR_MS = 5_000;

/**
 * Para onde conectar. Computador e senha ficam em campos privados, sem getter: só quem chama
 * `revelar` os recebe.
 */
export class Endereco {
  readonly #host: string;
  readonly porta: number;
  readonly usuario: string;
  readonly banco: string;
  readonly #senha: string;

  constructor(url: URL) {
    this.#host = url.hostname;
    this.porta = Number(url.port || 5432);
    this.usuario = decodeURIComponent(url.username);
    this.banco = decodeURIComponent(url.pathname.slice(1));
    this.#senha = decodeURIComponent(url.password);
  }

  revelar() {
    return { host: this.#host, senha: this.#senha };
  }
  toString() {
    return "[endereço oculto]";
  }
  toJSON() {
    return this.toString();
  }
}

export interface Consumo {
  computacao_s: number | null;
  ativo_s: number | null;
  saida_bytes: number | null;
}

export interface Temporaria {
  id: string;
  nome: string;
  /** Cria na temporária o papel e o banco vazio de que o endereço é pedido. */
  criarAcesso(): Promise<void>;
  /** Conexão direta, para migrar, e a compartilhada, que o serviço usa. */
  enderecos(): Promise<{ direta: Endereco; compartilhada: Endereco }>;
  consumo(): Promise<Consumo>;
  /** Volta a branch ao instante dado. O Neon guarda o estado anterior em outra branch. */
  voltarAte(instante: Date): Promise<void>;
  /** Apaga a branch e a cópia deixada pela volta no tempo. */
  apagar(): Promise<void>;
}

export interface Fontes {
  projeto: string;
  /** O nome que o Neon dá ao projeto. Sem ele, ou errado, nada é escrito. */
  nomeDoProjeto?: string;
  executar: Executar;
  agora?: () => Date;
  sorteio?: () => string;
  esperar?: (ms: number) => Promise<unknown>;
  registro: Registro;
  /** O processo desta execução, e como saber se outro ainda vive. */
  processo?: number;
  vivo?: (processo: number) => boolean;
}

function processoVivo(processo: number) {
  try {
    process.kill(processo, 0);
    return true;
  } catch (erro) {
    return (erro as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** A resposta de sucesso do `branches create`, sem confiar em nada da forma dela. */
function lerCriacao(resposta: unknown, nome: string, antes: readonly Ramo[]) {
  const { branch, branches, endpoints } = (resposta ?? {}) as {
    branch?: Ramo;
    branches?: unknown;
    endpoints?: unknown;
  };
  // A criação responde uma branch. Com uma lista ao lado, não se sabe qual é a pedida.
  if (branches !== undefined) throw new Recusa("a resposta da criação é ambígua");
  if (
    typeof branch?.id !== "string" ||
    branch.name !== nome ||
    branch.default !== false ||
    branch.protected === true ||
    antes.some((ramo) => ramo.id === branch.id)
  ) {
    throw new Recusa("a branch criada não é a pedida");
  }
  const [computador, ...outros] = (Array.isArray(endpoints) ? endpoints : []) as Computador[];
  if (
    typeof computador?.id !== "string" ||
    outros.length ||
    computador.autoscaling_limit_min_cu !== MAQUINA ||
    computador.autoscaling_limit_max_cu !== MAQUINA
  ) {
    throw new Recusa("a branch não nasceu travada na menor máquina");
  }
  return { id: branch.id, computador: computador.id };
}

const mensagem = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro));

export const semConfirmacaoDe = ({ nome, expiraEm }: Pick<Pendente, "nome" | "expiraEm">) =>
  `há criação sem confirmação (${nome}): rode --limpar. Ela sai do registro quando o que foi pedido for visto e apagado, ou depois de ${expiraEm}.`;

export function abrirProjeto({
  projeto,
  nomeDoProjeto,
  executar,
  agora = () => new Date(),
  sorteio = () => randomBytes(2).toString("hex"),
  esperar = dormir,
  registro,
  processo = process.pid,
  vivo = processoVivo,
}: Fontes) {
  /** O que esta execução criou. Nunca vem de arquivo. */
  const desta = new Map<string, Omit<Posse, "pedidos">>();
  const pedidosDe = (nome: string) => anotada(nome)?.pedidos ?? [];

  /** Somam-se, só para apagar, as anotadas no registro para este projeto. */
  const posses = (): Posse[] =>
    [
      ...desta.values(),
      ...registro
        .pendentes()
        .filter((pendente) => pendente.projeto === projeto)
        .flatMap(({ ramos, em: desde, nome: familia }) =>
          ramos
            .filter((ramo) => !desta.has(ramo.id))
            .map((ramo) => ({ ...ramo, desde, familia, soLimpar: true })),
        ),
    ].map((posse) => ({ ...posse, pedidos: pedidosDe(posse.familia) }));
  const cli = cliDoNeon(projeto, executar, posses, nomeDoProjeto);

  const anotada = (nome: string) => registro.pendentes().find((outro) => outro.nome === nome);

  /** Lê a lista e anota no registro o que for desta criação, pelo nome ou pelo id já visto. */
  async function achar(pendente: Pendente) {
    const ramos = await cli.listar();
    const vistas = anotada(pendente.nome)?.ramos ?? [];
    const presentes = ramos.filter(
      (ramo) => daCriacao(ramo, pendente.nome) || vistas.some((vista) => vista.id === ramo.id),
    );
    for (const ramo of presentes) {
      registro.anotarRamo(pendente.nome, { id: ramo.id, nome: ramo.name });
    }
    return { ramos, presentes };
  }

  /**
   * Apaga o que a lista mostrar de uma criação, das folhas para cima. Antes de apagar
   * qualquer uma, todas têm de ter a cara do que a ferramenta criou.
   */
  async function apagarVisiveis(pendente: Pendente, tentadas: Set<string>) {
    const falhas: string[] = [];
    for (;;) {
      const { ramos, presentes } = await achar(pendente);
      if (!presentes.length) return;
      const vistas = anotada(pendente.nome)?.ramos ?? [];
      for (const ramo of presentes) {
        const nome = vistas.find((vista) => vista.id === ramo.id)?.nome ?? ramo.name;
        const posse = { nome, desde: pendente.em, pedidos: pedidosDe(pendente.nome) };
        const motivo = divergencia(ramo, ramos, posse, projeto);
        if (motivo) throw new Recusa(`não apago ${ramo.name}: ${motivo}`);
      }
      const restantes = presentes.filter((ramo) => !tentadas.has(ramo.id));
      const proxima =
        restantes.find((ramo) => !ramos.some((outro) => outro.parent_id === ramo.id)) ??
        restantes[0];
      if (!proxima) {
        const sobra = presentes.map((ramo) => ramo.id).join(", ");
        throw new Error(`Sobraram branches: ${sobra}. ${falhas.join(" ")}`);
      }
      tentadas.add(proxima.id);
      try {
        await cli.apagar(proxima.id);
      } catch (erro) {
        falhas.push(mensagem(erro));
      }
    }
  }

  /**
   * Limpa uma criação e diz se ela pôde ser dada por encerrada: nada dela na lista depois da
   * espera, e tudo o que foi pedido já visto ou o prazo vencido.
   */
  async function limparCriacao(pendente: Pendente) {
    const tentadas = new Set<string>();
    do {
      await apagarVisiveis(pendente, tentadas);
      await esperar(ESPERA_PARA_CONFIRMAR_MS);
    } while ((await achar(pendente)).presentes.length);
    for (const [id, posse] of desta) if (posse.familia === pendente.nome) desta.delete(id);

    const { pedidos = [], ramos = [] } = anotada(pendente.nome) ?? {};
    const tudoVisto = pedidos.every((pedido) => ramos.some((ramo) => ramo.nome === pedido));
    if (!tudoVisto && Date.parse(pendente.expiraEm) > agora().getTime()) return false;
    registro.fechar(pendente.nome);
    return true;
  }

  /** Limpa o que execuções anteriores deixaram neste projeto. */
  async function recuperar() {
    const todas = registro.pendentes();
    const deste = todas.filter(
      (pendente) =>
        pendente.projeto === projeto &&
        ![...desta.values()].some((posse) => posse.familia === pendente.nome),
    );
    if (deste.some((pendente) => pendente.processo !== processo && vivo(pendente.processo))) {
      throw new Recusa("outra execução deste comando está em andamento: espere ela terminar");
    }
    await cli.confirmarProjeto();
    const semConfirmacao: Pendente[] = [];
    for (const pendente of deste) {
      if (!(await limparCriacao(pendente))) semConfirmacao.push(pendente);
    }
    const deOutroProjeto = todas.filter((pendente) => pendente.projeto !== projeto).length;
    return { semConfirmacao, deOutroProjeto };
  }

  /** Antes de assumir posse, a lista tem de mostrar a mesma branch que a resposta disse. */
  async function confirmarNaLista(id: string, nome: string, mae: string, desde: Date) {
    const ramos = await cli.listar();
    const [ramo, ...repetidos] = ramos.filter((outro) => outro.id === id);
    const posse = { nome, desde: desde.toISOString(), pedidos: pedidosDe(nome) };
    const motivo =
      !ramo || repetidos.length
        ? "não mostra o id da resposta uma única vez"
        : ramo.parent_id !== mae
          ? "não a mostra filha da padrão"
          : divergencia(ramo, ramos, posse, projeto);
    if (motivo) throw new Recusa(`a lista do Neon não confirma a branch ${nome}: ${motivo}`);
  }

  function lerEndereco(texto: string, computador: string): Endereco {
    const url = URL.canParse(texto.trim()) ? new URL(texto.trim()) : null;
    const [primeiro] = url?.hostname.split(".") ?? [];
    if (
      url?.protocol !== "postgresql:" ||
      !url.hostname.endsWith(".neon.tech") ||
      primeiro !== computador ||
      url.username !== PAPEL ||
      url.pathname !== `/${BANCO}` ||
      !url.password
    ) {
      throw new Recusa("o endereço recebido não é o do papel, banco e computador criados aqui");
    }
    return new Endereco(url);
  }

  function temporaria(id: string, nome: string, computador: string): Temporaria {
    const possuir = (ramo: { id: string; nome: string }, desde: string) =>
      desta.set(ramo.id, { ...ramo, desde, familia: nome, soLimpar: false });
    let voltas = 0;
    let comAcesso = false;
    let voltando: Promise<void> = Promise.resolve();
    return {
      id,
      nome,
      async criarAcesso() {
        await cli.criarPapel(id);
        await cli.criarBanco(id);
        comAcesso = true;
      },
      async enderecos() {
        if (!comAcesso) throw new Recusa("o papel e o banco de ensaio ainda não existem");
        const direta = await cli.endereco(id, { compartilhada: false });
        const compartilhada = await cli.endereco(id, { compartilhada: true });
        return {
          direta: lerEndereco(direta, computador),
          compartilhada: lerEndereco(compartilhada, `${computador}-pooler`),
        };
      },
      async consumo() {
        const ramo = await cli.ver(id);
        return {
          computacao_s: ramo.compute_time_seconds ?? null,
          ativo_s: ramo.active_time_seconds ?? null,
          saida_bytes: ramo.data_transfer_bytes ?? null,
        };
      },
      voltarAte(instante) {
        voltando = voltar(instante);
        return voltando;
      },
      async apagar() {
        // Uma volta no tempo a caminho ainda vai criar a cópia: esperar para apagá-la também.
        await voltando.catch(() => {});
        const pendente = anotada(nome);
        if (pendente && !(await limparCriacao(pendente))) {
          throw new Error(semConfirmacaoDe(pendente));
        }
      },
    };

    async function voltar(instante: Date) {
      const minha = desta.get(id);
      const pendente = anotada(nome);
      if (!minha || !pendente) throw new Recusa("esta execução não criou a branch");
      const guardarComo = `${nome}-antes${++voltas}`;
      // No registro antes do pedido: a cópia pode aparecer depois de o CLI morrer.
      registro.anotarPedido(nome, guardarComo);
      let conferida = false;
      try {
        await cli.voltar(id, instante, guardarComo);
      } finally {
        // O Neon pode ter feito a cópia mesmo sem a resposta voltar.
        const { ramos, presentes } = await achar(pendente);
        const copia = presentes.find((ramo) => ramo.name === guardarComo);
        const posse = { nome: guardarComo, desde: pendente.em, pedidos: pedidosDe(nome) };
        if (copia && !divergencia(copia, ramos, posse, projeto)) {
          possuir({ id: copia.id, nome: copia.name }, pendente.em);
          conferida = true;
        }
      }
      if (!conferida) throw new Error("A volta no tempo não deixou a cópia esperada.");
    }
  }

  return {
    async listar() {
      return (await cli.listar()).map((ramo) => ({
        id: ramo.id,
        nome: ramo.name,
        padrao: ramo.default === true,
      }));
    },

    /** Apaga o que o registro deste projeto ainda mostra vivo. */
    limpar: recuperar,

    async criar({ horas = VALIDADE_HORAS } = {}): Promise<Temporaria> {
      if (!(horas > 0 && horas <= VALIDADE_MAXIMA_HORAS)) {
        throw new Recusa(`o prazo vai até ${VALIDADE_MAXIMA_HORAS} horas`);
      }
      if (registro.pendentes().some((pendente) => pendente.projeto !== projeto)) {
        throw new Recusa(
          "o registro tem criação pendente de outro projeto: rode --limpar com o --projeto dele",
        );
      }
      const { semConfirmacao } = await recuperar();
      const [emDuvida] = semConfirmacao;
      if (emDuvida) throw new Recusa(semConfirmacaoDe(emDuvida).slice(0, -1));
      if (registro.criacoes(projeto) >= MAXIMO_DE_CRIACOES) {
        throw new Recusa(`já foram ${MAXIMO_DE_CRIACOES} criações neste projeto`);
      }
      const antes = await cli.listar();
      // Toda branch precisa dizer se é a padrão: só a que diz que sim serve de origem.
      const [origem, ...outras] = antes.filter((ramo) => ramo.default !== false);
      if (origem?.default !== true || outras.length) {
        throw new Recusa("o Neon não marca exatamente uma branch padrão neste projeto");
      }
      if (antes.some((ramo) => ramo.name.startsWith(PREFIXO) || desta.has(ramo.id))) {
        throw new Recusa("ainda há branch temporária no projeto: apague antes, ou espere o prazo");
      }
      // A volta no tempo cria uma segunda branch.
      if (antes.length > LIMITE_DE_BRANCHES - 2) throw new Recusa("não há vaga para as branches");

      const momento = agora();
      const carimbo = momento.toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");
      const nome = `${PREFIXO}${carimbo}-${sorteio()}`;
      const expiraEm = new Date(momento.getTime() + horas * 3_600_000).toISOString();
      // No disco antes do pedido: se o processo morrer, a próxima execução acha pelo nome.
      registro.anotar({
        projeto,
        nome,
        origem: origem.id,
        em: momento.toISOString(),
        expiraEm,
        processo,
      });
      const desfazer = async (erro: unknown): Promise<never> => {
        const pendente = anotada(nome);
        let encerrada = true;
        try {
          if (pendente) encerrada = await limparCriacao(pendente);
        } catch (outro) {
          throw new Error(`${mensagem(erro)} E a limpeza falhou: ${mensagem(outro)}`);
        }
        if (pendente && !encerrada) {
          throw new Error(`${mensagem(erro)} E ${semConfirmacaoDe(pendente)}`);
        }
        throw erro;
      };

      // A leitura da resposta fica aqui dentro: o que der errado nela também se reconcilia.
      let criada: ReturnType<typeof lerCriacao>;
      try {
        const resposta = await cli.criar({ nome, pai: origem.id, maquina: MAQUINA, expiraEm });
        criada = lerCriacao(resposta, nome, antes);
        await confirmarNaLista(criada.id, nome, origem.id, momento);
      } catch (erro) {
        return desfazer(erro);
      }
      desta.set(criada.id, {
        id: criada.id,
        nome,
        desde: momento.toISOString(),
        familia: nome,
        soLimpar: false,
      });
      registro.anotarRamo(nome, { id: criada.id, nome });
      return temporaria(criada.id, nome, criada.computador);
    },
  };
}
