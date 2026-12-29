/** Onde a pessoa está no primeiro acesso, para as telas lerem e gravarem. */
import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { useRef } from "react";
import { type OnboardingNaTela, respostaDoOnboarding } from "../contrato.ts";

export type MudancaDaConfiguracao = Partial<
  Pick<OnboardingNaTela, "current_step" | "completed_steps" | "skipped_steps">
> & {
  /** Concluir e ter visto o convite não se desfazem. */
  finished?: true;
  resume_seen?: true;
};

function validar(valor: unknown) {
  // Sem registro, a conta não tem configuração a fazer.
  const resultado = respostaDoOnboarding.nullable().safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler sua configuração.");
  return resultado.data;
}

export class MudouNoutroAparelho extends Error {
  constructor() {
    super("Sua configuração mudou em outro aparelho. Confira e continue.");
  }
}

export function useOnboarding() {
  const cliente = useCliente();
  const consulta = useConsulta("onboarding", { mudaComDia: false, validar });
  // Sem recibo, o mesmo pedido sai de novo com o mesmo identificador.
  const pendentes = useRef(new Map<string, Operacao>());

  async function salvar(mudanca: MudancaDaConfiguracao): Promise<void> {
    const visto = consulta.ler() ?? consulta.dados;
    if (visto === null) return;
    if (!visto) throw new Error("Sua configuração ainda está carregando. Tente de novo.");
    const changes: Operacao["changes"] = {};
    for (const [campo, next] of Object.entries(mudanca)) {
      const seen = visto[campo as keyof MudancaDaConfiguracao];
      if (next !== undefined && JSON.stringify(seen) !== JSON.stringify(next))
        changes[campo] = { seen, next };
    }
    if (!Object.keys(changes).length) return;
    const chave = JSON.stringify({ version: visto.version, changes });
    const operacao =
      pendentes.current.get(chave) ??
      criarOperacao(
        {
          command: "salvarOnboarding",
          entity_id: visto.id,
          observed_version: visto.version,
          changes,
        },
        cliente,
      );
    pendentes.current.set(chave, operacao);
    try {
      const recibo = await cliente.dados.enviar(operacao);
      pendentes.current.delete(chave);
      if (recibo.result !== "applied") {
        await consulta.revalidar();
        // Vale o que está na conta: quem chamou volta a escolher a tela por ele.
        if (recibo.result === "conflict") throw new MudouNoutroAparelho();
        // A frase comum de "indisponível" fala de um registro ligado a outro, que aqui não existe.
        throw new Error(
          (recibo.code !== "indisponivel" && recibo.message) ||
            "Sua configuração não está disponível neste momento. Tente de novo.",
        );
      }
      consulta.alterar(
        (atual) => atual && { ...atual, ...mudanca, version: recibo.version ?? atual.version },
      );
    } catch (falha) {
      // No Mac sem internet, fica na fila e a tela segue.
      if (!(falha instanceof FalhaGuardadaNaFila)) throw falha;
      pendentes.current.delete(chave);
      consulta.alterar((atual) => atual && { ...atual, ...mudanca });
    }
  }

  return {
    dados: consulta.dados,
    erro: consulta.erro,
    tentarDeNovo: consulta.tentarDeNovo,
    salvar,
  };
}
