/** A barra recebe só uma projeção pronta do mesmo motor que atende as telas do Mac. */

import { respostaAgendaDoPainel } from "@app/agenda/contrato";
import type { Relogio } from "@app/base/relogio";
import { diaCivilDe, type Fuso, intervaloDoDia } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import type { CanalDaPonte } from "@app/cliente/mac";
import type { Motor } from "@app/sync/motor";
import { leituraDasTarefasDoMotor, tarefasDeHoje } from "@app/tarefas/local";

export function resumoDaBarra({
  conta,
  motor,
  relogio,
  canal,
  permitido,
  consultarAgenda,
}: {
  conta: string;
  motor: Pick<Motor, "visao"> & { fuso(): Fuso; temLeituraConferida(): Promise<boolean> };
  relogio: Relogio;
  canal: CanalDaPonte;
  permitido: () => boolean;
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
      const [agenda, preferencia] = await Promise.all([
        consultarAgenda()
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
      const proximo = compromisso
        ? {
            start: new Intl.DateTimeFormat("pt-BR", {
              timeZone: fuso,
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            }).format(new Date(compromisso.starts_at)),
            title: mostrarTitulo && "title" in compromisso ? compromisso.title : null,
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
