import { novaCaptura } from "@app/captura/contrato";
import type { Motor } from "@app/sync/motor";
import { copiaTrancada } from "./copia-trancada.ts";

/** `copia_trancada`: falta a chave, e a janela diz onde liberar. */
type Guarda = boolean | "copia_trancada";

/** A única página dona do motor recebe o texto; o Swift não toca no armazém. */
export function capturaNativa({
  conta,
  motor,
  permitido,
}: {
  conta: string;
  motor: Pick<Motor, "registrar" | "visao"> & {
    temLeituraConferida(): Promise<boolean>;
    retomar(): unknown;
  };
  permitido: () => boolean;
}) {
  let encerrada = false;
  const pedidos = new Map<string, { texto: string; resultado: Promise<Guarda> }>();
  async function guardar(titular: string, id: string, texto: string): Promise<Guarda> {
    if (
      encerrada ||
      !permitido() ||
      titular !== conta ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
    )
      return false;
    if (!novaCaptura.safeParse({ text: texto }).success) return false;
    const anterior = pedidos.get(id);
    if (anterior) return anterior.texto === texto ? anterior.resultado : false;
    const resultado = (async (): Promise<Guarda> => {
      if (!(await motor.temLeituraConferida()) || encerrada || !permitido()) return false;
      const visao = await motor.visao();
      if (encerrada || !permitido()) return false;
      const existe = visao.pendencias.some(
        (p) => p.entityId === id && p.command === "criarCaptura" && p.changes.text?.next === texto,
      );
      if (!existe)
        await motor.registrar({ command: "criarCaptura", entityId: id, changes: { text: texto } });
      if (encerrada || !permitido()) return false;
      void motor.retomar();
      return true;
    })().catch((erro) => (copiaTrancada(erro) ? "copia_trancada" : false));
    pedidos.set(id, { texto, resultado });
    if ((await resultado) !== true) pedidos.delete(id);
    return resultado;
  }
  return {
    guardar,
    encerrar: () => {
      encerrada = true;
      pedidos.clear();
    },
  };
}
