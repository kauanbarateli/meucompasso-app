/** O provedor registrado e o que dele volta, conferido antes de valer. */

import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import type { Autorizador } from "@app/conectores/autorizacao";
import type { CalendarioDoGoogle } from "@app/conectores/google/calendarios";
import type { ArquivoDoGoogle, UnidadeDoGoogle } from "@app/conectores/google/drive";
import type { PaginaDeEventos, PontoDoEvento } from "@app/conectores/google/eventos";
import type { AvisarQuemPropos } from "@app/servidor/operacoes";
import type { Segredos } from "@app/servidor/segredos";
import { z } from "zod";
import type { iconeDeServico } from "../contrato.ts";
import type { Permissao } from "../dominio.ts";
import type { NaConta } from "./linhas.ts";

export interface Provedor {
  /** Como aparece no endereço de retorno e no banco. */
  servico: string;
  nome: string;
  descricao: string;
  icone?: z.infer<typeof iconeDeServico>;
  permissoes: readonly Permissao[];
  /** A identidade autorizada pode continuar ligada mesmo sem acesso ao conteúdo. */
  aceitaSomenteIdentidade?: boolean;
  /** Nada sai de verdade por ele. A falta vale como serviço de verdade. */
  simulado?: true;
  autorizador: Autorizador;
  /**
   * A pessoa conecta colando a própria chave. Sem renovação nem revogação do lado de lá:
   * desconectar apaga a chave aqui, na hora.
   */
  porChave?: {
    /** Conferido antes de a chave ir para qualquer cabeçalho: o erro de um inválido a repetiria. */
    formato: RegExp;
    /** A resposta é conferida por `respostaDaChave`. */
    conferir(chave: string, sinal: AbortSignal): Promise<unknown>;
  };
  /** Não há tela de autorização do provedor: só a chave. */
  semAutorizacao?: boolean;
  /** Disponível somente em um provedor sintético registrado explicitamente. */
  buscarFoto?(
    acesso: string,
    nome: string | null,
    endereco: string | null,
    sinal: AbortSignal,
  ): Promise<{ tipo: "image/png" | "image/jpeg"; imagem: Uint8Array } | null>;
  /** Apaga da memória o que foi lido para mostrar fotos. */
  esquecerFotos?(): void;
  seletorDrive?: {
    endereco(pedido: { estado: string; desafio: string }): string;
    trocarCodigo(codigo: string, verificador: string, sinal: AbortSignal): Promise<void>;
    conferir(
      acesso: string,
      ids: readonly string[],
      depois: () => Promise<void>,
      sinal: AbortSignal,
    ): Promise<readonly string[]>;
  };
  lerArquivoDrive?(
    acesso: string,
    id: string,
    sinal: AbortSignal,
  ): Promise<{ situacao: "disponivel"; arquivo: ArquivoDoGoogle } | { situacao: "indisponivel" }>;
  navegarDrive?(
    acesso: string,
    entrada: { pasta?: string; unidade?: string; nome?: string; pagina?: string },
    sinal: AbortSignal,
  ): Promise<{ arquivos: ArquivoDoGoogle[]; proxima: string | null }>;
  unidadesDrive?(
    acesso: string,
    pagina: string | undefined,
    sinal: AbortSignal,
  ): Promise<{ unidades: UnidadeDoGoogle[]; proxima: string | null }>;
  listarCalendarios?(acesso: string, sinal: AbortSignal): Promise<readonly CalendarioDoGoogle[]>;
  listarEventos?(
    acesso: string,
    calendario: string,
    cursor: string | null,
    desde: string,
    pagina: string | null,
    sinal: AbortSignal,
  ): Promise<PaginaDeEventos>;
  proximaOcorrencia?(
    acesso: string,
    calendario: string,
    serie: string,
    desde: string,
    sinal: AbortSignal,
  ): Promise<PontoDoEvento | null>;
  /**
   * A autorização valeu, pela primeira vez ou de novo: o provedor remonta o que mantém para a
   * conta, na transação dela e sem chamar o serviço. `trazer`: a pessoa pediu o conteúdo no mesmo
   * clique, e o provedor deixa a busca na fila.
   */
  aoAutorizar?(
    contexto: NaConta,
    alvo: { conexao: Id; geracao: number; trazer?: boolean },
  ): Promise<void>;
  /**
   * Apaga a cópia local do conteúdo que veio desta conexão, na transação de quem pede. Com
   * `permissoes`, só o que dependia delas. Sem ele, o provedor não guarda cópia.
   */
  apagarConteudo?(
    contexto: NaConta,
    alvo: {
      conexao: Id;
      permissoes: readonly string[] | null;
      /** Para a cópia que carrega operações a confirmar: quem as propôs fica sabendo. */
      avisar?: AvisarQuemPropos;
    },
  ): Promise<void>;
}

