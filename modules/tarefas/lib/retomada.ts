/**
 * O envio de uma tarefa nova que ficou sem recibo. No navegador fica só o identificador
 * aleatório dela, nunca o que foi escrito nem de quem é: quem confere o dono é o serviço.
 *
 * O armazém é o da aba, que o navegador copia quando a aba é duplicada. Por isso o envio tem
 * uma trava que só uma página viva segura: a cópia não a consegue, e descarta o que copiou.
 * Sem isso, duas tarefas diferentes, escritas nas duas abas, virariam uma.
 */
import type { Id } from "@app/base/identificadores";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import type { Tarefa } from "../dominio.ts";

export const CHAVE = "tarefas.envio";
/** Folga para a página de antes de recarregar soltar a trava dela. */
const ESPERA_DA_TRAVA_MS = 1_000;

let posse: { tarefa: Id; soltar: () => void } | null = null;
let retomando: Promise<Id | null> | null = null;
/** Quantos envios esta página já mandou. */
let enviados = 0;

function ler(): Id | null {
  try {
    const lido = JSON.parse(sessionStorage.getItem(CHAVE) ?? "null");
    // O formato antigo trazia a conta: sai ao ser lido.
    if (lido && "conta" in lido) sessionStorage.removeItem(CHAVE);
    else if (typeof lido?.tarefa === "string") return lido.tarefa as Id;
    return null;
  } catch {
    return null;
  }
}

/** Armazém fechado pelo navegador só tira a retomada: salvar continua funcionando. */
function escrever(valor: string | null) {
  try {
    if (valor === null) sessionStorage.removeItem(CHAVE);
    else sessionStorage.setItem(CHAVE, valor);
  } catch {}
}

/** Verdadeiro se esta página ficou dona do envio. Sem a trava do navegador, não se arrisca. */
function travar(tarefa: Id): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(false);
  return new Promise((resposta) => {
    navigator.locks
      .request(`${CHAVE}.${tarefa}`, { signal: AbortSignal.timeout(ESPERA_DA_TRAVA_MS) }, () => {
        resposta(true);
        return new Promise<void>((soltar) => {
          posse = { tarefa, soltar };
        });
      })
      .catch(() => resposta(false));
  });
}

export function terminarEnvio() {
  posse?.soltar();
  posse = null;
  retomando = null;
  escrever(null);
}

export function iniciarEnvio(tarefa: Id) {
  enviados += 1;
  if (posse && posse.tarefa !== tarefa) terminarEnvio();
  escrever(JSON.stringify({ tarefa }));
  if (!posse) void travar(tarefa);
}

/** O identificador que ficou de antes de recarregar, se é desta aba. */
export function retomarIdentificador(): Promise<Id | null> {
  const guardado = ler();
  if (!guardado) return Promise.resolve(null);
  if (posse?.tarefa === guardado) return Promise.resolve(guardado);
  // Quem pergunta ao mesmo tempo espera a mesma resposta.
  retomando ??= travar(guardado).then((dona) => {
    retomando = null;
    if (dona) return guardado;
    escrever(null);
    return null;
  });
  return retomando;
}

export interface Retomada {
  id: Id;
  /** A tarefa que o envio antigo criou, ou nula se ele não chegou, ou não deu para saber. */
  tarefa: Tarefa | null;
}

/** Recupera o resultado. Achada a tarefa, não há mais o que guardar. */
export async function retomarEnvio(porta: PortaDeDados): Promise<Retomada | null> {
  const id = await retomarIdentificador();
  if (!id) return null;
  const antes = enviados;
  try {
    const tarefa = (await porta.consultar("detalheDaTarefa", { id })) as Tarefa;
    // Se a página reenviou enquanto a resposta não vinha, o que está guardado é do envio novo.
    if (enviados === antes) terminarEnvio();
    return { id, tarefa };
  } catch (erro) {
    if (!(erro instanceof FalhaDeDados)) throw erro;
    return { id, tarefa: null };
  }
}
