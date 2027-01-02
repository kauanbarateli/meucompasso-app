/** Os dados deste Mac: as áreas ligadas, o executor comum e o banco do app, sem conta nem rede. */
import { montarAreaDeAgenda } from "@app/agenda/local";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso, instante } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { type CanalDaPonte, notasDoMac } from "@app/cliente/mac";
import { areaDeAjustes } from "@app/conta/local";
import { areaDeHabitos } from "@app/habitos/local";
import { montarAreaDeNotas, notaVinculavelNoApp } from "@app/notas/local";
import { montarAreaDeProjetos } from "@app/projetos/local";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { type LocalIssue, localStore } from "./armazem.ts";

export const relogio = { agora: () => instante(new Date().toISOString()) };
export const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes),
});

/** Não há conta: este identificador fixo prende os Ajustes e o personagem ao banco deste Mac. */
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

/** `avisar` recebe o motivo de o banco não abrir, antes de o executor o trocar por uma falha geral. */
export function abrirDadosDoMac(
  avisar?: (motivo: LocalIssue) => void,
  canal?: CanalDaPonte,
): PortaDeDados {
  return abrirDadosLocais({
    conta: ESTE_MAC,
    armazem: localStore(canal, avisar),
    areas: [
      montarAreaDeTarefas({ excluidasVencem: false }),
      montarAreaDeAgenda(),
      areaDeAjustes(ESTE_MAC),
      areaDeHabitos(ESTE_MAC),
      // Na ordem em que os tipos aparecem na página do projeto. O Cofre fica fora.
      montarAreaDeProjetos([notaVinculavelNoApp]),
    ],
    deFora: [montarAreaDeNotas(notasDoMac(canal))],
    relogio,
    fuso: () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone),
  });
}
