/**
 * Ambiente das suítes com banco: uma base própria por arquivo de teste, o tratador da API no
 * processo, relógio controlado e pessoas sintéticas com sessão de verdade.
 */
import { randomBytes, randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import type { Id } from "@app/base/identificadores";
import { type RelogioControlado, relogioControlado } from "@app/base/relogio";
import { type Fuso, fuso, type Instante, instante } from "@app/base/tempo";
import { type Api, criarApi, type Diagnostico } from "@app/servidor/api";
import { type Banco, criarBanco } from "@app/servidor/banco";
import {
  type CapacidadeDoAplicativo,
  criarIdentidade,
  type Identidade,
} from "@app/servidor/identidade";
import type { LeitorDeConta, ModuloNoServidor, Transacao } from "@app/servidor/modulo";
import { sql } from "kysely";
import pg from "pg";
import { inject } from "vitest";
import type { BancoLocal } from "./banco-local.ts";

/**
 * O banco que as suítes recebem. Os dois campos opcionais só existem no caminho do Neon
 * (`infra/neon`): sem eles, tudo é como no contêiner.
 */
export type BancoDasSuites = BancoLocal & {
  /** Por onde só `app_service` conecta: a conexão compartilhada, como no serviço publicado. */
  hostDoServico?: string;
  /** Base ligada para criar e apagar as bases de teste. Sem ela, `postgres`. */
  bancoDeManutencao?: string;
};

export function conexaoDaSuite(
  modelo: BancoDasSuites,
  usuario: string,
  database: string,
): pg.PoolConfig {
  return {
    host: (usuario === "app_service" && modelo.hostDoServico) || modelo.host,
    port: modelo.porta,
    user: usuario,
    password: modelo.senha,
    database,
  };
}

export const conexaoDeManutencao = (modelo: BancoDasSuites) =>
  conexaoDaSuite(modelo, modelo.usuario, modelo.bancoDeManutencao ?? "postgres");

declare module "vitest" {
  export interface ProvidedContext {
    /** A base modelo, já migrada. */
    banco: BancoDasSuites;
  }
}

export const ORIGEM = "http://localhost:3000";

/**
 * Apaga a linha da conta como a etapa final da exclusão, com o papel dela, sem o resto do fluxo.
 * Para quem quer provar o que o banco leva junto.
 */
export const apagarLinhaDaConta = (banco: Banco, titular: Id) =>
  banco.comoExecutor(async (transacao) => {
    await sql`
      SELECT set_config('role', 'app_eraser', true), set_config('app.owner_id', ${titular}, true)
    `.execute(transacao);
    await sql`SELECT delete_current_account()`.execute(transacao);
  });

export interface ContaNoAmbiente extends LeitorDeConta {
  criar(banco: Transacao, conta: { titular: Id; fuso: Fuso }, agora: Instante): Promise<void>;
}

export interface Resposta {
  status: number;
  // biome-ignore lint/suspicious/noExplicitAny: o teste confere o formato que veio.
  corpo: any;
  cabecalhos: Headers;
}

export interface Pessoa {
  titular: Id;
  cookie: string;
  /** O que a tela desta conta manda em todo pedido: a sessão e a conta para a qual foi montada. */
  cabecalhos: Record<"cookie" | "x-app-account", string>;
  /** Envelope completo, com identificadores novos; o que vier em `dados` substitui. */
  envelope(comando: string, dados?: Record<string, unknown>): Record<string, unknown>;
  enviar(envelope: unknown): Promise<Resposta>;
  comando(comando: string, dados?: Record<string, unknown>): Promise<Resposta>;
  consulta(nome: string, parametros?: Record<string, string>): Promise<Resposta>;
}

export interface Ambiente {
  api: Api;
  banco: Banco;
  identidade: Identidade;
  relogio: RelogioControlado;
  diagnosticos: Diagnostico[];
  novoId(): Id;
  pessoa(dados?: { fuso?: string }): Promise<Pessoa>;
  /** Consulta como superusuário, para o teste conferir o que ficou gravado. */
  comoAdmin<T = Record<string, unknown>>(texto: string, valores?: unknown[]): Promise<T[]>;
  /** Para montar uma API com outra peça: outro papel de conexão, outra sessão. */
  configuracao: (usuario: string) => pg.PoolConfig;
  fontes: Parameters<typeof criarApi>[0];
  fechar(): Promise<void>;
}

export async function abrirAmbiente(opcoes: {
  modulos: readonly ModuloNoServidor[];
  conta: ContaNoAmbiente;
  capacidadesDosAplicativos?: readonly CapacidadeDoAplicativo[];
}): Promise<Ambiente> {
  const modelo = inject("banco");
  const base = `teste_${randomBytes(6).toString("hex")}`;
  const configuracao = (usuario: string) => conexaoDaSuite(modelo, usuario, base);

  const fundacao = new pg.Client(conexaoDeManutencao(modelo));
  await fundacao.connect();
  await fundacao.query(`CREATE DATABASE ${base} TEMPLATE ${modelo.banco} OWNER app_migrator`);
  const admin = new pg.Pool({ ...configuracao(modelo.usuario), max: 3 });
  // Apagar a base no fim derruba a conexão que ainda estiver se fechando.
  admin.on("error", () => {});
  admin.on("connect", (conexao) => conexao.on("error", () => {}));

  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  const ids = criarGeradorDeIds({
    relogio,
    preencherComAleatorios: randomFillSync,
  });
  const banco = criarBanco({ ...configuracao("app_service"), max: 10 });
  const segredo = randomBytes(32).toString("hex");
  const identidade = criarIdentidade({
    conexoes: banco.conexoes,
    segredo,
    origem: ORIGEM,
    capacidadesDosAplicativos: opcoes.capacidadesDosAplicativos,
  });
  const diagnosticos: Diagnostico[] = [];
  const fontes = {
    banco,
    sessoes: identidade,
    conta: opcoes.conta,
    modulos: opcoes.modulos,
    relogio,
    ids,
    origem: ORIGEM,
    chave: segredo,
    registrar: (registro: Diagnostico) => diagnosticos.push(registro),
  };
  const api = criarApi(fontes);

  async function chamar(pedido: Request): Promise<Resposta> {
    const resposta = await api.tratar(pedido);
    return { status: resposta.status, corpo: await resposta.json(), cabecalhos: resposta.headers };
  }

  async function pessoa({ fuso: regiao = "America/Sao_Paulo" } = {}): Promise<Pessoa> {
    const email = `${randomBytes(8).toString("hex")}@exemplo.invalid`;
    const senha = randomBytes(12).toString("hex");
    const titular = await identidade.criarAcesso({ nome: "Pessoa Sintética", email, senha });
    await banco.comoPessoa(titular, (transacao) =>
      opcoes.conta.criar(transacao, { titular, fuso: fuso(regiao) }, relogio.agora()),
    );
    const cookie = await identidade.entrar({ email, senha });
    const cabecalhos = { cookie, "x-app-account": titular as string };

    const envelope: Pessoa["envelope"] = (comando, dados = {}) => ({
      contract: "sync/v1",
      command: comando,
      operation_id: ids.novo(),
      entity_id: ids.novo(),
      observed_version: null,
      after: null,
      changes: {},
      created_at: relogio.agora(),
      ...dados,
    });
    const enviar: Pessoa["enviar"] = (corpo) =>
      chamar(
        new Request(`${ORIGEM}/api/v1/comandos`, {
          method: "POST",
          headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify(corpo),
        }),
      );

    return {
      titular,
      cookie,
      cabecalhos,
      envelope,
      enviar,
      comando: (comando, dados) => enviar(envelope(comando, dados)),
      consulta: (nome, parametros = {}) =>
        chamar(
          new Request(`${ORIGEM}/api/v1/consultas/${nome}?${new URLSearchParams(parametros)}`, {
            headers: cabecalhos,
          }),
        ),
    };
  }

  return {
    api,
    banco,
    identidade,
    relogio,
    diagnosticos,
    fontes,
    novoId: () => ids.novo(),
    pessoa,
    async comoAdmin<T>(texto: string, valores: unknown[] = []) {
      const { rows } = await admin.query(texto, valores);
      return rows as T[];
    },
    configuracao,
    async fechar() {
      await banco.fechar();
      await admin.end();
      await fundacao.query(`DROP DATABASE IF EXISTS ${base} WITH (FORCE)`);
      await fundacao.end();
    },
  };
}
