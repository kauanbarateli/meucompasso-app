import { DatabaseSync } from "node:sqlite";
import type { Id } from "@app/base/identificadores";
import { diaCivil, diaCivilDe, fuso as validarFuso } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { expect, it } from "vitest";
import type { TarefaDoDia } from "../../../modules/tarefas/dominio.ts";
import {
  detalheDaTarefa,
  type LeituraLocalDeTarefas,
  listaDeTarefas,
  tarefasDeHoje,
} from "../../../modules/tarefas/local.ts";
import { textosAtuais } from "../../web/legal/textos.ts";

type Mudanca =
  | { entity_id: Id; operation: "delete"; version: number }
  | {
      entity_id: Id;
      operation: "upsert";
      version: number;
      fields: Omit<TarefaDoDia, "id" | "version">;
    };

async function receber(ambiente: Ambiente, pessoa: Pessoa, cursor: string | null) {
  const request_id = ambiente.novoId();
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ contract: "sync/v1", request_id, cursor }),
    }),
  );
  const pagina = await resposta.json();
  expect(resposta.status).toBe(200);
  expect(pagina).toMatchObject({ status: "ok", request_id, has_more: false });
  return pagina as { cursor: string; changes: Mudanca[] };
}

function montarCopia(sqlite: DatabaseSync) {
  sqlite.exec("CREATE TABLE tasks (id TEXT PRIMARY KEY, record TEXT NOT NULL)");
  const gravar = sqlite.prepare(
    "INSERT INTO tasks VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET record = excluded.record",
  );
  const apagar = sqlite.prepare("DELETE FROM tasks WHERE id = ?");
  const ler = (record: unknown): TarefaDoDia => JSON.parse(String(record));
  const leitura: LeituraLocalDeTarefas = {
    listar: async () =>
      sqlite
        .prepare("SELECT record FROM tasks")
        .all()
        .map(({ record }) => ler(record)),
    procurar: async (id) => {
      const linha = sqlite.prepare("SELECT record FROM tasks WHERE id = ?").get(id);
      return linha ? ler(linha.record) : null;
    },
  };
  return {
    leitura,
    aplicar(mudancas: readonly Mudanca[]) {
      for (const mudanca of mudancas) {
        if (mudanca.operation === "delete") apagar.run(mudanca.entity_id);
        else {
          gravar.run(
            mudanca.entity_id,
            JSON.stringify({ id: mudanca.entity_id, version: mudanca.version, ...mudanca.fields }),
          );
        }
      }
    },
  };
}

it("lê as mesmas tarefas e contagens no SQLite abastecido pela rota e na API do Postgres", async () => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  const sqlite = new DatabaseSync(":memory:");
  try {
    const a = await ambiente.pessoa({ fuso: "America/Sao_Paulo" });
    const b = await ambiente.pessoa();
    await aceitar(ambiente.banco, a.titular, textosAtuais());
    await aceitar(ambiente.banco, b.titular, textosAtuais());
    const fuso = validarFuso("America/Sao_Paulo");
    const agora = ambiente.relogio.agora();
    const hoje = diaCivilDe(agora, fuso);
    const ontem = diaCivil("2026-03-15");
    const amanha = diaCivil("2026-03-17");
    const ids: Id[] = [];
    for (const [title, due_on, due_time, status] of [
      ["Hoje em aberto", hoje, "11:30", "open"],
      ["Sem prazo", null, null, "open"],
      ["Ontem em aberto", ontem, null, "open"],
      ["Ontem concluída hoje", ontem, null, "done"],
      ["Amanhã", amanha, "15:00", "open"],
      ["Hoje concluída", hoje, "08:00", "done"],
      ["Em andamento", amanha, "08:30", "in_progress"],
      ["Pausada", amanha, "07:00", "paused"],
      ["Cancelada", hoje, null, "cancelled"],
    ] as const) {
      const id = ambiente.novoId();
      const resposta = await a.comando("criarTarefa", {
        entity_id: id,
        changes: {
          title: { next: title },
          description: { next: "Descrição sintética" },
          due_on: { next: due_on },
          due_time: { next: due_time },
        },
      });
      expect(resposta.corpo.receipt?.result).toBe("applied");
      if (status === "in_progress" || status === "paused") {
        const inicio = await a.comando("iniciarTarefa", {
          entity_id: id,
          observed_version: 1,
          changes: { status: { seen: "open", next: "in_progress" } },
        });
        expect(inicio.corpo.receipt?.result).toBe("applied");
      }
      if (status === "done" || status === "cancelled" || status === "paused") {
        const comando = {
          done: "concluirTarefa",
          cancelled: "cancelarTarefa",
          paused: "pausarTarefa",
        }[status];
        const anterior = status === "paused" ? "in_progress" : "open";
        const troca = await a.comando(comando, {
          entity_id: id,
          observed_version: anterior === "open" ? 1 : 2,
          changes: { status: { seen: anterior, next: status } },
        });
        expect(troca.corpo.receipt?.result).toBe("applied");
      }
      ids.push(id);
    }

    const alheia = ambiente.novoId();
    expect(
      (
        await b.comando("criarTarefa", {
          entity_id: alheia,
          changes: {
            title: { next: "Outra conta" },
            description: { next: "" },
            due_on: { next: hoje },
          },
        })
      ).corpo.receipt?.result,
    ).toBe("applied");

    const { leitura, aplicar } = montarCopia(sqlite);
    const carga = await receber(ambiente, a, null);
    aplicar(carga.changes.toReversed());
    const painel = await tarefasDeHoje(leitura, { agora, fuso });
    expect(painel).toEqual((await a.consulta("tarefasDeHoje")).corpo.data);
    expect(painel).toMatchObject({ abertas: 2, concluidas: 2 });
    expect(await listaDeTarefas(leitura)).toEqual((await a.consulta("listaDeTarefas")).corpo.data);
    for (const status of ["open", "in_progress", "paused", "done", "cancelled"] as const) {
      const remoto = (await a.consulta("listaDeTarefas", { status })).corpo.data;
      expect(remoto.tarefas.length).toBeGreaterThan(0);
      expect(await listaDeTarefas(leitura, { status })).toEqual(remoto);
    }
    for (const id of ids) {
      expect(await detalheDaTarefa(leitura, { id })).toEqual(
        (await a.consulta("detalheDaTarefa", { id })).corpo.data,
      );
    }
    expect(await detalheDaTarefa(leitura, { id: alheia })).toBeNull();
    expect((await a.consulta("detalheDaTarefa", { id: alheia })).status).toBe(404);
  } finally {
    sqlite.close();
    await ambiente.fechar();
  }
});

