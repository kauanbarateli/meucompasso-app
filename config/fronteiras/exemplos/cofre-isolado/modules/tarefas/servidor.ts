export const modulo = { id: "tarefas", acompanha: ["cofre"] };
export const ler = (banco: { selectFrom: (tabela: string) => unknown }) =>
  banco.selectFrom("vaults");
export const escrever = (banco: { query: (consulta: string) => unknown }) =>
  banco.query('DELETE FROM "public"."vault_retired_ids"');
