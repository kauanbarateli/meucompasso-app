import { type Fuso, type Instante, paredeDe } from "@app/base/tempo";

/** Usa exclusivamente o instante corrigido e o fuso fornecidos pela casca. */
export function montarCabecalho({
  agora,
  fuso,
  nome,
  inteiro = false,
}: {
  agora: Instante;
  fuso: Fuso;
  nome: string;
  /** O nome que a pessoa escolheu para ser chamada não se corta. */
  inteiro?: boolean;
}) {
  const hora = Number(paredeDe(agora, fuso).slice(11, 13));
  const periodo =
    hora >= 5 && hora < 12 ? "Bom dia" : hora >= 12 && hora < 18 ? "Boa tarde" : "Boa noite";
  const chamado = inteiro ? nome.trim() : nome.trim().split(/\s+/)[0];
  const saudacao = `${periodo}${chamado ? `, ${chamado}` : ""}.`;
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
  titulo?: string;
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
export const ID_DO_ESTADO_DO_PAINEL = "01990000-0000-7000-8000-000000000002";
export const ID_DA_VISAO_GERAL = "01990000-0000-7000-8000-000000000001";
export const ID_DO_DESENHO_NOVO = "01990000-0000-7000-8000-000000000003";
export const LIMITE_DE_PERFIS = 50;
export type EstadoDosPerfis = { selecionado: string; perfis: PerfilDoPainel[] };

export function perfisDaPessoa(perfis: readonly PerfilDoPainel[]) {
  return perfis.filter((perfil) => perfil.id !== ID_DO_DESENHO_NOVO);
}

/** Só a apresentação sem escolhas começa nessa ordem. Depois vale a ordem da pessoa. */
export function panoramaInicial(geral: PerfilDoPainel): PerfilDoPainel {
  const inicio = ["projetos", "financas", "leitura-atual", "habitos", "agenda"];
  const blocos = [
    ...inicio.flatMap((id) => geral.blocos.filter((bloco) => bloco.id === id)),
    ...geral.blocos.filter((bloco) => !inicio.includes(bloco.id)),
  ];
  return { ...geral, blocos, padrao: blocos.map((bloco) => ({ ...bloco })) };
}

/** A prévia e o Painel reservam o mesmo lugar para Seu dia, que não é um bloco editável. */
export function ordemDoPanorama<T extends { id: string }>(blocos: readonly T[]): (T | null)[] {
  const ordem: (T | null)[] = [...blocos];
  ordem.splice(blocos[0]?.id === "projetos" ? 1 : 0, 0, null);
  return ordem;
}

/** O app anterior conhece apenas perfis. A referência de volta cabe nos padrões da cópia. */
export function usarDesenhoNovo(
  estado: EstadoDosPerfis,
  blocos?: readonly BlocoNoPerfil[],
): EstadoDosPerfis | null {
  if (estado.selecionado === ID_DO_DESENHO_NOVO) return estado;
  const perfis = perfisDaPessoa(estado.perfis);
  const origem = perfis.find((perfil) => perfil.id === estado.selecionado);
  if (!origem || perfis.length >= LIMITE_DE_PERFIS) return null;
  const copia = criarPerfil(ID_DO_DESENHO_NOVO, "Desenho novo", origem);
  const voltar: BlocoNoPerfil = { id: `voltar:${origem.id}`, visivel: false, tamanho: "larga" };
  // Há espaço para 200 padrões. Os blocos da pessoa e os da cópia continuam completos.
  const padrao = copia.padrao.filter(({ id }) => id !== voltar.id).slice(0, 199);
  const desenho: PerfilDoPainel = {
    ...copia,
    blocos: blocos?.map((bloco) => ({ ...bloco })) ?? copia.blocos,
    padrao: [...padrao, voltar],
  };
  return { selecionado: desenho.id, perfis: [...perfis, desenho] };
}

/** Sem o perfil de origem, a tela pede a escolha e não grava uma seleção arbitrária. */
export function voltarParaArrumacao(estado: EstadoDosPerfis): EstadoDosPerfis | null {
  const desenho = estado.perfis.find((perfil) => perfil.id === ID_DO_DESENHO_NOVO);
  if (!desenho || estado.selecionado !== desenho.id) return null;
  const volta = desenho.padrao.at(-1);
  if (!volta || volta.visivel || volta.tamanho !== "larga") return null;
  const anterior = perfisDaPessoa(estado.perfis).find(
    (perfil) => volta.id === `voltar:${perfil.id}`,
  );
  return anterior ? { ...estado, selecionado: anterior.id } : null;
}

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

/** Filtra somente na apresentação; a ordem e as escolhas do perfil permanecem intactas. */
export function blocosDeAreasAtivas<T extends { id: string; modulo?: string }>(
  blocos: readonly T[],
  desativadas: ReadonlySet<string>,
): T[] {
  return blocos.filter((bloco) => !desativadas.has(bloco.modulo ?? bloco.id));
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
  if (perfil.id === ID_DO_DESENHO_NOVO) return perfil;
  return { ...perfil, blocos: perfil.padrao.map((bloco) => ({ ...bloco })) };
}

export function renomearPerfil(perfil: PerfilDoPainel, nome: string): PerfilDoPainel {
  if (perfil.id === ID_DO_DESENHO_NOVO) return perfil;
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
  const pessoais = perfisDaPessoa(perfis);
  if (!pessoais.some((perfil) => perfil.id === id))
    return { situacao: "nao_encontrado", perfis, selecionado };
  if (pessoais.length === 1) return { situacao: "ultimo", perfis, selecionado };
  const restantes = perfis.filter((perfil) => perfil.id !== id);
  return {
    situacao: "excluido",
    perfis: restantes,
    selecionado:
      selecionado === id ? (perfisDaPessoa(restantes)[0]?.id ?? selecionado) : selecionado,
  };
}

/** Um registro pode ser declarado por mais de uma origem. */
export interface ItemDoDia {
  id: string;
  registro: string;
  titulo: string;
  dia: import("@app/base/tempo").DiaCivil;
  hora: string | null;
}

/** Ordena no dia civil da conta, sem consultar o relógio nem alterar a entrada. */
export function selecionarPrioridadesDoDia<T extends ItemDoDia>(
  itens: readonly T[],
  agora: Instante,
  fuso: Fuso,
  limite = 3,
): T[] {
  const hoje = paredeDe(agora, fuso).slice(0, 10);
  const grupo = (item: T) => (item.dia < hoje ? 0 : item.dia === hoje ? (item.hora ? 1 : 2) : 3);
  const ordenados = [...itens].sort(
    (a, b) =>
      grupo(a) - grupo(b) ||
      a.dia.localeCompare(b.dia) ||
      (a.hora ?? "99:99").localeCompare(b.hora ?? "99:99") ||
      a.titulo.localeCompare(b.titulo, "pt-BR") ||
      a.id.localeCompare(b.id),
  );
  const vistos = new Set<string>();
  return ordenados
    .filter((item) => {
      if (vistos.has(item.registro)) return false;
      vistos.add(item.registro);
      return true;
    })
    .slice(0, limite);
}

/**
 * O que a faixa do topo mostra (ADR 0143). A foto guardada só entra quando foi a escolhida e o
 * serviço consegue guardá-la; sem isso, fica a gravura 1. A tela troca o código pela imagem.
 */
export function escolherCapa<Escolha extends string, Foto>(topo: {
  choice: Escolha;
  photo: Foto | null;
  photo_available: boolean;
}): { escolha: Escolha | "gravura_1"; foto: Foto | null } {
  if (topo.choice !== "foto_propria") return { escolha: topo.choice, foto: null };
  return topo.photo !== null && topo.photo_available
    ? { escolha: topo.choice, foto: topo.photo }
    : { escolha: "gravura_1", foto: null };
}

/** Coordenadas do recorte na imagem, com o ponto de foco normalizado entre zero e um. */
export function enquadrarCapa(
  largura: number,
  altura: number,
  larguraDaFaixa: number,
  alturaDaFaixa: number,
  foco: { x: number; y: number },
) {
  if (
    ![largura, altura, larguraDaFaixa, alturaDaFaixa, foco.x, foco.y].every(Number.isFinite) ||
    largura <= 0 ||
    altura <= 0 ||
    larguraDaFaixa <= 0 ||
    alturaDaFaixa <= 0
  )
    throw new RangeError("Dimensões ou foco inválidos.");
  const escala = Math.max(larguraDaFaixa / largura, alturaDaFaixa / altura);
  const larguraDoRecorte = larguraDaFaixa / escala;
  const alturaDoRecorte = alturaDaFaixa / escala;
  const limitar = (n: number, maximo: number) => Math.max(0, Math.min(maximo, n));
  return {
    x: limitar(foco.x * largura - larguraDoRecorte / 2, largura - larguraDoRecorte),
    y: limitar(foco.y * altura - alturaDoRecorte / 2, altura - alturaDoRecorte),
    largura: larguraDoRecorte,
    altura: alturaDoRecorte,
  };
}

export type CorDaCapa = readonly [number, number, number];
export type TemaDaCapa = "claro" | "grafite";

/** Composição do véu em sRGB, seguida da luminância relativa usada pelo contraste. */
export function contrasteSobreVeu(pixel: CorDaCapa, tema: TemaDaCapa, opacidade: number) {
  const branco = tema === "claro";
  const alpha = Math.max(0, Math.min(1, opacidade));
  const linear = pixel.map((canal) => {
    const valor =
      (Math.max(0, Math.min(255, canal)) * (1 - alpha) + (branco ? 255 : 0) * alpha) / 255;
    return valor <= 0.04045 ? valor / 12.92 : ((valor + 0.055) / 1.055) ** 2.4;
  });
  const luminancia =
    0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
  return branco ? (luminancia + 0.05) / 0.05 : 1.05 / (luminancia + 0.05);
}

/** Determina o véu mínimo para a pior amostra fornecida da área ocupada pelo texto. */
export function calcularVeu(amostras: readonly CorDaCapa[], tema: TemaDaCapa) {
  if (amostras.length === 0) throw new RangeError("A área do texto precisa de amostras.");
  if (
    amostras.some((pixel) =>
      pixel.some((canal) => !Number.isFinite(canal) || canal < 0 || canal > 255),
    )
  )
    throw new RangeError("Cor inválida.");
  const suficiente = (alpha: number) =>
    amostras.every((pixel) => {
      // A composição e a leitura do navegador quantizam os canais em etapas distintas.
      const pior = pixel.map((canal) => {
        const composto = canal * (1 - alpha) + (tema === "claro" ? 255 : 0) * alpha;
        return Math.max(
          0,
          Math.min(255, tema === "claro" ? Math.floor(composto) - 2 : Math.ceil(composto) + 2),
        );
      }) as unknown as CorDaCapa;
      return contrasteSobreVeu(pior, tema, 0) >= 4.5;
    });
  if (suficiente(0)) return 0;
  let baixo = 0;
  let alto = 1;
  for (let passo = 0; passo < 40; passo++) {
    const meio = (baixo + alto) / 2;
    if (suficiente(meio)) alto = meio;
    else baixo = meio;
  }
  return alto;
}
