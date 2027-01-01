/** Formato validado dos comandos e das consultas de cadernos e notas. */
import { z } from "zod";
import { LIMITES_DO_DOCUMENTO } from "./dominio.ts";

export const LIMITES = { titulo: 200, nomeDoCaderno: 80, lista: 200, versoes: 20 } as const;

/**
 * O corpo de um comando que leva o documento. O documento vai como texto dentro do JSON do
 * envelope, e cada aspa ou barra dele vira duas: no pior caso o dobro, mais o envelope.
 */
export const CORPO_MAXIMO_DA_NOTA = 2 * LIMITES_DO_DOCUMENTO.bytes + 8 * 1024;

export const CODIGOS = {
  notaGrande: "nota_grande",
  documentoInvalido: "documento_invalido",
  notaVazia: "nota_vazia",
  cadernoIndisponivel: "caderno_indisponivel",
  notaExcluida: "nota_excluida",
  versaoAntiga: "versao_antiga",
} as const;

const id = z.uuid().toLowerCase();

/** Conta caracteres como o banco: um emoji vale um. Sem quebra de linha nem outro controle. */
const linha = (maximo: number) =>
  z.string().refine((valor) => !/[\p{Cc}\p{Cs}]/u.test(valor) && [...valor].length <= maximo);

const titulo = linha(LIMITES.titulo);
const nomeDoCaderno = linha(LIMITES.nomeDoCaderno).refine((valor) => valor.trim().length > 0);

/**
 * Regravado sem espaços e sem chave repetida, para guardar só o que foi conferido. O que
 * passa do limite ou não é JSON segue como veio, e o comando o recusa dizendo por quê.
 */
const conteudo = z.string().transform((valor) => {
  if (valor.length > LIMITES_DO_DOCUMENTO.bytes) return valor;
  try {
    return JSON.stringify(JSON.parse(valor));
  } catch {
    return valor;
  }
});

export const novaNota = z.strictObject({
  title: titulo,
  content: conteudo,
  notebook_id: id.nullable(),
});
export const textoDaNota = z.strictObject({ title: titulo, content: conteudo }).partial();
export const organizacaoDaNota = z
  .strictObject({ notebook_id: id.nullable(), archived: z.boolean() })
  .partial();
export const restauracaoDeNota = z.strictObject({ deleted: z.literal(false) });

export const novoCaderno = z.strictObject({ name: nomeDoCaderno });
/** `notes_to` diz o destino das notas: Notas rápidas, Excluídas ou outro caderno. */
export const exclusaoDeCaderno = z.strictObject({
  deleted: z.literal(true),
  notes_to: z.union([z.literal("quick"), z.literal("trash"), id]),
});

const versao = z.number().int().positive();

/** O texto que o serviço recusou porque a nota tinha mudado, guardado até a escolha. */
export const novaVersaoDaNota = z.strictObject({ note_id: id, title: titulo, content: conteudo });
/** `nota`: fica o que está na nota. `recusada`: fica o outro. `duas`: o outro vira nota. */
export const ESCOLHAS_DE_VERSAO = ["nota", "recusada", "duas"] as const;
export const escolhaDeVersao = z.strictObject({
  escolha: z.enum(ESCOLHAS_DE_VERSAO),
  /** A versão da nota que a pessoa comparou. Nula ao recuperar o que sobrou de uma escolha. */
  nota_vista: versao.nullable(),
  nova_nota_id: id.nullable(),
});

export const semEntrada = z.strictObject({});
export const notaPedida = z.strictObject({ id });
export const filtroDeNotas = z.strictObject({
  /** Ausente: todas. `quick`: Notas rápidas. */
  notebook: z.union([z.literal("quick"), id]).optional(),
  archived: z.enum(["true", "false"]).optional(),
});

