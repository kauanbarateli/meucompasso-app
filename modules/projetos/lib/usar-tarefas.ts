/** Concluir, reabrir e tirar do projeto, pelas linhas de tarefa. */
import type { TarefaNaTela } from "./consultar.ts";
import { useEnvio } from "./envio.ts";

export function useAcoesDaTarefa(aoMudar: () => void) {
  const { enviar, enviando, falha } = useEnvio();
  async function concluir(tarefa: TarefaNaTela) {
    const feita = tarefa.status === "done";
    await enviar({
      command: feita ? "reabrirTarefa" : "concluirTarefa",
      entity_id: tarefa.id,
      observed_version: tarefa.version,
      changes: { status: { seen: tarefa.status, next: feita ? "open" : "done" } },
    });
    aoMudar();
  }
  async function desligar(tarefa: TarefaNaTela, projeto: string) {
    await enviar({
      command: "vincularTarefa",
      entity_id: tarefa.id,
      observed_version: tarefa.vinculo,
      changes: { project: { seen: projeto, next: null } },
    });
    aoMudar();
  }
  return { concluir, desligar, enviando, falha };
}
