/**
 * A pasta das notas: a porta que quem abre o Mac entrega e as regras de nome e de caminho. Nada
 * aqui toca no disco. A porta é a mesma forma de `notasDoMac()`, da ponte (MS-114).
 */

export interface PastaDeNotas {
  estado: "disponivel" | "ausente" | "sem_pasta";
  nome: string | null;
  interna: boolean;
}

export interface ArquivoDeNota {
  /** Relativo à pasta, com `/`. */
  caminho: string;
  /** Muda quando os bytes do arquivo mudam. */
  soma: string;
  bytes: number;
  /** Quando o conteúdo mudou, em milissegundos. Zero: não se sabe. Mover não muda. */
  modificado: number;
}

export interface InventarioDeNotas {
  /** Como em `listar`. */
  arquivos: ArquivoDeNota[];
  /** Como em `pastas`. */
  pastas: string[];
  /** Arquivos e pastas que o Mac não conseguiu ler, relativos à pasta das notas. */
  inacessiveis: string[];
}

/**
 * Toda falha lança `FalhaDeDados`: `arquivo_mudou` (a soma não confere ou o destino existe),
 * `nao_encontrado`, `pasta_ausente`, `invalido`, `somente_leitura` ou `sem_resposta`.
 */
export interface PortaDeNotas {
  situacao(): Promise<PastaDeNotas>;
  /** Todos os `.md`, também os de `.excluidas/`. Pasta inacessível falha: nunca vem vazia. */
  listar(): Promise<ArquivoDeNota[]>;
  /**
   * A lista e as pastas numa leitura só, sem falhar por um item que não abre. O que vem em
   * `inacessiveis`, e o que há dentro dele, não foi apagado.
   */
  inventario?(): Promise<InventarioDeNotas>;
  ler(caminho: string): Promise<{ texto: string; soma: string; bytes: number }>;
  /** Com soma nula, só cria. Troca o arquivo inteiro de uma vez. */
  gravar(caminho: string, texto: string, soma: string | null): Promise<{ soma: string }>;
  /** O destino precisa estar livre. */
  mover(caminho: string, destino: string, soma: string): Promise<void>;
  /** Só o que já está em `.excluidas/`. */
  apagar(caminho: string, soma: string): Promise<void>;
  /** As pastas dos cadernos, também as vazias e as de dentro, sem as ocultas. */
  pastas(): Promise<string[]>;
  /** Um nível, na raiz. Ocupado: `arquivo_mudou`. */
  criarPasta(nome: string): Promise<void>;
  /** No mesmo lugar, com tudo o que há dentro. `novo` é só o último nome. */
  renomearPasta(nome: string, novo: string): Promise<void>;
  /** Só pasta vazia: com qualquer outra coisa dentro, `invalido` e nada sai. */
  removerPasta(nome: string): Promise<void>;
  observar(avisar: () => void): () => void;
}

export const PASTA_DE_EXCLUIDAS = ".excluidas";
/** Acima disto a ponte não grava: a nota abre só para leitura. */
export const LIMITE_DO_ARQUIVO = 512 * 1024;
export const SUFIXO_DA_COPIA = " (cópia de conflito)";

/** Os 255 bytes de um nome, com folga para `.md`, o número e o sufixo da cópia. */
const LIMITE_DO_NOME = 200;
const SEM_TITULO = "Sem título";

const emBytes = (texto: string) => new TextEncoder().encode(texto).length;

function ate(texto: string, limite: number): string {
  let saida = "";
  let total = 0;
  for (const letra of texto) {
    total += emBytes(letra);
    if (total > limite) break;
    saida += letra;
  }
  return saida;
}

/** O título ou o nome de caderno como nome de arquivo: o que o Mac não aceita vira `-`. */
export function nomeSeguro(texto: string, reserva = SEM_TITULO): string {
  const limpo = texto
    .normalize("NFC")
    .replace(/[/\\:\p{Cc}\p{Cs}\u2028\u2029]/gu, "-")
    .trim()
    .replace(/^\./, "-");
  return ate(limpo, LIMITE_DO_NOME).trim() || reserva;
}

/** O Mac não separa maiúsculas: dois caminhos com a mesma chave são o mesmo arquivo. */
export const chaveDoCaminho = (caminho: string) => caminho.normalize("NFC").toLowerCase();

export interface Lugar {
  excluida: boolean;
  /** Vazia em Notas rápidas. */
  pasta: string;
  /** Sem o `.md`. */
  nome: string;
}

export function lugarDe(caminho: string): Lugar {
  const partes = caminho.split("/");
  const excluida = partes[0] === PASTA_DE_EXCLUIDAS;
  if (excluida) partes.shift();
  const arquivo = partes.pop() ?? "";
  return { excluida, pasta: partes.join("/"), nome: arquivo.replace(/\.md$/i, "") };
}

export const caminhoDe = (pasta: string, nome: string, excluida = false) =>
  [...(excluida ? [PASTA_DE_EXCLUIDAS] : []), ...(pasta ? [pasta] : []), `${nome}.md`].join("/");

/** "Nome", "Nome 2", "Nome 3"… */
export const numerado = (nome: string, vez: number) => (vez > 1 ? `${nome} ${vez}` : nome);

/** O nome sem o número que a repetição acrescenta é o deste título? */
export const ehNomeDe = (nome: string, esperado: string) => {
  const atual = nome.normalize("NFC");
  return (
    atual === esperado ||
    (atual.startsWith(`${esperado} `) &&
      /^[2-9]$|^[1-9]\d+$/.test(atual.slice(esperado.length + 1)))
  );
};

/**
 * O título é o nome do arquivo. O cabeçalho só vale quando guarda o que o nome não pôde dizer:
 * renomeado o arquivo por fora, vale o nome novo.
 */
export function tituloDoArquivo(nome: string, noCabecalho: string | null): string {
  if (noCabecalho === null) return nome;
  const seguro = nomeSeguro(noCabecalho);
  return seguro !== noCabecalho && ehNomeDe(nome, seguro) ? noCabecalho : nome;
}

/** O que vai no campo `titulo`: nulo quando o nome do arquivo já diz o título. */
export const tituloNoCabecalho = (titulo: string) =>
  nomeSeguro(titulo) === titulo ? null : JSON.stringify(titulo);

export const ehId = (valor: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(valor);

/**
 * Um identificador tirado de um texto, o mesmo a cada vez: é o que faz o índice refeito dar à
 * mesma nota o mesmo identificador. Não protege nada.
 */
export function derivarId(semente: string): string {
  const hexa = [0x811c9dc5, 0x050c5d1f, 0x1b873593, 0x9e3779b9]
    .map((inicio) => {
      let soma = inicio;
      for (let i = 0; i < semente.length; i++) {
        soma = Math.imul(soma ^ semente.charCodeAt(i), 16777619);
      }
      soma = Math.imul(soma ^ (soma >>> 16), 2246822507);
      soma = Math.imul(soma ^ (soma >>> 13), 3266489909);
      return ((soma ^ (soma >>> 16)) >>> 0).toString(16).padStart(8, "0");
    })
    .join("");
  const variante = ((Number.parseInt(hexa[16] as string, 16) & 3) | 8).toString(16);
  return [
    hexa.slice(0, 8),
    hexa.slice(8, 12),
    `8${hexa.slice(13, 16)}`,
    `${variante}${hexa.slice(17, 20)}`,
    hexa.slice(20, 32),
  ].join("-");
}
