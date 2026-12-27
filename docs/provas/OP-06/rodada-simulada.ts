import { copiar } from "../../../infra/recuperacao/copia.ts";
import { type Operacao, publicarCopia, reabrirPreparo } from "./copia-simulada.ts";

type Captura = Omit<Parameters<typeof copiar>[0], "armazem" | "numeroMinimo">;

/** Partida da rodada simulada a partir da origem e de um preparo reaproveitável. */
export async function copiarParaAcervo(op: Operacao, banco: Captura) {
  const { armazem, numeroMinimo, completa } = await reabrirPreparo(op);
  const anterior = await publicarCopia({ ...op, somenteExclusoes: true });
  const copia = await copiar({
    ...banco,
    armazem,
    numeroMinimo,
    completa: banco.completa || completa || anterior.precisaCompleta,
  });
  return { copia, publicado: await publicarCopia({ ...op, numero: copia.ponto }) };
}
