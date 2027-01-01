/**
 * Os cabeçalhos de segurança das páginas. A ameaça é um texto de fora virar código na tela de
 * quem tem conta, ou a tela ser posta dentro da de outro site para colher cliques.
 */
import { emCasa } from "./casa.ts";
import { verificarArmazenamentoReal } from "./configuracao-do-armazenamento.ts";
import { FORNECEDORES, type Fornecedor } from "./fornecedores.ts";

type Ambiente = Readonly<Record<string, string | undefined>>;

/** O armazenamento de desenvolvimento escuta em uma porta sorteada deste computador. */
const ARQUIVOS_EM_CASA = "http://127.0.0.1:*";

export function politicaDeConteudo(
  numero: string,
  ambiente: Ambiente,
  fornecedores: readonly Fornecedor[] = FORNECEDORES,
): string {
  const desenvolvimento = ambiente.NODE_ENV === "development";
  const deFora = fornecedores.flatMap((fornecedor) => fornecedor.enderecos);
  const casa = emCasa(ambiente.APP_ORIGEM) ? [ARQUIVOS_EM_CASA] : [];
  // O endereço do armazenamento de verdade vem do ambiente, e não da lista de fornecedores: ele
  // leva o identificador do banco, que não vai ao repositório. Só se lê por pedido, nunca como
  // imagem, e por isso não entra em `img-src`.
  const armazenamento = verificarArmazenamentoReal(ambiente);
  const arquivos = armazenamento.situacao === "completa" ? [armazenamento.origem] : [];
  const doNumero = `'nonce-${numero}'`;
  const diretivas: [string, ...string[]][] = [
    ["default-src", "'self'"],
    // O React em desenvolvimento usa `eval` para remontar as pilhas de erro.
    [
      "script-src",
      "'self'",
      doNumero,
      "'strict-dynamic'",
      ...(desenvolvimento ? ["'unsafe-eval'"] : []),
    ],
    // O Next em desenvolvimento injeta estilo sem número.
    ["style-src", "'self'", desenvolvimento ? "'unsafe-inline'" : doNumero],
    // O React pinta no servidor o `style=""` das medidas do Painel e da Biblioteca. Atributo
    // de estilo não roda código, e não há número que se ponha em um.
    ["style-src-attr", "'unsafe-inline'"],
    ["img-src", "'self'", "data:", ...deFora],
    ["connect-src", "'self'", ...deFora, ...arquivos, ...casa],
    ["object-src", "'none'"],
    ["base-uri", "'none'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
  ];
  return diretivas.map((diretiva) => diretiva.join(" ")).join("; ");
}

export function cabecalhosDeSeguranca(ambiente: Ambiente): [string, string][] {
  const publicado = ambiente.APP_ORIGEM?.startsWith("https:") && !emCasa(ambiente.APP_ORIGEM);
  return [
    ["x-content-type-options", "nosniff"],
    // Para fora não vai nada. `no-referrer` tiraria também a origem dos envios de formulário,
    // que o serviço confere.
    ["referrer-policy", "same-origin"],
    ["permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()"],
    // Sem `includeSubDomains`: o domínio ainda não foi escolhido.
    ...(publicado
      ? [["strict-transport-security", "max-age=31536000"] satisfies [string, string]]
      : []),
  ];
}
