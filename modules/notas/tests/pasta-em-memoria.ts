/**
 * A pasta das notas em memória, com o que a ponte do Mac recusa (`contracts/ponte-mac/v1/notas.md`):
 * soma que não confere, destino ocupado, caminho fora da forma, arquivo grande demais e pasta com
 * conteúdo. Também cai antes ou depois de fazer, e deixa o teste mexer nos arquivos "por fora",
 * tirar o acesso a um deles e proteger um arquivo ou uma pasta contra gravação.
 * Como o Mac, não separa maiúsculas e guarda a grafia da pasta que já existe.
 */
import { createHash } from "node:crypto";
import { FalhaDeDados } from "@app/cliente/dados";
import {
  chaveDoCaminho,
  LIMITE_DO_ARQUIVO,
  PASTA_DE_EXCLUIDAS,
  type PastaDeNotas,
  type PortaDeNotas,
} from "../lib/pasta.ts";

/** `antes` não chega a fazer; `depois` faz e a confirmação se perde. */
export type Queda = "antes" | "depois";
type Operacao = "gravar" | "mover" | "apagar" | "criarPasta" | "renomearPasta" | "removerPasta";

const bytes = (texto: string) => Buffer.byteLength(texto, "utf8");
const somaDe = (texto: string) => createHash("sha256").update(texto, "utf8").digest("hex");
const falha = (codigo: string) => new FalhaDeDados(codigo, `a pasta recusou: ${codigo}`);

function conferir(caminho: string) {
  const partes = caminho.split("/");
  const excluida = partes[0] === PASTA_DE_EXCLUIDAS;
  const serve =
    bytes(caminho) <= 1023 &&
    /\.md$/i.test(caminho) &&
    !/[\\:\p{Cc}]/u.test(caminho) &&
    partes.slice(excluida ? 1 : 0).every((p) => p && !p.startsWith(".") && bytes(p) <= 255);
  if (!serve) throw falha("invalido");
}

const oculto = (caminho: string) =>
  caminho.split("/").some((p, i) => p.startsWith(".") && !(i === 0 && p === PASTA_DE_EXCLUIDAS));

const nomeDePasta = (nome: string) =>
  nome !== "" && !nome.startsWith(".") && !/[/\\:\p{Cc}]/u.test(nome) && bytes(nome) <= 255;

const escondida = (pasta: string) => pasta.split("/").some((parte) => parte.startsWith("."));

/** O que está dentro de `pasta`, em qualquer nível. */
const dentroDe = (caminho: string, pasta: string) =>
  chaveDoCaminho(caminho).startsWith(`${chaveDoCaminho(pasta)}/`);

