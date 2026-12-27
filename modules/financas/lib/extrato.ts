/** Leitura pura de um extrato, sem guardar o arquivo nem chamar o relógio. */
import { diaCivil } from "@app/base/tempo";

export const LIMITE_DO_EXTRATO = 2_000_000;
export const LINHAS_DO_EXTRATO = 5_000;

export interface MapaDoExtrato {
  colunas: { dia: number; descricao: number; valor: number };
  data: "dia_mes_ano" | "mes_dia_ano" | "ano_mes_dia";
  decimal: "," | ".";
  sinalPositivo: "entrada" | "saida";
  primeiraLinha: "cabecalho" | "dados";
  separador?: "," | ";" | "\t";
}

export type LinhaDoExtrato =
  | {
      linha: number;
      dia: string;
      descricao: string;
      centavos: number;
      fitid?: string | null;
      identidadeConfiavel?: boolean;
    }
  | {
      linha: number;
      erro: "coluna_ausente" | "data_invalida" | "descricao_invalida" | "valor_invalido";
    };

function decodificar(bytes: Uint8Array) {
  try {
    return {
      texto: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      codificacao: "utf8" as const,
    };
  } catch {
    return {
      texto: new TextDecoder("windows-1252").decode(bytes),
      codificacao: "windows-1252" as const,
    };
  }
}

/** Escolhe pelo número de separadores fora de aspas na primeira linha. */
function detectarSeparador(texto: string): "," | ";" | "\t" {
  const contagens = { ",": 0, ";": 0, "\t": 0 };
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"') {
      if (aspas && texto[i + 1] === '"') i++;
      else aspas = !aspas;
    } else if (!aspas && (c === "\n" || c === "\r")) break;
    else if (!aspas && (c === "," || c === ";" || c === "\t")) contagens[c]++;
  }
  const opcoes: ("," | ";" | "\t")[] = [";", ",", "\t"];
  opcoes.sort((a, b) => contagens[b] - contagens[a]);
  const primeiro = opcoes[0];
  if (
    !primeiro ||
    contagens[primeiro] === 0 ||
    contagens[primeiro] === contagens[opcoes[1] as keyof typeof contagens]
  ) {
    throw new Error("Não foi possível reconhecer o separador.");
  }
  return primeiro;
}

function separar(texto: string, separador: string) {
  const linhas: { linha: number; campos: string[] }[] = [];
  let campos: string[] = [];
  let campo = "";
  let aspas = false;
  let fechado = false;
  let numero = 1;
  let inicio = 1;
  const terminar = () => {
    campos.push(campo);
    if (campos.some((valor) => valor.trim() !== "")) linhas.push({ linha: inicio, campos });
    if (linhas.length > LINHAS_DO_EXTRATO + 1) throw new Error("Extrato tem mais de 5.000 linhas.");
    campos = [];
    campo = "";
    fechado = false;
  };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i] as string;
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (c === '"') {
        aspas = false;
        fechado = true;
      } else {
        campo += c;
        if (c === "\n") numero++;
      }
    } else if (c === separador) {
      campos.push(campo);
      campo = "";
      fechado = false;
    } else if (c === "\r" || c === "\n") {
      if (c === "\r" && texto[i + 1] === "\n") i++;
      terminar();
      numero++;
      inicio = numero;
    } else if (c === '"' && campo === "" && !fechado) aspas = true;
    else if (fechado && c !== " " && c !== "\t") throw new Error("Arquivo CSV inválido.");
    else if (!fechado) campo += c;
  }
  if (aspas) throw new Error("Arquivo CSV inválido.");
  if (campo !== "" || campos.length) terminar();
  return linhas;
}

function lerDia(texto: string, formato: MapaDoExtrato["data"]): string | null {
  const partes = texto.trim().split(/[/.-]/);
  if (partes.length !== 3 || partes.some((parte) => !/^\d+$/.test(parte))) return null;
  const [a = "", b = "", c = ""] = partes;
  const [ano, mes, dia] =
    formato === "ano_mes_dia" ? [a, b, c] : formato === "dia_mes_ano" ? [c, b, a] : [c, a, b];
  if (ano.length !== 4 || mes.length > 2 || dia.length > 2) return null;
  try {
    return diaCivil(`${ano}-${mes.padStart(2, "0")}-${dia.padStart(2, "0")}`);
  } catch {
    return null;
  }
}

