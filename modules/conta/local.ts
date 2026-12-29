import type { RegistroLocal, Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import { capaEscolhida, PREFERENCIA_INICIAL_DO_MENU, type TopoGuardado } from "./dominio.ts";

export const catalogoLocalDaConta: Catalogo = {
  // O primeiro acesso, o menu e a imagem do topo esperam na fila; o perfil vai direto ao serviço.
  salvarOnboarding: { type: "onboarding_conta", acao: "editar" },
  // Formato, atalhos do menu, grupos e resumos não dependem um do outro (ADR 0142).
  mudarPreferenciaDoMenu: { type: "preferencia_do_menu", acao: "editar", porCampo: true },
  // Escolher e apagar mexem em campos diferentes: um não encadeia no outro (ADR 0143).
  escolherCapaDoPainel: { type: "capaDoPainel", acao: "editar", porCampo: true },
  apagarFotoDaCapa: { type: "capaDoPainel", acao: "editar", porCampo: true },
};

/** A conta que nunca escolheu não tem linha na cópia: vale o padrão, na versão 1 (ADR 0142). */
export function preferenciaInicialDoMenu(titular: string): RegistroLocal {
  const { menu_shortcuts, collapsed_groups, ...resto } = PREFERENCIA_INICIAL_DO_MENU;
  return {
    type: "preferencia_do_menu",
    entity_id: titular,
    version: 1,
    fields: {
      ...resto,
      menu_shortcuts: [...menu_shortcuts],
      collapsed_groups: [...collapsed_groups],
    },
  };
}

export function contaNaCopia(
  visao: Visao,
  tipo: "onboarding_conta" | "perfilDaConta" | "preferencia_do_menu",
  titular: string,
) {
  const linha = visao.registros.find(
    (registro) => registro.type === tipo && registro.entity_id === titular,
  );
  return linha ? { id: linha.entity_id, version: linha.version, ...linha.fields } : null;
}

/**
 * A imagem do topo do Painel como está neste Mac, pela mesma regra do serviço (ADR 0143). Sem a
 * conta por perto, a foto própria só vale para quem já tem foto.
 */
export function capaDoPainel(visao: Visao, titular: string) {
  const linha = visao.registros.find(
    (registro) => registro.type === "capaDoPainel" && registro.entity_id === titular,
  );
  if (!linha) return null;
  const capa = capaEscolhida(linha.fields as unknown as TopoGuardado);
  return {
    id: linha.entity_id,
    version: linha.version,
    ...capa,
    photo_available: capa.photo !== null,
  };
}
