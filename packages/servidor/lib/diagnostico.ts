import type { Id } from "@app/base/identificadores";
import pg from "pg";
import { z } from "zod";
import { PapelRecusado, TransacaoCortada } from "../banco.ts";
import { CONECTORES } from "../interruptores.ts";
import type { ModuloNoServidor } from "../modulo.ts";
import { nomesDeRegistroDosAgentes } from "./aplicativos.ts";
import { DA_IDENTIDADE } from "./limpeza.ts";
import { codigoSemRecibo } from "./recusa.ts";

const tiposDeFalha = [
  "DatabaseError",
  "PapelRecusado",
  "TransacaoCortada",
  "Error",
  "RangeError",
  "SegredoIlegivel",
  "TypeError",
  "desconhecida",
] as const;
const estadosDoBanco = [
  "08001",
  "08003",
  "08006",
  "22001",
  "22003",
  "22P02",
  "23502",
  "23503",
  "23505",
  "23514",
  "40001",
  "40P01",
  "42501",
  "42P01",
  "53300",
  "55P03",
  "57014",
  "57P01",
  "XX000",
] as const;
const estadoDoBanco = z.enum(estadosDoBanco);
const codigos = new Set([
  "ok",
  "applied",
  "conflict",
  "rejected",
  "cancelado",
  "repetir",
  "falha_definitiva",
  "posse_perdida",
  "operacao_anterior_sem_efeito",
  "cursor_expired",
  "situacao_invalida",
  "pagina_acima_do_total",
  "limite_excedido",
  "ainda_pode_concluir",
  "confirmar_volta_de_paginas",
  "falha_interface",
  "rascunho_criado",
  "rascunho_retomado",
  "rascunho_descartado",
  "sem_resposta",
  "formato_invalido",
  "desligado",
  "previsao_vencida",
  "marcador_ausente",
  "revogacao_abandonada",
  // Recusas do recebimento de transcrições: códigos estáveis, sem conteúdo.
  "autorizacao_diferente",
  "calendario_indisponivel",
  "campo_desconhecido",
  "chave_invalida",
  "chave_json_duplicada",
  "conteudo_diferente",
  "drive_indisponivel",
  "fala_duplicada",
  "falante_duplicado",
  "falante_inexistente",
  "fora_da_duracao",
  "lacuna_invalida",
  "lista_grande",
  "mensagem_invalida",
  "ordem_invalida",
  "outro_emissor",
  "publicacao_retirada",
  "retirada_indisponivel",
  "reuniao_retirada",
  "revisao_antiga",
  "revisao_indisponivel",
  "sessao_diferente",
  "tamanho_excedido",
  "tempo_invertido",
]);

/** Rotas de fora do registro de módulos: entram pelo nome fixo, como um comando ou consulta. */
const ROTAS_DE_FORA = ["publicacaoDeTranscricao"] as const;

const formato = z.strictObject({
  evento: z.enum([
    "comando",
    "consulta",
    "trabalho",
    "limpeza",
    "fila",
    "interruptor",
    "interface",
  ]),
  nome: z.string().max(80).nullable(),
  canal: z.enum(["web", "mac", "timbro", "assistente", "agente", "trabalho"]).nullable(),
  codigo: z.string().refine((codigo) => codigos.has(codigo) || codigoSemRecibo(codigo)),
  duracao_ms: z.int().nonnegative(),
  request_id: z.uuid(),
  contagem: z.int().nonnegative().optional(),
  revisao: z.int().positive().optional(),
  falha: z
    .strictObject({ tipo: z.enum(tiposDeFalha), sqlstate: estadoDoBanco.nullable() })
    .optional(),
  modulo: z.string().max(64).optional(),
  arquivo: z.enum(["api.ts", "trabalhos.ts", "recebimento-diagnostico.ts"]).optional(),
  tela: z.string().max(40).optional(),
  versao: z
    .string()
    .regex(/^(?:local|[0-9]+\.[0-9]+\.[0-9]+|[a-f0-9]{7,40})$/)
    .max(40)
    .optional(),
  account_ref: z.uuid().optional(),
});

export type Diagnostico = z.infer<typeof formato>;
/** O titular fica na fila interna do serviço, fora do registro destinado à operação. */
export type RegistrarDiagnostico = (registro: Diagnostico, titular?: Id) => void;

export type CatalogoDeDiagnostico = Partial<
  Record<Diagnostico["evento"] | "modulo", ReadonlySet<string>>
>;

