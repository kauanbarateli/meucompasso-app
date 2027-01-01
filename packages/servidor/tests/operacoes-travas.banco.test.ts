/** Quem segura o contador da pessoa não faz a operação perder o que já tem, nem cruzar travas. */
import { setTimeout as pausar } from "node:timers/promises";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { Pessoa } from "../../testes/ambiente.ts";
import { type Contexto, travarContadorDeMudancas } from "../modulo.ts";
import { criarExecutor } from "../trabalhos.ts";
import { abrirOperacoes, type Cena, CONTEUDO, confirmada, detalhe } from "./operacoes-apoio.ts";

const DIA = 24 * 60 * 60_000;
/** Além do `lock_timeout` de 5 s que o banco dá a cada transação. */
const ALEM_DO_PRAZO_DA_TRAVA = 6_000;

/** Para uma vez quem passar por aqui, até o teste soltar. */
function portao() {
  let armado = false;
  let chegar = () => {};
  let soltar = () => {};
  const chegou = new Promise<void>((pronto) => {
    chegar = pronto;
  });
  const solto = new Promise<void>((pronto) => {
    soltar = pronto;
  });
  return {
    armar: () => {
      armado = true;
    },
    chegou,
    soltar: () => soltar(),
    async passar() {
      if (!armado) return;
      armado = false;
      chegar();
      await solto;
    },
  };
}

let cena: Cena;
let a: Pessoa;
/** Entre gravar "em andamento" e conferir de novo para enviar. */
let decidida = portao();
/** Entre conferir para enviar e chamar o provedor. */
let conferida = portao();
beforeAll(async () => {
  cena = await abrirOperacoes({
    async depoisDeGravar(devolvido) {
      if ((devolvido as { acao?: string } | null)?.acao === "executar") await decidida.passar();
      if (devolvido === true) await conferida.passar();
    },
  });
  // Como o Assistente: cada aviso de situação pega o contador da pessoa.
  cena.operacoes.observar(async (contexto) => {
    await travarContadorDeMudancas(contexto);
  });
});
beforeEach(async () => {
  await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
  a = await cena.ambiente.pessoa();
  cena.novoSimulador({ gravaAteMs: 0 });
  decidida = portao();
  conferida = portao();
});
afterAll(async () => {
  await cena?.ambiente.fechar();
});

const nova = () => confirmada(cena, a, { conteudo: { ...CONTEUDO, observed_version: null } });

/** Outra gravação da pessoa, parada com o contador na mão; ao soltar, ainda faz o que se pedir. */
async function segurarContador(depois?: (contexto: Contexto) => Promise<unknown>) {
  let soltar = () => {};
  let pegar = () => {};
  const solto = new Promise<void>((pronto) => {
    soltar = pronto;
  });
  const preso = new Promise<void>((pronto) => {
    pegar = pronto;
  });
  const fim = cena.ambiente.banco.comoPessoa(a.titular, async (banco) => {
    const contexto = { banco, titular: a.titular } as Contexto;
    await travarContadorDeMudancas(contexto);
    pegar();
    await solto;
    await depois?.(contexto);
  });
  await preso;
  return {
    soltar: () => {
      soltar();
      return fim;
    },
  };
}

/** A mesma gravação pede a linha da operação, como quem decide sobre ela. */
const pedirOperacao = (id: string) => (contexto: Contexto) =>
  sql`SELECT 1 FROM external_operations WHERE owner_id = ${a.titular} AND id = ${id} FOR UPDATE`
    .execute(contexto.banco)
    .then(() => {});

