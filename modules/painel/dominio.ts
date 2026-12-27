import { type Fuso, type Instante, paredeDe } from "@app/base/tempo";

/** Usa exclusivamente o instante corrigido e o fuso fornecidos pela casca. */
export function montarCabecalho({
  agora,
  fuso,
  nome,
}: {
  agora: Instante;
  fuso: Fuso;
  nome: string;
}) {
  const hora = Number(paredeDe(agora, fuso).slice(11, 13));
  const periodo =
    hora >= 5 && hora < 12 ? "Bom dia" : hora >= 12 && hora < 18 ? "Boa tarde" : "Boa noite";
  const primeiroNome = nome.trim().split(/\s+/)[0];
  const saudacao = `${periodo}${primeiroNome ? `, ${primeiroNome}` : ""}.`;
  const data = new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(agora));
  return { saudacao, data };
}

/** A largura é uma escolha de apresentação, não uma propriedade dos dados do bloco. */
export type TamanhoDoBloco = "larga" | "estreita";

/** Identificador e posição que a casca atribui a um bloco disponível. */
export type ModeloDePerfil = "trabalho" | "faculdade";

export interface RegistroDeBloco {
  id: string;
  lugar: { coluna: TamanhoDoBloco; ordem: number };
  /** A casca decide quais modelos incluem o bloco; ausente vale para os dois. */
  modelos?: readonly ModeloDePerfil[];
}

/** A ordem do array é a ordem escolhida, inclusive dos blocos ausentes. */
export interface BlocoNoPerfil {
  id: string;
  visivel: boolean;
  tamanho: TamanhoDoBloco;
}

export interface PerfilDoPainel {
  id: string;
  nome: string;
  blocos: readonly BlocoNoPerfil[];
  /** O modelo na criação, para restaurar sem depender de mudanças posteriores no registro. */
  padrao: readonly BlocoNoPerfil[];
}

export interface OpcaoDeBloco extends BlocoNoPerfil {
  disponivel: boolean;
}

/** O identificador do perfil inicial não muda quando ele passa a ser gravado. */
export const ID_DA_VISAO_GERAL = "01990000-0000-7000-8000-000000000001";

function conferirRegistros(registros: readonly RegistroDeBloco[]) {
  const ids = new Set<string>();
  const lugares = new Set<string>();
  for (const { id, lugar } of registros) {
    const chave = `${lugar.coluna}:${lugar.ordem}`;
    if (
      !id.trim() ||
      ids.has(id) ||
      lugares.has(chave) ||
      !["larga", "estreita"].includes(lugar.coluna) ||
      !Number.isSafeInteger(lugar.ordem) ||
      lugar.ordem < 1
    ) {
      throw new Error("O registro dos blocos do Painel é inválido.");
    }
    ids.add(id);
    lugares.add(chave);
  }
}

/** Visão geral nasce da montagem atual, sem escrever nada na conta. */
export function visaoGeral(registros: readonly RegistroDeBloco[]): PerfilDoPainel {
  conferirRegistros(registros);
  const blocos = [...registros]
    .sort(
      (a, b) =>
        a.lugar.ordem - b.lugar.ordem ||
        (a.lugar.coluna === b.lugar.coluna ? 0 : a.lugar.coluna === "larga" ? -1 : 1),
    )
    .map(({ id, lugar }) => ({ id, visivel: true, tamanho: lugar.coluna }));
  return {
    id: ID_DA_VISAO_GERAL,
    nome: "Visão geral",
    blocos,
    padrao: blocos.map((bloco) => ({ ...bloco })),
  };
}

/** Um modelo é criado sob pedido, nunca como perfil adicional automático. */
export function perfilDeModelo(
  id: string,
  modelo: ModeloDePerfil,
  registros: readonly RegistroDeBloco[],
): PerfilDoPainel {
  const base = visaoGeral(registros);
  const porId = new Map(registros.map((registro) => [registro.id, registro]));
  const nome = modelo === "trabalho" ? "Trabalho" : "Faculdade";
  const perfil = criarPerfil(id, nome, base);
  const blocos = perfil.blocos.map((bloco) => ({
    ...bloco,
    visivel: porId.get(bloco.id)?.modelos?.includes(modelo) ?? true,
  }));
  return { ...perfil, blocos, padrao: blocos.map((bloco) => ({ ...bloco })) };
}

/**
 * Preserva a posição dos ausentes. Um bloco recém-registrado aparece no fim, oculto, sem
 * alterar o perfil gravado. A casca pode mostrar as opções indisponíveis como tais.
 */
export function opcoesDosBlocos(
  perfil: PerfilDoPainel,
  registros: readonly RegistroDeBloco[],
): OpcaoDeBloco[] {
  conferirRegistros(registros);
  const disponiveis = new Set(registros.map(({ id }) => id));
  const vistos = new Set<string>();
  const antigos = perfil.blocos.map((bloco) => {
    if (
      !bloco.id.trim() ||
      vistos.has(bloco.id) ||
      (bloco.tamanho !== "larga" && bloco.tamanho !== "estreita")
    ) {
      throw new Error("O perfil contém blocos inválidos ou repetidos.");
    }
    vistos.add(bloco.id);
    return { ...bloco, disponivel: disponiveis.has(bloco.id) };
  });
  const novos = registros
    .filter(({ id }) => !vistos.has(id))
    .map(({ id, lugar }) => ({
      id,
      visivel: false,
      tamanho: lugar.coluna,
      disponivel: true,
    }));
  return [...antigos, ...novos];
}

