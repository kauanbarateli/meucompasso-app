import type { RegistroLocal, Visao } from "@app/sync/motor";
import type { Catalogo } from "@app/sync/protocolo";
import { PREFERENCIA_INICIAL_DO_MENU } from "./dominio.ts";

export const catalogoLocalDaConta: Catalogo = {
  // O primeiro acesso e o menu esperam na fila; o perfil é gravado direto no serviço.
  salvarOnboarding: { type: "onboarding_conta", acao: "editar" },
  // Formato, atalhos do menu, grupos e resumos não dependem um do outro (ADR 0142).
  mudarPreferenciaDoMenu: { type: "preferencia_do_menu", acao: "editar", porCampo: true },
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
