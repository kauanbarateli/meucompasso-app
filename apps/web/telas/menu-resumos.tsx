"use client";

import { respostaAgendaDoPainel } from "@app/agenda/contrato";
import { respostaBiblioteca } from "@app/biblioteca/contrato";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { respostaRotina } from "@app/habitos/contrato";
import { montarRotina } from "@app/habitos/dominio";
import { respostaDosProjetos } from "@app/projetos/contrato";

// As mesmas consultas do Painel. Nenhuma leitura para grupos fechados, Finanças ou Cofre.
function Agenda() {
  const { relogio } = useCliente();
  const { dados, erro } = useConsulta("agendaDoPainel", {
    validar: respostaAgendaDoPainel.parse,
    relerAoMontar: false,
  });
  if (!dados || erro) return null;
  const proximo = dados.occurrences.find((item) => item.starts_at >= relogio.agora());
  if (!proximo) return null;
  const hora = new Intl.DateTimeFormat("pt-BR", {
    timeZone: dados.time_zone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(proximo.starts_at));
  return <small>{hora}</small>;
}
function Biblioteca() {
  const { dados, erro } = useConsulta("resumoDaBiblioteca", {
    validar: respostaBiblioteca.parse,
    relerAoMontar: false,
  });
  if (erro || !dados?.semana.minutos) return null;
  return <small title="Leitura nesta semana">{dados.semana.minutos} min</small>;
}
function Projetos() {
  const { dados, erro } = useConsulta("projetos", {
    validar: respostaDosProjetos.parse,
    relerAoMontar: false,
  });
  if (erro || !dados) return null;
  let total = 0,
    feitas = 0;
  for (const p of dados.projetos) {
    if (p.arquivado || p.progresso.base === "aulas") continue;
    total += p.progresso.contam;
    feitas += p.progresso.concluidas;
  }
  return total ? (
    <small title="Tarefas concluídas nos projetos">
      {feitas}/{total}
    </small>
  ) : null;
}
function Habitos() {
  const { dados, erro } = useConsulta("rotinaDeHabitos", {
    validar: respostaRotina.parse,
    relerAoMontar: false,
  });
  if (erro || !dados) return null;
  const { marcadosHoje, habitosHoje } = montarRotina(dados);
  return habitosHoje ? (
    <small title="Hábitos de hoje">
      {marcadosHoje}/{habitosHoje}
    </small>
  ) : null;
}

export const resumos = {
  agenda: Agenda,
  habitos: Habitos,
  projetos: Projetos,
  biblioteca: Biblioteca,
};
