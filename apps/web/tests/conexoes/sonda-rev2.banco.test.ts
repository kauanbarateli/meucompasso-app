/** REV2-FN-07 · o que a correção acrescentou: retomada, prazo da exclusão, aviso do conector. */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa, TAREFAS } from "./apoio.ts";

const MINUTO = 60_000;
const DIA = 24 * 60 * MINUTO;
let bancada: Bancada;
beforeEach(async () => {
  bancada = await montarBancada();
});
afterEach(() => bancada?.fechar());

const executar = () => bancada.executor.executar();
const avancar = (ms: number) => bancada.ambiente.relogio.avancar(ms);
const agora = () => Date.parse(bancada.ambiente.relogio.agora());
const falhas = (n: number) => Array.from({ length: n }, () => "falha" as const);
const admin = <T = Record<string, unknown>>(texto: string, valores?: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);
const situacao = async (pessoa: Pessoa, id: Id) =>
  (await bancada.contas(pessoa)).conexoes.find((c) => c.id === id)?.situacao ?? "sumiu";
const contexto = (pessoa: Pessoa, banco: Contexto["banco"]): Contexto => ({
  banco,
  titular: pessoa.titular,
  fuso: fuso("America/Sao_Paulo"),
  agora: bancada.ambiente.relogio.agora(),
});
const naConta = <T>(pessoa: Pessoa, fazer: (c: Contexto) => Promise<T>) =>
  bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) => fazer(contexto(pessoa, banco)));
async function desligar(pessoa: Pessoa, id: Id, versao = 1) {
  const resposta = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: id,
        command: "desconectarServico",
        after: null,
        observed_version: versao,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { connected: { seen: true, next: false } },
      }),
    }),
  );
  return (await resposta.json()).receipt;
}
const vivos = (id: Id) =>
  admin<{ entity_type: string; status: string; quando: Date }>(
    `SELECT entity_type, status, coalesce(run_at, created_at) quando FROM jobs
     WHERE connection_id = $1 AND status IN ('pending','running') ORDER BY 3`,
    [id],
  );
/** Anda até o próximo trabalho desta conexão e executa. Devolve quantos minutos andou. */
async function proximo(id: Id) {
  const [um] = await vivos(id);
  if (!um) return null;
  const falta = Math.max(0, um.quando.getTime() - agora());
  avancar(falta);
  await executar();
  return Math.round(falta / MINUTO);
}
/** O processo morre depois de o provedor responder: a posse fica aberta. */
async function morrerDepoisDe(provedor: "agenda" | "tarefas", operacao: "renovar" | "revogar") {
  const { comoPessoa } = bancada.ambiente.banco;
  const p = bancada[provedor] as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>;
  const original = p[operacao] as (...x: unknown[]) => Promise<unknown>;
  let chamou = false;
  p[operacao] = async (...x) => {
    chamou = true;
    return original(...x);
  };
  bancada.ambiente.banco.comoPessoa = (async (titular: Id, t: never) => {
    if (chamou) throw new Error("processo morreu");
    return comoPessoa(titular, t);
  }) as typeof comoPessoa;
  await executar();
  bancada.ambiente.banco.comoPessoa = comoPessoa;
  p[operacao] = original;
  expect(chamou).toBe(true);
}

it("N3 · a posse da revogação vence e a exclusão retoma: um trabalho vivo só", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  bancada.agenda.programar("revogar", ...falhas(200));
  await desligar(a, id);
  await morrerDepoisDe("agenda", "revogar");
  expect((await vivos(id)).map((v) => v.status)).toEqual(["running"]);
  avancar(5 * MINUTO + 1);
  await naConta(a, bancada.conexoes.prepararExclusao);
  const logo = (await vivos(id)).length;
  const antes = bancada.agenda.chamadas.revogar;
  await executar();
  const chamadas = bancada.agenda.chamadas.revogar - antes;
  const depois = (await vivos(id)).length;
  for (let i = 0; i < 6; i += 1) await proximo(id);
  expect({ logo, chamadas, depois, seguem: (await vivos(id)).length }).toEqual({
    logo: 1,
    chamadas: 1,
    depois: 1,
    seguem: 1,
  });
});

it("N4 · reconectar uma conta ativa com o provedor fora: uma chamada por rodada", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, TAREFAS)).conexao as Id;
  await bancada.conectar(a, TAREFAS, { reconectar: id });
  await bancada.conectar(a, TAREFAS, { reconectar: id });
  const logo = (await vivos(id)).length;
  bancada.tarefas.programar("renovar", ...falhas(200));
  avancar(59 * MINUTO);
  const rodadas: number[] = [];
  for (let i = 0; i < 5; i += 1) {
    const antes = bancada.tarefas.chamadas.renovar;
    await executar();
    rodadas.push(bancada.tarefas.chamadas.renovar - antes);
    avancar(6 * 60 * MINUTO);
  }
  expect({ logo, rodadas, seguem: (await vivos(id)).length }).toEqual({
    logo: 1,
    rodadas: [1, 1, 1, 1, 1],
    seguem: 1,
  });
});

it("N9 · autorização da mesma conta que volta depois da desconexão: nada fica vivo na origem", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta("conta-1") });
  await desligar(a, id);
  await executar();
  expect(await situacao(a, id)).toBe("sumiu");
  const trocas = bancada.agenda.chamadas.trocar;
  const fim = await bancada.concluir(a, AGENDA, volta);
  await executar();
  avancar(DIA);
  await executar();
  const acesso = bancada.agenda.emitidas.at(-2) as string;
  expect({
    resultado: fim.resultado,
    trocou: bancada.agenda.chamadas.trocar - trocas,
    viva: bancada.agenda.aceita(acesso),
  }).toEqual({ resultado: "descartado", trocou: 1, viva: false });
});

it("N10 · reconectar troca a credencial: a anterior também morre ao desconectar", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const primeiro = bancada.agenda.emitidas.at(-2) as string;
  await bancada.conectar(a, AGENDA, { reconectar: id });
  await desligar(a, id, 2);
  await executar();
  expect(await situacao(a, id)).toBe("sumiu");
  expect(bancada.agenda.aceita(primeiro)).toBe(false);
});
