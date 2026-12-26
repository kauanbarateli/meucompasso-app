/** Junta os módulos, o banco e a identidade na API e na fila. Regra não mora aqui. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import type { Relogio } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { criarCofreNoServidor } from "@app/cofre/servidor";
import { contaNoServidor } from "@app/conta/servidor";
import { type Api, criarApi, type FontesDaApi, recusarPorVersao } from "@app/servidor/api";
import { type Banco, criarBanco } from "@app/servidor/banco";
import { criarIdentidade, type Identidade, type Sessao } from "@app/servidor/identidade";
import { criarExecutor, type Executor } from "@app/servidor/trabalhos";
import { tarefasNoServidor } from "@app/tarefas/servidor";
// Com a extensão, o Node sem o Next também resolve: o roteiro da autorização monta a rota.
import { after } from "next/server.js";
import { exigidos } from "../legal/textos.ts";
import { CAPACIDADES_DOS_APLICATIVOS } from "./aplicativos.ts";

export const CONTA = contaNoServidor;
export function cofreLiberado(titular: string): boolean {
  return (process.env.COFRE_CONTAS_DE_TESTE ?? "")
    .split(",")
    .some((id) => id.trim().toLowerCase() === titular);
}

export const MODULOS = [
  contaNoServidor,
  tarefasNoServidor,
  criarCofreNoServidor(cofreLiberado),
] as const;
/** O app instalado mais antigo que o serviço ainda atende. Só muda aqui. */
export const VERSOES_MINIMAS = { app: "0.1.0", contrato: 1 } as const;

function exigirAmbiente(nome: string): string {
  const valor = process.env[nome];
  if (!valor) throw new Error(`Falta a variável de ambiente ${nome}.`);
  return valor;
}

interface Montagem {
  api: Api;
  fontes: FontesDaApi;
  /**
   * A mesma API para a primeira pintura, com a sessão que ela já leu: a conta continua
   * conferida, e a sessão não é lida de novo. Só para o pedido de que a sessão saiu.
   */
  apiDaPintura: (sessao: Sessao) => Api;
  executor: Executor;
  identidade: Identidade;
  banco: Banco;
  relogio: Relogio;
  origem: string;
}

function montar(): Montagem {
  // O endereço é o do papel do serviço. Com o papel que migra, a API recusa atender.
  const connectionString = exigirAmbiente("BANCO_SERVICO_URL");
  const banco = criarBanco({ connectionString });
  const origem = exigirAmbiente("APP_ORIGEM");
  const relogio = { agora: () => instante(new Date().toISOString()) };
  const identidade = criarIdentidade({
    conexoes: banco.conexoes,
    segredo: exigirAmbiente("SESSAO_SEGREDO"),
    origem,
    capacidadesDosAplicativos: CAPACIDADES_DOS_APLICATIVOS,
  });
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const chave = exigirAmbiente("RECIBO_CHAVE");
  const registrar = (registro: object) => console.log(JSON.stringify(registro));
  const executor = criarExecutor({
    // Cada trabalho segura uma conexão enquanto roda: à parte, para não faltar a quem pede.
    // Cabem os cinco de cada módulo e a tomada.
    banco: criarBanco({ connectionString, max: MODULOS.length * 5 + 1 }),
    conta: CONTA,
    modulos: MODULOS,
    relogio,
    ids,
    chave,
    registrar,
  });
  const fontes = {
    aceitesExigidos: exigidos(),
    banco,
    sessoes: identidade,
    conta: CONTA,
    modulos: MODULOS,
    relogio,
    ids,
    origem,
    chave,
    registrar,
    gatilho: () => after(() => executor.disparar()),
    versoesMinimas: VERSOES_MINIMAS,
  };
  const api = criarApi(fontes);
  const apiDaPintura = (sessao: Sessao) =>
    criarApi({ ...fontes, sessoes: { sessaoDe: async () => sessao } });
  return { api, fontes, apiDaPintura, executor, identidade, banco, relogio, origem };
}

let montada: Montagem | null = null;

/** Montada no primeiro pedido: compilar a aplicação não exige ambiente nenhum. */
export function montagem(): Montagem {
  montada ??= montar();
  return montada;
}

export const api = (): Api => montagem().api;

export const atenderAgendador = async (pedido: Request) =>
  recusarPorVersao(pedido, VERSOES_MINIMAS) ??
  montagem().executor.atender(pedido, process.env.CRON_SECRET);
