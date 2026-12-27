import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Ambiente } from "../../testes/ambiente.ts";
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

  await ambiente.banco.comoPessoa(pessoa.titular, (transacao) =>
    sql`SELECT delete_current_account()`.execute(transacao),
  );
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
  const api = criarApi({
    ...ambiente.fontes,
    banco: {
      ...ambiente.banco,
      comoPessoa: () => Promise.reject(new Error("MARCADOR-DESTINO-DEMORADO")),
    },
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
