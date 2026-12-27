import { identificador } from "@app/base/identificadores";
import { diaCivil, fuso, instante } from "@app/base/tempo";
import { selecionarPrioridadesDoDia } from "@app/painel/dominio";
import { describe, expect, it } from "vitest";
import { type Ocorrencia, selecionarAgendaDoSeuDia } from "../dominio.ts";

const zona = fuso("America/Sao_Paulo");
const agora = instante("2027-03-16T12:00:00Z");
const oc = (n: number): Ocorrencia => ({
  event_id: String(n),
  original_date: diaCivil("2027-03-16"),
  title: `Compromisso ${n}`,
  category: "personal",
  schedule: { date: diaCivil("2027-03-16"), time: "10:00", time_zone: zona, duration_minutes: 60 },
  starts_at: instante(`2027-03-16T${String(n + 12).padStart(2, "0")}:00:00Z`),
  ends_at: instante(`2027-03-16T${String(n + 13).padStart(2, "0")}:00:00Z`),
});
describe("Agenda de Seu dia", () => {
  it("remove encerrados e reservas repetidas antes de limitar", () => {
    const tarefa = identificador("00000000-0000-4000-8000-000000000001");
    const itens = Array.from({ length: 8 }, (_, i) => oc(i));
    itens.push({
      ...oc(0),
      event_id: "encerrado",
      starts_at: instante("2027-03-16T10:00:00Z"),
      ends_at: instante("2027-03-16T11:00:00Z"),
    });
    itens[0] = { ...oc(0), task_id: tarefa };
    itens[1] = { ...oc(1), task_id: tarefa };
    const escolhidas = selecionarAgendaDoSeuDia(itens, agora, zona);
    const comum = selecionarPrioridadesDoDia(
      itens
        .filter((x) => x.ends_at > agora)
        .map((x) => ({
          id: `${x.event_id}:${x.original_date}`,
          registro: x.task_id ? `tarefa:${x.task_id}` : `agenda:${x.event_id}:${x.original_date}`,
          titulo: x.title,
          dia: x.original_date,
          hora: `${String(Number(x.starts_at.slice(11, 13)) - 3).padStart(2, "0")}:00`,
          evento: x,
        })),
      agora,
      zona,
      6,
    );
    expect(escolhidas.map((x) => x.event_id)).toEqual(comum.map((x) => x.evento.event_id));
    expect(escolhidas.map((x) => x.event_id)).toEqual(["0", "2", "3", "4", "5", "6"]);
  });
});
