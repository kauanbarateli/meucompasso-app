import type { DiaCivil } from "@app/base/tempo";

interface Intervalo {
  startMs: number;
  endMs: number;
}

interface Fala extends Intervalo {
  id: string;
  speakerId: string;
}

interface LinhaDoTempo {
  durationMs: number;
  speakers: readonly { id: string }[];
  utterances: readonly Fala[];
  gaps: readonly Intervalo[];
}

export function conferirLinhaDoTempo({ durationMs, speakers, utterances, gaps }: LinhaDoTempo) {
  const falantes = new Set(speakers.map(({ id }) => id));
  if (falantes.size !== speakers.length) return "falante_duplicado";
  const falas = new Set<string>();
  let inicioAnterior = 0;
  for (const fala of utterances) {
    if (falas.has(fala.id)) return "fala_duplicada";
    if (!falantes.has(fala.speakerId)) return "falante_inexistente";
    if (fala.startMs > fala.endMs) return "tempo_invertido";
    if (fala.endMs > durationMs) return "fora_da_duracao";
    if (fala.startMs < inicioAnterior) return "ordem_invalida";
    falas.add(fala.id);
    inicioAnterior = fala.startMs;
  }

  inicioAnterior = 0;
  for (const { startMs, endMs } of gaps) {
    if (startMs > endMs || endMs > durationMs || startMs < inicioAnterior) {
      return "lacuna_invalida";
    }
    inicioAnterior = startMs;
  }
  return null;
}

/** A regra pertence ao calendário exato, independentemente do nome exibido na Agenda. */
export interface RegraDeTranscricaoPorCalendario {
  titular: string;
  id: string;
  versao: number;
  calendario: string;
  ativa: boolean;
}

/** Referência opaca já localizada pelo serviço; nunca se confia em identificadores do pedido. */
export interface OcorrenciaDeTranscricaoReferenciada {
  titular: string;
  instalacao: string;
  regra: string;
  versaoDaRegra: number;
  calendario: string;
  ocorrencia: string;
  versaoDaOcorrencia: string;
  fimMs: number;
  expiraMs: number;
}

/** A mesma decisão é exigida na autorização e novamente na gravação. */
export function permiteTranscricaoPorCalendario(
  pedido: {
    titular: string;
    instalacao: string;
    regra: string;
    versaoDaRegra: number;
    ocorrencia: string;
    versaoDaOcorrencia: string;
    agoraMs: number;
  },
  regra: RegraDeTranscricaoPorCalendario | null,
  referencia: OcorrenciaDeTranscricaoReferenciada | null,
): boolean {
  const prazoMaximo = 30 * 24 * 60 * 60 * 1000;
  return Boolean(
    regra &&
      referencia &&
      regra.ativa &&
      regra.titular === pedido.titular &&
      referencia.titular === pedido.titular &&
      referencia.instalacao === pedido.instalacao &&
      regra.id === pedido.regra &&
      referencia.regra === regra.id &&
      regra.versao === pedido.versaoDaRegra &&
      referencia.versaoDaRegra === regra.versao &&
      referencia.calendario === regra.calendario &&
      referencia.ocorrencia === pedido.ocorrencia &&
      referencia.versaoDaOcorrencia === pedido.versaoDaOcorrencia &&
      Number.isFinite(pedido.agoraMs) &&
      Number.isFinite(referencia.fimMs) &&
      Number.isFinite(referencia.expiraMs) &&
      referencia.expiraMs <= referencia.fimMs + prazoMaximo &&
      pedido.agoraMs < referencia.expiraMs,
  );
}

export interface PontoDoResumo {
  texto: string;
  falas: string[];
}

/** Resultado do fornecedor é dado: só o formato fechado e falas da revisão entram no resumo. */
export function lerResumo(
  valor: string,
  falasDaRevisao: readonly string[],
): PontoDoResumo[] | null {
  try {
    const resposta: unknown = JSON.parse(valor);
    if (!resposta || typeof resposta !== "object" || Array.isArray(resposta)) return null;
    const objeto = resposta as Record<string, unknown>;
    if (
      Object.keys(objeto).length !== 1 ||
      !Array.isArray(objeto.pontos) ||
      objeto.pontos.length > 200
    )
      return null;
    const conhecidas = new Set(falasDaRevisao);
    const pontos: PontoDoResumo[] = [];
    for (const ponto of objeto.pontos) {
      if (!ponto || typeof ponto !== "object" || Array.isArray(ponto)) return null;
      const dados = ponto as Record<string, unknown>;
      if (
        Object.keys(dados).length !== 2 ||
        typeof dados.texto !== "string" ||
        !dados.texto.trim() ||
        dados.texto.length > 2_000 ||
        !dados.texto.isWellFormed() ||
        dados.texto.includes("\0") ||
        !Array.isArray(dados.falas) ||
        dados.falas.length < 1 ||
        dados.falas.length > 20 ||
        !dados.falas.every((id: unknown) => typeof id === "string")
      )
        return null;
      const referencias = dados.falas as string[];
      if (referencias.every((id) => conhecidas.has(id)))
        pontos.push({ texto: dados.texto, falas: [...new Set(referencias)] });
    }
    return pontos;
  } catch {
    return null;
  }
}

