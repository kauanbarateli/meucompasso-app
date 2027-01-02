/** Formato validado dos comandos e das consultas de Projetos. */
import { identificador } from "@app/base/identificadores";
import { z } from "zod";
import { LIMITE_DE_FOLHAS } from "./dominio.ts";

export const LIMITES = { nome: 200, descricao: 280 } as const;
/** Por tipo: o que a página mostra de início, o que mostra aberto e o que a escolha oferece. */
export const VINCULOS = { pagina: 20, inteiro: 500, escolha: 200 } as const;

// Conta caracteres como o banco: um emoji vale um. O Postgres não guarda o nulo.
const nome = z
  .string()
  .refine(
    (valor) => /\S/.test(valor) && !valor.includes("\u0000") && [...valor].length <= LIMITES.nome,
  );
const id = z.uuid().transform(identificador);

const descricao = z
  .string()
  .refine((valor) => !valor.includes("\u0000") && [...valor].length <= LIMITES.descricao);
export const cenasDaPasta = [
  "farol",
  "dunas",
  "aurora",
  "trem",
  "garca",
  "baloes",
  "casario",
  "baleia",
] as const;
export type CenaDaPasta = (typeof cenasDaPasta)[number];
const cena = z.enum(cenasDaPasta).nullable().optional();
export const novoProjeto = z.object({
  name: nome,
  description: descricao.optional(),
  cover_scene: cena,
});
export const edicaoDeProjeto = z
  .object({ name: nome.optional(), description: descricao.optional(), cover_scene: cena })
  .refine((campos) => Object.keys(campos).length > 0);
export const arquivamentoDeProjeto = z.object({ archived: z.literal(true) });
export const desarquivamentoDeProjeto = z.object({ archived: z.literal(false) });
export const restauracaoDeProjeto = z.object({ deleted: z.literal(false) });
export const mudancaDaCapa = z
  .strictObject({
    cover_id: z.uuid().nullable().optional(),
    pending_cover_id: z.uuid().nullable().optional(),
  })
  .refine((campos) => Object.keys(campos).length > 0);
/** Nulo desliga a tarefa do projeto. */
export const vinculoDaTarefa = z.object({ project: id.nullable() });

export const semEntrada = z.object({});
export const projetoPedido = z.object({ id: z.uuid().toLowerCase() });

const versao = z.number().int().positive();
const contagem = z.number().int().nonnegative();
const situacao = z.enum(["open", "in_progress", "paused", "cancelled", "done"]);

const progressoLido = z.object({
  base: z.literal("aulas").optional(),
  concluidas: contagem,
  contam: contagem,
  canceladas: contagem,
  porcentagem: z.number().int().min(0).max(100).nullable(),
});

const projetoNaLista = z.object({
  id,
  version: versao,
  nome: z.string(),
  descricao: z.string().default(""),
  arquivado: z.boolean(),
  capa_id: z.uuid().nullable(),
  cena,
  capa_pendente_id: z.uuid().nullable(),
  folhas: z.array(z.object({ id, title: z.string() })).max(LIMITE_DE_FOLHAS),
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
  externa: z.boolean().optional(),
  /** A versão do vínculo, para quem for desligar ou mover. */
  vinculo: versao,
});

export const respostaDosProjetos = z.object({
  hoje: z.string(),
  indisponiveis: z.array(z.string()).optional(),
  projetos: z.array(projetoNaLista),
  entregas: z.array(tarefaDoProjeto.extend({ projeto: id, nomeDoProjeto: z.string() })),
});

export const respostaDoProjeto = z
  .object({
    hoje: z.string(),
    indisponiveis: z.array(z.string()).optional(),
    projeto: projetoNaLista.extend({ inicio: z.string() }),
    tarefas: z.array(tarefaDoProjeto),
    /** Em aberto e sem projeto, para ligar pela página. */
    semProjeto: z.array(tarefaDoProjeto),
  })
  .nullable();

/** Só no app sem conta: o que está excluído e ainda pode voltar, sem prazo. */
export const respostaDosExcluidos = z.object({
  projetos: z.array(z.object({ id, nome: z.string(), version: versao })),
});

