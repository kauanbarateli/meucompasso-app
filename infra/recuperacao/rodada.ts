// Origem: implementação e provas do OP-06 neste repositório (d7444c44).
import { copiar } from "./copia.ts";
import { type Operacao, publicarCopia, reabrirPreparo } from "./publicacao.ts";

type Captura = Omit<Parameters<typeof copiar>[0], "armazem" | "numeroMinimo">;

/** Partida da rodada simulada a partir da origem e de um preparo reaproveitável. */
export async function copiarParaAcervo(op: Operacao, banco: Captura) {
  const { armazem, numeroMinimo, completa } = await reabrirPreparo(op);
  const anterior = await publicarCopia({ ...op, somenteExclusoes: true });
  let publicado: Awaited<ReturnType<typeof publicarCopia>> | undefined;
  const copia = await copiar({
    ...banco,
    armazem,
    numeroMinimo,
    completa: banco.completa || completa || anterior.precisaCompleta,
    async confirmarNoDestino(numero) {
      publicado = await publicarCopia({ ...op, numero });
      if (publicado.precisaCompleta)
        throw new Error("A cópia independente precisa de uma completa.");
    },
  });
  if (!publicado) throw new Error("O destino não confirmou o ponto.");
  return { copia, publicado };
}
