/** Capturar sem rede no Mac: o envio guardado e a leitura do que ainda não saiu. */
import type { ResumoDasCapturas } from "@app/captura/contrato";
import {
  capturas,
  capturasDoMotor,
  catalogoLocalDeCaptura,
  comAsPorSair,
  contagemDeCapturas,
  haCapturaPorSair,
} from "@app/captura/local";
import type { PortaDeDados } from "@app/cliente/dados";
import { criarEnvioGuardado, type MotorDoEnvio, semServico } from "./envio-guardado.ts";

const LOCAIS = { capturas, contagemDeCapturas } as const;

export type MotorDaCaptura = MotorDoEnvio;

export function ligarCapturaAoMotor(
  base: PortaDeDados,
  motor: MotorDaCaptura,
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
): PortaDeDados & { retomar(): Promise<void> } {
  const { retomar, tentarSoltar, enviar } = criarEnvioGuardado({
    base,
    motor,
    aceitaDadosLocais,
    comandos: catalogoLocalDeCaptura,
    temTexto: (changes) => Object.hasOwn(changes, "text"),
    textoParado:
      "Há um texto desta captura esperando você em Envio deste Mac. Resolva lá primeiro.",
  });

  async function lerLocal(nome: keyof typeof LOCAIS) {
    if (!aceitaDadosLocais()) return;
    const itens = capturasDoMotor(await motor.visao());
    // Sem nada daqui, "nada pendente" enganaria: a falha do serviço é a resposta certa.
    if (itens.length && aceitaDadosLocais()) return LOCAIS[nome](itens);
  }

  /** A resposta do serviço com o que ainda está por sair. */
  async function somar(nome: keyof typeof LOCAIS, resposta: unknown) {
    if (!aceitaDadosLocais()) return resposta;
    const visao = await motor.visao();
    if (!haCapturaPorSair(visao) || !aceitaDadosLocais()) return resposta;
    if (nome === "capturas") return comAsPorSair(resposta as ResumoDasCapturas, visao);
    // O número do serviço não diz quais são: a lista diz o que já chegou.
    const lista = (await base.consultar("capturas")) as ResumoDasCapturas;
    const { pendentes } = resposta as { pendentes: number };
    const diferenca = comAsPorSair(lista, visao).pendentes.length - lista.pendentes.length;
    return { pendentes: Math.max(0, pendentes + diferenca) };
  }

  return {
    // O resto da porta de baixo continua valendo, como a correção de um envio de tarefa.
    ...base,
    retomar,
    async consultar(nome, parametros, opcoes) {
      // Com parâmetros, a pergunta é por um pedaço que só o serviço tem.
      if (!(nome in LOCAIS) || parametros || opcoes?.somenteServico) {
        return base.consultar(nome, parametros, opcoes);
      }
      await tentarSoltar();
      const local = () => lerLocal(nome as keyof typeof LOCAIS).catch(() => undefined);
      if (semRede()) {
        const lida = await local();
        if (lida) return lida;
      }
      try {
        const resposta = await base.consultar(nome);
        // Sem o armazém, a resposta do serviço vale sozinha.
        return await somar(nome as keyof typeof LOCAIS, resposta).catch(() => resposta);
      } catch (erro) {
        const lida = semRede() || semServico(erro) ? await local() : undefined;
        if (lida) return lida;
        throw erro;
      }
    },
    enviar,
  };
}
