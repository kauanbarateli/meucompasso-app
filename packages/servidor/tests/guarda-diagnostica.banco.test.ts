import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type Ambiente, apagarLinhaDaConta } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import {
  criarEntregaDiagnostica,
  criarGuardaDiagnostica,
  type Diagnostico,
} from "../diagnostico.ts";
import { abrirAnotacoes } from "./apoio.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
afterAll(() => ambiente?.fechar());

let sequencia = 0;
function falha(): Diagnostico {
  sequencia++;
  return {
    evento: "consulta",
    canal: "web",
    nome: null,
    codigo: "indisponivel",
    duracao_ms: 20,
    request_id: `00000000-0000-7000-8000-${sequencia.toString().padStart(12, "0")}`,
  };
}

describe("guarda e alertas da operação", () => {
  it("abre um alerta no quinto erro e só volta a alertar depois do fim do episódio", async () => {
    const enviarAlerta = vi.fn();
    const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {}, enviarAlerta });
    const inicio = Date.parse("2026-12-26T15:00:00.000Z");
    const gravar = (minuto: number) => {
      const agora = instante(new Date(inicio + minuto * 60_000).toISOString());
      return guarda.gravar([{ registro: falha(), observadoEm: agora }], agora);
    };
    for (let i = 0; i < 4; i++) await gravar(i);
    expect(enviarAlerta).not.toHaveBeenCalled();
    await gravar(4);
    expect(enviarAlerta).toHaveBeenCalledWith({
      codigo: "erros_do_servidor",
      contagem: 5,
      horario: "2026-12-26T15:04:00.000Z",
    });
    await gravar(4);
    expect(enviarAlerta).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 5; i++) await gravar(20);
    expect(enviarAlerta).toHaveBeenCalledTimes(2);
  });

  it("localiza pelo pedido, esconde vencidos e apaga ao completar 30 dias", async () => {
    const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {} });
    const registro = falha();
    const criado = instante("2026-10-01T00:00:00.000Z");
    const antes = instante("2026-10-30T23:59:59.999Z");
    const corte = instante("2026-10-31T00:00:00.000Z");
    await guarda.gravar([{ registro, observadoEm: criado }], criado);
    expect(await guarda.localizar(registro.request_id, antes)).toMatchObject([{ registro }]);
    expect(await guarda.localizar(registro.request_id, corte)).toEqual([]);
    await guarda.limpar(corte);
    expect(await guarda.localizar(registro.request_id, antes)).toHaveLength(1);
    await guarda.limpar(instante("2026-11-01T00:00:00.000Z"));
    expect(await guarda.localizar(registro.request_id, antes)).toEqual([]);
  });
});

it("mantém o evento, mas perde a correspondência quando a conta é excluída", async () => {
  const pessoa = await ambiente.pessoa();
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {} });
  const registro = falha();
  const agora = instante("2026-12-26T16:00:00.000Z");
  const [conta] = await ambiente.comoAdmin<{ referencia: string }>(
    "SELECT diagnostic_ref AS referencia FROM accounts WHERE owner_id = $1",
    [pessoa.titular],
  );
  expect(conta?.referencia).toMatch(/^[a-f0-9-]{36}$/);
  await expect(
    ambiente.banco.comoExecutor((transacao) =>
      sql`SELECT diagnostic_ref FROM accounts`.execute(transacao),
    ),
  ).rejects.toMatchObject({ code: "42501" });

  await guarda.gravar([{ registro, observadoEm: agora, titular: pessoa.titular }], agora);
  expect(JSON.stringify(await pessoa.consulta("listaDeAnotacoes"))).not.toContain(
    conta?.referencia,
  );
  const [evento] = await guarda.localizar(registro.request_id, agora);
  expect(evento?.registro.account_ref).toBe(conta?.referencia);
  expect(JSON.stringify(evento)).not.toContain(pessoa.titular);

  await apagarLinhaDaConta(ambiente.banco, pessoa.titular);
  expect(
    await ambiente.comoAdmin("SELECT owner_id FROM accounts WHERE diagnostic_ref = $1", [
      conta?.referencia,
    ]),
  ).toEqual([]);
  expect(await guarda.localizar(registro.request_id, agora)).toEqual([evento]);
});

