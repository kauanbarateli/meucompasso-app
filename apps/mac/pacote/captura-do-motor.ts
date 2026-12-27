/**
 * Capturar sem rede no Mac. O comando entra no armazém antes de ir à rede: fechar o app no meio
 * não perde o texto, e o reenvio leva a mesma operação, que o serviço não aplica duas vezes.
 */
import {
  capturas,
  capturasDoMotor,
  catalogoLocalDeCaptura,
  contagemDeCapturas,
} from "@app/captura/local";
import { FalhaDeDados, FalhaGuardadaNaFila, type PortaDeDados } from "@app/cliente/dados";
import type { Motor } from "@app/sync/motor";
import type { Comando } from "@app/sync/protocolo";

const SEM_SERVICO = new Set(["indisponivel", "sem_internet", "sem_resposta"]);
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
): PortaDeDados {
  /** O que o motor segura só sai por escolha. Aqui a escolha é sempre a mesma: enviar. */
  async function soltar(entityId: string) {
    await motor.resolver(entityId, { tipo: "enviar", visto: null });
  }

  /** O que ficou entre guardar e enviar quando o app fechou. */
  async function soltarAsGuardadas() {
    const { pendencias } = await motor.visao();
    const paradas = new Set(
      pendencias
        .filter((p) => p.command in catalogoLocalDeCaptura && p.estado === "conferir")
        .map((p) => p.entityId),
    );
    for (const id of paradas) await soltar(id);
    if (paradas.size) void motor.retomar();
  }
  // Uma falha aqui não apaga nada: o que ficou continua guardado para a próxima abertura.
  const retomadas = soltarAsGuardadas().catch(() => {});

  async function lerLocal(nome: keyof typeof LOCAIS) {
    if (!aceitaDadosLocais()) return;
    const itens = capturasDoMotor(await motor.visao());
    // Sem nada daqui, "nada pendente" enganaria: a falha do serviço é a resposta certa.
    if (itens.length && aceitaDadosLocais()) return LOCAIS[nome](itens);
  }

  return {
    conta: base.conta,
    async consultar(nome, parametros, opcoes) {
      if (!(nome in LOCAIS) || opcoes?.somenteServico) {
        return base.consultar(nome, parametros, opcoes);
      }
      const local = () => lerLocal(nome as keyof typeof LOCAIS).catch(() => undefined);
      if (semRede()) {
        const lida = await local();
        if (lida) return lida;
      }
      try {
        return await base.consultar(nome, parametros);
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
      await retomadas;
      const { entity_id } = operacao;
      // Com algo dela ainda por sair, mandar direto passaria na frente.
      const naFila = (await motor.visao()).pendencias.some(
        (p) => p.entityId === entity_id && p.estado !== "recebido",
      );
      await motor.adotar(base.conta, operacao as Comando);
      if (!naFila) {
        try {
          const recibo = await base.enviar(operacao);
          await motor.resolver(entity_id, { tipo: "descartar" });
          return recibo;
        } catch (erro) {
          if (!semServico(erro)) {
            // Nada aconteceu no serviço, e o texto continua na janela.
            await motor.resolver(entity_id, { tipo: "descartar" });
            throw erro;
          }
        }
      }
      await soltar(entity_id);
      void motor.retomar();
      throw new FalhaGuardadaNaFila(entity_id);
    },
  };
}