/** Só as opções presentes e marcadas entram no Painel. */
export function blocosVisiveis(
  perfil: PerfilDoPainel,
  registros: readonly RegistroDeBloco[],
): BlocoNoPerfil[] {
  return opcoesDosBlocos(perfil, registros)
    .filter(({ disponivel, visivel }) => disponivel && visivel)
    .map(({ id, visivel, tamanho }) => ({ id, visivel, tamanho }));
}

/** Uma cópia não compartilha o array nem os blocos com o perfil de origem. */
export function criarPerfil(id: string, nome: string, origem: PerfilDoPainel): PerfilDoPainel {
  const titulo = nome.trim();
  if (!id.trim() || !titulo || [...titulo].length > 80)
    throw new Error("Nome ou identificador inválido.");
  return {
    id,
    nome: titulo,
    blocos: origem.blocos.map((bloco) => ({ ...bloco })),
    padrao: origem.blocos.map((bloco) => ({ ...bloco })),
  };
}

/** Restaura a disposição com que este perfil foi criado, preservando seu nome. */
export function restaurarPerfil(perfil: PerfilDoPainel): PerfilDoPainel {
  return { ...perfil, blocos: perfil.padrao.map((bloco) => ({ ...bloco })) };
}

export function renomearPerfil(perfil: PerfilDoPainel, nome: string): PerfilDoPainel {
  const titulo = nome.trim();
  if (!titulo || [...titulo].length > 80) throw new Error("Nome de perfil inválido.");
  return { ...perfil, nome: titulo };
}

/** Editar uma opção recém-registrada a inclui; as demais permanecem como estavam. */
export function alterarBloco(
  perfil: PerfilDoPainel,
  registros: readonly RegistroDeBloco[],
  id: string,
  mudanca: Partial<Pick<BlocoNoPerfil, "visivel" | "tamanho">>,
): PerfilDoPainel {
  const opcoes = opcoesDosBlocos(perfil, registros);
  if (!opcoes.some((opcao) => opcao.id === id && opcao.disponivel)) {
    throw new Error("O bloco não está disponível.");
  }
  if (
    mudanca.tamanho !== undefined &&
    mudanca.tamanho !== "larga" &&
    mudanca.tamanho !== "estreita"
  ) {
    throw new Error("Tamanho de bloco inválido.");
  }
  return {
    ...perfil,
    blocos: opcoes.map(({ disponivel: _disponivel, ...bloco }) =>
      bloco.id === id ? { ...bloco, ...mudanca } : bloco,
    ),
  };
}

/** Move entre opções disponíveis sem deslocar as posições dos blocos ausentes. */
export function moverBloco(
  perfil: PerfilDoPainel,
  registros: readonly RegistroDeBloco[],
  id: string,
  direcao: "subir" | "descer",
): PerfilDoPainel {
  const opcoes = opcoesDosBlocos(perfil, registros);
  const indices = opcoes.flatMap((opcao, indice) => (opcao.disponivel ? [indice] : []));
  const origem = indices.findIndex((indice) => opcoes[indice]?.id === id);
  if (origem < 0) throw new Error("O bloco não está disponível.");
  const destino = origem + (direcao === "subir" ? -1 : 1);
  if (destino < 0 || destino >= indices.length) return perfil;
  const de = indices[origem];
  const para = indices[destino];
  if (de === undefined || para === undefined) return perfil;
  const copia = opcoes.map(({ disponivel: _disponivel, ...bloco }) => bloco);
  const primeiro = copia[de];
  const segundo = copia[para];
  if (!primeiro || !segundo) return perfil;
  copia[de] = segundo;
  copia[para] = primeiro;
  return { ...perfil, blocos: copia };
}

/** A última apresentação não pode ser removida, nem deixa seleção sem destino. */
export function excluirPerfil(
  perfis: readonly PerfilDoPainel[],
  id: string,
  selecionado: string,
):
  | {
      situacao: "ultimo" | "nao_encontrado";
      perfis: readonly PerfilDoPainel[];
      selecionado: string;
    }
  | { situacao: "excluido"; perfis: PerfilDoPainel[]; selecionado: string } {
  if (!perfis.some((perfil) => perfil.id === id))
    return { situacao: "nao_encontrado", perfis, selecionado };
  if (perfis.length === 1) return { situacao: "ultimo", perfis, selecionado };
  const restantes = perfis.filter((perfil) => perfil.id !== id);
  return {
    situacao: "excluido",
    perfis: restantes,
    selecionado: selecionado === id ? (restantes[0]?.id ?? selecionado) : selecionado,
  };
}
