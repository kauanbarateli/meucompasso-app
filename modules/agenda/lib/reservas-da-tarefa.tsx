import { diaCivilDe, paredeDe } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { avisoSemServico, Botao, Esqueleto } from "@app/ui";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { respostaReservasDaTarefa } from "../contrato.ts";
import { useAgendaLocal } from "./local.tsx";
import { diaPorExtenso, faltaRespostaDaAgenda } from "./semana.ts";

type ReservasLidas = z.infer<typeof respostaReservasDaTarefa>;

export function useReservasDaTarefa(tarefa?: string) {
  const local = !!useAgendaLocal();
  const { dados: porta } = useCliente();
  const [tentativa, setTentativa] = useState(0);
  const [resultado, setResultado] = useState<{
    tarefa: string;
    porta: PortaDeDados;
    dados?: ReservasLidas;
    falha?: string;
  }>();

  // biome-ignore lint/correctness/useExhaustiveDependencies: a tentativa pede uma nova leitura.
  useEffect(() => {
    if (!tarefa) return;
    let vigente = true;
    void porta
      .consultar("reservasDaTarefa", { id: tarefa })
      .then((valor) => {
        const dados = respostaReservasDaTarefa.parse(valor);
        if (vigente) setResultado({ tarefa, porta, dados });
      })
      .catch((erro: unknown) => {
        if (vigente) {
          setResultado({
            tarefa,
            porta,
            falha:
              !local && faltaRespostaDaAgenda(erro)
                ? avisoSemServico(
                    "A Agenda precisa de internet para conferir os horários já reservados.",
                  )
                : "Não foi possível conferir os horários já reservados.",
          });
        }
      });
    return () => {
      vigente = false;
    };
  }, [local, porta, tarefa, tentativa]);

  const atual = resultado?.tarefa === tarefa && resultado?.porta === porta ? resultado : undefined;
  return {
    dados: atual?.dados,
    falha: atual?.falha,
    tentarDeNovo: () => {
      setResultado(undefined);
      setTentativa((n) => n + 1);
    },
  };
}

export function HorariosJaReservados({
  leitura,
  aoContinuar,
}: {
  leitura: ReturnType<typeof useReservasDaTarefa>;
  aoContinuar: () => void;
}) {
  if (leitura.falha) {
    return (
      <div>
        <p role="alert">{leitura.falha}</p>
        <Botao variante="texto" onClick={leitura.tentarDeNovo}>
          Tentar novamente
        </Botao>
      </div>
    );
  }
  if (!leitura.dados) return <Esqueleto rotulo="Conferindo reservas da tarefa…" />;
  const { occurrences, limited, time_zone } = leitura.dados;
  if (!occurrences.length) return null;
  return (
    <section className="agenda-reservas-existentes">
      <h3>Horários já reservados</h3>
      <ul>
        {occurrences.map(({ event_id, starts_at, ends_at }) => (
          <li key={event_id}>
            <time dateTime={starts_at}>
              {diaPorExtenso(diaCivilDe(starts_at, time_zone))} ·{" "}
              {paredeDe(starts_at, time_zone).slice(11)}–{paredeDe(ends_at, time_zone).slice(11)}
            </time>
          </li>
        ))}
      </ul>
      {limited && <p>Há outros horários para esta tarefa na Agenda.</p>}
      <Botao variante="horizonte" onClick={aoContinuar}>
        Reservar outro horário
      </Botao>
    </section>
  );
}
