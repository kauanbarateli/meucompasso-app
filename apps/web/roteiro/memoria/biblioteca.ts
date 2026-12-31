/** Simulador sintético da porta de dados da Biblioteca para o mesmo roteiro no WebKit. */
import {
  CODIGOS,
  correcaoDeLeitura,
  exclusaoDeLeitura,
  LIMITES,
  type LivroLido,
  novoLivro,
  novoRegistroDeLeitura,
  type RegistroLido,
} from "@app/biblioteca/contrato";
import {
  montarProgressoDeLeitura,
  montarSemanaDeLeitura,
  obraDaLeituraAtual,
} from "@app/biblioteca/dominio";
import { FalhaDeDados, type Operacao, type Recibo } from "@app/cliente/dados";
import { type EstadoDosVideos, enviarVideo, videosDaEstante } from "./biblioteca-videos.ts";

interface Registro extends RegistroLido {
  obra: string;
  criadoEm: string;
  deleted: boolean;
}
export interface EstadoDaBiblioteca extends EstadoDosVideos {
  livros: Omit<LivroLido, "progresso">[];
  registros: Registro[];
}

function paraDominio(registro: Registro) {
  return {
    id: registro.id,
    obra: registro.obra,
    criadoEm: registro.criadoEm,
    dia: registro.read_on,
    pagina: registro.page,
    minutos: registro.minutes,
  };
}

function progresso(livro: EstadoDaBiblioteca["livros"][number], registros: Registro[]) {
  return montarProgressoDeLeitura({
    total: livro.page_count,
    registros: registros.filter((r) => r.obra === livro.id).map(paraDominio),
  });
}

export function consultaBiblioteca(
  estado: EstadoDaBiblioteca,
  nome: string,
  hoje: string,
  fuso: string,
  parametros?: Record<string, string>,
): unknown {
  const ativos = estado.registros.filter((r) => !r.deleted);
  // A casca em memória não liga notas: a lista vem vazia, e a janela manda escrever em Notas.
  if (nome === "notasDasObras") return { ligacoes: [], disponiveis: [] };
  if (nome === "estanteDaBiblioteca") {
    return {
      obras: videosDaEstante(estado),
      livros: estado.livros.map((livro) => {
        const { pagina, minutos, lido } = progresso(livro, ativos);
        const situacao = lido
          ? "concluido"
          : pagina === null && minutos === 0
            ? "quero_ver"
            : "em_andamento";
        return { id: livro.id, version: livro.version, status: null, situacao };
      }),
    };
  }
  if (nome === "historicoDeLeitura") {
    const id = parametros?.id;
    if (!estado.livros.some((livro) => livro.id === id))
      throw new FalhaDeDados("nao_encontrado", "Registro não encontrado.");
    const offset = Number(parametros?.offset ?? 0);
    const lista = ativos
      .filter(
        (registro) =>
          registro.obra === id && (!parametros?.registro || registro.id === parametros.registro),
      )
      .reverse();
    return {
      registros: lista.slice(offset, offset + LIMITES.historico),
      mais: lista.length > offset + LIMITES.historico,
    };
  }
  if (nome !== "resumoDaBiblioteca" && nome !== "leituraAtual") return undefined;
  const registros = ativos.map(paraDominio);
  const leituraAtual = obraDaLeituraAtual(registros) ?? estado.livros.at(-1)?.id ?? null;
  const livros = estado.livros.map((livro) => ({ ...livro, progresso: progresso(livro, ativos) }));
  if (nome === "leituraAtual")
    return { livro: livros.find((livro) => livro.id === leituraAtual) ?? null, fuso };
  return { livros, leituraAtual, semana: montarSemanaDeLeitura(hoje, registros) };
}

