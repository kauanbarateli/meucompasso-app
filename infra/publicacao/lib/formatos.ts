/**
 * O que parece segredo. A busca é por formato: um segredo sem formato conhecido só é achado
 * pelo valor exato, quando quem chama o conhece.
 */
export interface Formato {
  regra: string;
  padrao: RegExp;
}

/**
 * Valor que se declara de mentira: um nome no lugar da senha, um trecho que o programa
 * preenche, um só caractere repetido ou uma palavra que ninguém sorteia.
 */
const DE_MENTIRA =
  /^(\$|<|\{|\[|\*)|^(senha|password|pass|secret|segredo|postgres)$|^(.)\3*$|sint[eé]tic|fals[ao]|fict[ií]ci|exemplo|marcador/i;

const prefixo = (regra: string, padrao: RegExp): Formato => ({ regra, padrao });

export const FORMATOS: Formato[] = [
  prefixo("token do GitHub", /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{60,})/),
  prefixo("chave do Neon", /\bnapi_[a-z0-9]{40,}/),
  prefixo("senha do Neon", /\bnpg_[A-Za-z0-9]{10,}/),
  prefixo("token da Vercel", /\bvc[pciark]_[A-Za-z0-9]{24,}/),
  prefixo("chave da AWS", /\bAKIA[0-9A-Z]{16}\b/),
  prefixo("chave do Google", /\b(AIza[\w-]{35}|GOCSPX-[\w-]{20,})/),
  prefixo("token do Slack", /\bxox[baprs]-[A-Za-z0-9-]{20,}/),
  prefixo(
    "chave de serviço de IA ou pagamento",
    /\b(sk-ant-[\w-]{20,}|sk-(proj-)?[A-Za-z0-9_-]{40,}|sk_live_\w{20,})/,
  ),
  // O cabeçalho sozinho aparece em biblioteca de criptografia: só conta com o corpo depois.
  prefixo(
    "chave privada",
    /-----BEGIN [A-Z ]*PRIVATE KEY[A-Z ]*-----(\\r|\\n|\s)*[A-Za-z0-9+/]{30,}/,
  ),
];

const ENDERECO =
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?|amqps?|https?):\/\/[^\s:/@'"`]*:([^\s@'"`/]+)@/g;

const ATRIBUICAO =
  /\b[A-Z0-9_]*(?:SECRET|SEGREDO|TOKEN|PASSWORD|SENHA|CHAVE|API_?KEY|PRIVATE_KEY)[A-Z0-9_]*["']?\s*[:=]\s*["']?([A-Za-z0-9+/_=-]{16,})/g;

/** Sorteado tem letra e número misturados; nome de variável e frase, não. */
const pareceSorteado = (valor: string) =>
  /[0-9]/.test(valor) && /[A-Za-z]/.test(valor) && new Set(valor).size >= 8;

export function regraDaLinha(linha: string): string | null {
  const conhecido = FORMATOS.find(({ padrao }) => {
    const achado = padrao.exec(linha)?.[0];
    return achado !== undefined && !DE_MENTIRA.test(achado.replace(/^npg_/, ""));
  });
  if (conhecido) return conhecido.regra;
  for (const [, senha = ""] of linha.matchAll(ENDERECO)) {
    if (!DE_MENTIRA.test(senha)) return "endereço com senha";
  }
  for (const [, valor = ""] of linha.matchAll(ATRIBUICAO)) {
    if (pareceSorteado(valor) && !DE_MENTIRA.test(valor)) return "variável de segredo com valor";
  }
  return null;
}

/** O PEM em várias linhas: o cabeçalho e, na seguinte, o corpo. */
export const CABECALHO_DE_CHAVE = /-----BEGIN [A-Z ]*PRIVATE KEY[A-Z ]*-----\s*$/;
export const CORPO_DE_CHAVE = /^\s*[A-Za-z0-9+/]{30,}/;
