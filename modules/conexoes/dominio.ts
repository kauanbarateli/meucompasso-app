/**
 * As situações de uma conexão com um serviço de fora e as passagens entre elas. Nada aqui
 * conhece um provedor: o que é de cada um entra por parâmetro.
 */
import { type Instante, instante } from "@app/base/tempo";

export type Situacao = "ativa" | "precisa_reconectar" | "desconectada";

/** Por que a autorização deixou de valer. Lista fechada: o texto do provedor não entra. */
export const MOTIVOS = ["expirada", "recusada", "revogada"] as const;
export type Motivo = (typeof MOTIVOS)[number];

export interface Conexao {
  situacao: Situacao;
  motivo: Motivo | null;
  /** Sobe a cada autorização e a cada desconexão. Resultado de uma anterior é descartado. */
  geracao: number;
  /** Desde quando precisa reconectar: dali conta o prazo da cópia. */
  precisaDesde: Instante | null;
  atualizadaEm: Instante | null;
  falhouEm: Instante | null;
}

export type Passagem =
  | { tipo: "autorizada" }
  | { tipo: "perdeu_autorizacao"; motivo: Motivo }
  | { tipo: "atualizada" }
  | { tipo: "falhou_por_enquanto" }
  | { tipo: "desconectada" };

/** A conexão depois da passagem. Nulo: ela não se aplica à situação atual. */
export function passar(conexao: Conexao, passagem: Passagem, agora: Instante): Conexao | null {
  const emDia = { motivo: null, precisaDesde: null };
  if (passagem.tipo === "autorizada") {
    const geracao = conexao.geracao + 1;
    return { ...conexao, ...emDia, situacao: "ativa", falhouEm: null, geracao };
  }
  if (passagem.tipo === "desconectada") {
    if (conexao.situacao === "desconectada") return null;
    return { ...conexao, ...emDia, situacao: "desconectada", geracao: conexao.geracao + 1 };
  }
  // O resto só acontece com quem está ativa: assim o prazo da cópia não recomeça.
  if (conexao.situacao !== "ativa") return null;
  if (passagem.tipo === "atualizada") return { ...conexao, atualizadaEm: agora, falhouEm: null };
  if (passagem.tipo === "falhou_por_enquanto") return { ...conexao, falhouEm: agora };
  return {
    ...conexao,
    situacao: "precisa_reconectar",
    motivo: passagem.motivo,
    precisaDesde: agora,
  };
}

/** Desconectar ganha de tudo o que está em curso: vale a geração, e não a hora. */
export function aceitaResultado(conexao: Pick<Conexao, "situacao" | "geracao">, geracao: number) {
  return conexao.situacao === "ativa" && conexao.geracao === geracao;
}

/** Falha temporária mantém o conteúdo; recusa ou revogação o esconde na hora. */
export function conteudoAVista(conexao: Pick<Conexao, "situacao">): boolean {
  return conexao.situacao === "ativa";
}

export function apagarConteudoEm(
  conexao: Pick<Conexao, "situacao" | "precisaDesde">,
  prazoEmDias: number,
): Instante | null {
  if (conexao.situacao !== "precisa_reconectar" || !conexao.precisaDesde) return null;
  const quando = Date.parse(conexao.precisaDesde) + prazoEmDias * 24 * 60 * 60_000;
  return instante(new Date(quando).toISOString());
}

export type SituacaoNaTela =
  | "conectando"
  | "conectado"
  | "conectado_em_parte"
  | "atualizacao_atrasada"
  | "precisa_reconectar"
  | "desconectando";

/**
 * Uma situação por conexão, a mais urgente. `autorizando` é haver um pedido de autorização
 * aberto; `faltando`, quantas permissões do provedor não foram concedidas. A desconectada só
 * aparece enquanto a revogação não saiu.
 */
export function situacaoNaTela(
  conexao: Pick<Conexao, "situacao" | "falhouEm">,
  { autorizando, faltando }: { autorizando: boolean; faltando: number },
): SituacaoNaTela {
  if (conexao.situacao === "desconectada") return "desconectando";
  if (autorizando) return "conectando";
  if (conexao.situacao === "precisa_reconectar") return "precisa_reconectar";
  if (conexao.falhouEm) return "atualizacao_atrasada";
  return faltando ? "conectado_em_parte" : "conectado";
}

/** Do mais forte para o mais fraco: alterar, alterar só com confirmação, e só consultar. */
const ACESSOS = ["editar", "confirmar", "consultar"] as const;
export type Acesso = (typeof ACESSOS)[number];

export interface Permissao {
  id: string;
  /** Como a pessoa lê. */
  nome: string;
  /** O que o provedor precisa ter concedido, todos. */
  escopos: readonly string[];
  /** O que ela deixa fazer no serviço. */
  acesso: Acesso;
  /** Só é pedida depois da escolha explícita da pessoa. */
  opcional?: boolean;
}

export function permissoesConcedidas(
  pedidas: readonly Permissao[],
  escopos: readonly string[],
): { concedidas: string[]; faltando: string[] } {
  const tem = new Set(escopos);
  const concedidas: string[] = [];
  const faltando: string[] = [];
  for (const { id, escopos: precisos, opcional } of pedidas) {
    if (precisos.every((escopo) => tem.has(escopo))) concedidas.push(id);
    else if (!opcional) faltando.push(id);
  }
  return { concedidas, faltando };
}

/** O alcance que a conexão mostra, das permissões concedidas. Nulo: nenhuma. */
export function acessoConcedido(
  permissoes: readonly Permissao[],
  concedidas: readonly string[],
): Acesso | null {
  const tem = permissoes.filter((permissao) => concedidas.includes(permissao.id));
  return ACESSOS.find((acesso) => tem.some((permissao) => permissao.acesso === acesso)) ?? null;
}

/** Com a folga, a credencial não vence no meio da chamada que a usa. */
export function precisaRenovar(venceEm: Instante | null, agora: Instante, folgaMs: number) {
  return venceEm !== null && Date.parse(venceEm) - Date.parse(agora) <= folgaMs;
}

/** A classificação vem da identidade verificada. Desconhecida não dispensa a confirmação. */
export function recusaDaCopiaDoGoogle(entrada: {
  podeBaixar: boolean;
  organizacao: "sim" | "desconhecida";
  confirmou: boolean;
}): "download_proibido" | "confirmacao_necessaria" | null {
  if (!entrada.podeBaixar) return "download_proibido";
  if (!entrada.confirmou) return "confirmacao_necessaria";
  return null;
}