it("avisa uma vez quando há trabalho vencido há uma hora", async () => {
  const pessoa = await ambiente.pessoa();
  const id = crypto.randomUUID();
  const enviarAlerta = vi.fn();
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {}, enviarAlerta });
  const inicio = instante("2026-12-26T17:00:00.000Z");
  await ambiente.comoAdmin(
    "INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at) VALUES ($1,$2,'anotacoes','anotacao',$2,$3)",
    [pessoa.titular, id, inicio],
  );
  await guarda.conferirFila(instante("2026-12-26T17:59:59.999Z"));
  expect(enviarAlerta).not.toHaveBeenCalled();
  const agora = instante("2026-12-26T18:00:00.000Z");
  await guarda.conferirFila(agora);
  await guarda.conferirFila(agora);
  expect(enviarAlerta).toHaveBeenCalledExactlyOnceWith({
    codigo: "fila_atrasada",
    contagem: 1,
    horario: agora,
  });
});

it("responde com o código do pedido antes de um destino demorado e depois permite localizá-lo", async () => {
  const pessoa = await ambiente.pessoa();
  const relogio = ambiente.fontes.relogio;
  const catalogo = { consulta: new Set(["listaDeAnotacoes"]), modulo: new Set(["anotacoes"]) };
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo });
  const tarefas: (() => Promise<void>)[] = [];
  const destino = Promise.withResolvers<void>();
  const entrega = criarEntregaDiagnostica({
    relogio,
    depois: (tarefa) => tarefas.push(tarefa),
    async salvar(registros) {
      await destino.promise;
      await guarda.gravar(registros, relogio.agora());
    },
  });
  // A consulta lê por uma porta ou pela outra, conforme o estado da cópia: as duas falham.
  const falhar = () => Promise.reject(new Error("MARCADOR-DESTINO-DEMORADO"));
  const api = criarApi({
    ...ambiente.fontes,
    banco: { ...ambiente.banco, comoPessoa: falhar, lerComoPessoa: falhar },
    registrar: entrega.registrar,
  });
  const resposta = await api.tratar(
    new Request(`${ambiente.fontes.origem}/api/v1/consultas/listaDeAnotacoes`, {
      headers: pessoa.cabecalhos,
    }),
  );
  expect(resposta.status).toBe(503);
  const { request_id } = (await resposta.json()) as { request_id: string };
  expect(request_id).toMatch(/^[a-f0-9-]{36}$/);
  expect(await guarda.localizar(request_id, relogio.agora())).toEqual([]);
  const entregaPendente = tarefas[0]?.();
  destino.resolve();
  await entregaPendente;
  const registros = await guarda.localizar(request_id, relogio.agora());
  expect(registros).toMatchObject([
    { registro: { request_id, modulo: "anotacoes", codigo: "indisponivel" } },
  ]);
  expect(JSON.stringify(registros)).not.toContain("MARCADOR-DESTINO-DEMORADO");
});

it("mantém um episódio durante duas horas com erro a cada minuto", async () => {
  const enviarAlerta = vi.fn();
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {}, enviarAlerta });
  const inicio = Date.parse("2027-01-02T12:00:00.000Z");
  for (let minuto = 0; minuto < 120; minuto++) {
    const agora = instante(new Date(inicio + minuto * 60_000).toISOString());
    await guarda.gravar([{ registro: falha(), observadoEm: agora }], agora);
  }
  expect(enviarAlerta).toHaveBeenCalledTimes(1);
});

it("não grava diagnósticos de pedidos sem sessão", async () => {
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {} });
  const tarefas: Promise<void>[] = [];
  const entrega = criarEntregaDiagnostica({
    relogio: ambiente.relogio,
    depois: (tarefa) => {
      tarefas.push(tarefa());
    },
    salvar: (registros) => guarda.gravar(registros, ambiente.relogio.agora()),
  });
  const api = criarApi({ ...ambiente.fontes, registrar: entrega.registrar });
  const contar = async () =>
    (
      await ambiente.comoAdmin<{ total: number }>(
        "SELECT count(*)::int AS total FROM operation_diagnostics.events",
      )
    )[0]?.total;
  const antes = await contar();
  for (let i = 0; i < 10; i++) {
    await api.tratar(new Request(`${ambiente.fontes.origem}/api/v1/consultas/listaDeAnotacoes`));
  }
  await Promise.all(tarefas);
  expect(await contar()).toBe(antes);
  expect(api.contadores().semSessao).toBe(10);
});