/** Espera a fila parar numa trava, e mais do que o banco leva para procurar impasse. */
async function filaParadaNaTrava() {
  await expect
    .poll(async () => {
      const [linha] = await cena.ambiente.comoAdmin<{ paradas: number }>(
        `SELECT count(*)::int AS paradas FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      return linha?.paradas;
    })
    .toBeGreaterThan(0);
  // Com o impasse, quem cai passa a ser quem pede agora, e o teste o vê.
  await pausar(1_500);
}

it("com o contador preso por mais de 5 s antes do envio, a operação segue e chama uma vez", {
  timeout: 30_000,
}, async () => {
  decidida.armar();
  const id = await nova();
  const fila = cena.executar();
  await decidida.chegou;
  const outra = await segurarContador();
  decidida.soltar();
  const ate = Date.now() + ALEM_DO_PRAZO_DA_TRAVA;
  while (!cena.simulador.chamadas.length && Date.now() < ate) await pausar(50);
  await outra.soltar();
  await fila;

  expect(cena.simulador.chamadas).toHaveLength(1);
  expect((await detalhe(a, id)).status).toBe("done");
});

it.each([
  ["responde", "done", null],
  ["limite_de_uso", "proposed", "rate_limited"],
] as const)(
  "com o contador preso ao gravar a resposta (%s), o desfecho fica e não há outra chamada",
  {
    timeout: 30_000,
  },
  async (comportamento, status, reason) => {
    cena.simulador.programar(comportamento);
    conferida.armar();
    const id = await nova();
    const fila = cena.executar();
    await conferida.chegou;
    const outra = await segurarContador();
    conferida.soltar();
    await pausar(ALEM_DO_PRAZO_DA_TRAVA);
    await outra.soltar();
    await fila;

    expect(cena.simulador.chamadas).toHaveLength(1);
    expect(await detalhe(a, id)).toMatchObject({ status, reason });
  },
);

it("quem segura o contador e pede a operação não cruza com a gravação do desfecho", async () => {
  let responder = () => {};
  cena.simulador.programar({
    esperar: new Promise<void>((pronto) => {
      responder = pronto;
    }),
  });
  const id = await nova();
  const fila = cena.executar();
  await expect.poll(() => cena.simulador.chamadas.length).toBe(1);
  const outra = await segurarContador(pedirOperacao(id));
  responder();
  await filaParadaNaTrava();

  await expect(outra.soltar()).resolves.toBeUndefined();
  await fila;
  expect((await detalhe(a, id)).status).toBe("done");
});

it("a limpeza diária não cruza com quem segura o contador e pede a operação", async () => {
  const id = await nova();
  await cena.ambiente.comoAdmin("UPDATE jobs SET status = 'failed', attempts = 8");
  cena.ambiente.relogio.avancar(32 * DIA);
  const outra = await segurarContador(pedirOperacao(id));
  const limpeza = criarExecutor(cena.ambiente.fontes).limpar();
  await filaParadaNaTrava();

  await expect(outra.soltar()).resolves.toBeUndefined();
  await limpeza;
  const [linha] = await cena.ambiente.comoAdmin<{ status: string }>(
    "SELECT status FROM external_operations WHERE id = $1",
    [id],
  );
  expect(linha?.status).toBe("canceled");
});

it("a desistência da fila não cruza com quem segura o contador e pede a operação", {
  timeout: 60_000,
}, async () => {
  cena.simulador.programar("grava_sem_responder");
  cena.simulador.programarConferencia("nao_sabe");
  const id = await nova();
  await cena.executar();
  // A conferência passa a falhar em toda tentativa: na oitava, a fila desiste.
  await cena.ambiente.comoAdmin(`
    CREATE FUNCTION quebrar() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'quebrado de propósito'; END $$;
    CREATE TRIGGER quebrar BEFORE UPDATE ON external_operations
      FOR EACH ROW WHEN (NEW.status = 'uncertain' AND NEW.claim_until IS NOT NULL)
      EXECUTE FUNCTION quebrar();
  `);
  try {
    for (let vez = 0; vez < 7; vez++) {
      cena.ambiente.relogio.avancar(DIA);
      await cena.executar();
    }
    cena.ambiente.relogio.avancar(DIA);
    const outra = await segurarContador(pedirOperacao(id));
    const fila = cena.executar();
    // A primeira transação da tentativa desiste do contador em 5 s; a da falha vem em seguida.
    await pausar(ALEM_DO_PRAZO_DA_TRAVA);
    await filaParadaNaTrava();

    await expect(outra.soltar()).resolves.toBeUndefined();
    await fila;
    expect((await detalhe(a, id)).status).toBe("manual_review");
  } finally {
    await cena.ambiente.comoAdmin(
      "DROP TRIGGER quebrar ON external_operations; DROP FUNCTION quebrar",
    );
  }
});
