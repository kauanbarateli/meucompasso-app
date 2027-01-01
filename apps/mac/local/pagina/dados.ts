/** Os dados deste Mac: as áreas ligadas, o executor comum e o banco do app, sem conta nem rede. */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { fuso, instante } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import type { CanalDaPonte } from "@app/cliente/mac";
import { areaDeTarefas } from "@app/tarefas/local";
import { type LocalIssue, localStore } from "./armazem.ts";

export const relogio = { agora: () => instante(new Date().toISOString()) };
export const ids = criarGeradorDeIds({
  relogio,
  preencherComAleatorios: (bytes) => crypto.getRandomValues(bytes),
});

/** `avisar` recebe o motivo de o banco não abrir, antes de o executor o trocar por uma falha geral. */
export function abrirDadosDoMac(
  avisar?: (motivo: LocalIssue) => void,
  canal?: CanalDaPonte,
): PortaDeDados {
  return abrirDadosLocais({
    conta: "neste-mac",
    armazem: localStore(canal, avisar),
    areas: [areaDeTarefas],
    relogio,
    fuso: () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone),
  });
}
