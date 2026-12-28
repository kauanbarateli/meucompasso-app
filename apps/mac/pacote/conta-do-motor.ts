import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { catalogoLocalDaConta, contaNaCopia } from "@app/conta/local";
import type { Motor } from "@app/sync/motor";
import type { Valor } from "@app/sync/protocolo";
import { criarEnvioGuardado, type MotorDoEnvio, semServico } from "./envio-guardado.ts";

export function ligarContaAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: MotorDoEnvio & Pick<Motor, "registrar"> & { temLeituraConferida(): Promise<boolean> },
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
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
  return {
    ...base,
    async enviar(operacao) {
      const tipo = catalogoLocalDaConta[operacao.command]?.type;
      if (!tipo || !aceitaDadosLocais()) return envio.enviar(operacao);
      const visao = await motor.visao();
      if (
        visao.pendencias.some(
          (p) =>
            p.entityId === operacao.entity_id &&
            p.command === operacao.command &&
            ["conflito", "corrigir", "atencao", "defeito"].includes(p.estado),
        )
      )
        throw new FalhaDeDados("conflito", "Confira a alteração da conta em outro aparelho.");
      const vista = visao.registros.find(
        (r) => r.type === tipo && r.entity_id === operacao.entity_id,
      );
      if (!vista) throw new FalhaDeDados("copia_mudou", "Confira a conta antes de salvar.");
      const changes: Record<string, Valor> = {};
      const campos = { ...vista.fields };
      for (const [nome, alteracao] of Object.entries(operacao.changes)) {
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
      const tipo =
        nome === "onboarding"
          ? "onboarding_conta"
          : nome === "perfilDaConta"
            ? "perfilDaConta"
            : null;
      if (!tipo || opcoes?.somenteServico) return base.consultar(nome, parametros, opcoes);
      await envio.tentarSoltar();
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
