/** A reunião transcrita como registro que se liga a outro (ADR 0099). */
import { lerTranscricoesDoDrive, listarTranscricoesDoDrive } from "@app/arquivos/servidor";
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, instante } from "@app/base/tempo";
import type { Contexto, RegistroVinculado, TipoVinculavel } from "@app/servidor/modulo";
import { TIPO_VINCULAVEL } from "../contrato.ts";

function quando(iniciadaEm: string | null, { fuso }: Contexto) {
  if (!iniciadaEm) return null;
  const dia = diaCivilDe(instante(new Date(iniciadaEm).toISOString()), fuso);
  return dia.split("-").reverse().join("/");
}

export const reuniaoVinculavel: TipoVinculavel = {
  ...TIPO_VINCULAVEL,
  async listar(contexto, limite) {
    return (await listarTranscricoesDoDrive(contexto, limite)).map((lida) => ({
      id: lida.id,
      titulo: lida.nome,
      situacao: quando(lida.iniciadaEm, contexto),
    }));
  },
  async ler(contexto, ids) {
    return new Map(
      (await lerTranscricoesDoDrive(contexto, ids)).map((lida): [Id, RegistroVinculado] => [
        lida.id,
        lida.naLixeira
          ? { indisponivel: "excluido" }
          : {
              titulo: lida.nome,
              situacao: quando(lida.iniciadaEm, contexto),
              destino: `/drive?transcricao=${lida.id}`,
            },
      ]),
    );
  },
};