export function pastaEmMemoria() {
  const arquivos = new Map<string, { caminho: string; texto: string; modificado: number }>();
  const pastas = new Map<string, string>();
  let hora = Date.parse("2026-01-10T12:00:00.000Z");
  const observadores = new Set<() => void>();
  let estado: PastaDeNotas["estado"] = "disponivel";
  let quedas: { em: Operacao; quando: Queda; depoisDe: number } | null = null;
  const escritas: string[] = [];
  /** Sem acesso: da chave ao caminho. */
  const trancados = new Map<string, string>();
  /** Só se leem: arquivo bloqueado no Finder ou pasta sem permissão de gravação. */
  const protegidos = new Set<string>();

  const avisar = () => {
    for (const observador of observadores) observador();
  };
  const presente = () => {
    if (estado !== "disponivel") throw falha("pasta_ausente");
  };
  const achar = (caminho: string) => arquivos.get(chaveDoCaminho(caminho));
  /** Ele mesmo ou uma pasta acima está entre as chaves. */
  const alcancado = (chaves: Iterable<string>, caminho: string) =>
    [...chaves].some((t) => chaveDoCaminho(caminho) === t || dentroDe(caminho, t));
  /** Ele mesmo ou uma pasta acima está sem acesso. */
  const trancado = (caminho: string) => alcancado(trancados.keys(), caminho);
  /** Quem muda um caminho pergunta antes; ler e listar continuam valendo. */
  const gravavel = (...caminhos: string[]) => {
    presente();
    if (caminhos.some((c) => alcancado(protegidos, c))) throw falha("somente_leitura");
  };
  const acessivel = (caminho: string, codigo = "invalido") => {
    if (trancado(caminho)) throw falha(codigo);
  };
  /** Como a ponte sem o inventário: um item sem acesso derruba a lista inteira. */
  const inteira = () => {
    presente();
    if (trancados.size) throw falha("sem_resposta");
  };
  const notas = () =>
    [...arquivos.values()]
      .filter((a) => /\.md$/i.test(a.caminho) && !oculto(a.caminho))
      .map((a) => ({
        caminho: a.caminho,
        soma: somaDe(a.texto),
        bytes: bytes(a.texto),
        modificado: a.modificado,
      }));
  const cadernos = () => [...pastas.values()].filter((pasta) => !escondida(pasta)).sort();
  /** Cria o que faltar de uma pasta e devolve a grafia que ficou. */
  function abrirPasta(caminho: string) {
    let feita = "";
    for (const parte of caminho.split("/")) {
      const junto = feita ? `${feita}/${parte}` : parte;
      feita = pastas.get(chaveDoCaminho(junto)) ?? junto;
      pastas.set(chaveDoCaminho(feita), feita);
    }
    return feita;
  }
  function por(caminho: string, texto: string, modificado = hora) {
    const corte = caminho.lastIndexOf("/");
    const onde =
      corte < 0 ? caminho : `${abrirPasta(caminho.slice(0, corte))}${caminho.slice(corte)}`;
    arquivos.set(chaveDoCaminho(onde), { caminho: onde, texto, modificado });
  }
  const tirar = (caminho: string) => arquivos.delete(chaveDoCaminho(caminho));
  const existe = (caminho: string) => pastas.has(chaveDoCaminho(caminho)) || !!achar(caminho);

  function apagarPasta(caminho: string) {
    for (const arquivo of [...arquivos.values()]) {
      if (dentroDe(arquivo.caminho, caminho)) tirar(arquivo.caminho);
    }
    for (const pasta of [...pastas.values()]) {
      if (dentroDe(pasta, caminho)) pastas.delete(chaveDoCaminho(pasta));
    }
    pastas.delete(chaveDoCaminho(caminho));
  }

  function conferida(caminho: string, soma: string) {
    const arquivo = achar(caminho);
    if (!arquivo || somaDe(arquivo.texto) !== soma) throw falha("arquivo_mudou");
    return arquivo;
  }

  function fazer(operacao: Operacao, trabalho: () => void) {
    presente();
    let queda: Queda | null = null;
    if (quedas?.em === operacao) {
      if (quedas.depoisDe > 0) quedas.depoisDe -= 1;
      else {
        queda = quedas.quando;
        quedas = null;
      }
    }
    if (queda === "antes") throw falha("sem_resposta");
    trabalho();
    avisar();
    if (queda === "depois") throw falha("sem_resposta");
  }

  const porta: PortaDeNotas = {
    async situacao() {
      return {
        estado,
        nome: estado === "sem_pasta" ? null : "Notas",
        interna: false,
      };
    },
    async listar() {
      inteira();
      return notas();
    },
    async pastas() {
      inteira();
      return cadernos();
    },
    async criarPasta(nome) {
      if (!nomeDePasta(nome)) throw falha("invalido");
      gravavel(nome);
      fazer("criarPasta", () => {
        if (existe(nome)) throw falha("arquivo_mudou");
        abrirPasta(nome);
      });
    },
    async renomearPasta(nome, novo) {
      if (escondida(nome) || !nomeDePasta(novo)) throw falha("invalido");
      gravavel(nome);
      fazer("renomearPasta", () => {
        const corte = nome.lastIndexOf("/");
        const destino = corte < 0 ? novo : `${nome.slice(0, corte)}/${novo}`;
        // Ocupado inclui o próprio nome com outras maiúsculas.
        if (!pastas.has(chaveDoCaminho(nome)) || existe(destino)) throw falha("arquivo_mudou");
        const fundo = nome.split("/").length;
        const trocado = (caminho: string) =>
          [destino, ...caminho.split("/").slice(fundo)].join("/");
        const sobPastas = [...pastas.values()].filter((p) => dentroDe(p, nome));
        const sobArquivos = [...arquivos.values()].filter((a) => dentroDe(a.caminho, nome));
        apagarPasta(nome);
        abrirPasta(destino);
        for (const pasta of sobPastas) abrirPasta(trocado(pasta));
        for (const a of sobArquivos) por(trocado(a.caminho), a.texto, a.modificado);
      });
    },
    async removerPasta(nome) {
      if (escondida(nome)) throw falha("invalido");
      gravavel(nome);
      fazer("removerPasta", () => {
        if (!pastas.has(chaveDoCaminho(nome))) throw falha("nao_encontrado");
        const sobra =
          [...pastas.values()].some((p) => dentroDe(p, nome)) ||
          [...arquivos.values()].some(
            (a) =>
              dentroDe(a.caminho, nome) &&
              chaveDoCaminho(a.caminho) !== chaveDoCaminho(`${nome}/.DS_Store`),
          );
        if (sobra) throw falha("invalido");
        apagarPasta(nome);
      });
    },
    async ler(caminho) {
      presente();
      conferir(caminho);
      acessivel(caminho, "somente_leitura");
      const arquivo = achar(caminho);
      if (!arquivo) throw falha("nao_encontrado");
      return { texto: arquivo.texto, soma: somaDe(arquivo.texto), bytes: bytes(arquivo.texto) };
    },
    async gravar(caminho, texto, soma) {
      conferir(caminho);
      acessivel(caminho);
      if (bytes(texto) > LIMITE_DO_ARQUIVO) throw falha("somente_leitura");
      gravavel(caminho);
      fazer("gravar", () => {
        if (soma === null && achar(caminho)) throw falha("arquivo_mudou");
        if (soma !== null) conferida(caminho, soma);
        por(caminho, texto);
        escritas.push(caminho);
      });
      return { soma: somaDe(texto) };
    },
    async mover(caminho, destino, soma) {
      conferir(caminho);
      conferir(destino);
      acessivel(caminho);
      acessivel(destino);
      gravavel(caminho, destino);
      fazer("mover", () => {
        const { texto, modificado } = conferida(caminho, soma);
        if (achar(destino)) throw falha("arquivo_mudou");
        // Como a ponte: só cria o caderno na raiz e o espelho das excluídas.
        const pasta = destino.split("/").slice(0, -1);
        const cria = destino.startsWith(`${PASTA_DE_EXCLUIDAS}/`) || pasta.length <= 1;
        if (!cria && !pastas.has(chaveDoCaminho(pasta.join("/")))) throw falha("nao_encontrado");
        tirar(caminho);
        // Mover guarda a data do conteúdo.
        por(destino, texto, modificado);
      });
    },
    async apagar(caminho, soma) {
      conferir(caminho);
      if (!caminho.startsWith(`${PASTA_DE_EXCLUIDAS}/`)) throw falha("invalido");
      acessivel(caminho);
      gravavel(caminho);
      fazer("apagar", () => {
        conferida(caminho, soma);
        tirar(caminho);
      });
    },
    observar(observador) {
      observadores.add(observador);
      return () => {
        observadores.delete(observador);
      };
    },
  };

  /** Como a do Mac: lê o que dá, numa resposta só, e diz o que ficou de fora. */
  const doMac: PortaDeNotas = {
    ...porta,
    async inventario() {
      presente();
      return {
        arquivos: notas().filter((a) => !trancado(a.caminho)),
        pastas: cadernos().filter((pasta) => !trancado(pasta)),
        inacessiveis: [...trancados.values()],
      };
    },
  };

  return {
    porta,
    doMac,
    /** Os caminhos que o app gravou, na ordem. */
    escritas,
    /** Todos os arquivos, com os ocultos. */
    caminhos: () => [...arquivos.values()].map((a) => a.caminho).sort(),
    texto: (caminho: string) => achar(caminho)?.texto ?? null,
    /** A data que os próximos arquivos gravados vão ter. */
    marcarHora(quando: string) {
      hora = Date.parse(quando);
    },
    porFora: {
      escrever(caminho: string, texto: string) {
        por(caminho, texto);
        avisar();
      },
      apagar(caminho: string) {
        tirar(caminho);
        avisar();
      },
      mover(caminho: string, destino: string) {
        const arquivo = achar(caminho);
        if (!arquivo) throw new Error(`não existe: ${caminho}`);
        tirar(caminho);
        por(destino, arquivo.texto, arquivo.modificado);
        avisar();
      },
      criarPasta(caminho: string) {
        abrirPasta(caminho);
        avisar();
      },
      apagarPasta(caminho: string) {
        apagarPasta(caminho);
        avisar();
      },
      trancar(caminho: string) {
        trancados.set(chaveDoCaminho(caminho), caminho);
        avisar();
      },
      destrancar(caminho: string) {
        trancados.delete(chaveDoCaminho(caminho));
        avisar();
      },
      proteger(caminho: string) {
        protegidos.add(chaveDoCaminho(caminho));
        avisar();
      },
      liberar(caminho: string) {
        protegidos.delete(chaveDoCaminho(caminho));
        avisar();
      },
    },
    /** A próxima operação deste tipo cai, ou a que vier depois de `depoisDe` outras. */
    cair(em: Operacao, quando: Queda, depoisDe = 0) {
      quedas = { em, quando, depoisDe };
    },
    situar(novo: PastaDeNotas["estado"]) {
      estado = novo;
      avisar();
    },
  };
}
