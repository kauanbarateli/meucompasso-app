import { FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { catalogoLocalDaConta, contaNaCopia } from "@app/conta/local";
import type { Motor } from "@app/sync/motor";
import type { Valor } from "@app/sync/protocolo";
import { criarEnvioGuardado, type MotorDoEnvio, semServico } from "./envio-guardado.ts";

/** As consultas da conta que a cópia do Mac responde sem o serviço. */
const TIPO_DA_CONSULTA: Partial<Record<string, Parameters<typeof contaNaCopia>[1]>> = {
  onboarding: "onboarding_conta",
  perfilDaConta: "perfilDaConta",
  preferenciaDoMenu: "preferencia_do_menu",
};

export function ligarContaAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: MotorDoEnvio & Pick<Motor, "registrar"> & { temLeituraConferida(): Promise<boolean> },
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
  observar: (ouvir: () => void) => () => void = () => () => {},
): Porta {
  const envio = criarEnvioGuardado({
    base,
    motor,
    aceitaDadosLocais,
    comandos: catalogoLocalDaConta,
    temTexto: () => true,
    textoParado: "Há uma alteração da conta esperando em Envio deste Mac.",
    emOrdem: true,
  });
  const RECUSADAS = ["conflito", "corrigir", "atencao", "defeito", "rascunho"];
  async function paradas(comando = "salvarOnboarding") {
    const { pendencias } = await motor.visao();
    return pendencias.filter((p) => p.command === comando && RECUSADAS.includes(p.estado));
  }
  /** O menu recusado vale o da conta, sem pergunta (ADR 0142). */
  async function descartarDoMenu() {
    const comando = "mudarPreferenciaDoMenu";
    // Uma por vez: descartar leva junto as que se apoiavam nela.
    for (let [presa] = await paradas(comando); presa; [presa] = await paradas(comando)) {
      const { entityId, operationId } = presa;
      try {
        await motor.resolver(
          entityId,
          { tipo: "descartar", operacao: operationId },
          "preferencia_do_menu",
        );
      } catch (erro) {
        if ((await paradas(comando)).some((p) => p.operationId === operationId)) throw erro;
      }
    }
  }
  async function descartarDoPrimeiroAcesso() {
    const presas = await paradas();
    const [primeira] = presas;
    if (!primeira) return;
    const { entityId } = primeira;
    // Concluir não depende do que o outro aparelho fez: só o conflito é refeito. A recusa por
    // outro motivo voltaria igual, sem fim.
    const concluia =
      presas.some((p) => p.estado === "conflito") &&
      presas.some((p) => p.changes.finished?.next === true);
    try {
      await motor.resolver(entityId, { tipo: "descartar" }, "onboarding_conta");
    } catch (erro) {
      // Quem descartou primeiro (Envio deste Mac, por exemplo) já decidiu.
      if ((await paradas()).length) throw erro;
      return;
    }
    if (!concluia) return;
    const visto = (await motor.visao()).registros.find(
      (r) => r.type === "onboarding_conta" && r.entity_id === entityId,
    );
    if (!visto) return;
    const { operationId } = await motor.registrar({
      command: "salvarOnboarding",
      entityId,
      visto,
      changes: { finished: true },
    });
    if (operationId) void motor.retomar();
  }
  async function descartar() {
    if (!aceitaDadosLocais()) return;
    await descartarDoPrimeiroAcesso();
    await descartarDoMenu();
  }
  let descartando: Promise<void> | null = null;
  /**
   * Recusado (outro aparelho andou antes) não vira pergunta em Envio deste Mac, nem trava a
   * configuração: vale o da conta, e a conclusão segue sobre a versão nova. Um por vez: o
   * segundo descartaria o que o primeiro acabou de refazer.
   */
  function descartarParada() {
    descartando ??= descartar().finally(() => {
      descartando = null;
    });
    return descartando;
  }
  observar(() => void descartarParada().catch(() => {}));
  return {
    ...base,
    async enviar(operacao) {
      const tipo = catalogoLocalDaConta[operacao.command]?.type;
      if (!tipo || !aceitaDadosLocais()) return envio.enviar(operacao);
      await descartarParada();
      const visao = await motor.visao();
      const vista = visao.registros.find(
        (r) => r.type === tipo && r.entity_id === operacao.entity_id,
      );
      // Conta recém-criada, com o registro ainda fora da cópia: vai direto ao serviço.
      if (!vista) return base.enviar(operacao);
      // Com serviço, vai na hora: na fila, a tela daria por guardado o que ainda depende da
      // sincronização. Com algo por sair, o pedido entra atrás, na ordem.
      const porSair = visao.pendencias.some(
        (p) => p.command === operacao.command && p.estado !== "recebido",
      );
      if (!porSair && !semRede()) {
        try {
          const recibo = await base.enviar(operacao);
          void motor.retomar();
          return recibo;
        } catch (erro) {
          if (!semServico(erro)) throw erro;
        }
      }
      const changes: Record<string, Valor> = {};
      const campos = { ...vista.fields };
      const entrada = catalogoLocalDaConta[operacao.command];
      const porCampo = entrada?.acao === "editar" && entrada.porCampo;
      for (const [nome, alteracao] of Object.entries(operacao.changes)) {
        // O motor compara por referência: uma lista igual pareceria uma mudança.
        if (porCampo && JSON.stringify(alteracao.seen) === JSON.stringify(alteracao.next)) continue;
        campos[nome] = alteracao.seen as Valor;
        changes[nome] = alteracao.next as Valor;
      }
      const registrada = await motor.registrar({
        command: operacao.command,
        entityId: operacao.entity_id,
        visto: { ...vista, version: operacao.observed_version ?? vista.version, fields: campos },
        changes,
      });
      if (registrada.operationId) {
        void motor.retomar();
        throw new FalhaGuardadaNaFila(operacao.entity_id);
      }
      return {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: "applied" as const,
        code: null,
        message: null,
        version: vista.version,
      };
    },
    async consultar(nome, parametros, opcoes) {
      const tipo = TIPO_DA_CONSULTA[nome] ?? null;
      if (!tipo || opcoes?.somenteServico) return base.consultar(nome, parametros, opcoes);
      await envio.tentarSoltar();
      await descartarParada().catch(() => {});
      const local = async () => {
        if (!aceitaDadosLocais() || !(await motor.temLeituraConferida())) return undefined;
        const visao = await motor.visao();
        const linha = visao.registros.find((r) => r.type === tipo);
        if (!linha) return undefined;
        const copia = contaNaCopia(visao, tipo, linha.entity_id);
        if (!copia) return undefined;
        return copia;
      };
      if (semRede()) {
        const resposta = await local();
        if (resposta) return resposta;
      }
      try {
        const resposta = await base.consultar(nome, parametros, opcoes);
        const visao = await motor.visao();
        return visao.pendencias.some((p) => catalogoLocalDaConta[p.command]?.type === tipo)
          ? ((await local()) ?? resposta)
          : resposta;
      } catch (erro) {
        const resposta = semRede() || semServico(erro) ? await local() : undefined;
        if (resposta) return resposta;
        throw erro;
      }
    },
  } as Porta;
}
