/**
 * Capturar sem rede no Mac. O comando entra no armazém antes de ir à rede: fechar o app no meio
 * não perde o texto, e o reenvio leva a mesma operação, que o serviço não aplica duas vezes.
 */
import type { ResumoDasCapturas } from "@app/captura/contrato";
import {
  capturas,
  capturasDoMotor,
  catalogoLocalDeCaptura,
  comAsPorSair,
  contagemDeCapturas,
  haCapturaPorSair,
} from "@app/captura/local";
import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import type { Motor } from "@app/sync/motor";
import type { Comando } from "@app/sync/protocolo";

const SEM_SERVICO = new Set(["indisponivel", "sem_internet", "sem_resposta"]);
/** O serviço já respondeu que não: sozinha, a operação não sai mais. */
const RECUSADAS = new Set(["conflito", "corrigir", "atencao", "defeito"]);
const LOCAIS = { capturas, contagemDeCapturas } as const;

export type MotorDaCaptura = Pick<Motor, "adotar" | "resolver" | "visao"> & {
  retomar(): unknown;
};

const semServico = (erro: unknown) => erro instanceof FalhaDeDados && SEM_SERVICO.has(erro.codigo);

export function ligarCapturaAoMotor(
  base: PortaDeDados,
  motor: MotorDaCaptura,
  aceitaDadosLocais: () => boolean,
  semRede: () => boolean,
): PortaDeDados & { retomar(): Promise<void> } {
  /** As capturas que este instante está enviando direto: a retomada não as toca. */
  const noAr = new Set<string>();
  /** O que o motor segura só sai por escolha. Aqui a escolha é sempre a mesma: enviar. */
  async function soltar(entityId: string) {
    await motor.resolver(entityId, { tipo: "enviar", visto: null });
  }

  /** O que ficou entre guardar e enviar quando o app fechou. */
  async function soltarAsGuardadas() {
    const { pendencias } = await motor.visao();
    const recusadas = new Set(
      pendencias.filter((p) => RECUSADAS.has(p.estado)).map((p) => p.entityId),
    );
    const paradas = new Set(
      pendencias
        .filter((p) => p.command in catalogoLocalDeCaptura && p.estado === "conferir")
        // Solta junto de uma recusada, a escolha cairia sobre a recusa, sem a pessoa.
        .filter((p) => !recusadas.has(p.entityId) && !noAr.has(p.entityId))
        .map((p) => p.entityId),
    );
    for (const id of paradas) await soltar(id);
    if (paradas.size) void motor.retomar();
  }
  let soltando: Promise<void> | null = null;
  /** Na abertura, a cada uso e a cada reconexão. Falhando, a tentativa seguinte recomeça. */
  function retomar() {
    soltando ??= soltarAsGuardadas().finally(() => {
      soltando = null;
    });
    return soltando;
  }
  // Sem o armazém não há o que soltar agora: a falha aparece a quem chamar de novo.
  const tentarSoltar = () => retomar().catch(() => {});
  void tentarSoltar();

  /**
   * O pedido novo sobre uma captura com envio recusado. Texto que o serviço não levou só sai por
   * escolha da pessoa; sem texto em jogo, o pedido novo toma o lugar do recusado.
   */
  async function noLugarDoRecusado(
    operacao: Parameters<PortaDeDados["enviar"]>[0],
    dela: readonly { changes: Comando["changes"] }[],
  ) {
    const { entity_id } = operacao;
    if (dela.some(({ changes }) => Object.hasOwn(changes, "text"))) {
      throw new FalhaDeDados(
        "envio_parado",
        "Há um texto desta captura esperando você em Envio deste Mac. Resolva lá primeiro.",
      );
    }
    try {
      const recibo = await base.enviar(operacao);
      if (recibo.result === "applied") await motor.resolver(entity_id, { tipo: "descartar" });
      return recibo;
    } catch (erro) {
      if (!semServico(erro)) throw erro;
    }
    await motor.resolver(entity_id, { tipo: "descartar" });
    await motor.adotar(base.conta, operacao as Comando);
    await soltar(entity_id);
    void motor.retomar();
    throw new FalhaGuardadaNaFila(entity_id);
  }

  async function lerLocal(nome: keyof typeof LOCAIS) {
    if (!aceitaDadosLocais()) return;
    const itens = capturasDoMotor(await motor.visao());
    // Sem nada daqui, "nada pendente" enganaria: a falha do serviço é a resposta certa.
    if (itens.length && aceitaDadosLocais()) return LOCAIS[nome](itens);
  }

  /** O armazém deste Mac não abriu: a rede ainda serve, e sem ela o texto fica na janela. */
  async function semArmazem(operacao: Parameters<PortaDeDados["enviar"]>[0]) {
    try {
      return await base.enviar(operacao);
    } catch (erro) {
      if (!semServico(erro)) throw erro;
      throw new FalhaDeDados(
        "sem_armazem",
        "Sem internet, e este Mac não conseguiu guardar. Copie o texto antes de fechar a janela.",
      );
    }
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
    conta: base.conta,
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
    async enviar(operacao) {
      if (!(operacao.command in catalogoLocalDeCaptura) || !aceitaDadosLocais()) {
        return base.enviar(operacao);
      }
      await tentarSoltar();
      const { entity_id } = operacao;
      noAr.add(entity_id);
      try {
        return await enviarGuardando(operacao);
      } finally {
        noAr.delete(entity_id);
      }
    },
  };

  async function enviarGuardando(
    operacao: Parameters<PortaDeDados["enviar"]>[0],
  ): ReturnType<PortaDeDados["enviar"]> {
    const { entity_id } = operacao;
    let naFila = false;
    try {
      const dela = (await motor.visao()).pendencias.filter(
        (p) => p.entityId === entity_id && p.estado !== "recebido",
      );
      if (dela.some((p) => RECUSADAS.has(p.estado))) return noLugarDoRecusado(operacao, dela);
      // Com algo dela ainda por sair, mandar direto passaria na frente.
      naFila = dela.length > 0;
      await motor.adotar(base.conta, operacao as Comando);
    } catch (erro) {
      if (!(erro instanceof FalhaDeDados)) throw erro;
      return semArmazem(operacao);
    }
    // Daqui em diante a operação está guardada: falhar ao tirá-la só a faz sair de novo, e o
    // serviço devolve o mesmo recibo.
    const retirar = () => motor.resolver(entity_id, { tipo: "descartar" }).catch(() => {});
    if (!naFila) {
      try {
        const recibo = await base.enviar(operacao);
        await retirar();
        return recibo;
      } catch (erro) {
        if (!semServico(erro)) {
          // Nada aconteceu no serviço, e o texto continua na janela.
          await retirar();
          throw erro;
        }
      }
    }
    // Sem soltar agora, sai quando a fila for retomada.
    await soltar(entity_id).catch(() => {});
    void motor.retomar();
    throw new FalhaGuardadaNaFila(entity_id);
  }
}
