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
  {
    tabela: "public.note_versions",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      note_id: "tecnico",
      title: "texto",
      content: "texto",
      written_channel: "tecnico",
      resolved_at: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda:
      "A outra versão de uma nota que você mudou em dois lugares, e o que sobrou depois da sua escolha.",
    para: "Não perder texto seu quando a mesma nota muda em dois lugares.",
    prazo:
      "Até a sua escolha. Depois dela, o que sobrou pode ser recuperado até o 30º dia e a limpeza diária o apaga em até 33 dias. Excluir a nota leva junto as versões dela.",
    recebe: ["hospedagem", "banco"],
  },
];
