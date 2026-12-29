import type { Relogio } from "@app/base/relogio";
import type { RegistrarDiagnostico } from "./diagnostico.ts";

const CODIGOS = new Set([
  "falha_interface",
  "rascunho_criado",
  "rascunho_retomado",
  "rascunho_descartado",
]);
const CORPO_MAXIMO = 512;
const LIMITE_ORIGEM = 24;
const LIMITE_TOTAL = 120;
const CABECALHOS = { "cache-control": "no-store" };

type CorpoLido = { status: 200; valor: unknown } | { status: 400 | 408 | 413 };
type Destinos = Readonly<Record<string, string | null>>;

async function lerCorpo(pedido: Request): Promise<CorpoLido> {
  if (Number(pedido.headers.get("content-length")) > CORPO_MAXIMO) return { status: 413 };
  if (
    !/^application\/json(?:\s*;|$)/i.test(pedido.headers.get("content-type") ?? "") ||
    !pedido.body
  )
    return { status: 400 };
  const leitor = pedido.body.getReader();
  let temporizador: ReturnType<typeof setTimeout> | undefined;

  async function ler() {
    const buffer = new Uint8Array(CORPO_MAXIMO);
    let quantidade = 0;
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      if (quantidade + value.length > CORPO_MAXIMO) return { status: 413 } as const;
      buffer.set(value, quantidade);
      quantidade += value.length;
    }
    const texto = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, quantidade));
    return { status: 200, valor: JSON.parse(texto) as unknown } as const;
  }

  try {
    return await Promise.race([
      ler(),
      new Promise<CorpoLido>((resolve) => {
        temporizador = setTimeout(() => resolve({ status: 408 }), 2_000);
      }),
    ]);
  } catch {
    return { status: 400 };
  } finally {
    clearTimeout(temporizador);
    void leitor.cancel().catch(() => {});
  }
}

function conferir(entrada: unknown, telas: Destinos) {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) return null;
  if (Object.keys(entrada).length !== 2) return null;
  const { code, screen } = entrada as { code?: unknown; screen?: unknown };
  if (typeof code !== "string" || !CODIGOS.has(code)) return null;
  if (typeof screen !== "string" || !Object.hasOwn(telas, screen)) return null;
  return { codigo: code, modulo: telas[screen] ?? null, tela: screen };
}

interface FontesDeRecebimento {
  origem: string;
  telas: Destinos;
  relogio: Relogio;
  gerarId(): string;
  registrar: RegistrarDiagnostico;
  /** A montagem fornece só origens de rede verificadas pelo ingresso. */
  origemDaRede?(pedido: Request): string | null;
}

export function criarRecebimentoDeDiagnostico({
  origem,
  telas,
  relogio,
  gerarId,
  registrar,
  origemDaRede,
}: FontesDeRecebimento) {
  let janela = -1;
  let total = 0;
  let recusados = 0;
  const origens = new Map<string | null, number>();
  const recusar = (status: number) => {
    recusados++;
    return new Response(null, { status, headers: CABECALHOS });
  };

  const atender = async (pedido: Request) => {
    if (pedido.method !== "POST") return recusar(405);
    const minuto = Math.floor(Date.parse(relogio.agora()) / 60_000);
    if (minuto !== janela) {
      origens.clear();
      total = 0;
      janela = minuto;
    }
    const de = pedido.headers.get("origin");
    const rede = origemDaRede?.(pedido) ?? (de === origem ? origem : null);
    const tentativas = origens.get(rede) ?? 0;
    if (tentativas >= LIMITE_ORIGEM || total >= LIMITE_TOTAL) return recusar(429);
    origens.set(rede, tentativas + 1);
    total++;

    if (de !== origem && (de !== null || pedido.headers.has("cookie"))) return recusar(403);
    const corpo = await lerCorpo(pedido);
    if (corpo.status !== 200) return recusar(corpo.status);
    const campos = conferir(corpo.valor, telas);
    if (!campos) return recusar(400);
    const request_id = gerarId();
    try {
      registrar({
        evento: "interface",
        nome: null,
        codigo: campos.codigo,
        canal: de === origem ? "web" : "mac",
        duracao_ms: 0,
        ...(campos.codigo.startsWith("rascunho_") && { contagem: 1 }),
        request_id,
        arquivo: "recebimento-diagnostico.ts",
        tela: campos.tela,
        ...(campos.modulo && { modulo: campos.modulo }),
      });
    } catch {
      // A resposta e a cota já foram estabelecidas. A falha do destino fica na entrega.
    }
    return Response.json({ request_id }, { status: 202, headers: CABECALHOS });
  };
  return Object.assign(atender, { contadores: () => ({ recusados }) });
}