it("uso normal não permite ao executor ligar a referência da conta pelo trabalho", async () => {
  const pessoa = await ambiente.pessoa();
  const id = crypto.randomUUID();
  const agora = instante("2027-01-04T12:00:00.000Z");
  await ambiente.comoAdmin(
    "INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at, status, finished_at, duration_ms) VALUES ($1,$2,'anotacoes','anotacao',$2,$3,'done',$3,137)",
    [pessoa.titular, id, agora],
  );
  const guarda = criarGuardaDiagnostica({
    banco: ambiente.banco,
    catalogo: {
      trabalho: new Set(["anotacoes"]),
      modulo: new Set(["anotacoes"]),
    },
  });
  await guarda.gravar(
    [
      {
        registro: {
          evento: "trabalho",
          nome: "anotacoes",
          modulo: "anotacoes",
          canal: "trabalho",
          codigo: "ok",
          duracao_ms: 137,
          request_id: crypto.randomUUID(),
        },
        observadoEm: agora,
        titular: pessoa.titular,
      },
    ],
    agora,
  );
  const linhas = await ambiente.banco.comoExecutor(
    async (transacao) =>
      (
        await sql<{ referencia: string | null }>`
    SELECT e.record->>'account_ref' AS referencia FROM operation_diagnostics.events e
    JOIN jobs j ON j.kind = e.record->>'nome' AND j.duration_ms = (e.record->>'duracao_ms')::int
      AND abs(extract(epoch FROM e.observed_at - j.finished_at)) < 1
    WHERE j.id = ${id}::uuid
  `.execute(transacao)
      ).rows,
  );
  expect(linhas.filter(({ referencia }) => referencia !== null)).toEqual([]);
});

it("remove vencidos em lotes e continua na próxima limpeza", async () => {
  await ambiente.comoAdmin("DELETE FROM operation_diagnostics.events");
  await ambiente.comoAdmin(`INSERT INTO operation_diagnostics.events
    SELECT gen_random_uuid(), 'consulta', 'limpeza_sintetica', '2026-01-01'::timestamptz, false, '{}'::jsonb
    FROM generate_series(1, 5001)`);
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {} });
  const agora = instante("2027-01-05T12:00:00.000Z");
  const contar = async () =>
    (
      await ambiente.comoAdmin<{ total: number }>(
        "SELECT count(*)::int AS total FROM operation_diagnostics.events WHERE code = 'limpeza_sintetica'",
      )
    )[0]?.total;
  await guarda.limpar(agora);
  expect(await contar()).toBe(1);
  await guarda.limpar(agora);
  expect(await contar()).toBe(0);
});

it.each(["rascunho_criado", "rascunho_retomado", "rascunho_descartado"])(
  "conta %s sem guardar evento individual nem referência da conta",
  async (codigo) => {
    const pessoa = await ambiente.pessoa();
    const agora = instante("2026-12-26T17:00:00.000Z");
    const guarda = criarGuardaDiagnostica({
      banco: ambiente.banco,
      catalogo: { interface: new Set(["tarefas"]), modulo: new Set(["tarefas"]) },
    });
    const registro: Diagnostico = {
      evento: "interface",
      canal: "web",
      nome: null,
      codigo,
      duracao_ms: 0,
      request_id: crypto.randomUUID(),
      modulo: "tarefas",
      tela: "tarefas",
      contagem: 1,
    };
    await guarda.gravar([{ registro, observadoEm: agora, titular: pessoa.titular }], agora);
    expect(await guarda.localizar(registro.request_id, agora)).toEqual([]);
    const totais = await ambiente.comoAdmin<{ count: string }>(
      "SELECT count::text AS count FROM operation_diagnostics.usage_totals WHERE code = $1 AND day = '2026-12-26'",
      [codigo],
    );
    expect(Number(totais[0]?.count)).toBeGreaterThan(0);
    const referencia = await ambiente.comoAdmin<{ referencia: string }>(
      "SELECT diagnostic_ref AS referencia FROM accounts WHERE owner_id = $1",
      [pessoa.titular],
    );
    expect(
      await ambiente.comoAdmin(
        "SELECT 1 FROM operation_diagnostics.account_usage WHERE account_ref = $1",
        [referencia[0]?.referencia],
      ),
    ).toEqual([]);
    const consultaComCodigoDeRascunho: Diagnostico = {
      ...registro,
      evento: "consulta",
      request_id: crypto.randomUUID(),
    };
    delete consultaComCodigoDeRascunho.tela;
    await guarda.gravar(
      [{ registro: consultaComCodigoDeRascunho, observadoEm: agora, titular: pessoa.titular }],
      agora,
    );
    expect(
      await ambiente.comoAdmin(
        "SELECT 1 FROM operation_diagnostics.account_usage WHERE account_ref = $1",
        [referencia[0]?.referencia],
      ),
    ).toEqual([]);
  },
);