/** Trabalhos do próprio serviço, além dos registrados por módulo. */
export const TRABALHOS_DO_SERVICO = {
  pessoasAtivas: "pessoasAtivas",
  /** Uma por etapa da exclusão de conta. */
  exclusaoMarcador: "exclusao_marcador",
  exclusaoRevogacoes: "exclusao_revogacoes",
  exclusaoModulos: "exclusao_modulos",
  exclusaoServico: "exclusao_servico",
  exclusaoConta: "exclusao_conta",
} as const;

/** Os nomes variáveis vêm do registro local de módulos e operações. */
export function catalogoDeDiagnostico(modulos: readonly ModuloNoServidor[]): CatalogoDeDiagnostico {
  const ids = modulos.map(({ id }) => id);
  // O registro do agente de fora diz o cliente e a ferramenta num nome só.
  const dosAgentes = nomesDeRegistroDosAgentes(modulos);
  return {
    modulo: new Set(ids),
    comando: new Set([
      ...modulos.flatMap(({ comandos }) => Object.keys(comandos)),
      ...ROTAS_DE_FORA,
      ...dosAgentes,
    ]),
    consulta: new Set([
      ...modulos.flatMap(({ consultas, privadas }) => [
        ...Object.keys(consultas),
        ...Object.keys(privadas ?? {}),
      ]),
      ...ROTAS_DE_FORA,
      ...dosAgentes,
    ]),
    trabalho: new Set([...ids, ...Object.values(TRABALHOS_DO_SERVICO)]),
    interruptor: new Set([...ids, ...CONECTORES]),
    limpeza: new Set([
      ...ids,
      ...DA_IDENTIDADE.map(({ tabela }) => tabela),
      "arquivos_sem_titular",
      "identity.separated_access",
    ]),
  };
}

/** Reaproveita a reconstrução por lista permitida do Segundo Cérebro (src/core/observabilidade). */
export function filtrarDiagnostico(
  entrada: unknown,
  catalogo: CatalogoDeDiagnostico,
): Diagnostico | null {
  const resultado = formato.safeParse(entrada);
  if (!resultado.success) return null;
  const {
    evento,
    nome,
    canal,
    codigo,
    duracao_ms,
    request_id,
    contagem,
    revisao,
    falha,
    modulo,
    arquivo,
    versao,
    account_ref,
    tela,
  } = resultado.data;
  if (nome !== null && !catalogo[evento]?.has(nome)) return null;
  if (evento === "interface" && (!tela || !catalogo.interface?.has(tela))) return null;
  if (tela !== undefined && evento !== "interface") return null;
  if (modulo !== undefined && !catalogo.modulo?.has(modulo)) return null;
  return {
    evento,
    nome,
    canal,
    codigo,
    duracao_ms,
    request_id,
    ...(contagem !== undefined && { contagem }),
    ...(revisao !== undefined && { revisao }),
    ...(falha !== undefined && { falha: { tipo: falha.tipo, sqlstate: falha.sqlstate } }),
    ...(modulo !== undefined && { modulo }),
    ...(arquivo !== undefined && { arquivo }),
    ...(tela !== undefined && { tela }),
    ...(versao !== undefined && { versao }),
    ...(account_ref !== undefined && { account_ref }),
  };
}

export interface MetadadosDoDiagnostico {
  versao?: string;
}

export function protegerRegistro(
  registrar: RegistrarDiagnostico,
  catalogo: CatalogoDeDiagnostico,
  { versao }: MetadadosDoDiagnostico = {},
): RegistrarDiagnostico {
  return (entrada, titular) => {
    try {
      const registro = filtrarDiagnostico(
        {
          ...entrada,
          ...(versao !== undefined && { versao }),
        },
        catalogo,
      );
      if (registro) registrar(registro, titular);
    } catch {
      // O destino do diagnóstico pode falhar enquanto o produto segue atendendo.
    }
  };
}

export function descreverFalha(erro: unknown): NonNullable<Diagnostico["falha"]> {
  if (erro instanceof Error && erro.cause instanceof PapelRecusado) erro = erro.cause;
  if (erro instanceof pg.DatabaseError) {
    const estado = estadoDoBanco.safeParse(erro.code);
    return { tipo: "DatabaseError", sqlstate: estado.success ? estado.data : null };
  }
  if (erro instanceof TransacaoCortada) {
    const estado = estadoDoBanco.safeParse(erro.code);
    return { tipo: "TransacaoCortada", sqlstate: estado.success ? estado.data : null };
  }
  if (erro instanceof PapelRecusado) return { tipo: "PapelRecusado", sqlstate: null };
  const estado = estadoDoBanco.safeParse(
    erro instanceof Error && "code" in erro ? erro.code : null,
  );
  return {
    tipo: erro instanceof Error ? "Error" : "desconhecida",
    sqlstate: estado.success ? estado.data : null,
  };
}
