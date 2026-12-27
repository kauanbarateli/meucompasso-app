import { type AvisoClickUp, conferirAvisoClickUp } from "@app/conectores/clickup/avisos";

const LIMITE = 256 * 1024;
export interface CanalParaRecebimento {
  /** Identificador opaco da rota, sem credencial no endereço. */
  id: string;
  titular: string;
  segredo: Uint8Array;
}
export interface FontesDoRecebimento {
  /** A chave fica na memória só durante este pedido. */
  localizar(canal: string): Promise<CanalParaRecebimento | null>;
  /** Confirma deduplicação e trabalho juntos antes de voltar; desativado retorna ignorado. */
  registrar(canal: CanalParaRecebimento, aviso: AvisoClickUp): Promise<"gravado" | "ignorado">;
  disparar(canal: CanalParaRecebimento): void;
}

async function lerBytes(pedido: Request): Promise<Uint8Array | null> {
  const informado = pedido.headers.get("content-length");
  if (informado && (!/^\d+$/.test(informado) || Number(informado) > LIMITE)) return null;
  const partes: Uint8Array[] = [];
  let total = 0;
  for await (const parte of pedido.body ?? []) {
    total += parte.byteLength;
    if (total > LIMITE) return null;
    partes.push(parte);
  }
  const bytes = new Uint8Array(total);
  let inicio = 0;
  for (const parte of partes) {
    bytes.set(parte, inicio);
    inicio += parte.byteLength;
  }
  return bytes;
}

/** Só recebe a identidade do canal na rota. Nenhum conteúdo vai ao erro ou diagnóstico. */
export function criarRecebedorDeAvisos(fontes: FontesDoRecebimento) {
  return async (pedido: Request, id: string): Promise<Response> => {
    if (pedido.method !== "POST") return new Response(null, { status: 405 });
    try {
      // O limite vem antes da busca: corpo grande responde igual em canal que existe ou não.
      const bytes = await lerBytes(pedido);
      if (!bytes) return new Response(null, { status: 413 });
      const canal = await fontes.localizar(id);
      if (!canal) return new Response(null, { status: 401 });
      const aviso = conferirAvisoClickUp(bytes, pedido.headers.get("x-signature"), canal.segredo);
      if (!aviso) return new Response(null, { status: 401 });
      const resultado = await fontes.registrar(canal, aviso);
      if (resultado === "gravado") {
        try {
          fontes.disparar(canal);
        } catch {
          /* O registro confirmado fica para o agendador. */
        }
      }
      return new Response(null, { status: 204 });
    } catch {
      return new Response(null, { status: 503 });
    }
  };
}
