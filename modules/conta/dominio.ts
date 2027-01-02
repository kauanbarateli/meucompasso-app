/** A conta: quem é, em que região o relógio vale e o que se aceita como senha. */
import type { Id } from "@app/base/identificadores";
import { ehPadrao } from "@app/base/padroes-de-senha";
import { type Fuso, fuso } from "@app/base/tempo";

export interface Conta {
  titular: Id;
  fuso: Fuso;
}

/** O que a própria pessoa vê de si: a resposta de `minhaConta`. */
export interface MinhaConta {
  nome: string;
  email: string | null;
  emailConfirmado: boolean;
  trocaEmailPendente: boolean;
  fuso: Fuso;
  aparencia: {
    theme: "sistema" | "claro" | "grafite";
    transparency: boolean;
    reduce_motion: boolean;
    version: number;
  };
}

/** A resposta de `fusoDaConta`, para quem vai trocar ou recusar uma sugestão. */
export interface FusoDaConta {
  /** O registro que os comandos do fuso alteram. */
  id: Id;
  version: number;
  fuso: string;
  /** Falso quando o sistema deixou de conhecer o fuso guardado: a tela oferece trocar. */
  reconhecido: boolean;
  recusados: readonly string[];
}

/**
 * O que vale para o dia quando o fuso guardado deixou de ser reconhecido: a conta continua de pé
 * até a pessoa trocar.
 */
export const FUSO_DE_RESERVA = "America/Sao_Paulo" as Fuso;

/**
 * O nome da região como o sistema o escreve, ou nulo se ele não a conhece. Deslocamento solto,
 * como "+03:00", fica de fora: o banco lê o sinal ao contrário.
 */
export function regiaoConhecida(nome: string): Fuso | null {
  if (!/^[A-Za-z]/.test(nome)) return null;
  try {
    const escrito = new Intl.DateTimeFormat("en-US", { timeZone: fuso(nome) }).resolvedOptions();
    return fuso(escrito.timeZone);
  } catch {
    return null;
  }
}

/**
 * O fuso a oferecer: o do aparelho, quando é outro que o da conta e a pessoa ainda não o recusou.
 * A conta nunca muda sozinha.
 */
export function fusoSugerido({
  daConta,
  doAparelho,
  recusados,
}: {
  daConta: string;
  doAparelho: string | undefined;
  recusados: readonly string[];
}): Fuso | null {
  const aqui = regiaoConhecida(doAparelho ?? "");
  if (!aqui || aqui === regiaoConhecida(daConta)) return null;
  return recusados.some((recusado) => regiaoConhecida(recusado) === aqui) ? null : aqui;
}

/** O máximo é o da biblioteca de login, e ela o conta como o JavaScript. */
export const SENHA = { minimo: 8, maximo: 128 } as const;

const caracteres = new Intl.Segmenter("pt-BR", { granularity: "grapheme" });

/**
 * O motivo para recusar a senha, ou nulo. Tudo se mede e se compara na forma NFKC, que é a que a
 * biblioteca de login guarda: acento junto ou solto e largura inteira dão a mesma senha. O mínimo
 * conta caracteres como a pessoa os vê: uma bandeira ou uma família de emojis vale um. A
 * comparação ignora maiúsculas: `recusadas` recebe a senha em minúsculas.
 *
 * Fraca é a que está em `recusadas`, a só de espaços e a que é só repetição ou sequência.
 */
export function recusaDaSenha(
  senha: string,
  email: string,
  recusadas: Pick<ReadonlySet<string>, "has">,
): string | null {
  const forma = senha.normalize("NFKC");
  if ([...caracteres.segment(forma)].length < SENHA.minimo) {
    return `A senha precisa ter ${SENHA.minimo} caracteres ou mais.`;
  }
  if (forma.length > SENHA.maximo) return `A senha pode ter até ${SENHA.maximo} caracteres.`;
  const comparada = forma.toLowerCase();
  const endereco = email.trim().normalize("NFKC").toLowerCase();
  if (comparada === endereco || comparada === endereco.split("@")[0]) {
    return "Não use o seu e-mail como senha.";
  }
  const vistos = Array.from(caracteres.segment(comparada), (parte) => parte.segment);
  if (!forma.trim() || ehPadrao(vistos) || recusadas.has(comparada)) {
    return "Essa senha é fácil de adivinhar ou já vazou. Escolha outra.";
  }
  return null;
}

