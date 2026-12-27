import {
  type Comando,
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type FontesDaOperacao,
  type Operacao,
  type PortaDeDados,
  type Recibo,
} from "./dados.ts";

export interface AvisoDeLote {
  id: number;
  conta: string;
  acao: string;
  total: number;
  iniciados: number;
  concluidos: number;
  ativo: boolean;
  falhas: Array<{ id: string; titulo: string; naFila: boolean }>;
  naoEnviados: Array<{ id: string; titulo: string }>;
}
const avisos = new Map<number, AvisoDeLote>();
const ouvintes = new Set<() => void>();
let versaoDosAvisos = 0;
let proximoAviso = 0;
function avisar() {
  versaoDosAvisos++;
  for (const ouvir of ouvintes) ouvir();
}
export function observarLotes(ouvir: () => void) {
  ouvintes.add(ouvir);
  return () => {
    ouvintes.delete(ouvir);
  };
}
export const versaoDeLotes = () => versaoDosAvisos;
export const avisosDaConta = (conta: string) =>
  [...avisos.values()].filter((aviso) => aviso.conta === conta);
export function dispensarAvisoDeLote(conta: string, id: number) {
  const aviso = avisos.get(id);
  if (aviso && aviso.conta === conta && !aviso.ativo) {
    avisos.delete(id);
    avisar();
  }
}

/** Um trabalho já preparado mantém seu identificador em tentativas posteriores. */
export interface TrabalhoDeLote<T> {
  id: string;
  titulo: string;
  pedido: T;
}

export interface ResultadoDeLote<T, R> {
  enviados: Array<{ trabalho: TrabalhoDeLote<T>; resposta: R }>;
  falhas: Array<{ trabalho: TrabalhoDeLote<T>; erro: unknown }>;
  naoEnviados: Array<TrabalhoDeLote<T>>;
}

/** Cada item tem seu próprio recibo; interrupção nunca disfarça itens que não saíram. */
export async function executarLote<T, R>(
  trabalhos: readonly TrabalhoDeLote<T>[],
  enviar: (trabalho: TrabalhoDeLote<T>) => Promise<R>,
  opcoes: {
    sinal?: AbortSignal;
    simultaneos?: number;
    acompanhamento?: { conta: string; acao: string };
  } = {},
): Promise<ResultadoDeLote<T, R>> {
  const limite = Math.max(1, Math.min(4, Math.trunc(opcoes.simultaneos ?? 4) || 1));
  const enviados: ResultadoDeLote<T, R>["enviados"] = [];
  const falhas: ResultadoDeLote<T, R>["falhas"] = [];
  let proximo = 0;
  const acompanhamento: AvisoDeLote | null = opcoes.acompanhamento
    ? {
        id: ++proximoAviso,
        ...opcoes.acompanhamento,
        total: trabalhos.length,
        iniciados: 0,
        concluidos: 0,
        ativo: true,
        falhas: [],
        naoEnviados: [],
      }
    : null;
  if (acompanhamento) {
    avisos.set(acompanhamento.id, acompanhamento);
    avisar();
  }
  let esperarAte = 0;
  async function aguardar() {
    while (!opcoes.sinal?.aborted && Date.now() < esperarAte) {
      await new Promise<void>((resolver) => {
        const sinal = opcoes.sinal;
        const terminar = () => {
          clearTimeout(relogio);
          sinal?.removeEventListener("abort", terminar);
          resolver();
        };
        const relogio = setTimeout(terminar, Math.min(esperarAte - Date.now(), 2_147_483_647));
        sinal?.addEventListener("abort", terminar, { once: true });
        if (sinal?.aborted) terminar();
      });
    }
  }
  async function trabalhador() {
    while (!opcoes.sinal?.aborted && proximo < trabalhos.length) {
      await aguardar();
      if (opcoes.sinal?.aborted) return;
      if (Date.now() < esperarAte) continue;
      const trabalho = trabalhos[proximo++];
      if (!trabalho) return;
      if (acompanhamento) {
        acompanhamento.iniciados++;
        avisar();
      }
      try {
        enviados.push({ trabalho, resposta: await enviar(trabalho) });
        if (acompanhamento) {
          acompanhamento.concluidos++;
          avisar();
        }
      } catch (erro) {
        if (
          erro instanceof FalhaDeDados &&
          erro.esperaMs !== undefined &&
          Number.isFinite(erro.esperaMs)
        ) {
          esperarAte = Math.max(esperarAte, Date.now() + Math.max(0, erro.esperaMs));
        }
        falhas.push({ trabalho, erro });
        if (acompanhamento) {
          acompanhamento.falhas.push({
            id: trabalho.id,
            titulo: trabalho.titulo,
            naFila: erro instanceof FalhaGuardadaNaFila,
          });
          avisar();
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limite, trabalhos.length) }, trabalhador));
  const naoEnviados = trabalhos.slice(proximo);
  if (acompanhamento) {
    acompanhamento.naoEnviados = naoEnviados.map((trabalho) => ({
      id: trabalho.id,
      titulo: trabalho.titulo,
    }));
    acompanhamento.ativo = false;
    avisar();
  }
  return { enviados, falhas, naoEnviados };
}

/** O recibo deve confirmar uma gravação: uma ação já cumprida não tem inverso próprio. */
export function podeDesfazer(recibo: {
  result: string;
  version: number | null;
  change_number?: number | null;
}): recibo is { result: "applied"; version: number; change_number: number } {
  return (
    recibo.result === "applied" &&
    recibo.version !== null &&
    typeof recibo.change_number === "number"
  );
}

/** Prepara uma só vez; uma tentativa sem resposta conserva o mesmo envelope. */
export function prepararLote(
  comandos: readonly { titulo: string; comando: Comando }[],
  fontes: FontesDaOperacao,
): TrabalhoDeLote<Operacao>[] {
  return comandos.map(({ titulo, comando }) => ({
    id: comando.entity_id,
    titulo,
    pedido: criarOperacao(comando, fontes),
  }));
}

export class RecusaDeLote extends Error {
  readonly recibo: Recibo;

  constructor(recibo: Recibo) {
    super(recibo.message ?? "Mudou em outro lugar. Confira antes de tentar novamente.");
    this.name = "RecusaDeLote";
    this.recibo = recibo;
  }
}

/** Uma recusa com recibo é falha, nunca sucesso nem motivo para sobrescrever. */
export function enviarLote(
  trabalhos: readonly TrabalhoDeLote<Operacao>[],
  porta: Pick<PortaDeDados, "enviar">,
  opcoes?: {
    sinal?: AbortSignal;
    simultaneos?: number;
    acompanhamento?: { conta: string; acao: string };
  },
) {
  return executarLote(
    trabalhos,
    async ({ pedido }) => {
      const recibo = await porta.enviar(pedido);
      if (recibo.result !== "applied") throw new RecusaDeLote(recibo);
      return recibo;
    },
    opcoes,
  );
}
