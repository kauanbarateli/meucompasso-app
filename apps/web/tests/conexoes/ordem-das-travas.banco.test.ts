/**
 * Quem grava em Conexões trava primeiro o contador do titular. O comando já fazia assim: quem
 * fazia o contrário esperava o comando, e o comando esperava por ele.
 */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { type Contexto, travarContadorDeMudancas } from "@app/servidor/modulo";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AGENDA, type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
beforeEach(async () => {
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  bancada = await montarBancada(undefined, [provedorDoGoogle(google, google.transportar)]);
});
afterEach(() => bancada?.fechar());

const admin = <T = Record<string, unknown>>(texto: string, valores?: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);
const contexto = (titular: Id, banco: Contexto["banco"]): Contexto => ({
  banco,
  titular,
  fuso: fuso("America/Sao_Paulo"),
  agora: bancada.ambiente.relogio.agora(),
});
const naConta = <T>(pessoa: Pessoa, fazer: (c: Contexto) => Promise<T>) =>
  bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    fazer(contexto(pessoa.titular, banco)),
  );

async function ligada(servico = AGENDA) {
  const pessoa = await bancada.pessoa();
  const endereco = await bancada.abrir(pessoa, servico);
  const provedor = servico === AGENDA ? bancada.agenda : google;
  const volta = provedor.decidir(endereco, { conta: conta() });
  const id = (await bancada.concluir(pessoa, servico, volta)).conexao as Id;
  const versao = (await bancada.contas(pessoa)).conexoes[0]?.version as number;
  // A linha do contador já existe: assim a espera por ela é em fila.
  await naConta(pessoa, travarContadorDeMudancas);
  return { pessoa, id, versao };
}

async function desconectar(pessoa: Pessoa, id: Id, versao: number) {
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
  return ((await resposta.json()) as { receipt?: { result: string } }).receipt?.result;
}

async function esperarNaTrava(quantos: number) {
  for (let i = 0; i < 200; i += 1) {
    const [linha] = await admin<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if ((linha?.n ?? 0) >= quantos) return;
    await new Promise((ok) => setTimeout(ok, 25));
  }
  throw new Error(`Menos de ${quantos} à espera.`);
}

/**
 * Com o contador preso, o comando entra na fila por ele e o outro lado vem atrás. Solto o
 * contador, o comando anda primeiro: se o outro já segurar algo que ele quer, os dois param.
 */
async function emFila<A, B>(titular: Id, comando: () => Promise<A>, outro: () => Promise<B>) {
  let soltar = () => {};
  const solto = new Promise<void>((ok) => {
    soltar = ok;
  });
  let avisar = () => {};
  const preso = new Promise<void>((ok) => {
    avisar = ok;
  });
  const contador = bancada.ambiente.banco.comoPessoa(titular, async (banco) => {
    await travarContadorDeMudancas(contexto(titular, banco));
    avisar();
    await solto;
  });
  await preso;
  let primeiro: Promise<A>;
  let segundo: Promise<B>;
  try {
    primeiro = comando();
    await esperarNaTrava(1);
    segundo = outro();
    await esperarNaTrava(2);
  } finally {
    soltar();
    await contador;
  }
  return Promise.allSettled([primeiro, segundo]);
}

const doBanco = () =>
  bancada.ambiente.diagnosticos.flatMap(
    (d) => /"sqlstate":"([0-9A-Z]{5})"/.exec(JSON.stringify(d))?.[1] ?? [],
  );

it("o trabalho não segura a própria linha enquanto espera o contador", async () => {
  const { pessoa, id, versao } = await ligada();
  bancada.ambiente.relogio.avancar(59 * 60_000);

  const [comando, fila] = await emFila(
    pessoa.titular,
    () => desconectar(pessoa, id, versao),
    () => bancada.executor.executar(),
  );

  const falhas = await admin(
    "SELECT entity_type, error_code FROM jobs WHERE error_code IS NOT NULL",
  );
  expect(
    { comando, fila: fila.status, banco: doBanco(), falhas },
    `banco=${doBanco().join(",")} falhas=${JSON.stringify(falhas)}`,
  ).toEqual({
    comando: { status: "fulfilled", value: "applied" },
    fila: "fulfilled",
    banco: [],
    falhas: [],
  });
});

it("a volta da autorização não segura a conta enquanto espera o contador", async () => {
  const { pessoa, id, versao } = await ligada();
  const volta = bancada.agenda.decidir(await bancada.abrir(pessoa, AGENDA, id), {
    conta: conta(),
  });

  const [comando, retorno] = await emFila(
    pessoa.titular,
    () => desconectar(pessoa, id, versao),
    () => bancada.concluir(pessoa, AGENDA, volta),
  );

  expect(comando).toEqual({ status: "fulfilled", value: "applied" });
  // Cancelada pela desconexão. Numa parada entre os dois, voltaria "indisponivel".
  expect(retorno).toMatchObject({ status: "fulfilled", value: { resultado: "descartado" } });
  expect(doBanco(), `banco=${doBanco().join(",")}`).toEqual([]);
});

it("a preparação da exclusão não segura a conta enquanto espera o contador", async () => {
  // Só a conta do Google leva eventos ao sair, e é por eles que a preparação chega ao diário.
  const { pessoa, id, versao } = await ligada("google");

  const [comando, preparo] = await emFila(
    pessoa.titular,
    () => desconectar(pessoa, id, versao),
    () => naConta(pessoa, bancada.conexoes.prepararExclusao),
  );

  expect(comando).toEqual({ status: "fulfilled", value: "applied" });
  expect(preparo.status, String((preparo as PromiseRejectedResult).reason)).toBe("fulfilled");
});

it("a limpeza pelo prazo não segura a conta enquanto espera o contador", async () => {
  const { pessoa, id, versao } = await ligada();

  const [comando, limpeza] = await emFila(
    pessoa.titular,
    () => desconectar(pessoa, id, versao),
    () =>
      naConta(pessoa, async (c) => bancada.conexoes.modulo.excluidos?.apagarAnteriores(c, c.agora)),
  );

  expect(comando).toEqual({ status: "fulfilled", value: "applied" });
  expect(limpeza.status, String((limpeza as PromiseRejectedResult).reason)).toBe("fulfilled");
});
