export type AmbienteDoArmazenamento = Readonly<Record<string, string | undefined>>;

const variaveis = [
  "ARMAZENAMENTO_ORIGEM",
  "ARMAZENAMENTO_REGIAO",
  "ARMAZENAMENTO_BUCKET",
  "ARMAZENAMENTO_CHAVE",
  "ARMAZENAMENTO_SEGREDO",
  "ARMAZENAMENTO_NOSNIFF",
  "ARMAZENAMENTO_REMOCAO_CHAVE",
  "ARMAZENAMENTO_REMOCAO_SEGREDO",
] as const;

type Variavel = (typeof variaveis)[number];
type Verificacao =
  | { situacao: "ausente" }
  | { situacao: "incompleta"; variaveis: Variavel[] }
  | { situacao: "completa"; origem: string; valores: Record<Variavel, string> };

function origemSegura(valor: string) {
  try {
    const url = new URL(valor);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      url.href === `${url.origin}/`
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

export function verificarArmazenamentoReal(
  ambiente: AmbienteDoArmazenamento,
  origemDaPagina = ambiente.APP_ORIGEM,
): Verificacao {
  if (!variaveis.some((nome) => Boolean(ambiente[nome]?.trim()))) return { situacao: "ausente" };
  const ausentes = variaveis.filter((nome) => !ambiente[nome]?.trim());
  if (ausentes.length) return { situacao: "incompleta", variaveis: ausentes };

  const valores = Object.fromEntries(variaveis.map((nome) => [nome, ambiente[nome]])) as Record<
    Variavel,
    string
  >;
  const origem = origemSegura(valores.ARMAZENAMENTO_ORIGEM);
  const invalidas: Variavel[] = [];
  if (!origem || origem === origemDaPagina) invalidas.push("ARMAZENAMENTO_ORIGEM");
  if (valores.ARMAZENAMENTO_NOSNIFF !== "1") invalidas.push("ARMAZENAMENTO_NOSNIFF");
  if (valores.ARMAZENAMENTO_REMOCAO_CHAVE === valores.ARMAZENAMENTO_CHAVE) {
    invalidas.push("ARMAZENAMENTO_REMOCAO_CHAVE");
  }
  if (valores.ARMAZENAMENTO_REMOCAO_SEGREDO === valores.ARMAZENAMENTO_SEGREDO) {
    invalidas.push("ARMAZENAMENTO_REMOCAO_SEGREDO");
  }
  if (!origem || invalidas.length) return { situacao: "incompleta", variaveis: invalidas };
  return { situacao: "completa", origem, valores };
}
