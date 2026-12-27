/** Endereços públicos das telas registradas pela casca. */
export const ENDERECOS = {
  painel: "/",
  tarefas: "/tarefas",
  habitos: "/habitos",
  agenda: "/agenda",
  biblioteca: "/biblioteca",
  drive: "/drive",
  ajustes: "/ajustes",
  capturas: "/capturas",
} as const;
export const ENDERECOS_REGISTRADOS: readonly string[] = Object.values(ENDERECOS);
