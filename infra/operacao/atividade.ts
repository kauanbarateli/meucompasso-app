/** Estima atividade a partir de eventos que já aconteceram; não abre conexão nem agenda leitura. */
export interface AtividadeObservada {
  instante: number;
  tipo: "visita" | "consulta";
  referencia: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function criarMedidorDeAtividade(inatividadeMs: number) {
  if (!Number.isSafeInteger(inatividadeMs) || inatividadeMs <= 0)
    throw new Error("Intervalo de inatividade inválido.");
  let ultimo: number | undefined;
  let inicio: number | undefined;
  let acordadoMs = 0;
  let compartilhados = 0;
  const pessoas = new Map<string, { visitas: number; consultas: number; despertares: number }>();

  return {
    observar(evento: AtividadeObservada) {
      if (
        !Number.isSafeInteger(evento.instante) ||
        (ultimo !== undefined && evento.instante < ultimo) ||
        !["visita", "consulta"].includes(evento.tipo) ||
        (evento.referencia !== null && !UUID.test(evento.referencia))
      )
        throw new Error("Atividade inválida.");
      const despertou = ultimo === undefined || evento.instante - ultimo >= inatividadeMs;
      if (ultimo !== undefined) acordadoMs += Math.min(evento.instante - ultimo, inatividadeMs);
      inicio ??= evento.instante;
      ultimo = evento.instante;
      if (evento.referencia === null) {
        if (despertou) compartilhados++;
        return;
      }
      const contagem = pessoas.get(evento.referencia) ?? {
        visitas: 0,
        consultas: 0,
        despertares: 0,
      };
      if (evento.tipo === "visita") contagem.visitas++;
      else contagem.consultas++;
      if (despertou) contagem.despertares++;
      pessoas.set(evento.referencia, contagem);
    },
    resumo(agora: number) {
      if (!Number.isSafeInteger(agora) || (ultimo !== undefined && agora < ultimo))
        throw new Error("Fim da observação inválido.");
      return {
        natureza: "estimado" as const,
        inicio,
        fim: agora,
        acordado_ms:
          acordadoMs + (ultimo === undefined ? 0 : Math.min(agora - ultimo, inatividadeMs)),
        despertares_compartilhados: compartilhados,
        por_pessoa: [...pessoas].map(([referencia, contagens]) => ({ referencia, ...contagens })),
      };
    },
  };
}
