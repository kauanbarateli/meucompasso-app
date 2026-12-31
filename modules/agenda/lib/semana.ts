import { type DiaCivil, diaCivil, type Fuso, paredeDe } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import {
  acrescentarEndereco,
  type PortaDeNavegacao,
  substituirEndereco,
  useCliente,
} from "@app/cliente/interface";
import { useCallback, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { respostaSemanaDaAgenda } from "../contrato.ts";
import { type Categoria, inicioDaSemana, type Ocorrencia } from "../dominio.ts";

type SemanaLida = z.infer<typeof respostaSemanaDaAgenda>;
export type HorarioDaSemana = Ocorrencia & {
  has_description: boolean;
  busy?: true;
  external?:
    | {
        original: string | null;
        category_key: string;
        category_override: Categoria | null;
        response: "aceito" | "talvez" | "sem_resposta" | "recusado";
        sources: {
          connection_id: string;
          connection_label: string;
          event_id: string;
          calendar_id?: string | undefined;
          occurrence_key?: string | null | undefined;
          source_etag?: string | null | undefined;
          organizer_self?: boolean | undefined;
          guests_can_modify?: boolean | undefined;
          calendar_is_owner?: boolean | undefined;
          write_granted?: boolean | undefined;
          recurring?: boolean | undefined;
          title: string | null;
          location: string | null;
          meeting_url: string | null;
          self_response: string | null;
          attendees_incomplete: boolean;
          attendees: { name: string | null; email: string | null; response: string | null }[];
        }[];
      }
    | undefined;
};
export type Semana = Omit<SemanaLida, "occurrences"> & { occurrences: HorarioDaSemana[] };

/** O horário como a tela o usa, venha ele da semana ou do mês. */
export function normalizarHorarios(
  horarios: SemanaLida["occurrences"],
  fuso: SemanaLida["time_zone"],
): HorarioDaSemana[] {
  return horarios.map((horario, indice) => {
    if (!("busy" in horario)) {
      const { task_id, location, ...ocorrencia } = horario;
      return {
        ...ocorrencia,
        ...(task_id && { task_id }),
        ...(location !== undefined && { location }),
      };
    }
    const parede = paredeDe(horario.starts_at, fuso);
    const date = diaCivil(parede.slice(0, 10));
    return {
      ...horario,
      event_id: `ocupado-${indice}`,
      original_date: date,
      title: "Ocupado",
      category: "work",
      has_description: false,
      schedule: {
        date,
        time_zone: fuso,
        time: parede.slice(11),
        duration_minutes: (Date.parse(horario.ends_at) - Date.parse(horario.starts_at)) / 60_000,
      },
    };
  });
}

const normalizar = (semana: SemanaLida): Semana => ({
  ...semana,
  occurrences: normalizarHorarios(semana.occurrences, semana.time_zone),
});
export interface PosicaoNaSemana {
  dia: DiaCivil;
  minuto: number;
}

export const nomesDasCategorias = {
  meetings: "Reuniões",
  work: "Trabalho",
  study: "Estudos",
  personal: "Pessoal",
} as const;

export const categoriaDoHorario = (ocorrencia: HorarioDaSemana) =>
  ocorrencia.busy
    ? "Horário ocupado"
    : ocorrencia.task_id
      ? "Reserva de tempo"
      : nomesDasCategorias[ocorrencia.category];

export function faltaRespostaDaAgenda(erro: unknown) {
  return (
    erro instanceof FalhaDeDados &&
    (erro.codigo === "sem_resposta" || erro.codigo === "sem_internet")
  );
}

const diaEmUtc = (dia: DiaCivil) => new Date(`${dia}T00:00:00Z`);
const dataLonga = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const diaDaSemana = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" });
const mesPorExtenso = new Intl.DateTimeFormat("pt-BR", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const capitalizar = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
export const diaPorExtenso = (dia: DiaCivil) => capitalizar(dataLonga.format(diaEmUtc(dia)));
export const diaCurto = (dia: DiaCivil) =>
  `${capitalizar(diaDaSemana.format(diaEmUtc(dia)).split("-feira")[0] ?? "")}, ${Number(dia.slice(8))}`;
export const mesDaSemana = (dia: DiaCivil) => capitalizar(mesPorExtenso.format(diaEmUtc(dia)));

export function escreverHora(minuto: number) {
  return `${String(Math.floor(minuto / 60)).padStart(2, "0")}:${String(minuto % 60).padStart(2, "0")}`;
}

export function minutoDaParede(parede: string) {
  return Number(parede.slice(11, 13)) * 60 + Number(parede.slice(14, 16));
}

export function faixaEscrita(ocorrencia: HorarioDaSemana, fuso: Fuso) {
  if (ocorrencia.schedule.time === null) return "Dia inteiro";
  return `${paredeDe(ocorrencia.starts_at, fuso).slice(11)}–${paredeDe(ocorrencia.ends_at, fuso).slice(11)}`;
}

function semanaNoEndereco(): DiaCivil | null {
  const chave = new URL(location.href).searchParams.get("semana");
  try {
    return chave ? inicioDaSemana(diaCivil(chave)) : null;
  } catch {
    return null;
  }
}

/** Escrita pela casca, a semana chega ao roteador do site, que senão volta ao endereço anterior. */
function escreverEndereco(navegacao: PortaDeNavegacao, semana: DiaCivil, substituir: boolean) {
  const url = new URL(location.href);
  if (url.searchParams.get("semana") === semana) return;
  url.searchParams.set("semana", semana);
  if (substituir) substituirEndereco(navegacao, url);
  else acrescentarEndereco(navegacao, url);
}

/** A resposta de outra semana nunca cobre a seleção. Uma falha da semana atual conserva o dado. */
export function useSemanaDaAgenda() {
  const { dados: porta, navegacao } = useCliente();
  // O objeto da navegação é novo a cada desenho: a leitura não recomeça por causa dele.
  const navegacaoAtual = useRef(navegacao);
  navegacaoAtual.current = navegacao;
  const [solicitada, setSolicitada] = useState<DiaCivil | null>(null);
  const [pedido, setPedido] = useState(0);
  const [estado, setEstado] = useState<{
    semana: DiaCivil | null;
    dados?: Semana;
    erro?: unknown;
  }>({ semana: null });
  const [pronto, setPronto] = useState(false);

  useEffect(() => {
    const lerEndereco = () => setSolicitada(semanaNoEndereco());
    lerEndereco();
    setPronto(true);
    window.addEventListener("popstate", lerEndereco);
    return () => window.removeEventListener("popstate", lerEndereco);
  }, []);

  const reler = useCallback(() => setPedido((valor) => valor + 1), []);
  useEffect(() => {
    const retirar = navegacao.observarRetomada?.(reler);
    window.addEventListener("focus", reler);
    return () => {
      retirar?.();
      window.removeEventListener("focus", reler);
    };
  }, [navegacao.observarRetomada, reler]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: pedido dispara nova leitura após salvar, retomar ou tentar de novo.
  useEffect(() => {
    if (!pronto) return;
    let vigente = true;
    void porta
      .consultar("semanaDaAgenda", solicitada ? { date: solicitada } : undefined)
      .then((resposta) => {
        const lida = respostaSemanaDaAgenda.safeParse(resposta);
        if (!lida.success)
          throw new FalhaDeDados("formato_invalido", "Não foi possível ler a semana.");
        if (!vigente) return;
        escreverEndereco(navegacaoAtual.current, lida.data.starts_on, true);
        setEstado({ semana: solicitada, dados: normalizar(lida.data) });
      })
      .catch((erro: unknown) => {
        if (vigente)
          setEstado((atual) =>
            atual.semana === solicitada || atual.dados?.starts_on === solicitada
              ? { ...atual, erro }
              : { semana: solicitada, erro },
          );
      });
    return () => {
      vigente = false;
    };
  }, [porta, pronto, solicitada, pedido]);

  const vigente = estado.semana === solicitada || estado.dados?.starts_on === solicitada;
  return {
    dados: vigente ? estado.dados : undefined,
    erro: vigente ? estado.erro : undefined,
    reler,
    irPara(dia: DiaCivil) {
      const semana = inicioDaSemana(dia);
      escreverEndereco(navegacao, semana, false);
      setSolicitada(semana);
    },
  };
}
