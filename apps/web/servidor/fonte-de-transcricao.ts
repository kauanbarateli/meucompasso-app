/** Monta as portas de Agenda, Conexões e Reuniões sem misturar suas regras. */
import { ocorrenciasParaTranscricao } from "@app/agenda/dominio";
import { ocorrenciaAutorizadaParaTranscricao } from "@app/agenda/servidor";
import { instante } from "@app/base/tempo";
import {
  calendariosParaTranscricao,
  eventosGoogleDoCalendarioParaTranscricao,
  travarCalendarioParaTranscricao,
} from "@app/conexoes/servidor";
import {
  calendarioComTranscricaoAutorizada,
  type FonteDeOcorrenciasDeTranscricao,
} from "@app/reunioes/servidor";

export const fonteDeOcorrenciasDeTranscricao: FonteDeOcorrenciasDeTranscricao = {
  async calendarios(contexto) {
    const calendarios = await calendariosParaTranscricao(contexto);
    return calendarios.flatMap(({ id, name }) =>
      typeof id === "string" && typeof name === "string" ? [{ id, nome: name }] : [],
    );
  },
  async ocorrencias(contexto, intervalo) {
    const lotes = await Promise.all(
      intervalo.calendarios.map((id) =>
        eventosGoogleDoCalendarioParaTranscricao(contexto, id, intervalo.desde, intervalo.ate),
      ),
    );
    return ocorrenciasParaTranscricao(lotes.flat(), {
      desde: instante(intervalo.desde),
      ate: instante(intervalo.ate),
      fusoDaConta: contexto.fuso,
    }).map((item) => ({
      calendario: item.calendario,
      ocorrencia: item.chave,
      versao: item.versao,
      titulo: item.titulo ?? "Reunião sem título",
      inicio: item.inicio,
      fim: item.fim,
    }));
  },
  async ocorrencia(contexto, identificador) {
    return ocorrenciaAutorizadaParaTranscricao(contexto, identificador, {
      calendarioAutorizado: calendarioComTranscricaoAutorizada,
      async versaoDaOcorrencia(ctx, alvo) {
        if (!(await travarCalendarioParaTranscricao(ctx, alvo.calendario))) return null;
        const eventos = await eventosGoogleDoCalendarioParaTranscricao(
          ctx,
          alvo.calendario,
          identificador.desde,
          identificador.ate,
        );
        const ocorrencias = ocorrenciasParaTranscricao(eventos, {
          desde: instante(identificador.desde),
          ate: instante(identificador.ate),
          fusoDaConta: ctx.fuso,
        });
        return (
          ocorrencias.find(
            (item) => item.calendario === alvo.calendario && item.chave === alvo.ocorrencia,
          )?.versao ?? null
        );
      },
    });
  },
};