export function enviarBiblioteca(
  estado: EstadoDaBiblioteca,
  operacao: Operacao,
  hoje: string,
): Recibo | undefined {
  const { command, entity_id, operation_id, changes, created_at } = operacao;
  const valores = Object.fromEntries(
    Object.entries(changes).map(([campo, { next }]) => [campo, next]),
  );
  const recibo = (
    result: Recibo["result"],
    code: string | null,
    message: string | null,
    version: number | null,
  ): Recibo => ({ entity_id, operation_id, result, code, message, version });
  const recusado = (code = "invalido", message = "Confira os campos e tente de novo.") =>
    recibo("rejected", code, message, null);
  const aplicado = (version: number) => recibo("applied", null, null, version);
  const semLivro = () => recusado("nao_encontrado", "Registro não encontrado.");
  const acima = () =>
    recusado(CODIGOS.paginaAcimaDoTotal, "A página não pode passar do total do livro.");
  const volta = () => recusado(CODIGOS.confirmarVolta, "Confirme que deseja voltar páginas.");
  const incluir = (id: string, obra: string, page: number | null, minutes: number | null) => {
    estado.registros.push({
      id,
      obra,
      page,
      minutes,
      read_on: hoje,
      criadoEm: created_at,
      version: 1,
      deleted: false,
    });
  };
  const doVideo = enviarVideo(estado, operacao);
  if (doVideo) return doVideo;
  if (command === "criarLivro") {
    const dados = novoLivro.safeParse(valores);
    if (!dados.success || estado.livros.some(({ id }) => id === entity_id)) return recusado();
    const { initial_page, ...livro } = dados.data;
    if (initial_page !== null && livro.page_count !== null && initial_page > livro.page_count)
      return acima();
    estado.livros.push({ ...livro, id: entity_id, version: 1 });
    if (initial_page !== null) incluir(crypto.randomUUID(), entity_id, initial_page, null);
    return aplicado(1);
  }
  if (command === "registrarLeitura") {
    const dados = novoRegistroDeLeitura.safeParse(valores);
    if (!dados.success || estado.registros.some(({ id }) => id === entity_id)) return recusado();
    const { work_id, page, minutes, confirmed_rewind } = dados.data;
    const livro = estado.livros.find(({ id }) => id === work_id);
    if (!livro) return semLivro();
    const atual = progresso(
      livro,
      estado.registros.filter((r) => !r.deleted),
    ).pagina;
    if (page !== null && livro.page_count !== null && page > livro.page_count) return acima();
    if (page !== null && atual !== null && page < atual && !confirmed_rewind) return volta();
    incluir(entity_id, work_id, page, minutes);
    return aplicado(1);
  }
  if (
    ![
      "corrigirRegistroDeLeitura",
      "excluirRegistroDeLeitura",
      "desfazerExclusaoDeLeitura",
    ].includes(command)
  )
    return undefined;
  const atual = estado.registros.find(({ id }) => id === entity_id);
  if (!atual) return semLivro();
  const livro = estado.livros.find(({ id }) => id === atual.obra);
  if (!livro) return semLivro();
  if (
    command === "excluirRegistroDeLeitura" &&
    (!exclusaoDeLeitura.safeParse(valores).success ||
      Object.values(changes).some((mudanca) => !Object.hasOwn(mudanca, "seen")))
  ) {
    return recusado();
  }
  const visto = { ...atual, confirmed_rewind: false };
  if (
    Object.entries(changes).some(([campo, { seen, next }]) => {
      const corrente = visto[campo as keyof typeof visto];
      return corrente !== seen && corrente !== next;
    })
  )
    return recibo("conflict", null, null, atual.version);
  let novo = { ...atual };
  if (command === "corrigirRegistroDeLeitura") {
    const dados = correcaoDeLeitura.safeParse(valores);
    if (!dados.success || atual.deleted) return recusado();
    const { page = atual.page, minutes = atual.minutes } = dados.data;
    novo = { ...novo, page, minutes };
  } else {
    if (
      command === "excluirRegistroDeLeitura" &&
      (valores.page !== atual.page || valores.minutes !== atual.minutes)
    ) {
      return recusado();
    }
    novo.deleted = command === "excluirRegistroDeLeitura";
  }
  if (novo.page === null && novo.minutes === null) return recusado();
  if (novo.page !== null && livro.page_count !== null && novo.page > livro.page_count)
    return acima();
  const antes = progresso(
    livro,
    estado.registros.filter((r) => !r.deleted),
  ).pagina;
  const depois = progresso(
    livro,
    estado.registros.map((r) => (r.id === entity_id ? novo : r)).filter((r) => !r.deleted),
  ).pagina;
  if (antes !== null && depois !== null && depois < antes && valores.confirmed_rewind !== true)
    return volta();
  Object.assign(atual, novo, { version: atual.version + 1 });
  return aplicado(atual.version);
}
