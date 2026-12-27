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