it("agrega consultas por referência opaca, isola as contas e limpa os totais vencidos", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const referencias = await ambiente.comoAdmin<{ titular: string; referencia: string }>(
    "SELECT owner_id::text AS titular, diagnostic_ref::text AS referencia FROM accounts WHERE owner_id IN ($1, $2)",
    [a.titular, b.titular],
  );
  const refA = referencias.find((linha) => linha.titular === a.titular)?.referencia;
  const refB = referencias.find((linha) => linha.titular === b.titular)?.referencia;
  expect(refA).toBeDefined();
  expect(refB).toBeDefined();
  expect(refA).not.toBe(refB);
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {} });
  const api = criarApi({ ...ambiente.fontes, medirConsumo: true });
  const consultar = (pessoa: typeof a) =>
    api.tratar(
      new Request(`${ambiente.fontes.origem}/api/v1/consultas/listaDeAnotacoes`, {
        headers: pessoa.cabecalhos,
      }),
    );
  expect((await consultar(a)).status).toBe(200);
  expect((await consultar(a)).status).toBe(200);
  expect((await consultar(b)).status).toBe(200);
  const totais = await ambiente.comoAdmin<{ referencia: string; contagem: number }>(
    "SELECT account_ref::text AS referencia, count::int AS contagem FROM operation_diagnostics.account_usage WHERE account_ref IN ($1::uuid, $2::uuid)",
    [refA, refB],
  );
  expect(totais).toEqual(
    expect.arrayContaining([
      { referencia: refA, contagem: 2 },
      { referencia: refB, contagem: 1 },
    ]),
  );
  await expect(
    ambiente.banco.comoPessoa(a.titular, (tx) =>
      sql`SELECT * FROM operation_diagnostics.account_usage`.execute(tx),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    ambiente.banco.comoExecutor((tx) => sql`SELECT diagnostic_ref FROM accounts`.execute(tx)),
  ).rejects.toMatchObject({ code: "42501" });
  await apagarLinhaDaConta(ambiente.banco, a.titular);
  expect(
    await ambiente.comoAdmin("SELECT owner_id FROM accounts WHERE diagnostic_ref = $1", [refA]),
  ).toEqual([]);
  expect(
    await ambiente.comoAdmin(
      "SELECT count FROM operation_diagnostics.account_usage WHERE account_ref = $1",
      [refA],
    ),
  ).toHaveLength(1);
  // A limpeza usa o menor entre o relógio recebido e o do Postgres: ambas as linhas
  // precisam estar vencidas também no relógio real do banco.
  await ambiente.comoAdmin(
    "UPDATE operation_diagnostics.account_usage SET day = current_date - 45 WHERE account_ref IN ($1, $2)",
    [refA, refB],
  );
  const [tempoDoBanco] = await ambiente.comoAdmin<{ agora: Date }>("SELECT now() AS agora");
  if (!tempoDoBanco) throw new Error("Relógio do banco indisponível.");
  await guarda.limpar(instante(tempoDoBanco.agora.toISOString()));
  expect(
    await ambiente.comoAdmin(
      "SELECT count FROM operation_diagnostics.account_usage WHERE account_ref IN ($1, $2)",
      [refA, refB],
    ),
  ).toEqual([]);
});

