/**
 * Escrever sem rede no Mac, para o que vai direto quando há serviço. O comando entra no armazém
 * antes de ir à rede: fechar o app no meio não perde o texto, e o reenvio leva a mesma operação,
 * que o serviço não aplica duas vezes.
 */
import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import type { Motor } from "@app/sync/motor";
import { type Catalogo, type Comando, LIMITES } from "@app/sync/protocolo";

const SEM_SERVICO = new Set(["indisponivel", "sem_internet", "sem_resposta"]);
/** O serviço já respondeu que não: sozinha, a operação não sai mais. */
const RECUSADAS = new Set(["conflito", "corrigir", "atencao", "defeito"]);

export type MotorDoEnvio = Pick<Motor, "adotar" | "resolver" | "visao"> & {
  retomar(): unknown;
};

export const semServico = (erro: unknown) =>
  erro instanceof FalhaDeDados && SEM_SERVICO.has(erro.codigo);

export function criarEnvioGuardado({
  base,
  motor,
  aceitaDadosLocais,
  comandos,
  temTexto,
  textoParado,
  emOrdem = false,
}: {
  base: PortaDeDados;
  motor: MotorDoEnvio;
  aceitaDadosLocais: () => boolean;
  /** Os comandos que passam por aqui; os outros seguem direto. */
  comandos: Catalogo;
  /** O que foi recusado leva texto da pessoa, que só sai por escolha dela. */
  temTexto: (changes: Comando["changes"]) => boolean;
  textoParado: string;
  /** Um registro depende do outro: com algum por sair, o próximo entra atrás dele. */
  emOrdem?: boolean;
}) {
  const ehDaqui = (comando: string) => Object.hasOwn(comandos, comando);
  /** Os registros que este instante está enviando direto: a retomada não os toca. */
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
        .filter((p) => ehDaqui(p.command) && p.estado === "conferir")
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
   * O pedido novo sobre um registro com envio recusado. Texto que o serviço não levou só sai por
   * escolha da pessoa; sem texto em jogo, o pedido novo toma o lugar do recusado.
   */
  async function noLugarDoRecusado(
    operacao: Parameters<PortaDeDados["enviar"]>[0],
    dela: readonly { changes: Comando["changes"] }[],
  ) {
    const { entity_id } = operacao;
    if (dela.some(({ changes }) => temTexto(changes))) {
      throw new FalhaDeDados("envio_parado", textoParado);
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

  /** O armazém deste Mac não guarda: a rede ainda serve, e sem ela o texto fica na tela. */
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

  async function enviarGuardando(
    operacao: Parameters<PortaDeDados["enviar"]>[0],
  ): ReturnType<PortaDeDados["enviar"]> {
    const { entity_id } = operacao;
    // Maior que um envio da fila: só com o serviço.
    if (new TextEncoder().encode(JSON.stringify(operacao)).length > LIMITES.bytesPorComando) {
      return semArmazem(operacao);
    }
    let naFila = false;
    try {
      const porSair = (await motor.visao()).pendencias.filter(
        (p) => ehDaqui(p.command) && p.estado !== "recebido",
      );
      const dela = porSair.filter((p) => p.entityId === entity_id);
      if (dela.some((p) => RECUSADAS.has(p.estado))) return noLugarDoRecusado(operacao, dela);
      // Com algo dela ainda por sair, mandar direto passaria na frente.
      naFila = dela.length > 0 || (emOrdem && porSair.some((p) => !RECUSADAS.has(p.estado)));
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

  return {
    retomar,
    tentarSoltar,
    async enviar(operacao: Parameters<PortaDeDados["enviar"]>[0]) {
      if (!ehDaqui(operacao.command) || !aceitaDadosLocais()) return base.enviar(operacao);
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
}
