/** Os planos de estudo sobre a cópia do Mac. Criar e replanejar pedem internet: aqui só se lê. */
import type { Fuso } from "@app/base/tempo";
import type { PortaDeDados } from "@app/cliente/dados";
import { ligacoesNaCopia, planoNaCopia, planosNaCopia, sessoesNaCopia } from "@app/estudos/local";
import type { Motor } from "@app/sync/motor";
import { semServico } from "./envio-guardado.ts";

export function ligarPlanosAoMotor<Porta extends PortaDeDados>(
  base: Porta,
  motor: Pick<Motor, "visao"> & {
    temLeituraConferida(): Promise<boolean>;
    fuso(): Fuso;
  },
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
): Porta {
  return {
    ...base,
    async consultar(nome, parametros, opcoes) {
      if (
        (nome !== "planos" &&
          nome !== "planoDeEstudos" &&
          nome !== "sessoesDeEstudo" &&
          nome !== "ligacoesDeHabito") ||
        opcoes?.somenteServico
      )
        return base.consultar(nome, parametros, opcoes);
      const local = async () => {
        if (!aceitaDadosLocais() || !(await motor.temLeituraConferida())) return undefined;
        const visao = await motor.visao();
        if (nome === "sessoesDeEstudo") return { items: sessoesNaCopia(visao) };
        if (nome === "ligacoesDeHabito") return { items: ligacoesNaCopia(visao) };
        return nome === "planos"
          ? { items: planosNaCopia(visao) }
          : planoNaCopia(visao, parametros?.id ?? "", motor.fuso());
      };
      if (semRede()) {
        const lido = await local();
        if (lido !== undefined) return lido;
      }
      try {
        return await base.consultar(nome, parametros, opcoes);
      } catch (erro) {
        const lido = semRede() || semServico(erro) ? await local() : undefined;
        if (lido !== undefined) return lido;
        throw erro;
      }
    },
  } as Porta;
}