export interface FalaParaResumo {
  id: string;
  texto: string;
}

/** Fatia por bytes do JSON, preservando caracteres e a identificação da fala. */
export function dividirFalas(falas: readonly FalaParaResumo[], limite: number): FalaParaResumo[][] {
  if (!Number.isSafeInteger(limite) || limite < 128)
    throw new RangeError("Limite de parte inválido.");
  const encoder = new TextEncoder();
  const partes: FalaParaResumo[][] = [];
  let parte: FalaParaResumo[] = [];
  let tamanho = 2;
  const terminar = () => {
    if (parte.length) partes.push(parte);
    parte = [];
    tamanho = 2;
  };
  for (const fala of falas) {
    if (!fala.texto.isWellFormed()) throw new RangeError("Texto de fala inválido.");
    const base = encoder.encode(JSON.stringify({ id: fala.id, texto: "" })).length;
    let trecho = "";
    let bytes = 0;
    const guardar = () => {
      if (!trecho) return;
      parte.push({ id: fala.id, texto: trecho });
      tamanho += base + bytes + (parte.length > 1 ? 1 : 0);
      trecho = "";
      bytes = 0;
    };
    for (const caractere of fala.texto) {
      const proximo = encoder.encode(JSON.stringify(caractere)).length - 2;
      if (tamanho + (parte.length ? 1 : 0) + base + bytes + proximo > limite) {
        guardar();
        terminar();
      }
      if (tamanho + base + proximo > limite) throw new RangeError("Fala não cabe na parte.");
      trecho += caractere;
      bytes += proximo;
    }
    guardar();
  }
  terminar();
  return partes;
}

export interface PrazoDito {
  prazo: DiaCivil | null;
  hora: string | null;
}

const SEMANA = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
/** Sem acentos e em minúsculas, para reconhecer "amanhã" e "amanha" do mesmo jeito. */
const semAcentos = (texto: string) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function somarDias(dia: DiaCivil, dias: number): DiaCivil {
  const data = new Date(`${dia}T00:00:00Z`);
  data.setUTCDate(data.getUTCDate() + dias);
  return data.toISOString().slice(0, 10) as DiaCivil;
}

/** A data pedida por número, na própria reunião ou na próxima vez que ela existir. */
function dataDoNumero(reuniao: DiaCivil, dia: number, mes?: number, ano?: number) {
  const [anoDaReuniao, mesDaReuniao] = reuniao.split("-").map(Number) as [number, number];
  for (let passo = 0; passo < 24; passo++) {
    const alvo = new Date(
      Date.UTC(
        ano ?? anoDaReuniao + (mes === undefined ? 0 : passo),
        mes === undefined ? mesDaReuniao - 1 + passo : mes - 1,
        dia,
      ),
    );
    const existe =
      alvo.getUTCDate() === dia && (mes === undefined || alvo.getUTCMonth() === mes - 1);
    const texto = alvo.toISOString().slice(0, 10) as DiaCivil;
    if (existe && (ano !== undefined || texto >= reuniao)) return texto;
    if (ano !== undefined) return null;
  }
  return null;
}

/**
 * O prazo dito em voz alta, contado a partir do dia da reunião e nunca do dia em que a pessoa
 * aceita. O que não for reconhecido com clareza fica sem prazo, para a pessoa preencher.
 */
