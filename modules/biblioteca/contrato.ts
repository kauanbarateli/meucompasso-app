import { diaCivil, fuso } from "@app/base/tempo";
import { z } from "zod";
import { recusaDoRegistro } from "./dominio.ts";

export const LIMITES = {
  titulo: 200,
  autor: 200,
  edicao: 100,
  medida: 2_147_483_647,
  historico: 20,
} as const;
export const CODIGOS = {
  paginaAcimaDoTotal: "pagina_acima_do_total",
  confirmarVolta: "confirmar_volta_de_paginas",
} as const;

const texto = (maximo: number) =>
  z.string().refine((valor) => !valor.includes("\u0000") && [...valor].length <= maximo);
const titulo = texto(LIMITES.titulo).refine((valor) => valor.trim().length > 0);
const autor = texto(LIMITES.autor).nullable();
const edicao = texto(LIMITES.edicao).nullable();
const pagina = z.number().int().min(0).max(LIMITES.medida).nullable();
const medida = z.number().int().min(1).max(LIMITES.medida).nullable();
const id = z.uuid().toLowerCase();
const versao = z.number().int().positive();
const dia = z.string().refine((valor) => {
  try {
    diaCivil(valor);
    return true;
  } catch {
    return false;
  }
});

export const novoLivro = z.strictObject({
  title: titulo,
  author: autor,
  edition: edicao,
  page_count: medida,
  initial_page: pagina,
});

const recusasDoLivroNovo: Record<string, string> = {
  title: `Use um título de até ${LIMITES.titulo} caracteres.`,
  author: `Use até ${LIMITES.autor} caracteres no autor.`,
  edition: `Use até ${LIMITES.edicao} caracteres na edição.`,
  page_count: "O total de páginas precisa ser de 1 em diante.",
  initial_page: "Confira a página em que você está.",
};

/** O que o serviço recusaria num livro novo, para a tela dizer antes de enviar. */
export function recusaDoNovoLivro(
  campos: Readonly<Record<string, string | number | null>>,
): { nome: string; mensagem: string } | null {
  const lido = novoLivro.safeParse(campos);
  if (!lido.success) {
    const nome = String(lido.error.issues[0]?.path[0] ?? "title");
    return { nome, mensagem: recusasDoLivroNovo[nome] ?? "Confira os dados do livro." };
  }
  const { initial_page, page_count } = lido.data;
  const mensagem = recusaDoRegistro({
    pagina: initial_page,
    total: page_count,
    paginaAnterior: null,
    confirmouVolta: false,
  });
  return mensagem ? { nome: "initial_page", mensagem } : null;
}

export const novoRegistroDeLeitura = z
  .strictObject({
    work_id: id,
    page: pagina,
    minutes: medida,
    confirmed_rewind: z.boolean(),
  })
  .refine(({ page, minutes }) => page !== null || minutes !== null);

export const correcaoDeLeitura = z
  .strictObject({
    page: pagina.optional(),
    minutes: medida.optional(),
    confirmed_rewind: z.boolean().optional(),
  })
  .refine(({ page, minutes }) => page !== undefined || minutes !== undefined);

export const exclusaoDeLeitura = z.strictObject({
  deleted: z.literal(true),
  page: pagina,
  minutes: medida,
  confirmed_rewind: z.boolean().optional(),
});
export const restauracaoDeLeitura = z.strictObject({
  deleted: z.literal(false),
  confirmed_rewind: z.boolean().optional(),
});
export const historicoPedido = z.strictObject({
  id,
  registro: id.optional(),
  offset: z.coerce.number<string | number>().int().nonnegative().optional(),
});

const progresso = z.object({
  pagina,
  percentual: z.number().min(0).max(100).nullable(),
  minutos: z.number().int().nonnegative(),
  lido: z.boolean(),
});
export const livroLido = z.object({
  id,
  version: versao,
  title: titulo,
  author: autor,
  edition: edicao,
  page_count: medida,
  progresso,
});
export const respostaBiblioteca = z.object({
  livros: z.array(livroLido),
  leituraAtual: id.nullable(),
  semana: z.object({
    hoje: dia,
    inicio: dia,
    fim: dia,
    minutos: z.number().int().nonnegative(),
    diasDeLeitura: z.number().int().min(0).max(7),
    dias: z
      .array(z.object({ dia, minutos: z.number().int().nonnegative(), temRegistro: z.boolean() }))
      .length(7),
    ultimaSessao: medida,
  }),
});
export const respostaLeituraAtual = z.object({
  livro: livroLido.nullable(),
  fuso: z.string().transform((nome, contexto) => {
    try {
      return fuso(nome);
    } catch {
      contexto.addIssue({ code: "custom", message: "Fuso desconhecido." });
      return z.NEVER;
    }
  }),
});
export const registroLido = z.object({
  id,
  version: versao,
  read_on: dia,
  page: pagina,
  minutes: medida,
});
export const respostaHistorico = z.object({
  registros: z.array(registroLido),
  mais: z.boolean(),
});

export type EntradaLivro = z.infer<typeof novoLivro>;
export type EntradaLeitura = z.infer<typeof novoRegistroDeLeitura>;
export type LivroLido = z.infer<typeof livroLido>;
export type RegistroLido = z.infer<typeof registroLido>;
export type ResumoBiblioteca = z.infer<typeof respostaBiblioteca>;
