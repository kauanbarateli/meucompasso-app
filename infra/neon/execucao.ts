/**
 * A vida de uma temporária dentro do comando. Os sinais são tratados antes do pedido de
 * criação: interrompido em qualquer ponto, o comando ainda apaga a branch antes de sair.
 */
import type { Temporaria } from "./temporaria.ts";

const SINAIS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export async function comTemporaria(
  criar: () => Promise<Temporaria>,
  trabalho: (temporaria: Temporaria) => Promise<void>,
  fontes: {
    sinais: {
      on(sinal: string, tratar: () => void): unknown;
      off(sinal: string, tratar: () => void): unknown;
    };
    dizer(texto: string): void;
    aoInterromper?: () => void;
  },
) {
  const { sinais, dizer, aoInterromper } = fontes;
  let interrompido = false;
  let parar = () => {};
  const parada = new Promise<void>((resolver) => {
    parar = resolver;
  });
  // Fica ligado até o fim: sem tratador, o segundo Ctrl-C mataria a limpeza.
  const tratar = () => {
    if (interrompido) return dizer("já estou apagando a temporária: aguarde");
    interrompido = true;
    dizer("interrompido: apago a temporária antes de sair");
    aoInterromper?.();
    parar();
  };
  for (const sinal of SINAIS) sinais.on(sinal, tratar);
  try {
    const temporaria = await criar();
    try {
      if (!interrompido) {
        const andando = trabalho(temporaria);
        // Interrompido, o trabalho fica para trás, e a falha dele não pode derrubar a limpeza.
        andando.catch(() => {});
        await Promise.race([andando, parada]);
      }
    } finally {
      await temporaria.apagar();
      dizer("temporária apagada");
    }
    return { interrompido };
  } finally {
    for (const sinal of SINAIS) sinais.off(sinal, tratar);
  }
}
