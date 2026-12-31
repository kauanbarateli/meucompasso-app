/** A barra recebe só uma projeção pronta do mesmo motor que atende as telas do Mac. */

import { respostaAgendaDoPainel } from "@app/agenda/contrato";
import { agendaDoPainel, leituraDaAgendaDoMotor, temAgendaNaCopia } from "@app/agenda/local";
import type { Relogio } from "@app/base/relogio";
import { diaCivilDe, type Fuso, instante, intervaloDoDia } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import type { CanalDaPonte } from "@app/cliente/mac";
import type { Motor } from "@app/sync/motor";
import { leituraDasTarefasDoMotor, tarefasDeHoje } from "@app/tarefas/local";

/** Nunca leva ao arquivo um título vindo de uma conta conectada ou da rede. */
export function tituloProprioDoWidget(
  daCopia: boolean,
  valor: unknown,
  idsProprios: ReadonlySet<string>,
): string | null {
  if (
    !daCopia ||
    !valor ||
    typeof valor !== "object" ||
    "external" in valor ||
    !("title" in valor) ||
    !("event_id" in valor) ||
    typeof valor.event_id !== "string" ||
    !idsProprios.has(valor.event_id)
  )
    return null;
  return typeof valor.title === "string" ? valor.title : null;
}

export function resumoDaBarra({
  conta,
  motor,
  relogio,
  canal,
  permitido,
  semRede,
  consultarAgenda,
}: {
  conta: string;
  motor: Pick<Motor, "visao"> & {
    fuso(): Fuso;
    temLeituraConferida(): Promise<boolean>;
    ultimaLeitura(): Promise<string | null>;
  };
  relogio: Relogio;
  canal: CanalDaPonte;
  permitido: () => boolean;
  semRede: () => boolean;
  /** Só enquanto a cópia ainda não traz nada da Agenda. */
  consultarAgenda: () => Promise<unknown>;
}) {
  let geracao = 0;
  let encerrado = false;
  let prazo: ReturnType<typeof setTimeout> | undefined;

  async function atualizar() {
    const vez = ++geracao;
    clearTimeout(prazo);
    if (encerrado || !permitido()) return;
    try {
      const visao = await motor.visao();
      if (!(await motor.temLeituraConferida()) || encerrado || vez !== geracao || !permitido())
        return;
      const agora = relogio.agora();
      const fuso = motor.fuso();
      const tarefas = await tarefasDeHoje(leituraDasTarefasDoMotor(visao), { agora, fuso });
      if (encerrado || vez !== geracao || !permitido()) return;
      // Como as tarefas, o compromisso sai da cópia com a fila por cima, com rede ou sem.
      const copiadoEm = await motor.ultimaLeitura();
      const daCopia = temAgendaNaCopia(visao)
        ? await agendaDoPainel(leituraDaAgendaDoMotor(visao), { agora, fuso, copiadoEm }).catch(
            () => undefined,
          )
        : undefined;
      if (encerrado || vez !== geracao || !permitido()) return;
      const [agenda, preferencia] = await Promise.all([
        (daCopia ? Promise.resolve<unknown>(daCopia) : consultarAgenda())
          .then((dados) => respostaAgendaDoPainel.safeParse(dados))
          .catch((erro: unknown) =>
            erro instanceof FalhaDeDados && erro.codigo === "sem_internet"
              ? ("sem_internet" as const)
              : null,
          ),
        canal
          .postMessage({ contract: "ponte-mac/v1", type: "alertas", action: "situacao" })
          .catch(() => null),
      ]);
      if (encerrado || vez !== geracao || !permitido()) return;
      const hora = Date.parse(agora);
      const compromisso =
        agenda && agenda !== "sem_internet" && agenda.success
          ? agenda.data.occurrences.find((ocorrencia) => Date.parse(ocorrencia.starts_at) > hora)
          : undefined;
      const dadosDaPreferencia =
        preferencia && typeof preferencia === "object" && "data" in preferencia
          ? preferencia.data
          : null;
      const mostrarTitulo = Boolean(
        dadosDaPreferencia &&
          typeof dadosDaPreferencia === "object" &&
          "titulo" in dadosDaPreferencia &&
          dadosDaPreferencia.titulo === true,
      );
      const formatar = (quando: string, comDia = false) =>
        new Intl.DateTimeFormat("pt-BR", {
          timeZone: fuso,
          ...(comDia && { day: "2-digit", month: "2-digit" }),
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        })
          .format(new Date(quando))
          .replace(",", "");
      // Sem rede, o que se mostra é da cópia, e a barra diz de quando ela é.
      const copiado =
        daCopia && copiadoEm && semRede()
          ? formatar(copiadoEm, diaCivilDe(instante(copiadoEm), fuso) !== diaCivilDe(agora, fuso))
          : null;
      const proximo = compromisso
        ? {
            start: formatar(compromisso.starts_at),
            title: mostrarTitulo && "title" in compromisso ? compromisso.title : null,
            ...(copiado && { copied: copiado }),
          }
        : agenda === "sem_internet"
          ? "sem_internet"
          : null;
      await canal.postMessage({
        contract: "ponte-mac/v1",
        type: "resumoDaBarra",
        account: conta,
        open: tarefas.abertas,
        completed: tarefas.concluidas,
        next: proximo,
        copy_next: Boolean(daCopia),
        own_title: tituloProprioDoWidget(
          Boolean(daCopia),
          compromisso,
          new Set(
            visao.registros
              .filter((registro) => registro.type === "evento")
              .map((registro) => registro.entity_id),
          ),
        ),
        tasks: tarefas.tarefas
          .filter((tarefa) => tarefa.status !== "done")
          .slice(0, 8)
          .map((tarefa) => ({ id: tarefa.id, title: tarefa.title })),
      });
      if (encerrado || vez !== geracao || !permitido()) return;
      const falta =
        Date.parse(intervaloDoDia(diaCivilDe(agora, fuso), fuso).fim) - Date.parse(agora);
      const ateCompromisso = compromisso ? Date.parse(compromisso.starts_at) - hora + 1 : Infinity;
      prazo = setTimeout(() => void atualizar(), Math.max(1, Math.min(falta, ateCompromisso)));
    } catch {
      // Sem leitura conferida, não se inventa um resumo a partir da rede.
    }
  }
  return {
    atualizar,
    encerrar() {
      encerrado = true;
      geracao++;
      clearTimeout(prazo);
    },
  };
}