export const respostaCadernos = z.object({
  items: z.array(z.object({ id, version: versao, name: z.string(), total: z.number() })),
  quick_total: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

const notaNaLista = z.object({
  id,
  version: versao,
  title: z.string(),
  /** A primeira linha do texto, para a nota sem título. */
  first_line: z.string(),
  notebook_id: id.nullable(),
  notebook_name: z.string().nullable(),
  changed_at: z.string(),
  archived: z.boolean(),
  /** Quantas versões esperam escolha. */
  versoes: z.number().int().nonnegative(),
});
export const respostaNotas = z.object({ items: z.array(notaNaLista), mais: z.boolean() });

export const respostaNota = notaNaLista.omit({ first_line: true }).extend({
  /** Nulo quando o guardado não passa na conferência: a tela não tenta mostrar. */
  content: z.string().nullable(),
  created_at: z.string(),
  /**
   * Só no app local: o arquivo não se edita aqui. `markdown` tem o que o editor não representa;
   * `grande` passa de 512 KiB. O conteúdo vem como um bloco de código.
   */
  somente_leitura: z.enum(["markdown", "grande"]).optional(),
  /** Só com `somente_leitura`: o arquivo, a partir da pasta das notas. É o que `abrirFora` recebe. */
  caminho: z.string().optional(),
  /** Só no Mac: há envio desta nota na fila deste aparelho. */
  fila: z.object({ ultima: z.string(), parada: z.boolean() }).optional(),
});

export const respostaExcluidas = z.object({
  items: z.array(
    z.object({
      id,
      version: versao,
      title: z.string(),
      first_line: z.string(),
      deleted_at: z.string(),
      /** Nulo para Notas rápidas e para o caderno que não existe mais. */
      notebook_name: z.string().nullable(),
      /** A restauração vai para Notas rápidas, e a tela diz isso. */
      notebook_deleted: z.boolean(),
    }),
  ),
  mais: z.boolean(),
});

/** A nota e o que espera escolha, lidos juntos: a escolha leva a versão que foi mostrada. */
export const respostaVersoes = z.object({
  nota: z
    .object({
      id,
      version: versao,
      title: z.string(),
      content: z.string().nullable(),
      changed_at: z.string(),
      changed_channel: z.string(),
    })
    .nullable(),
  items: z.array(
    z.object({
      id,
      version: versao,
      title: z.string(),
      content: z.string().nullable(),
      written_channel: z.string(),
      created_at: z.string(),
    }),
  ),
});

/** O que sobrou de uma escolha e ainda pode voltar como nota. */
export const respostaSobras = z.object({
  items: z.array(
    z.object({
      id,
      version: versao,
      title: z.string(),
      first_line: z.string(),
      resolved_at: z.string(),
    }),
  ),
});

export type VersoesDaNota = z.infer<typeof respostaVersoes>;
export type Sobras = z.infer<typeof respostaSobras>;
export type ResumoDosCadernos = z.infer<typeof respostaCadernos>;
export type NotaNaLista = z.infer<typeof notaNaLista>;
export type NotaLida = z.infer<typeof respostaNota>;
export type NotasExcluidas = z.infer<typeof respostaExcluidas>;

/** Como este registro aparece quando ligado a outro (ADR 0099). O Mac sem rede usa o mesmo. */
export const TIPO_VINCULAVEL = { tipo: "nota", titulo: "Notas", icone: "nota" } as const;
/** O nome, a situação e o destino da nota ligada, iguais no serviço e no Mac. */
export const vinculoDaNota = (nota: {
  id: string;
  title: string;
  first_line: string;
  archived: boolean;
}) => ({
  titulo: nota.title.trim() || nota.first_line || "Nota sem título",
  situacao: nota.archived ? "Arquivada" : null,
  destino: `/notas?nota=${nota.id}`,
});
/** A porta do aparelho que guarda sozinha o texto recusado avisa a nota aberta por aqui. */
export interface AvisoDeVersaoGuardada {
  aoGuardarVersao?(
    nota: string,
    avisar: (versao: string, texto: { title: string; content: string }) => void,
  ): void;
}
