/** Formato validado dos comandos e das consultas de Projetos. */
import { identificador } from "@app/base/identificadores";
import { z } from "zod";

export const LIMITES = { nome: 200 } as const;

// Conta caracteres como o banco: um emoji vale um. O Postgres não guarda o nulo.
const nome = z
  .string()
  .refine(
    (valor) => /\S/.test(valor) && !valor.includes("\u0000") && [...valor].length <= LIMITES.nome,
  );
const id = z.uuid().transform(identificador);

export const novoProjeto = z.object({ name: nome });
export const edicaoDeProjeto = z.object({ name: nome });
export const arquivamentoDeProjeto = z.object({ archived: z.literal(true) });
export const desarquivamentoDeProjeto = z.object({ archived: z.literal(false) });
export const restauracaoDeProjeto = z.object({ deleted: z.literal(false) });
/** Nulo desliga a tarefa do projeto. */
export const vinculoDaTarefa = z.object({ project: id.nullable() });

export const semEntrada = z.object({});
export const projetoPedido = z.object({ id: z.uuid().toLowerCase() });

const versao = z.number().int().positive();
const contagem = z.number().int().nonnegative();
const situacao = z.enum(["open", "in_progress", "paused", "cancelled", "done"]);

const progressoLido = z.object({
  concluidas: contagem,
  contam: contagem,
  canceladas: contagem,
  porcentagem: z.number().int().min(0).max(100).nullable(),
});

const projetoNaLista = z.object({
  id,
  version: versao,
  nome: z.string(),
  arquivado: z.boolean(),
  progresso: progressoLido,
  /** O dia da próxima tarefa em aberto com prazo. */
  proxima: z.string().nullable(),
});

const tarefaDoProjeto = z.object({
  id,
  version: versao,
  title: z.string(),
  status: situacao,
  due_on: z.string().nullable(),
  due_time: z.string().nullable(),
  /** A versão do vínculo, para quem for desligar ou mover. */
  vinculo: versao,
});

export const respostaDosProjetos = z.object({
  hoje: z.string(),
  projetos: z.array(projetoNaLista),
  entregas: z.array(tarefaDoProjeto.extend({ projeto: id, nomeDoProjeto: z.string() })),
});

export const respostaDoProjeto = z
  .object({
    hoje: z.string(),
    projeto: projetoNaLista.extend({ inicio: z.string() }),
    tarefas: z.array(tarefaDoProjeto),
    /** Em aberto e sem projeto, para ligar pela página. */
    semProjeto: z.array(tarefaDoProjeto),
  })
  .nullable();

export const respostaDoVinculo = z
  .object({
    version: versao,
    projeto: id.nullable(),
    projetos: z.array(z.object({ id, nome: z.string() })),
  })
  .nullable();

export const respostaDosVinculos = z.object({
  vinculos: z.array(z.object({ tarefa: id, projeto: id, nome: z.string() })),
});
