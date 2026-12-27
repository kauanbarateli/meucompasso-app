/** O que a tela faz com a volta da pergunta livre e como nomeia o que foi consultado. */

const TETO = "O limite mensal foi atingido. Você pode continuar usando as outras áreas.";
const AVISOS: Readonly<Record<string, string>> = {
  teto_atingido: TETO,
  sem_teto: "A inteligência artificial aguarda a definição do limite mensal.",
  sem_fontes: "Não há fonte autorizada para responder.",
  sem_resultado: "Não encontrei registros nas fontes consultadas.",
  aceite_pendente: "Há um aceite pendente na sua conta.",
};

export type DepoisDaPergunta =
  | { tipo: "respondida" }
  /** Outro envio do mesmo pedido ainda está em curso: repetir usa o mesmo id. */
  | { tipo: "preparando" }
  /** Encerrado sem resposta: perguntar de novo é um pedido novo. */
  | { tipo: "aviso"; texto: string };

export function depoisDaPergunta(situacao: string): DepoisDaPergunta {
  if (situacao === "gravado" || situacao === "respondida") return { tipo: "respondida" };
  if (situacao === "preparando") return { tipo: "preparando" };
  return { tipo: "aviso", texto: AVISOS[situacao] ?? "Não consegui responder agora." };
}

const AREAS: Readonly<Record<string, string>> = {
  "modulo:tarefas": "Tarefas",
  "pronta:hoje": "Tarefas",
  "modulo:biblioteca": "Biblioteca",
  "modulo:arquivos": "Arquivos",
  "modulo:notas": "Notas",
  "modulo:reunioes": "Reuniões",
};

export function fontesDaResposta(
  referencias: readonly {
    fonte: string;
    id: string;
    titulo?: string | undefined;
    destino?: string | undefined;
  }[],
) {
  const fontes = new Map<string, { chave: string; nome: string; destino: string | null }>();
  for (const { fonte, titulo, destino } of referencias) {
    const area = AREAS[fonte] ?? "Conta conectada";
    const chave = destino ?? area;
    fontes.set(chave, { chave, nome: titulo ?? area, destino: destino ?? null });
  }
  return [...fontes.values()];
}