it("a exclusão sai da carga inicial e do SQLite, e a restauração volta pela rota", async () => {
  const ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
  });
  const sqlite = new DatabaseSync(":memory:");
  try {
    const a = await ambiente.pessoa();
    await aceitar(ambiente.banco, a.titular, textosAtuais());
    const id = ambiente.novoId();
    const campos = {
      title: "Tarefa restaurável",
      description: "Descrição",
      due_on: "2026-03-17",
      due_time: "16:45",
    };
    const criada = await a.comando("criarTarefa", {
      entity_id: id,
      changes: Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }])),
    });
    expect(criada.corpo.receipt?.result).toBe("applied");
    const { leitura, aplicar } = montarCopia(sqlite);
    const carga = await receber(ambiente, a, null);
    aplicar(carga.changes);
    expect(await detalheDaTarefa(leitura, { id })).toMatchObject({
      title: campos.title,
      status: "open",
    });

    const exclusao = a.envelope("excluirTarefa", { entity_id: id, observed_version: 1 });
    expect((await a.enviar(exclusao)).corpo.receipt).toMatchObject({
      result: "applied",
      version: 2,
    });
    const diario = await receber(ambiente, a, carga.cursor);
    expect(diario.changes).toEqual([
      { entity_id: id, type: "tarefa", operation: "delete", version: 2 },
    ]);
    aplicar(diario.changes);
    expect((await receber(ambiente, a, null)).changes).toEqual([]);
    expect(await detalheDaTarefa(leitura, { id })).toBeNull();
    expect((await a.consulta("detalheDaTarefa", { id })).status).toBe(404);
    expect(await listaDeTarefas(leitura)).toEqual((await a.consulta("listaDeTarefas")).corpo.data);
    expect(
      (await a.consulta("listaDeTarefas", { status: "deleted" })).corpo.data.tarefas,
    ).toMatchObject([{ id }]);
    await expect(listaDeTarefas(leitura, { status: "deleted" })).rejects.toThrow(
      "As tarefas excluídas precisam de internet.",
    );

    const restaurada = await a.comando("restaurarTarefa", {
      entity_id: id,
      after: exclusao.operation_id,
      changes: { deleted: { seen: true, next: false } },
    });
    expect(restaurada.corpo.receipt).toMatchObject({ result: "applied", version: 3 });
    const retomada = await receber(ambiente, a, diario.cursor);
    expect(retomada.changes).toMatchObject([
      { entity_id: id, operation: "upsert", version: 3, fields: campos },
    ]);
    aplicar(retomada.changes);
    expect(await detalheDaTarefa(leitura, { id })).toEqual(
      (await a.consulta("detalheDaTarefa", { id })).corpo.data,
    );
    expect(await listaDeTarefas(leitura, { status: "open" })).toEqual(
      (await a.consulta("listaDeTarefas", { status: "open" })).corpo.data,
    );
  } finally {
    sqlite.close();
    await ambiente.fechar();
  }
});
