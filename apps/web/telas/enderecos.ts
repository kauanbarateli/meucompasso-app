/** Endereços públicos das telas registradas pela casca. */
export const ENDERECOS = {
  painel: "/",
  tarefas: "/tarefas",
  habitos: "/habitos",
  biblioteca: "/biblioteca",
  drive: "/drive",
  ajustes: "/ajustes",
} as const;
export const ENDERECOS_REGISTRADOS: readonly string[] = Object.values(ENDERECOS);
