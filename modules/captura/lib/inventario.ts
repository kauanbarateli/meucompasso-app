/** Os dados pessoais das capturas, para a política de privacidade. */
import type { DeclaracaoDeTabela } from "@app/servidor/modulo";

export const inventario: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.captures",
    colunas: {
      owner_id: "identificacao",
      id: "tecnico",
      version: "tecnico",
      content: "texto",
      archived: "texto",
      destination_type: "texto",
      destination_id: "tecnico",
      converted_at: "tecnico",
      deleted_at: "tecnico",
      created_at: "tecnico",
      changed_at: "tecnico",
      changed_channel: "tecnico",
    },
    guarda: "As ideias que você captura, se foram arquivadas e no que você as transformou.",
    para: "Guardar o que você anotou até você decidir o destino.",
    prazo:
      "Enquanto a conta existir. Você pode desfazer a exclusão até o 30º dia. A limpeza diária apaga a captura em até 33 dias após a exclusão.",
    recebe: ["hospedagem", "banco"],
  },
];
