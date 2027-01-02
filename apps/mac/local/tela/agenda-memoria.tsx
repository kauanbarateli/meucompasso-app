/** Só o roteiro injeta esta porta. A grade e as séries usam a projeção da própria Agenda. */
import {
  diaDaChaveDaExcecao,
  eventoAlterado,
  novaReserva,
  novoEvento,
  reservaMovida,
  respostaDetalheDoEvento,
} from "@app/agenda/contrato";
import {
  type Evento,
  inicioDaSemana,
  intervaloDoHorario,
  projetarIntervalo,
  projetarSemana,
} from "@app/agenda/dominio";
import type { Id } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, fuso, instante } from "@app/base/tempo";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import type { Tarefa } from "@app/tarefas/dominio";

type Registro = Evento & { version: number };
export function agendaEmMemoria(base: PortaDeDados): PortaDeDados {
  const indisponivel = location.search.includes("sem-agenda");
  const time_zone = fuso(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const today = diaCivilDe(instante(new Date().toISOString()), time_zone);
  const ativos = new Map<string, Registro>();
  const excluidos = new Map<string, Registro>();
  for (const [dia, time, duration_minutes, category, title] of [
    ["04", "11:00", 60, "meetings", "Pautas do mês"],
    ["07", "09:00", 90, "study", "Xilogravura"],
    ["11", "09:00", 90, "work", "Esboços"],
    ["11", "12:30", 60, "personal", "Natação"],
    ["12", "10:30", 90, "meetings", "Ateliê"],
    ["13", "08:30", 60, "personal", "Feira"],
    ["13", "10:30", 90, "study", "Aquarela"],
    ["13", "13:00", 90, "work", "Catálogo"],
    ["14", "09:30", 90, "work", "Revisão"],
    ["15", "11:00", 90, "meetings", "Mostra"],
    ["16", "08:30", 90, "personal", "Parque"],
    ["19", "14:00", 60, "meetings", "Gráfica"],
    ["21", "10:00", 60, "study", "Oficina"],
    ["24", "09:00", 60, "personal", "Pedalada"],
    ["28", "12:30", 60, "work", "Impressão"],
  ] as const) {
    const id = crypto.randomUUID();
    ativos.set(id, {
      id,
      version: 1,
      title,
      category,
      recurrence: null,
      exceptions: [],
      schedule: { date: diaCivil(`2027-01-${dia}`), time, time_zone, duration_minutes },
    });
  }

  let falha: "sem_resposta" | "invalido" | undefined;
  let aguardando: string | undefined;
  window.addEventListener("recusar-gravacao", () => {
    falha = "invalido";
  });
  window.addEventListener("sem-confirmacao", () => {
    falha = "sem_resposta";
  });
  async function eventos() {
    const lista = [...ativos.values()];
    if (!lista.some((item) => item.task_id)) return lista;
    const { tarefas } = (await base.consultar("listaDeTarefas")) as { tarefas: Tarefa[] };
    const nomes = new Map(tarefas.map((item) => [item.id, item.title]));
    return lista.flatMap((item) => {
      if (!item.task_id) return [item];
      const title = nomes.get(item.task_id);
      return title ? [{ ...item, title }] : [];
    });
  }
  return {
    conta: base.conta,
    async consultar(nome, params = {}, opcoes) {
      const id = params.id ?? "";
      switch (nome) {
        case "agendaDoPainel":
          if (indisponivel) throw new Error("Sem agenda");
          return { ...projetarSemana([], today, time_zone), today, time_zone };
        case "semanaDaAgenda":
          return {
            ...projetarSemana(await eventos(), diaCivil(params.date ?? today), time_zone),
            today,
            time_zone,
          };
        case "mesDaAgenda": {
          const lista = await eventos();
          return {
            today,
            time_zone,
            mes: {
              ...projetarIntervalo(
                lista,
                inicioDaSemana(diaCivil(params.date ?? today)),
                time_zone,
                undefined,
                500,
                42,
              ),
              time_zone,
            },
            hoje: { ...projetarIntervalo(lista, today, time_zone, undefined, 500, 1), time_zone },
          };
        }
        case "detalheDoEvento": {
          const dado = ativos.get(id);
          if (!dado) throw new Error("Sem evento");
          const {
            version,
            title,
            location,
            description,
            category,
            schedule,
            recurrence,
            exceptions,
          } = dado;
          return {
            version,
            exceptions_version: 0,
            definition: {
              title,
              location,
              description,
              category,
              schedule,
              recurrence,
              exceptions,
            },
          };
        }
        case "detalheDaReserva":
          return (await eventos()).find((e) => e.id === id);
        case "reservasDaTarefa": {
          const reservas = [...ativos.values()].filter((e) => e.task_id === id);
          return {
            time_zone,
            limited: reservas.length > 10,
            occurrences: reservas.slice(0, 10).map((e) => ({
              event_id: e.id,
              ...intervaloDoHorario(e.schedule, time_zone),
            })),
          };
        }
        case "eventosExcluidos":
          return {
            eventos: [...excluidos.values()].map((e) => ({
              id: e.id,
              nome: e.title,
              version: e.version,
              tipo: e.task_id ? "reserva" : "evento",
            })),
          };
        default:
          return base.consultar(nome, params, opcoes);
      }
    },
    async enviar(pedido) {
      const { command, operation_id, entity_id: id, changes, observed_version } = pedido;
      const version = (observed_version ?? 0) + 1;
      const campos = Object.fromEntries(
        Object.entries(changes).map(([chave, valor]) => [chave, valor.next]),
      );
      if (command === "criarEvento" || command === "criarReserva") {
        if (aguardando && aguardando !== operation_id) throw new Error("O pedido mudou");
        if (falha) {
          const codigo = falha;
          falha = undefined;
          if (codigo === "sem_resposta") aguardando = operation_id;
          throw new FalhaDeDados(codigo, "Falha de teste");
        }
        aguardando = undefined;
      }
      const item = ativos.get(id) ?? excluidos.get(id);
      switch (command) {
        case "criarEvento": {
          const { quando, ...dados } = novoEvento.parse(campos);
          ativos.set(id, { id, version, ...dados, ...quando, exceptions: [] });
          break;
        }
        case "editarEvento": {
          if (!item) throw new Error("Sem evento");
          const { quando, title, location, description, category } = eventoAlterado.parse(campos);
          ativos.set(id, {
            ...item,
            version,
            ...quando,
            title: title ?? item.title,
            category: category ?? item.category,
            location: location ?? item.location ?? "",
            description: description ?? item.description ?? "",
            exceptions: [],
          });
          break;
        }
        case "editarOcorrencia": {
          if (!item) throw new Error("Sem série");
          const chave = Object.keys(changes).find((nome) => diaDaChaveDaExcecao(nome));
          const original_date = chave && diaDaChaveDaExcecao(chave);
          if (!chave || !original_date) throw new Error("Sem dia");
          const exceptions = item.exceptions.filter((e) => e.original_date !== original_date);
          if (campos[chave] !== null) {
            const ler = respostaDetalheDoEvento.shape.definition.shape.exceptions.element;
            const valor = campos[chave];
            if (!valor || typeof valor !== "object") throw new Error("Exceção inválida");
            const { replacement } = ler.parse({ original_date, ...valor });
            exceptions.push({
              original_date,
              replacement: replacement && {
                ...replacement,
                location: replacement.location ?? item.location ?? "",
                description: replacement.description ?? item.description ?? "",
              },
            });
          }
          ativos.set(id, { ...item, version, exceptions });
          break;
        }
        case "criarReserva": {
          const { task_id, quando } = novaReserva.parse(campos);
          const { tarefas } = (await base.consultar("listaDeTarefas")) as { tarefas: Tarefa[] };
          const tarefa = tarefas.find((t) => t.id === task_id);
          if (!tarefa) throw new Error("Sem tarefa");
          ativos.set(id, {
            id,
            version,
            task_id: task_id as Id,
            title: tarefa.title,
            category: "work",
            schedule: quando,
            recurrence: null,
            exceptions: [],
          });
          break;
        }
        case "moverReserva":
          if (!item) throw new Error("Sem reserva");
          ativos.set(id, { ...item, version, schedule: reservaMovida.parse(campos).quando });
          break;
        case "excluirEvento":
        case "excluirReserva":
          if (!item) throw new Error("Sem compromisso");
          ativos.delete(id);
          excluidos.set(id, { ...item, version });
          break;
        case "restaurarEvento":
        case "restaurarReserva":
          if (!item || changes.deleted_version?.seen !== item.version)
            throw new Error("Versão diferente");
          excluidos.delete(id);
          ativos.set(id, { ...item, version });
          break;
        case "esvaziarEventosExcluidos":
          if (id !== base.conta || observed_version !== null || Object.keys(changes).length)
            throw new Error("Pedido inválido");
          excluidos.clear();
          break;
        default:
          return base.enviar(pedido);
      }
      return { operation_id, entity_id: id, version, result: "applied", message: null, code: null };
    },
  };
}
