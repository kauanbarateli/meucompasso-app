import type { ProvedorSimulado } from "@app/conectores/simulador-autorizacao";
import type { Provedor } from "@app/conexoes/servidor";

export type ProvedorDeDesenvolvimento = Provedor & { autorizador: ProvedorSimulado };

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