function lerCentavos(texto: string, mapa: MapaDoExtrato): number | null {
  let valor = texto.trim().replace(/^R\$\s*/, "");
  let negativo = false;
  if (valor.startsWith("-") || valor.startsWith("+")) {
    negativo = valor[0] === "-";
    valor = valor.slice(1);
  }
  const padrao =
    mapa.decimal === ","
      ? /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/
      : /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/;
  if (!padrao.test(valor)) return null;
  const milhar = mapa.decimal === "," ? /\./g : /,/g;
  const [inteiro = "", fracao = ""] = valor.replace(milhar, "").split(mapa.decimal);
  if (inteiro.length > 8) return null;
  const centavos = Number(inteiro) * 100 + Number(fracao.padEnd(2, "0"));
  if (!Number.isSafeInteger(centavos) || centavos < 1 || centavos > 999_999_999) return null;
  const saida = negativo ? mapa.sinalPositivo === "entrada" : mapa.sinalPositivo === "saida";
  return saida ? -centavos : centavos;
}

/** Converte os bytes e devolve erros por linha, preservando ocorrências repetidas. */
export function lerExtratoCsv(bytes: Uint8Array, mapa: MapaDoExtrato) {
  if (bytes.byteLength > LIMITE_DO_EXTRATO) throw new Error("Arquivo maior que o limite.");
  const indices = Object.values(mapa.colunas);
  if (
    indices.some((i) => !Number.isSafeInteger(i) || i < 0 || i > 999) ||
    new Set(indices).size !== 3
  ) {
    throw new Error("Mapa de colunas inválido.");
  }
  const { texto, codificacao } = decodificar(bytes);
  const separador = mapa.separador ?? detectarSeparador(texto);
  const registros = separar(texto, separador);
  const dados = mapa.primeiraLinha === "cabecalho" ? registros.slice(1) : registros;
  if (dados.length > LINHAS_DO_EXTRATO) throw new Error("Extrato tem mais de 5.000 linhas.");
  const linhas: LinhaDoExtrato[] = dados.map(({ linha, campos }) => {
    const data = campos[mapa.colunas.dia];
    const descricao = campos[mapa.colunas.descricao]?.trim();
    const valor = campos[mapa.colunas.valor];
    if (data === undefined || descricao === undefined || valor === undefined)
      return { linha, erro: "coluna_ausente" };
    const dia = lerDia(data, mapa.data);
    if (!dia) return { linha, erro: "data_invalida" };
    // Caractere de controle derrubaria o lote no banco: o erro é desta linha.
    if (!descricao || descricao.length > 80 || /\p{Cc}/u.test(descricao))
      return { linha, erro: "descricao_invalida" };
    const centavos = lerCentavos(valor, mapa);
    if (centavos === null) return { linha, erro: "valor_invalido" };
    return { linha, dia, descricao, centavos };
  });
  return {
    codificacao,
    separador,
    cabecalho: mapa.primeiraLinha === "cabecalho" ? (registros[0]?.campos ?? []) : [],
    linhas,
  };
}

export interface IdentidadeDoOfx {
  instituicao: string;
  agencia: string | null;
  conta: string;
}

export interface OcorrenciaImportada {
  conta: string;
  dia: string;
  descricao: string;
  centavos: number;
  repeticao: number;
  ofx?: IdentidadeDoOfx & { fitid: string };
  /** O lançamento a que a linha importada ficou ligada. */
  registro?: string;
}

export interface PossivelVinculo {
  id: string;
  tipo: "conta_a_pagar" | "lancamento";
  dia: string;
  centavos: number;
  version: number;
}

const UM_DIA = 86_400_000;
const DIAS_DE_FOLGA = 3;
/** Os outros dias, a partir do da linha: o mais perto primeiro e, à mesma distância, o mais antigo. */
const OUTROS_DIAS = [-1, 1, -2, 2, -3, 3] as const;

/** Mesmo valor e até três dias de diferença. A confirmação confere o alvo por esta regra. */
export function combinaComVinculo(
  linha: { dia: string; centavos: number },
  vinculo: Pick<PossivelVinculo, "dia" | "centavos">,
) {
  if (vinculo.centavos !== linha.centavos) return false;
  const distancia = Math.abs(Date.parse(vinculo.dia) - Date.parse(linha.dia));
  return Number.isFinite(distancia) && distancia <= DIAS_DE_FOLGA * UM_DIA;
}

