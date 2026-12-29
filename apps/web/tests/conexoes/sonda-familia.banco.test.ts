/**
 * REV2-FN-07 · toda credencial que a origem emitiu vira conexão ou vai para a revogação.
 * Cada caso provoca um caminho, desconecta o que tiver sobrado, deixa a fila andar três dias
 * e pergunta à origem se ainda aceita alguma credencial.
 */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import type { Contexto } from "@app/servidor/modulo";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
const admin = <T = Record<string, unknown>>(texto: string, valores?: unknown[]) =>
  bancada.ambiente.comoAdmin<T>(texto, valores);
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

async function encerrar(pessoa: Pessoa) {
  const linhas = await admin<{ id: Id; version: number }>(
    "SELECT id, version FROM connections WHERE owner_id = $1 AND status <> 'disconnected'",
    [pessoa.titular],
  );
  for (const { id, version } of linhas) await desligar(pessoa, id, version);
  for (let i = 0; i < 3; i += 1) {
    await executar();
    avancar(DIA);
  }
  expect((await bancada.contas(pessoa)).conexoes).toEqual([]);
}
const vivas = () =>
  bancada.agenda.emitidas.filter((x) => x.includes("-acesso-") && bancada.agenda.aceita(x)).length;

/** A próxima gravação depois de a origem responder falha uma vez, como um banco fora do ar. */
function falharAoGravarDepoisDe(provedor: object, operacao: "trocar" | "renovar") {
  const p = provedor as Record<string, (...x: unknown[]) => Promise<unknown>>;
  const original = p[operacao] as (...x: unknown[]) => Promise<unknown>;
  const { comoPessoa } = bancada.ambiente.banco;
  let falhar = false;
  p[operacao] = async (...x) => {
    const r = await original(...x);
    falhar = true;
    p[operacao] = original;
    return r;
  };
  bancada.ambiente.banco.comoPessoa = (async (titular: Id, t: never) => {
    if (!falhar) return comoPessoa(titular, t);
    bancada.ambiente.banco.comoPessoa = comoPessoa;
    throw new Error("banco fora do ar");
  }) as typeof comoPessoa;
}

/** Serviço que gira a renovação e, como na RFC 7009, responde 200 a credencial velha. */
function provedorEstrito() {
  const valendo = new Set<string>();
  const espera = { atual: null as Promise<void> | null };
  let n = 0;
  let renovou = 0;
  const trocar = bancada.tarefas.trocar;
  Object.assign(bancada.tarefas, {
    async trocar(...p: Parameters<typeof trocar>) {
      const r = await trocar(...p);
      if (r.situacao === "concedido" && r.renovacao) valendo.add(r.renovacao);
      return r;
    },
    async renovar(velha: string) {
      renovou += 1;
      await espera.atual;
      if (!valendo.delete(velha)) return { situacao: "precisa_reconectar", motivo: "expirada" };
      n += 1;
      valendo.add(`segredo-simulado-renovacao-${n}`);
      return {
        situacao: "renovado",
        acesso: `segredo-simulado-acesso-${n}`,
        renovacao: `segredo-simulado-renovacao-${n}`,
        validadeSegundos: 3600,
      };
    },
    async revogar({ renovacao }: { renovacao: string | null }) {
      if (renovacao) valendo.delete(renovacao);
    },
  });
  return { valendo, espera, renovou: () => renovou };
}

it("F1 · conta em exclusão enquanto o código é trocado", async () => {
  const a = await bancada.pessoa();
  const espera = Promise.withResolvers<void>();
  bancada.agenda.programar("trocar", { esperar: espera.promise });
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta() });
  const fim = bancada.concluir(a, AGENDA, volta);
  await vi.waitFor(() => expect(bancada.agenda.chamadas.trocar).toBe(1));
  const pronta = await naConta(a, bancada.conexoes.prepararExclusao);
  espera.resolve();
  expect((await fim).resultado).toBe("descartado");
  expect(pronta).toBe(false);
  await encerrar(a);
  expect(await naConta(a, bancada.conexoes.prepararExclusao)).toBe(true);
  expect(vivas()).toBe(0);
});

it("F2 · desconectar o alvo da reconexão enquanto o código é trocado", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, AGENDA)).conexao as Id;
  const espera = Promise.withResolvers<void>();
  bancada.agenda.programar("trocar", { esperar: espera.promise });
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA, id), { conta: conta() });
  const fim = bancada.concluir(a, AGENDA, volta);
  await vi.waitFor(() => expect(bancada.agenda.chamadas.trocar).toBe(2));
  await desligar(a, id);
  espera.resolve();
  expect((await fim).resultado).toBe("descartado");
  await encerrar(a);
  expect(vivas()).toBe(0);
});

