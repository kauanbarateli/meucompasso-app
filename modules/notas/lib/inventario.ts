/** Os dados pessoais de cadernos e notas, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

const carimbos = {
  owner_id: "identificacao",
  id: "tecnico",
  version: "tecnico",
  deleted_at: "tecnico",
  created_at: "tecnico",
  changed_at: "tecnico",
  changed_channel: "tecnico",
} as const;

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.notebooks",
    colunas: { ...carimbos, name: "texto" },
    guarda: "Os nomes dos seus cadernos.",
    para: "Organizar as suas notas.",
    prazo:
      "Enquanto a conta existir. A limpeza diária apaga o caderno excluído em até 33 dias após a exclusão.",
    recebe: ["hospedagem", "banco"],
  },
  {
    tabela: "public.notes",
    colunas: {
      ...carimbos,
      notebook_id: "tecnico",
      title: "texto",
      content: "texto",
      first_line: "texto",
      archived: "texto",
    },
    guarda: "O título e o texto das suas notas, em que caderno estão e se foram arquivadas.",
    para: "Guardar e mostrar o que você escreveu.",
    prazo:
      "Enquanto a conta existir. Você pode restaurar uma nota até o 30º dia após a exclusão. A limpeza diária apaga a nota em até 33 dias após a exclusão.",
    recebe: ["hospedagem", "banco"],
  },
];