/** Escolhas da conta, independentes das restrições do aparelho. */
export interface Aparencia {
  tema: "sistema" | "claro" | "grafite";
  transparencia: boolean;
  reduzirMovimento: boolean;
}

export const APARENCIA_INICIAL: Readonly<Aparencia> = {
  tema: "sistema",
  transparencia: true,
  reduzirMovimento: false,
};

/** Uma restrição do sistema sempre prevalece sobre a escolha da conta. */
export function movimentoReduzido(escolha: Aparencia, sistemaReduz: boolean): boolean {
  return escolha.reduzirMovimento || sistemaReduz;
}

/*
 * O menu (ADR 0142). As listas são fechadas e os códigos ficam gravados na conta: acrescentar,
 * renomear ou tirar um pede migração.
 */
export const formatosDoMenu = ["indice", "capsula", "veleiro", "borda"] as const;
export type FormatoDoMenu = (typeof formatosDoMenu)[number];

/** Para onde o menu leva. Qualquer um deles pode ser um atalho do menu. */
export const destinosDoMenu = [
  "painel",
  "tarefas",
  "agenda",
  "habitos",
  "projetos",
  "notas",
  "drive",
  "reunioes",
  "biblioteca",
  "estudos",
  "financas",
  "cofre",
  "capturas",
  "ajustes",
] as const;
export type DestinoDoMenu = (typeof destinosDoMenu)[number];

export const gruposDoMenu = ["meu_dia", "trabalho", "pessoal"] as const;
export type GrupoDoMenu = (typeof gruposDoMenu)[number];

/** Capturas e Ajustes ficam fora dos grupos: o menu os mostra à parte. */
export const destinosDoGrupo: Readonly<Record<GrupoDoMenu, readonly DestinoDoMenu[]>> = {
  meu_dia: ["painel", "tarefas", "agenda", "habitos"],
  trabalho: ["projetos", "notas", "drive", "reunioes"],
  pessoal: ["biblioteca", "estudos", "financas", "cofre"],
};

export const MAXIMO_DE_ATALHOS_DO_MENU = 5;

/** O que vale enquanto a conta não grava uma escolha. */
export const PREFERENCIA_INICIAL_DO_MENU: {
  readonly format: FormatoDoMenu;
  readonly menu_shortcuts: readonly DestinoDoMenu[];
  readonly collapsed_groups: readonly GrupoDoMenu[];
  readonly summaries: boolean;
} = {
  format: "capsula",
  menu_shortcuts: ["painel", "tarefas", "agenda", "projetos", "habitos"],
  collapsed_groups: [],
  summaries: true,
};

/** O módulo de cada destino, como as áreas o chamam; nulo para o que não se oculta. */
const moduloDoDestino: Readonly<Record<DestinoDoMenu, string | null>> = {
  painel: "painel",
  tarefas: "tarefas",
  agenda: "agenda",
  habitos: "habitos",
  projetos: "projetos",
  notas: "notas",
  drive: "arquivos",
  reunioes: "reunioes",
  biblioteca: "biblioteca",
  estudos: "estudos",
  financas: "financas",
  cofre: "cofre",
  capturas: "captura",
  ajustes: null,
};

/**
 * O que o menu mostra dos destinos, na mesma ordem: a área oculta ou desativada é pulada, e a
 * escolha gravada não muda (ADR 0095).
 */
export function destinosVisiveis(
  destinos: readonly DestinoDoMenu[],
  foraDoMenu: ReadonlySet<string>,
): DestinoDoMenu[] {
  return destinos.filter((destino) => {
    const modulo = moduloDoDestino[destino];
    return modulo === null || !foraDoMenu.has(modulo);
  });
}

