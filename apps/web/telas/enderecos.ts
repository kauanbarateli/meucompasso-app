/** Endereços públicos das telas registradas pela casca. */
export const ENDERECOS = {
  painel: "/",
  tarefas: "/tarefas",
  habitos: "/habitos",
  estudos: "/estudos",
  financas: "/financas",
  agenda: "/agenda",
  projetos: "/projetos",
  biblioteca: "/biblioteca",
  drive: "/drive",
  ajustes: "/ajustes",
  capturas: "/capturas",
  notas: "/notas",
} as const;
export const ENDERECOS_REGISTRADOS: readonly string[] = [
  ...Object.values(ENDERECOS),
  "/ajustes/menu",
];

export const ENDERECOS_DAS_SECOES = {
  perfil: "/ajustes/perfil",
  conexoes: "/ajustes/conexoes",
} as const;
