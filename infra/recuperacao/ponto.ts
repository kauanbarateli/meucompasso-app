/**
 * O ponto de recuperação: o que é preciso para o banco voltar a um instante. Cada ponto se
 * descreve por inteiro, e o que ele cita tem de estar no destino.
 */
import { type Armazem, ObjetoIlegivel } from "./armazem.ts";

/**
 * Uma versão de arquivo que o ponto cita: as linhas prontas de `stored_versions` (FN-05) no
 * mesmo retrato do banco.
 */
export interface VersaoDeArquivo {
  owner_id: string;
  object_id: string;
  object_version: string;
  version_id: string;
  /** A chave do conteúdo no armazenamento (`final_key`). */
  key: string;
  size: number;
  sha256: string;
  /** É a versão que a pessoa vê. */
  current: boolean;
  /** Onde o conteúdo está no destino. Nulo: a linha ficou sem arquivo. */
  object: string | null;
}

export interface Papel {
  name: string;
  login: boolean;
  bypass_rls: boolean;
  create_role: boolean;
  member_of: { role: string; inherit: boolean; set: boolean }[];
}

export interface Ponto {
  number: number;
  origin: string;
  /** Tudo o que foi confirmado até este instante está no ponto. */
  covered_until: string;
  /** O que a origem anota depois de o destino receber: é como se percebe que ela voltou atrás. */
  marker: string;
  /** Resumo das migrações. Mudou, e só uma cópia completa serve. */
  schema: string;
  /** Identidade e revisão dos gatilhos e das funções no catálogo da origem. */
  capture: string;
  /** Objeto da cópia completa sobre a qual os trechos são aplicados. */
  full: string;
  /** Mudanças, na ordem em que se aplicam. */
  segments: string[];
  roles: Papel[];
  /** Registros de exclusão que já existiam: se algum sumir, o destino perdeu informação. */
  exclusions: string[];
  /** Última exclusão conhecida quando a captura fixou o retrato. */
  exclusion_anchor?: { number: number; identity: string | null };
  files: VersaoDeArquivo[];
  /** Chaves opacas sem conteúdo no ponto publicado no acervo. */
  files_missing?: string[];
}

const PASTA = "pontos/";

export const nomeDoPonto = (numero: number) => `${PASTA}${String(numero).padStart(8, "0")}`;

export function numerosDosPontos(armazem: Armazem): number[] {
  return armazem.listar(PASTA).map((nome) => Number(nome.slice(PASTA.length)));
}

export function lerPonto(armazem: Armazem, numero: number): Ponto {
  const nome = nomeDoPonto(numero);
  const ponto = JSON.parse(armazem.ler(nome).toString("utf8")) as Ponto;
  if (ponto.origin !== armazem.identidade() || ponto.number !== numero) {
    throw new ObjetoIlegivel(nome, "corrompido ou de outra chave");
  }
  return ponto;
}

export function numeroDoUltimoPonto(armazem: Armazem): number | null {
  const nome = "cabecas/pontos";
  if (!armazem.listar(nome).includes(nome)) return null;
  const cabeca = JSON.parse(armazem.ler(nome).toString("utf8")) as Pick<Ponto, "number" | "origin">;
  if (
    cabeca.origin !== armazem.identidade() ||
    !Number.isSafeInteger(cabeca.number) ||
    cabeca.number < 1
  ) {
    throw new ObjetoIlegivel(nome, "corrompido ou de outra chave");
  }
  return cabeca.number;
}

/** O último ponto publicado. A ausência do ponto anunciado nunca é interpretada como atraso. */
export function ultimoPonto(armazem: Armazem): Ponto | null {
  const numero = numeroDoUltimoPonto(armazem);
  return numero === null ? null : lerPonto(armazem, numero);
}

export function proximoPonto(armazem: Armazem) {
  return (numerosDosPontos(armazem).at(-1) ?? 0) + 1;
}

export function recusaDaCabecaAtrasada(armazem: Armazem, cabeca: number): string | null {
  const maisNovo = numerosDosPontos(armazem)
    .filter((guardado) => Number.isSafeInteger(guardado) && guardado > cabeca)
    .at(-1);
  return maisNovo === undefined
    ? null
    : `Recusado: a cabeceira indica o ponto ${cabeca}, mas o ponto ${maisNovo} está guardado.`;
}

export class CabecaMudou extends Error {
  constructor() {
    super("O último ponto mudou durante a cópia. Recomece a rodada.");
  }
}

export function guardarPonto(
  armazem: Armazem,
  ponto: Ponto,
  anterior: number | null,
  opcoes: { conferirCabeca?: boolean } = {},
) {
  return armazem.sobTrava("pontos", () => {
    if (numeroDoUltimoPonto(armazem) !== anterior) throw new CabecaMudou();
    if (opcoes.conferirCabeca && anterior !== null) {
      const recusa = recusaDaCabecaAtrasada(armazem, anterior);
      if (recusa) throw new Error(recusa);
    }
    armazem.guardar(nomeDoPonto(ponto.number), Buffer.from(JSON.stringify(ponto)));
    armazem.publicarCabeca(
      "pontos",
      Buffer.from(JSON.stringify({ number: ponto.number, origin: ponto.origin })),
    );
  });
}

/**
 * Lê o que o banco do ponto precisa: o primeiro objeto ausente ou alterado lança
 * `ObjetoIlegivel`. Os arquivos são conferidos à parte, um a um, para serem contados.
 */
export function conferirPonto(armazem: Armazem, ponto: Ponto) {
  for (const nome of [ponto.full, ...ponto.segments, ...ponto.exclusions]) armazem.ler(nome);
}

/** O ponto íntegro mais novo antes de um, para dizer a quem restaura o que ainda serve. */
export function integroAnterior(armazem: Armazem, numero: number): Ponto | null {
  for (const candidato of numerosDosPontos(armazem).reverse()) {
    if (candidato >= numero) continue;
    try {
      const ponto = lerPonto(armazem, candidato);
      conferirPonto(armazem, ponto);
      return ponto;
    } catch (erro) {
      if (!(erro instanceof ObjetoIlegivel)) throw erro;
    }
  }
  return null;
}