export function prazoDito(frase: string, reuniao: DiaCivil): PrazoDito {
  const texto = semAcentos(frase);
  const achados: { posicao: number; prazo: DiaCivil | null }[] = [];
  const achar = (formato: RegExp, prazo: (partes: RegExpExecArray) => DiaCivil | null) => {
    const partes = formato.exec(texto);
    if (partes) achados.push({ posicao: partes.index, prazo: prazo(partes) });
  };
  achar(/\bdepois de amanha\b/, () => somarDias(reuniao, 2));
  // "depois de amanhã" já contém "amanhã": o primeiro que começa antes vence.
  achar(/(?<!depois de )\bamanha\b/, () => somarDias(reuniao, 1));
  achar(/\bhoje\b/, () => reuniao);
  achar(/\b(?:daqui a|em) ([1-9][0-9]{0,2}) dias?\b/, (partes) =>
    somarDias(reuniao, Number(partes[1])),
  );
  const nomeDoDia =
    /\b(?:(?:ate|na|no|para|pra|nesta|neste|esta|este|proxima|proximo)\s+(?:(?:a|o)\s+)?(segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:-feira)?|(segunda|terca|quarta|quinta|sexta)(?:-feira|\s+que vem)?(?!\s+(?:parte|opcao))|(sabado|domingo))\b(?!\s+(?:parte|opcao))/;
  achar(nomeDoDia, (partes) => {
    const alvo = SEMANA.indexOf(partes[1] ?? partes[2] ?? partes[3] ?? "");
    const hoje = new Date(`${reuniao}T00:00:00Z`).getUTCDay();
    return somarDias(reuniao, (alvo - hoje + 7) % 7 || 7);
  });
  achar(/\b([0-3]?[0-9])\/([01]?[0-9])(?:\/([0-9]{4}))?\b/, (partes) =>
    dataDoNumero(
      reuniao,
      Number(partes[1]),
      Number(partes[2]),
      partes[3] ? Number(partes[3]) : undefined,
    ),
  );
  achar(/\bdia ([0-3]?[0-9])\b(?!\/)/, (partes) => dataDoNumero(reuniao, Number(partes[1])));
  const prazo = achados.sort((a, b) => a.posicao - b.posicao)[0]?.prazo ?? null;
  const horario =
    /\b([01]?[0-9]|2[0-3])(?::|h)([0-5][0-9])\b/.exec(texto) ??
    /\b([01]?[0-9]|2[0-3])\s?(?:h\b|horas\b)/.exec(texto) ??
    /\bas ([01]?[0-9]|2[0-3])\b(?!\/)/.exec(texto);
  const numero = horario ? Number(horario[1]) : null;
  const complemento = horario ? texto.slice(horario.index + horario[0].length) : "";
  const periodo = /^\s*(?:da|de)\s+(tarde|noite|manha)\b/.exec(complemento)?.[1];
  const ambigua =
    numero !== null &&
    numero >= 1 &&
    numero <= 12 &&
    !periodo &&
    /^as /.test(horario?.[0] ?? "") &&
    !horario?.[0].includes(":");
  const horaCerta =
    numero !== null && periodo && numero >= 1 && numero <= 12
      ? periodo === "manha"
        ? numero % 12
        : (numero % 12) + 12
      : numero;
  const hora =
    prazo && horario && horaCerta !== null && !ambigua
      ? `${String(horaCerta).padStart(2, "0")}:${horario[2] ?? "00"}`
      : null;
  return { prazo, hora };
}

export interface SugestaoLida {
  titulo: string;
  fala: string;
  quando: string | null;
}

/**
 * O que o modelo devolve é dado. Só o formato fechado entra, cada sugestão presa a uma fala da
 * revisão; um "quando" que não está escrito nessa fala é ignorado. Uma fala que manda fazer algo
 * não faz nada: aqui só se monta a lista que a pessoa vai ler.
 */
export function lerSugestoes(
  valor: string,
  falas: ReadonlyMap<string, string>,
): SugestaoLida[] | null {
  try {
    const resposta: unknown = JSON.parse(valor);
    if (!resposta || typeof resposta !== "object" || Array.isArray(resposta)) return null;
    const objeto = resposta as Record<string, unknown>;
    if (Object.keys(objeto).length !== 1 || !Array.isArray(objeto.tarefas)) return null;
    if (objeto.tarefas.length > 100) return null;
    const lidas: SugestaoLida[] = [];
    for (const item of objeto.tarefas) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const dados = item as Record<string, unknown>;
      const { titulo, fala, quando } = dados;
      if (
        Object.keys(dados).length !== 3 ||
        typeof titulo !== "string" ||
        !titulo.trim() ||
        titulo.trim().length > 200 ||
        !titulo.isWellFormed() ||
        titulo.includes("\0") ||
        typeof fala !== "string" ||
        !(quando === null || typeof quando === "string")
      )
        return null;
      const dita = falas.get(fala);
      if (dita === undefined) continue;
      lidas.push({
        titulo: titulo.trim(),
        fala,
        quando: quando && semAcentos(dita).includes(semAcentos(quando)) ? quando : null,
      });
    }
    return lidas;
  } catch {
    return null;
  }
}