/** Calcula a prévia em memória. O vínculo só ocorre depois de uma escolha confirmada. */
export function preverExtrato<V extends PossivelVinculo>(
  conta: string,
  linhas: readonly LinhaDoExtrato[],
  referencias: {
    importadas: readonly OcorrenciaImportada[];
    /** O que a opção traz além disto sai na prévia como veio. */
    vinculos: readonly V[];
    maximoDeVinculos?: number;
    /** Com ele, o próprio dia tem este limite, e o de cima passa a valer só para os outros. */
    maximoNoDia?: number;
    identidadeOfx?: IdentidadeDoOfx;
  },
) {
  const chave = (dia: string, descricao: string, centavos: number) =>
    JSON.stringify([conta, dia, descricao, centavos]);
  const importadas = referencias.importadas.filter((item) => item.conta === conta);
  const conhecidas = new Map<string, number>();
  const porFitid = new Map<string, number[]>();
  for (const [indice, item] of importadas.entries()) {
    conhecidas.set(`${chave(item.dia, item.descricao, item.centavos)}:${item.repeticao}`, indice);
    const origem = referencias.identidadeOfx;
    const ofx = item.ofx;
    if (
      !origem ||
      !ofx ||
      ofx.instituicao !== origem.instituicao ||
      ofx.agencia !== origem.agencia ||
      ofx.conta !== origem.conta
    )
      continue;
    const anteriores = porFitid.get(ofx.fitid) ?? [];
    anteriores.push(indice);
    porFitid.set(ofx.fitid, anteriores);
  }
  const frequencias = new Map<string, number>();
  for (const linha of linhas) {
    if (!("erro" in linha) && linha.fitid)
      frequencias.set(linha.fitid, (frequencias.get(linha.fitid) ?? 0) + 1);
  }
  // Reserve primeiro as coincidências por FITID para a comparação por descrição não usar
  // a mesma ocorrência antes que a linha identificada apareça.
  const porLinha = new Map<number, number>();
  const reservadas = new Set<number>();
  for (const [indice, linha] of linhas.entries()) {
    if (
      "erro" in linha ||
      !linha.identidadeConfiavel ||
      !linha.fitid ||
      frequencias.get(linha.fitid) !== 1
    )
      continue;
    const anteriores = porFitid.get(linha.fitid);
    const anterior = anteriores?.length === 1 ? anteriores[0] : undefined;
    const item = anterior === undefined ? undefined : importadas[anterior];
    if (anterior !== undefined && item?.dia === linha.dia && item.centavos === linha.centavos) {
      porLinha.set(indice, anterior);
      reservadas.add(anterior);
    }
  }
  const usadas = new Set<number>();
  const repeticoes = new Map<string, number>();
  const origem = referencias.identidadeOfx;
  /** Mesmo texto e valor, com outro identificador do banco: pode ser outra compra igual. */
  const outraCompra = (linha: LinhaDoExtrato, anterior: OcorrenciaImportada | undefined) =>
    !("erro" in linha) &&
    !!linha.identidadeConfiavel &&
    !!linha.fitid &&
    !!origem &&
    !!anterior?.ofx &&
    anterior.ofx.instituicao === origem.instituicao &&
    anterior.ofx.agencia === origem.agencia &&
    anterior.ofx.conta === origem.conta &&
    anterior.ofx.fitid !== linha.fitid;
  const comparadas = linhas.map((linha, indice) => {
    if ("erro" in linha) return { ...linha, situacao: "erro" as const };
    const base = chave(linha.dia, linha.descricao, linha.centavos);
    const repeticao = (repeticoes.get(base) ?? 0) + 1;
    repeticoes.set(base, repeticao);
    const identificada = porLinha.get(indice);
    const porDescricao = conhecidas.get(`${base}:${repeticao}`);
    const anterior =
      identificada ??
      (porDescricao !== undefined &&
      !reservadas.has(porDescricao) &&
      !outraCompra(linha, importadas[porDescricao])
        ? porDescricao
        : undefined);
    if (anterior !== undefined && !usadas.has(anterior)) {
      usadas.add(anterior);
      return {
        ...linha,
        repeticao,
        situacao: "conhecida" as const,
        possiveis: [] as V[],
        registro: importadas[anterior]?.registro,
      };
    }
    return { ...linha, repeticao, situacao: "nova" as const, possiveis: [] as V[] };
  });
  // O lançamento que uma linha deste arquivo reconheceu já tem a linha dele. Os outros, mesmo
  // importados antes, são candidatos: sem isso, o mesmo gasto com outro texto entraria de novo.
  const reconhecidos = new Set(
    comparadas.flatMap((linha) => ("registro" in linha && linha.registro ? [linha.registro] : [])),
  );
  // Por valor e dia: cada linha olha só os sete dias dela, e não todos os lançamentos.
  const candidatos = new Map<string, V[]>();
  for (const vinculo of referencias.vinculos) {
    if (reconhecidos.has(vinculo.id)) continue;
    const lugar = `${vinculo.centavos}:${Date.parse(vinculo.dia) / UM_DIA}`;
    const nele = candidatos.get(lugar);
    if (nele) nele.push(vinculo);
    else candidatos.set(lugar, [vinculo]);
  }
  const maximo = referencias.maximoDeVinculos ?? Number.POSITIVE_INFINITY;
  return comparadas.map((linha) => {
    if ("erro" in linha || linha.situacao !== "nova") return linha;
    const dia = Date.parse(linha.dia) / UM_DIA;
    // O próprio dia vem antes do corte: senão a opção dele ficava de fora.
    const possiveis = (candidatos.get(`${linha.centavos}:${dia}`) ?? []).slice(
      0,
      referencias.maximoNoDia ?? maximo,
    );
    let cabem = referencias.maximoNoDia === undefined ? maximo - possiveis.length : maximo;
    for (const desvio of OUTROS_DIAS) {
      for (const vinculo of candidatos.get(`${linha.centavos}:${dia + desvio}`) ?? []) {
        if (cabem <= 0) break;
        possiveis.push(vinculo);
        cabem -= 1;
      }
    }
    return possiveis.length
      ? { ...linha, situacao: "possivel_vinculo" as const, possiveis }
      : linha;
  });
}

