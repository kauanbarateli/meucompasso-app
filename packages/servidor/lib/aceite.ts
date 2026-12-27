/**
 * A trava do aceite (ADR 0026), numa regra só: comandos, consultas e arquivos leem a conta por
 * aqui. A leitura é a mesma que já confere se a conta existe, então não custa consulta a mais.
 */
import type { Id } from "@app/base/identificadores";
import type { LeitorDeConta, Transacao } from "../modulo.ts";
import { Recusa } from "./recusa.ts";

export interface ExigenciaDaConta {
  conta: LeitorDeConta;
  aceitesExigidos?: Readonly<Record<string, number>>;
}

export async function contaComAceite(
  { conta, aceitesExigidos = {} }: ExigenciaDaConta,
  banco: Transacao,
  titular: Id,
) {
  const dados = await conta.ler(banco, titular);
  // Acesso que não virou conta (cadastro pela metade) só chega à tela do aceite, onde aceitar
  // cria a conta. Quem não cobra aceite continua tratando como sem sessão.
  if (!dados)
    throw new Recusa(Object.keys(aceitesExigidos).length > 0 ? "aceite_pendente" : "sem_sessao");
  for (const [documento, versao] of Object.entries(aceitesExigidos)) {
    if ((dados.aceitos?.[documento] ?? 0) < versao) throw new Recusa("aceite_pendente");
  }
  return dados;
}