/** Os três atalhos do perfil têm nomes fixos, mas a ordem é escolhida pela pessoa. */
export const tiposDeAtalho = ["portfolio", "linkedin", "instagram"] as const;
export type TipoDeAtalho = (typeof tiposDeAtalho)[number];

/** Primeira e última palavra, contando caracteres visíveis, inclusive emojis compostos. */
export function iniciaisDoNome(nome: string): string {
  const palavras = nome.trim().split(/\s+/u).filter(Boolean);
  const inicial = (palavra: string | undefined) =>
    palavra ? (caracteres.segment(palavra)[Symbol.iterator]().next().value?.segment ?? "") : "";
  return `${inicial(palavras[0])}${palavras.length > 1 ? inicial(palavras.at(-1)) : ""}`.toUpperCase();
}

/** Retorna o endereço que será mostrado e guardado, ou nulo quando ele não é seguro. */
export function enderecoDoAtalho(entrada: string, tipo: TipoDeAtalho): string | null {
  const texto = entrada.trim();
  if (!texto || texto.length > 2048 || !texto.isWellFormed() || /[\s\\\p{Cc}]/u.test(texto))
    return null;
  const temEsquema = /^[a-z][a-z\d+.-]*:/iu.test(texto);
  const candidato = temEsquema ? texto : `https://${texto}`;
  try {
    const url = new URL(candidato);
    const autoridade = candidato.slice(candidato.indexOf("//") + 2).split(/[/?#]/u, 1)[0] ?? "";
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      autoridade.includes("@") ||
      url.username ||
      url.password
    )
      return null;
    const dominio =
      tipo === "linkedin" ? "linkedin.com" : tipo === "instagram" ? "instagram.com" : null;
    if (dominio && url.hostname !== dominio && !url.hostname.endsWith(`.${dominio}`)) return null;
    return url.href.length <= 2048 ? url.href : null;
  } catch {
    return null;
  }
}

/*
 * A imagem do topo do Painel (ADR 0143). A lista é fechada e o código fica gravado na conta:
 * acrescentar, renomear ou tirar um pede migração.
 */
export const cenasDoTopo = [
  "farol",
  "dunas",
  "aurora",
  "trem",
  "garca",
  "baloes",
  "casario",
  "baleia",
] as const;
export type CenaDoTopo = (typeof cenasDoTopo)[number];
export const nomesDasCenas = {
  farol: "Farol",
  dunas: "Dunas",
  aurora: "Aurora",
  trem: "Trem",
  garca: "Garça",
  baloes: "Balões",
  casario: "Casario",
  baleia: "Baleia",
} as const satisfies Record<CenaDoTopo, string>;
export const escolhasDoTopo = [
  "gravura_1",
  "gravura_2",
  "sem_imagem",
  "foto_propria",
  ...cenasDoTopo,
] as const;
export type EscolhaDoTopo = (typeof escolhasDoTopo)[number];

/** O que a conta grava. Escolha nula é a de quem nunca escolheu. */
export interface TopoGuardado {
  choice: EscolhaDoTopo | null;
  photo_id: string | null;
  focus_x: number;
  focus_y: number;
}

/**
 * O que aparece. Quem nunca escolheu fica com a própria foto ou, sem ela, com a gravura 1. Com
 * outra escolha em uso, a foto continua guardada com o enquadramento.
 */
export function capaEscolhida({ choice, photo_id, focus_x, focus_y }: TopoGuardado) {
  const photo = photo_id ? { image_id: photo_id, focus_x, focus_y } : null;
  const pedida = choice ?? (photo ? "foto_propria" : "gravura_1");
  const efetiva: EscolhaDoTopo = pedida === "foto_propria" && !photo ? "gravura_1" : pedida;
  const cover =
    efetiva === "foto_propria" && photo ? photo : { image_id: null, focus_x: 5000, focus_y: 5000 };
  return { choice: efetiva, cover, photo };
}