export interface ItemSugerido {
  fala: string;
  marca: string;
  marcaTitulo?: string | null | undefined;
  ordem: number;
}

export interface DecisaoDaSugestao extends ItemSugerido {
  tarefa: string;
  situacao: "aceita" | "recusada" | "desfeita";
  revisao: number;
}

/** A recusa vale para a revisão em que foi feita; o que virou tarefa vale para sempre. */
export function situacaoDaDecisao(
  decisao: Pick<DecisaoDaSugestao, "situacao" | "revisao">,
  revisao: number,
): "aberta" | "aceita" | "recusada" | "desfeita" {
  return decisao.situacao === "recusada" && decisao.revisao !== revisao
    ? "aberta"
    : decisao.situacao;
}

/**
 * Liga cada sugestão nova à decisão que a pessoa já tomou: primeiro pelo mesmo texto da fala,
 * depois pela mesma fala com o texto mudado, para não propor de novo o que já virou tarefa.
 */
export function casarSugestoes(
  itens: readonly ItemSugerido[],
  decisoes: readonly DecisaoDaSugestao[],
): (string | null)[] {
  const usadas = new Set<string>();
  const casadas: (string | null)[] = itens.map(() => null);
  const casar = (mesma: (item: ItemSugerido, decisao: DecisaoDaSugestao) => boolean) => {
    itens.forEach((item, posicao) => {
      if (casadas[posicao]) return;
      const achada = decisoes.find(
        (decisao) => !usadas.has(decisao.tarefa) && mesma(item, decisao),
      );
      if (!achada) return;
      usadas.add(achada.tarefa);
      casadas[posicao] = achada.tarefa;
    });
  };
  casar(
    (item, decisao) =>
      decisao.fala === item.fala &&
      decisao.marca === item.marca &&
      !!item.marcaTitulo &&
      decisao.marcaTitulo === item.marcaTitulo,
  );
  casar(
    (item, decisao) =>
      decisao.fala === item.fala && !!item.marcaTitulo && decisao.marcaTitulo === item.marcaTitulo,
  );
  casar(
    (item, decisao) =>
      decisao.fala === item.fala &&
      decisao.ordem === item.ordem &&
      (!decisao.marcaTitulo || !item.marcaTitulo) &&
      decisao.marca === item.marca,
  );
  casar(
    (item, decisao) =>
      decisao.marca === item.marca &&
      decisao.ordem === item.ordem &&
      (!decisao.marcaTitulo || !item.marcaTitulo),
  );
  casar(
    (item, decisao) =>
      decisao.fala === item.fala && decisao.ordem === item.ordem && decisao.situacao !== "recusada",
  );
  return casadas;
}

/** Palavras que aparecem em quase toda frase: não ligam um título a uma fala. */
const PALAVRAS_VAZIAS = new Set(
  (
    "para com que uma dos das pelo pela sobre ate depois antes hoje amanha ontem semana dia mes " +
    "segunda terca quarta quinta sexta sabado domingo feira isso esse essa este esta ele ela nao " +
    "sim mais muito meu minha seu sua nos vou vai fazer faco ter ser por aos nas num numa tudo " +
    "todo toda"
  ).split(" "),
);

const palavrasDe = (texto: string) =>
  semAcentos(texto)
    .split(/[^a-z0-9]+/)
    .filter((palavra) => palavra.length >= 3 && !PALAVRAS_VAZIAS.has(palavra));

/**
 * Se o título tem a ver com a fala: ao menos uma palavra com o mesmo começo, como "enviar" e
 * "envio". Título que o modelo tirou de outro lugar não passa. Paráfrase sem palavra em comum
 * também não: a sugestão continua na tela para a pessoa escolher.
 */
export function tituloRelacionado(titulo: string, fala: string): boolean {
  const ditas = palavrasDe(fala);
  return palavrasDe(titulo).some((palavra) =>
    ditas.some((dita) => {
      const comeco = Math.min(4, palavra.length, dita.length);
      return palavra.slice(0, comeco) === dita.slice(0, comeco);
    }),
  );
}

/**
 * O mesmo evento pode estar em duas contas, cada uma com a sua transcrição: vale a que começou por
 * último, e a sem hora fica atrás das outras.
 */
export function transcricaoMaisRecente(
  respostas: readonly { document_id: string | null; started_at?: string | null | undefined }[],
): string | null {
  const quando = (inicio: string | null | undefined) => (inicio ? Date.parse(inicio) : 0);
  const comDocumento = respostas.filter((resposta) => resposta.document_id);
  comDocumento.sort((a, b) => quando(b.started_at) - quando(a.started_at));
  return comDocumento[0]?.document_id ?? null;
}
