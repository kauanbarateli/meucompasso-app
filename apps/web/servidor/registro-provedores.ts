import type { criarServicoDeAvisosSimulado } from "@app/conectores/clickup/simulador-de-avisos";
import type { TransporteClickUp } from "@app/conectores/clickup/tarefas";
import { criarAutorizadorGoogle } from "@app/conectores/google/autorizacao";
import type { TransporteDeEnvioGmail } from "@app/conectores/google/envio-gmail";
import type { TransporteDoGmail } from "@app/conectores/google/gmail";
import type { ProvedorSimulado } from "@app/conectores/simulador-autorizacao";
import { type Provedor, provedorDoGoogle } from "@app/conexoes/servidor";

export type ProvedorDeDesenvolvimento = Provedor & {
  autorizador: ProvedorSimulado;
  transportarClickUp?: TransporteClickUp;
  transportarGoogle?: (pedido: Request) => Promise<Response>;
  avisosClickUp?: ReturnType<typeof criarServicoDeAvisosSimulado>;
  transporteGmail?: TransporteDoGmail;
  envioGmail?: TransporteDeEnvioGmail;
};

type CadastroDeDesenvolvimento = (origem: string) => readonly ProvedorDeDesenvolvimento[];

// O ponto de entrada de desenvolvimento e as rotas podem sair em arquivos compilados distintos.
const chave = Symbol.for("@app/web/registro-provedores");
const servidor = globalThis as typeof globalThis & { [chave]?: CadastroDeDesenvolvimento };

export function instalarProvedoresDeDesenvolvimento(cadastrar: CadastroDeDesenvolvimento) {
  const porOrigem = new Map<string, readonly ProvedorDeDesenvolvimento[]>();
  servidor[chave] = (origem) => {
    const existentes = porOrigem.get(origem);
    if (existentes) return existentes;
    const provedores = cadastrar(origem);
    porOrigem.set(origem, provedores);
    return provedores;
  };
}

export function provedoresDeDesenvolvimento(origem: string): readonly ProvedorDeDesenvolvimento[] {
  return servidor[chave]?.(origem) ?? [];
}

export function provedoresConfigurados(
  ambiente: Readonly<Record<string, string | undefined>>,
  transportar: (pedido: Request) => Promise<Response>,
  agora: () => number,
): readonly Provedor[] {
  const cliente = ambiente.GOOGLE_CLIENT_ID;
  const segredo = ambiente.GOOGLE_CLIENT_SECRET;
  if (!cliente || !segredo) return [];
  return [
    provedorDoGoogle(
      criarAutorizadorGoogle({ cliente, segredo, agora, transportar }),
      transportar,
      ambiente.APP_ORIGEM
        ? {
            cliente,
            segredo,
            retorno: new URL("/api/conexoes/google/seletor/retorno", ambiente.APP_ORIGEM).href,
          }
        : undefined,
      ambiente.GOOGLE_DRIVE_AMPLO === "sim",
    ),
  ];
}
