import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { catalogoLocalDeEstudos, cursosNaCopia, preferenciaNaCopia } from "@app/estudos/local";
import type { Motor, Visao } from "@app/sync/motor";
import type { Comando } from "@app/sync/protocolo";
import { criarEnvioGuardado, type MotorDoEnvio, semServico } from "./envio-guardado.ts";

/** Curso novo espera a criação do projeto, inclusive após reabrir o aplicativo. */
function projetoPorSair(command: string, state: unknown, visao: Visao): boolean {
  if (!["aceitarCurso", "editarCurso"].includes(command) || typeof state !== "string") return false;
  try {
    const projeto = (JSON.parse(state) as { project_id?: unknown }).project_id;
    return (
      typeof projeto === "string" &&
      visao.pendencias.some(
        (p) => p.entityId === projeto && p.command === "criarProjeto" && p.estado !== "recebido",
      )
    );
  } catch {
    return false;
  }
}

/** Escritas passam pela fila cifrada; a leitura usa a cópia com as pendências por cima. */
export function ligarEstudosAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: MotorDoEnvio & Pick<Motor, "registrar"> & { temLeituraConferida(): Promise<boolean> },
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
  observar: (ouvir: () => void) => () => void,
): Porta & { retomar(): Promise<void>; encerrarEstudos(): void } {
  const envio = criarEnvioGuardado({
    base,
    motor,
    aceitaDadosLocais,
    comandos: catalogoLocalDeEstudos,
    // A escolha do último curso não é texto da pessoa: a nova toma o lugar da recusada.
    temTexto: (changes) => !Object.hasOwn(changes, "selected"),
    textoParado: "Há uma alteração de Estudos esperando você em Envio deste Mac.",
    emOrdem: true,
    espera: (pendencia, visao) =>
      projetoPorSair(pendencia.command, pendencia.changes.state?.next, visao),
  });
  /**
   * Escolha recusada (outro aparelho escolheu depois, ou o curso saiu) não vira pergunta em Envio
   * deste Mac: vale a da conta.
   */
  async function descartarEscolhaParada() {
    if (!aceitaDadosLocais()) return;
    const { pendencias } = await motor.visao();
    const parada = pendencias.find(
      (p) => p.command === "selecionarCurso" && ["conflito", "corrigir"].includes(p.estado),
    );
    if (parada) await motor.resolver(parada.entityId, { tipo: "descartar" }, "preferencia_estudos");
  }
  const encerrarEstudos = observar(() => {
    void descartarEscolhaParada().catch(() => {});
    void envio.retomar().catch(() => {});
    window.dispatchEvent(new Event("estudos-atualizados"));
  });
  return {
    ...base,
    encerrarEstudos,
    retomar: envio.retomar,
    async enviar(operacao) {
      if (["aceitarCurso", "editarCurso"].includes(operacao.command) && aceitaDadosLocais()) {
        const visao = await motor.visao().catch(() => null);
        if (visao && projetoPorSair(operacao.command, operacao.changes.state?.next, visao)) {
          await motor.adotar(base.conta, operacao as Comando);
          void motor.retomar();
          throw new FalhaGuardadaNaFila(operacao.entity_id);
        }
      }
      return envio.enviar(operacao);
    },
    async consultar(nome, parametros, opcoes) {
      if (
        (nome !== "cursos" && nome !== "curso" && nome !== "preferenciaDeEstudos") ||
        opcoes?.somenteServico
      )
        return base.consultar(nome, parametros, opcoes);
      await envio.tentarSoltar();
      if (nome === "preferenciaDeEstudos") {
        await descartarEscolhaParada().catch(() => {});
        const escolha = async () =>
          aceitaDadosLocais() && (await motor.temLeituraConferida())
            ? preferenciaNaCopia(await motor.visao())
            : undefined;
        if (semRede()) {
          const lida = await escolha();
          if (lida) return lida;
        }
        try {
          const remota = await base.consultar(nome, parametros, opcoes);
          const { pendencias } = await motor.visao();
          const esperando = pendencias.some((p) => p.command === "selecionarCurso");
          return (esperando && (await escolha())) || remota;
        } catch (erro) {
          const lida = semRede() || semServico(erro) ? await escolha() : undefined;
          if (lida) return lida;
          throw erro;
        }
      }
      const local = async () => {
        if (!aceitaDadosLocais() || !(await motor.temLeituraConferida())) return undefined;
        const visao = await motor.visao();
        const cursos = cursosNaCopia(visao);
        return { visao, cursos };
      };
      const respostaLocal = (lido: NonNullable<Awaited<ReturnType<typeof local>>>) =>
        nome === "cursos"
          ? { items: lido.cursos }
          : (lido.cursos.find((item) => item.id === parametros?.id) ?? null);
      if (semRede()) {
        const lido = await local();
        if (lido) return respostaLocal(lido);
      }
      try {
        const remoto = await base.consultar(nome, parametros, opcoes);
        const lido = await local();
        if (!lido) return remoto;
        const pendentes = new Set(
          lido.visao.pendencias
            .filter((p) => catalogoLocalDeEstudos[p.command]?.type === "curso")
            .map((p) => p.entityId),
        );
        if (!pendentes.size) return remoto;
        if (nome === "curso")
          return pendentes.has(parametros?.id ?? "") ? respostaLocal(lido) : remoto;
        const baseRemota = remoto as { items: { id: string }[] };
        return {
          items: [
            ...baseRemota.items.filter((item) => !pendentes.has(item.id)),
            ...lido.cursos.filter((item) => pendentes.has(item.id)),
          ],
        };
      } catch (erro) {
        const lido = semRede() || semServico(erro) ? await local() : undefined;
        if (lido) return respostaLocal(lido);
        if (semRede())
          throw new FalhaDeDados("sem_internet", "A cópia de Estudos ainda não está pronta.");
        throw erro;
      }
    },
  } as Porta & { retomar(): Promise<void>; encerrarEstudos(): void };
}