it("F3 · a pessoa não concedeu nenhuma das permissões", async () => {
  const a = await bancada.pessoa();
  const fim = await bancada.conectar(a, AGENDA, { escopos: [] });
  expect(fim.resultado).toBe("sem_permissoes");
  await encerrar(a);
  expect(vivas()).toBe(0);
});

it("F4 · falha ao gravar depois da troca", async () => {
  const a = await bancada.pessoa();
  const volta = bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta() });
  falharAoGravarDepoisDe(bancada.agenda, "trocar");
  expect((await bancada.concluir(a, AGENDA, volta)).resultado).toBe("indisponivel");
  await encerrar(a);
  expect(vivas()).toBe(0);
});

it("F5 · conectar de novo a conta que já está conectada", async () => {
  const a = await bancada.pessoa();
  await bancada.conectar(a, AGENDA);
  expect((await bancada.conectar(a, AGENDA)).resultado).toBe("conectado");
  await encerrar(a);
  expect(vivas()).toBe(0);
});

it("F6 · renovação em voo quando a pessoa reconecta", async () => {
  const a = await bancada.pessoa();
  const id = (await bancada.conectar(a, TAREFAS)).conexao as Id;
  const { valendo, espera, renovou } = provedorEstrito();
  await bancada.conectar(a, TAREFAS, { reconectar: id });
  const solta = Promise.withResolvers<void>();
  espera.atual = solta.promise;
  avancar(59 * MINUTO);
  const emCurso = executar();
  await vi.waitFor(() => expect(renovou()).toBe(1));
  await bancada.conectar(a, TAREFAS, { reconectar: id });
  solta.resolve();
  await emCurso;
  await encerrar(a);
  expect(valendo.size).toBe(0);
});

it("F7 · renovação em voo quando o conector avisa perda", async () => {
  const a = await bancada.pessoa();
  const { valendo, espera, renovou } = provedorEstrito();
  const id = (await bancada.conectar(a, TAREFAS)).conexao as Id;
  const solta = Promise.withResolvers<void>();
  espera.atual = solta.promise;
  avancar(59 * MINUTO);
  const emCurso = executar();
  await vi.waitFor(() => expect(renovou()).toBe(1));
  const avisou = await naConta(a, (c) =>
    bancada.conexoes.informarOcorrencia(c, id, 1, {
      tipo: "perdeu_autorizacao",
      motivo: "expirada",
    }),
  );
  expect(avisou).toBe(true);
  solta.resolve();
  await emCurso;
  await encerrar(a);
  expect(valendo.size).toBe(0);
});

it("F8 · falha ao gravar depois da renovação", async () => {
  const a = await bancada.pessoa();
  const { valendo } = provedorEstrito();
  await bancada.conectar(a, TAREFAS);
  avancar(59 * MINUTO);
  falharAoGravarDepoisDe(bancada.tarefas, "renovar");
  await executar();
  avancar(MINUTO);
  await executar();
  await encerrar(a);
  expect(valendo.size).toBe(0);
});

it("F9 · controle: sem troca quando o pedido já não vale (exclusão, outra sessão, outra conta)", async () => {
  const [a, b] = [await bancada.pessoa(), await bancada.pessoa()];
  const abrir = async () =>
    bancada.agenda.decidir(await bancada.abrir(a, AGENDA), { conta: conta() });
  const um = await abrir();
  const outra = await a.entrarDeNovo();
  expect((await bancada.concluir(outra, AGENDA, um)).resultado).toBe("pedido_invalido");
  expect((await bancada.concluir(b, AGENDA, um)).resultado).toBe("pedido_invalido");
  await naConta(a, bancada.conexoes.prepararExclusao);
  expect((await bancada.concluir(a, AGENDA, um)).resultado).toBe("pedido_invalido");
  expect(bancada.agenda.chamadas.trocar).toBe(0);
});

it("F0 · controle: conectar, renovar e desconectar não deixa nada vivo, nos dois provedores", async () => {
  const a = await bancada.pessoa();
  const { valendo } = provedorEstrito();
  await bancada.conectar(a, AGENDA);
  await bancada.conectar(a, TAREFAS);
  avancar(59 * MINUTO);
  await executar();
  expect([vivas() > 0, valendo.size]).toEqual([true, 1]);
  await encerrar(a);
  expect([vivas(), valendo.size]).toEqual([0, 0]);
});
