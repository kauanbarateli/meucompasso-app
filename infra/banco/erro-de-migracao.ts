/**
 * O que se anota de uma migração que falhou, para um arquivo que fica no computador de quem
 * instalou. Só os erros de estrutura levam a mensagem do banco: os outros podem citar o que está
 * gravado nas linhas, e de todos fica de fora o `detail` e o `where`, que citam.
 */
export interface ErroDoBanco {
  code?: string;
  message?: string;
  position?: string;
  table?: string;
  column?: string;
  constraint?: string;
  routine?: string;
  detail?: string;
  where?: string;
}

/** Classes de SQLSTATE cuja mensagem fala só do esquema, do comando ou do servidor. */
const SEM_DADOS = /^(08|0A|3D|3F|42|53|55|57)/;

export function descreverErroDeMigracao(migracao: string, erro: ErroDoBanco): string {
  // Sem código, o erro é do próprio `migrar`, que só cita o nome do arquivo.
  const mensagem =
    !erro.code || SEM_DADOS.test(erro.code)
      ? erro.message
      : "omitida: pode citar o que está gravado";
  const campos = {
    migração: migracao,
    código: erro.code,
    mensagem,
    posição: erro.position,
    tabela: erro.table,
    coluna: erro.column,
    restrição: erro.constraint,
    rotina: erro.routine,
  };
  return Object.entries(campos)
    .filter(([, valor]) => valor)
    .map(([nome, valor]) => `${nome}: ${valor}`)
    .join("\n");
}