it("a falha da contagem não desfaz a consulta da pessoa", async () => {
  const pessoa = await ambiente.pessoa();
  const api = criarApi({ ...ambiente.fontes, medirConsumo: true });
  await ambiente.comoAdmin(
    "REVOKE EXECUTE ON FUNCTION operation_diagnostics.contar_visita(text, date) FROM app_person",
  );
  try {
    const resposta = await api.tratar(
      new Request(`${ambiente.fontes.origem}/api/v1/consultas/listaDeAnotacoes`, {
        headers: pessoa.cabecalhos,
      }),
    );
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual(
      expect.objectContaining({ data: expect.objectContaining({ anotacoes: [] }) }),
    );
  } finally {
    await ambiente.comoAdmin(
      "GRANT EXECUTE ON FUNCTION operation_diagnostics.contar_visita(text, date) TO app_person",
    );
  }
});

it("tolera um segundo de relógio adiantado, fixa a hora da gravação e conta a perda maior", async () => {
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {} });
  const agora = instante("2027-01-10T12:00:00.000Z");
  const dentro = falha();
  const limite = falha();
  const fora = falha();
  await guarda.gravar(
    [
      { registro: dentro, observadoEm: instante("2027-01-10T12:00:00.001Z") },
      { registro: limite, observadoEm: instante("2027-01-10T12:00:01.000Z") },
      { registro: fora, observadoEm: instante("2027-01-10T12:00:01.001Z") },
    ],
    agora,
  );
  for (const registro of [dentro, limite]) {
    const evento = await guarda.localizar(registro.request_id, agora);
    expect(evento).toHaveLength(1);
    expect(evento[0]?.horario.toISOString()).toBe(agora);
  }
  expect(await guarda.localizar(fora.request_id, agora)).toEqual([]);
  expect(guarda.contadores().camposRecusados).toBe(1);
});

it("espera a trava do episódio antes de contar e publicar erros concorrentes", async () => {
  const tomada = Promise.withResolvers<void>();
  const liberar = Promise.withResolvers<void>();
  const trava = ambiente.banco.comoExecutor(async (transacao) => {
    await sql`SELECT 1 FROM operation_diagnostics.episodes WHERE code = 'erros_do_servidor' FOR UPDATE`.execute(
      transacao,
    );
    tomada.resolve();
    await liberar.promise;
  });
  await Promise.race([tomada.promise, trava]);
  const agora = instante("2027-01-11T12:00:00.000Z");
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {} });
  let terminou = false;
  const escrita = guarda.gravar([{ registro: falha(), observadoEm: agora }], agora).finally(() => {
    terminou = true;
  });
  try {
    await expect
      .poll(
        async () => {
          if (terminou) return "terminou";
          const [linha] = await ambiente.comoAdmin<{ parada: boolean }>(
            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%SELECT active AS ativo FROM operation_diagnostics.episodes%') AS parada",
          );
          return linha?.parada ? "aguardando" : "iniciando";
        },
        { timeout: 3_000, interval: 30 },
      )
      .toBe("aguardando");
  } finally {
    liberar.resolve();
    await trava;
    await escrita;
  }
});

it("atribui o uso ao dia da gravação quando a tolerância cruza a meia-noite", async () => {
  const guarda = criarGuardaDiagnostica({ banco: ambiente.banco, catalogo: {} });
  const agora = instante("2027-02-20T23:59:59.500Z");
  const registro = { ...falha(), codigo: "ok" };
  const ler = async (dia: string) =>
    Number(
      (
        await ambiente.comoAdmin<{ total: string }>(
          "SELECT coalesce(sum(count), 0)::text AS total FROM operation_diagnostics.usage_totals WHERE day = $1 AND event = 'consulta' AND code = 'ok'",
          [dia],
        )
      )[0]?.total ?? 0,
    );
  const antes = await ler("2027-02-20");
  const futuro = await ler("2027-02-21");
  await guarda.gravar([{ registro, observadoEm: instante("2027-02-21T00:00:00.500Z") }], agora);
  expect(await ler("2027-02-20")).toBe(antes + 1);
  expect(await ler("2027-02-21")).toBe(futuro);
});