/** Impede que uma planilha execute texto pessoal como fórmula, inclusive após espaços. */
export function protegerTextoNaPlanilha(texto: string): string {
  return /^[\s]*[=+\-@]/u.test(texto) ? `'${texto}` : texto;
}

/** Versões que a confirmação gravou e o estado atual, lidos no mesmo retrato da reversão. */
export type EfeitoDoExtrato =
  | { linha: number; tipo: "criada"; versaoCriada: number; versaoAtual: number | null }
  | { linha: number; tipo: "vinculada" }
  /** O vínculo que deu conta bancária a um lançamento que não tinha. */
  | { linha: number; tipo: "conta_atribuida"; versaoCriada: number; versaoAtual: number | null }
  | {
      linha: number;
      tipo: "baixada";
      versaoContaCriada: number;
      versaoContaAtual: number | null;
      versaoLancamentoCriada: number;
      versaoLancamentoAtual: number | null;
      pagamentoAtivo: boolean;
    };

/** Não toca em registros anteriores ao lote nem desfaz uma mudança posterior da pessoa. */
export function planejarReversaoDoExtrato(efeitos: readonly EfeitoDoExtrato[]) {
  return efeitos.map((efeito) => {
    if (efeito.tipo === "vinculada") return { linha: efeito.linha, acao: "desvincular" as const };
    if (efeito.tipo === "conta_atribuida" && efeito.versaoAtual === efeito.versaoCriada)
      return { linha: efeito.linha, acao: "retirar_conta" as const };
    if (efeito.tipo === "criada" && efeito.versaoAtual === efeito.versaoCriada)
      return { linha: efeito.linha, acao: "excluir_criado" as const };
    if (
      efeito.tipo === "baixada" &&
      efeito.pagamentoAtivo &&
      efeito.versaoContaAtual === efeito.versaoContaCriada &&
      efeito.versaoLancamentoAtual === efeito.versaoLancamentoCriada
    )
      return { linha: efeito.linha, acao: "desfazer_baixa" as const };
    return { linha: efeito.linha, acao: "preservar" as const, motivo: "alterado" as const };
  });
}
