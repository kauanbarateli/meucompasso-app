/**
 * Escrever sem rede no Mac, para o que vai direto quando há serviço. O comando entra no armazém
 * antes de ir à rede: fechar o app no meio não perde o texto, e o reenvio leva a mesma operação,
 * que o serviço não aplica duas vezes.
 */

import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import type { Motor, Visao } from "@app/sync/motor";
import { type Catalogo, type Comando, LIMITES } from "@app/sync/protocolo";
import { avisoSemServico } from "@app/ui";

const SEM_SERVICO = new Set(["indisponivel", "sem_internet", "sem_resposta"]);
/** O serviço já respondeu que não: sozinha, a operação não sai mais. */
const RECUSADAS = new Set(["conflito", "corrigir", "atencao", "defeito"]);

export type MotorDoEnvio = Pick<Motor, "adotar" | "resolver" | "visao"> & {
  retomar(): unknown;
};

/** Trancada, a fila continua lá: mandar direto passaria na frente dela. */
const trancada = (erro: unknown) =>
  erro instanceof FalhaDeDados && erro.codigo.startsWith("copia_trancada");

const NAO_SAIU =
  "Guardado neste Mac, mas o envio não saiu. Confira em Envio deste Mac antes de fechar.";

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
  aoRecusar,
  espera,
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
  /**
   * O serviço respondeu que o registro mudou, e a operação ainda está guardada. Devolve o recibo
   * quando o texto já foi posto a salvo por outro comando; nulo para seguir como antes.
   */
  aoRecusar?: (
    operacao: Parameters<PortaDeDados["enviar"]>[0],
    recibo: Awaited<ReturnType<PortaDeDados["enviar"]>>,
  ) => Promise<Awaited<ReturnType<PortaDeDados["enviar"]>> | null>;
  /** O guardado que ainda não pode sair, porque depende de outro registro que não saiu. */
  espera?: (pendencia: Visao["pendencias"][number], visao: Visao) => boolean;
}) {
  const ehDaqui = (comando: string) => Object.hasOwn(comandos, comando);
  // O identificador pode valer em dois tipos: o projeto de uma tarefa usa o dela.
  const tipoDe = (comando: string) => comandos[comando]?.type;
  /** Os registros que este instante está enviando direto: a retomada não os toca. */
  const noAr = new Set<string>();
  /**
   * O que o motor segura só sai por escolha. Aqui a escolha é sempre a mesma: enviar, dizendo a
   * versão de onde a operação partiu. A da cópia de agora não serve: com o recibo vencido, o
   * motor refaz a operação sobre ela e gravaria por cima do texto de outro aparelho.
   */
  async function soltar(entityId: string) {
    const primeira = (await motor.visao()).pendencias.find(
      (p) => p.entityId === entityId && ehDaqui(p.command) && p.estado === "conferir",
    );
    if (!primeira) return;
    const { atual, partida } = primeira;
    const visto = atual && {
      version: partida?.version ?? 0,
      fields: atual.fields,
      epoca: partida?.version ? partida.epoca : atual.epoca,
    };
    await motor.resolver(entityId, { tipo: "enviar", visto }, tipoDe(primeira.command));
  }

  /** O que ficou entre guardar e enviar quando o app fechou. */
  async function soltarAsGuardadas() {
    const visao = await motor.visao();
    const { pendencias } = visao;
    const recusadas = new Set(
      pendencias.filter((p) => RECUSADAS.has(p.estado)).map((p) => p.entityId),
    );
    const paradas = new Set(
      pendencias
        .filter((p) => ehDaqui(p.command) && p.estado === "conferir")
        // Solta junto de uma recusada, a escolha cairia sobre a recusa, sem a pessoa.
        .filter((p) => !recusadas.has(p.entityId) && !noAr.has(p.entityId))
        .filter((p) => !espera?.(p, visao))
        .map((p) => p.entityId),
    );
    // Uma que não solta não segura as outras; o erro segue para quem chamou.
    const falhas: unknown[] = [];
    for (const id of paradas) await soltar(id).catch((erro) => falhas.push(erro));
    if (paradas.size) void motor.retomar();
    if (falhas.length) throw falhas[0];
  }
  let soltando: Promise<void> | null = null;
  /** Na abertura, a cada uso e a cada reconexão. Falhando, a tentativa seguinte recomeça. */
  function retomar() {
    soltando ??= soltarAsGuardadas().finally(() => {
      soltando = null;
    });
    return soltando;
  }
  // Quem lê não para por causa disso: o que não saiu fica na fila, à vista em Envio deste Mac,
  // e quem escreve de novo recebe o erro.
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
    const tipo = tipoDe(operacao.command);
    if (dela.some(({ changes }) => temTexto(changes))) {
      throw new FalhaDeDados("envio_parado", textoParado);
    }
    try {
      const recibo = await base.enviar(operacao);
      if (recibo.result === "applied") {
        await motor.resolver(entity_id, { tipo: "descartar" }, tipo);
      }
      return recibo;
    } catch (erro) {
      if (!semServico(erro)) throw erro;
    }
    await motor.resolver(entity_id, { tipo: "descartar" }, tipo);
    await motor.adotar(base.conta, operacao as Comando);
    await soltarOuAvisar(entity_id);
    void motor.retomar();
    throw new FalhaGuardadaNaFila(entity_id);
  }

  /** Guardado e sem sair não é "guardado na fila": a tela diz que o envio não saiu. */
  async function soltarOuAvisar(entityId: string) {
    try {
      await soltar(entityId);
    } catch {
      throw new FalhaDeDados("envio_parado", NAO_SAIU);
    }
  }

  /** O armazém deste Mac não guarda: a rede ainda serve, e sem ela o texto fica na tela. */
  async function semArmazem(operacao: Parameters<PortaDeDados["enviar"]>[0]) {
    try {
      return await base.enviar(operacao);
    } catch (erro) {
      if (!semServico(erro)) throw erro;
      throw new FalhaDeDados(
        "sem_armazem",
        avisoSemServico(
          "Sem internet, e este Mac não conseguiu guardar. Copie o texto antes de fechar a janela.",
          undefined,
          "Este Mac não conseguiu guardar. Copie o texto antes de fechar a janela.",
        ),
      );
    }
  }

  async function enviarGuardando(
    operacao: Parameters<PortaDeDados["enviar"]>[0],
  ): ReturnType<PortaDeDados["enviar"]> {
    const { entity_id } = operacao;
    // Maior que um envio da fila: só com o serviço.
    if (new TextEncoder().encode(JSON.stringify(operacao)).length > LIMITES.bytesPorComando) {
      // Este não entra na fila, mas não passa na frente da que está trancada.
      await motor.visao().catch((erro) => {
        if (trancada(erro)) throw erro;
      });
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
      if (!(erro instanceof FalhaDeDados) || trancada(erro)) throw erro;
      return semArmazem(operacao);
    }
    // Daqui em diante a operação está guardada: falhar ao tirá-la só a faz sair de novo, e o
    // serviço devolve o mesmo recibo.
    const retirar = () =>
      motor.resolver(entity_id, { tipo: "descartar" }, tipoDe(operacao.command)).catch(() => {});
    if (!naFila) {
      try {
        const recibo = await base.enviar(operacao);
        if (recibo.result === "conflict" && aoRecusar) {
          try {
            const feito = await aoRecusar(operacao, recibo);
            if (feito) return feito;
          } catch {
            // Sem pôr o texto a salvo, o recusado fica na fila para a tentativa seguinte.
            return recibo;
          }
        }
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
    await soltarOuAvisar(entity_id);
    void motor.retomar();
    throw new FalhaGuardadaNaFila(entity_id);
  }

  return {
    retomar,
    tentarSoltar,
    soltar,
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
