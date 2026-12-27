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