export const respostaDoVinculo = z
  .object({
    version: versao,
    projeto: id.nullable(),
    projetos: z.array(z.object({ id, nome: z.string() })),
  })
  .nullable();

export const respostaDoHistoricoDeDelegacoes = z.object({
  continuar: z.uuid().nullable(),
  itens: z.array(
    z.object({
      id: z.uuid(),
      dia: z.iso.date(),
      pessoas: z.array(z.string()).nullable(),
      url: z.url().nullable(),
      naoConferido: z.boolean().optional(),
      retorno: z
        .object({
          tarefa: z.uuid(),
          delegacao: z.uuid(),
          identidade: z.string(),
          anteriores: z.array(z.string()),
          titulo: z.string(),
          atualizadaEm: z.string().nullable(),
          pessoas: z.array(z.object({ id: z.string(), nome: z.string() })),
          fuso: z.string(),
        })
        .nullable()
        .optional(),
    }),
  ),
});

export const respostaDosVinculos = z.object({
  vinculos: z.array(z.object({ tarefa: id, projeto: id, nome: z.string() })),
});

const tipoDeRegistro = z.string().regex(/^[a-z][a-z_]{0,39}$/);
/** Só o tipo e o identificador: título e conteúdo não entram no vínculo. */
export const novoVinculo = z.object({ project: id, kind: tipoDeRegistro, target: id });
export const refazimentoDeVinculo = z.object({ removed: z.literal(false) });
export const itensPedidos = z.object({
  id: z.uuid().toLowerCase(),
  /** O tipo que a pessoa pediu para ver por inteiro. */
  tipo: tipoDeRegistro.optional(),
  /** Só os grupos que moram num serviço de fora, com o que a origem disser deles. */
  fora: z.literal("sim").optional(),
});
export const registrosPedidos = z.object({
  id: z.uuid().toLowerCase(),
  tipo: tipoDeRegistro.optional(),
});
export const registroPedido = z.object({ tipo: tipoDeRegistro, alvo: z.uuid().toLowerCase() });

/** `sem_internet` só o Mac responde, para o tipo que a cópia dele não traz. */
const motivo = z.enum(["excluido", "sem_acesso", "sem_internet"]);
const itemLigado = z.object({
  id,
  version: versao,
  alvo: id,
  /**
   * Nulos quando o original está indisponível. Nele, `situacao` ainda pode dizer o que fazer para
   * voltar a alcançá-lo.
   */
  titulo: z.string().nullable(),
  situacao: z.string().nullable(),
  destino: z.string().nullable(),
  indisponivel: motivo.nullable(),
});

export const respostaDosItens = z
  .object({
    grupos: z.array(
      z.object({
        tipo: z.string(),
        titulo: z.string(),
        icone: z.string(),
        total: contagem,
        itens: z.array(itemLigado),
        /** Falta perguntar à origem: a tela pede o grupo de novo, com `fora`. */
        deFora: z.boolean().optional(),
      }),
    ),
  })
  .nullable();

export const respostaDosRegistros = z
  .object({
    tipos: z.array(z.object({ tipo: z.string(), titulo: z.string() })),
    /** O tipo a que os registros pertencem. */
    tipo: z.string().nullable(),
    registros: z.array(
      z.object({ id, titulo: z.string(), situacao: z.string().nullable(), ligado: z.boolean() }),
    ),
  })
  .nullable();

export const respostaDoRegistro = z
  .object({
    projetos: z.array(
      z.object({
        id,
        nome: z.string(),
        arquivado: z.boolean(),
        ligacao: z.object({ id, version: versao }).nullable(),
      }),
    ),
  })
  .nullable();

/** O serviço só devolve materiais cujo original ainda está acessível. */
export const respostaDosMateriaisRecentes = z.object({
  materiais: z
    .array(
      z.object({
        id,
        projeto: z.string(),
        origem: z.string(),
        icone: z.string(),
        titulo: z.string(),
        destino: z.string(),
      }),
    )
    .max(3),
});