/** O que se guarda cifrado por conexão. */
export interface Credencial {
  acesso: string;
  renovacao: string | null;
  venceEm: Instante | null;
  renovarEm?: Instante | null | undefined;
  /** A chave que a pessoa colou: não há revogação do lado de lá. */
  daPessoa?: true;
}

const texto = z.string().min(1).max(200);
const credencial = z.string().min(1).max(8000);
/** Dez anos: acima disso, a data sairia da faixa. */
const validade = z.number().int().positive().max(315_360_000).nullable();

const momento = z.iso.datetime().transform(instante).nullable();
export const credencialGuardada = z.object({
  acesso: credencial,
  renovacao: credencial.nullable(),
  venceEm: momento,
  renovarEm: momento.optional(),
});

export async function lerCredencial(segredos: Segredos, contexto: NaConta, id: Id) {
  const segredo = await segredos.ler(contexto.banco, contexto.titular, id);
  const conferido = credencialGuardada.safeParse(segredo);
  return conferido.success ? conferido.data : null;
}

export const respostaDaTroca = z.discriminatedUnion("situacao", [
  z.object({
    situacao: z.literal("concedido"),
    identidade: z.object({ id: z.string().min(1).max(255), rotulo: z.string().min(1).max(254) }),
    escopos: z.array(texto).max(100),
    acesso: credencial,
    renovacao: credencial.nullable(),
    validadeSegundos: validade,
  }),
  z.object({ situacao: z.literal("recusado") }),
  z.object({
    situacao: z.literal("identidade_indisponivel"),
    acesso: credencial,
    renovacao: credencial.nullable(),
    validadeSegundos: validade,
  }),
]);

export const respostaDaChave = z.discriminatedUnion("situacao", [
  z.object({
    situacao: z.literal("valida"),
    identidade: z.object({ id: z.string().min(1).max(255), rotulo: z.string().min(1).max(254) }),
  }),
  z.object({ situacao: z.literal("recusada") }),
  /** A chave existe, e o serviço não a deixa ler. */
  z.object({ situacao: z.literal("proibida") }),
  z.object({ situacao: z.literal("limite") }),
]);

export const respostaDaRenovacao = z.discriminatedUnion("situacao", [
  z.object({
    situacao: z.literal("renovado"),
    acesso: credencial,
    renovacao: credencial.nullable(),
    validadeSegundos: validade,
  }),
  z.object({
    situacao: z.literal("precisa_reconectar"),
    motivo: z.enum(["expirada", "recusada", "revogada"]),
  }),
]);

export interface Registro {
  evento: "conexao";
  /** O provedor. Nunca a conta. */
  nome: string;
  codigo: string;
  duracao_ms: number;
  contagem: number;
  /** A classe do erro, nunca a mensagem. */
  falha?: string;
}

export type Registrar = (registro: Registro) => void;

/**
 * Uma chamada ao provedor, com prazo. Nulo quer dizer "não sei": lançou, demorou ou respondeu
 * fora do contrato. Nada do que ele disse é repetido.
 */
export async function chamar<T>(
  provedor: Provedor,
  operacao: string,
  { prazoMs, registrar }: { prazoMs: number; registrar: Registrar },
  chamada: (sinal: AbortSignal) => Promise<unknown>,
  formato: z.ZodType<T>,
): Promise<T | null> {
  const inicio = performance.now();
  const sinal = AbortSignal.timeout(prazoMs);
  let falha: string | undefined;
  let lida: T | null = null;
  try {
    // O conector que ignora o sinal também não segura ninguém além do prazo.
    const resposta = await Promise.race([
      chamada(sinal),
      new Promise<never>((_, recusar) =>
        sinal.addEventListener("abort", () => recusar(sinal.reason), { once: true }),
      ),
    ]);
    const conferida = formato.safeParse(resposta);
    if (conferida.success) lida = conferida.data;
    else falha = "ForaDoContrato";
  } catch {
    falha = sinal.aborted ? "TempoEsgotado" : "FalhaDoProvedor";
  }
  registrar({
    evento: "conexao",
    nome: provedor.servico,
    codigo: falha ? `${operacao}_sem_resposta` : operacao,
    duracao_ms: Math.round(performance.now() - inicio),
    contagem: 1,
    ...(falha && { falha }),
  });
  return lida;
}
