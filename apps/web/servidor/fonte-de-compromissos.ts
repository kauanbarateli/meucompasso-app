/** Liga a Agenda e os calendários conectados aos Avisos, pelas portas. Regra não mora aqui. */
import { compromissosDosConvites } from "@app/agenda/dominio";
import {
  compromissosDaAgenda,
  eventoProprioExiste,
  temCompromissoAdiante,
} from "@app/agenda/servidor";
import type { FonteDeCompromissos } from "@app/avisos/servidor";
import { diaCivilDe, instante } from "@app/base/tempo";
import { calendariosGoogleLidos, eventosGoogleDoIntervalo } from "@app/conexoes/servidor";

export const compromissos: FonteDeCompromissos = {
  tipo: "compromisso",
  rotulo: "Compromissos",
  capacidade: "agenda.detalhes",
  capacidadeDaHora: "agenda.ler",
  acompanha: ["evento", "reserva", "conexao", "calendarioDoGoogle"],
  async entre(contexto, desde, ate) {
    const proprios = await compromissosDaAgenda(contexto, desde, ate);
    const convites = compromissosDosConvites(await eventosGoogleDoIntervalo(contexto, desde, ate), {
      desde,
      ate,
      fusoDaConta: contexto.fuso,
    });
    return [
      ...proprios.map(({ evento, original, inicio, titulo }) => ({
        chave: JSON.stringify(["agenda", evento, original]),
        inicio,
        titulo,
        proprio: evento,
      })),
      ...convites.map((convite) => ({ ...convite, proprio: null })),
    ];
  },
  async temAdiante(contexto) {
    const hoje = diaCivilDe(contexto.agora, contexto.fuso);
    if (await temCompromissoAdiante(contexto, hoje)) return true;
    return (await calendariosGoogleLidos(contexto)).conectados > 0;
  },
  async atualizadoEm(contexto) {
    const { atualizadoEm } = await calendariosGoogleLidos(contexto);
    return atualizadoEm ? instante(atualizadoEm) : null;
  },
  eventoProprio: eventoProprioExiste,
};
