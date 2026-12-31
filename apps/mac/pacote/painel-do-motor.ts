import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import { catalogoLocalDoPainel, perfisNaCopia } from "@app/painel/local";
import type { Motor } from "@app/sync/motor";
import { criarEnvioGuardado, type MotorDoEnvio, semServico } from "./envio-guardado.ts";

/** A mesma apresentação vale online e na cópia cifrada da conta. */
export function ligarPainelAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: MotorDoEnvio & Pick<Motor, "registrar"> & { temLeituraConferida(): Promise<boolean> },
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
  observar: (ouvir: () => void) => () => void,
): Porta & {
  retomar(): Promise<void>;
  encerrarPainel(): void;
  resolverConflitoPainel(escolha: "meu" | "outro"): Promise<void>;
} {
  const envio = criarEnvioGuardado({
    base,
    motor,
    aceitaDadosLocais,
    comandos: catalogoLocalDoPainel,
    temTexto: () => true,
    textoParado: "Há uma alteração do Painel esperando você em Envio deste Mac.",
    emOrdem: true,
  });
  const encerrarPainel = observar(() =>
    window.dispatchEvent(new Event("perfis-do-painel-atualizados")),
  );
  return {
    ...base,
    encerrarPainel,
    retomar: envio.retomar,
    async resolverConflitoPainel(escolha: "meu" | "outro") {
      const visao = await motor.visao();
      const presa = visao.pendencias.find(
        (p) => p.command === "mudarPainel" && p.estado === "conflito",
      );
      if (!presa) throw new FalhaDeDados("copia_mudou", "O conflito já mudou. Confira de novo.");
      if (escolha === "outro")
        await motor.resolver(presa.entityId, { tipo: "descartar" }, "perfis_painel");
      else {
        const meu = perfisNaCopia(visao).state;
        if (meu === null) throw new FalhaDeDados("copia_mudou", "Confira a sua escolha.");
        await motor.resolver(
          presa.entityId,
          { tipo: "enviar", visto: presa.atual, correcoes: { state: meu } },
          "perfis_painel",
        );
        void motor.retomar();
      }
    },
    async enviar(operacao) {
      if (operacao.command !== "mudarPainel" || !aceitaDadosLocais()) return envio.enviar(operacao);
      const visao = await motor.visao();
      if (
        visao.pendencias.some(
          (p) =>
            p.command === "mudarPainel" &&
            ["conflito", "corrigir", "atencao", "defeito"].includes(p.estado),
        )
      )
        throw new FalhaDeDados("conflito", "Confira a alteração do Painel em outro aparelho.");
      const vista = visao.registros.find(
        (registro) =>
          registro.type === "perfis_painel" && registro.entity_id === operacao.entity_id,
      );
      const mudanca = operacao.changes.state;
      if (!vista || !mudanca || typeof mudanca.next !== "string")
        throw new FalhaDeDados("copia_mudou", "Confira o Painel antes de salvar.");
      const registrada = await motor.registrar({
        command: operacao.command,
        entityId: operacao.entity_id,
        visto: {
          ...vista,
          version: operacao.observed_version ?? vista.version,
          fields: { ...vista.fields, state: (mudanca.seen as string | null) ?? null },
        },
        changes: { state: mudanca.next },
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
      if (nome !== "perfisDoPainel" || opcoes?.somenteServico)
        return base.consultar(nome, parametros, opcoes);
      await envio.tentarSoltar();
      const local = async () => {
        if (!aceitaDadosLocais() || !(await motor.temLeituraConferida())) return undefined;
        return perfisNaCopia(await motor.visao());
      };
      if (semRede()) {
        const resposta = await local();
        if (resposta) return resposta;
      }
      try {
        const resposta = await base.consultar(nome, parametros, opcoes);
        const visao = await motor.visao();
        return visao.pendencias.some((pendencia) => pendencia.command === "mudarPainel")
          ? perfisNaCopia(visao)
          : resposta;
      } catch (erro) {
        const resposta = semRede() || semServico(erro) ? await local() : undefined;
        if (resposta) return resposta;
        throw erro;
      }
    },
  } as Porta & {
    retomar(): Promise<void>;
    encerrarPainel(): void;
    resolverConflitoPainel(escolha: "meu" | "outro"): Promise<void>;
  };
}
