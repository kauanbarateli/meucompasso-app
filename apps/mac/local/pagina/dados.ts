/** Os dados deste Mac: as áreas ligadas, o executor comum e o banco do app, sem conta nem rede. */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso, instante } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import type { CanalDaPonte } from "@app/cliente/mac";
import { areaDeAjustes } from "@app/conta/local";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { type LocalIssue, localStore } from "./armazem.ts";

export const relogio = { agora: () => instante(new Date().toISOString()) };
export const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes),
});

/** Não há conta: este identificador fixo prende os Ajustes ao banco deste Mac. */
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

/** `avisar` recebe o motivo de o banco não abrir, antes de o executor o trocar por uma falha geral. */
export function abrirDadosDoMac(
  avisar?: (motivo: LocalIssue) => void,
  canal?: CanalDaPonte,
): PortaDeDados {
  return medida(abrirDadosLocais({
    conta: ESTE_MAC,
    armazem: localStore(canal, avisar),
    areas: [montarAreaDeTarefas({ excluidasVencem: false }), areaDeAjustes(ESTE_MAC)],
    relogio,
    fuso: () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone),
  }));
}

/** Só na fotografia de medida: do pedido à confirmação do disco. */
function medida(porta: PortaDeDados): PortaDeDados {
  const prova = Reflect.get(globalThis, "webkit")?.messageHandlers?.prova;
  if (!prova) return porta;
  const marcar = async <T>(rotulo: string, trabalho: () => Promise<T>) => {
    const inicio = performance.now();
    const resultado = await trabalho();
    prova.postMessage(`${rotulo} ${Math.round(performance.now() - inicio)}`);
    return resultado;
  };
  return {
    ...porta,
    consultar: (nome, parametros, opcoes) =>
      marcar(`consulta ${nome}`, () => porta.consultar(nome, parametros, opcoes)),
    enviar: (operacao) =>
      marcar(`grava ${/"command":"(\w+)"/.exec(JSON.stringify(operacao))?.[1]}`, () =>
        porta.enviar(operacao),
      ),
  };
}
