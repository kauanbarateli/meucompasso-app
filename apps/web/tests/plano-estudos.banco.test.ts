/** O plano de estudos pelo serviço: prévia, aceite, fixação e a exclusão do curso. Só sintéticos. */
import { sessoesNaAgenda } from "@app/agenda/servidor";
import type { Id } from "@app/base/identificadores";
import { fuso, type Instante, instanteDaParede, somarDias } from "@app/base/tempo";
import { sessoesParaTarefas, sessoesPlanejadas } from "@app/estudos/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const ZONA = "America/Sao_Paulo";
let ambiente: Ambiente;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

async function cenario() {
  const pessoa = await ambiente.pessoa({ fuso: ZONA });
  const [curso, materia] = [ambiente.novoId(), ambiente.novoId()];
  const state = JSON.stringify({
    name: "Curso sintético",
    project_id: null,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Matéria sintética",
        subject: "",
        status: "a_comecar",
        icon: "book",
        exam_name: "Prova",
        exam_on: "2026-03-24",
        lessons: ["Primeira", "Segunda"].map((name) => ({
          id: ambiente.novoId(),
          name,
          minutes: 30,
          completed: false,
        })),
      },
    ],
  });
  const criado = await pessoa.comando("aceitarCurso", {
    entity_id: curso,
    changes: { state: { next: state }, notebook_name: { next: null } },
  });
  expect(criado.corpo.receipt.result).toBe("applied");
  const janela = {
    course_id: curso,
    subject_id: materia,
    exam_on: "2026-03-24",
    minutes_per_day: 60,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    from: 1080,
    to: 1320,
    removed: [],
  };
  return { pessoa, curso, janela };
}

async function previa(pessoa: Pessoa, janela: object) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/previaDoPlano`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ pedido: JSON.stringify({ ...janela, plan_id: null }) }),
    }),
  );
  expect(resposta.status).toBe(200);
  return (await resposta.json()).data as { status: string; sessions: Record<string, unknown>[] };
}

const naAgenda = (pessoa: Pessoa, ids: Id[]) =>
  ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
    const lidas = await sessoesNaAgenda(
      { banco, titular: pessoa.titular, fuso: fuso(ZONA), agora: ambiente.relogio.agora() },
      ids,
    );
    return [...lidas.keys()].sort();
  });

it("aceita a prévia uma vez e, ao excluir o curso, deixa na agenda só a sessão fixada", async () => {
  const { pessoa, curso, janela } = await cenario();
  const lida = await previa(pessoa, janela);
  expect(lida.status).toBe("calculada");
  expect(await naAgenda(pessoa, [])).toEqual([]);
  const sessions = lida.sessions.map(({ title: _, ...sessao }) => ({
    id: ambiente.novoId(),
    ...sessao,
  }));
  const ids = sessions.map(({ id }) => id);
  const plano = ambiente.novoId();
  const aceite = pessoa.envelope("aceitarPlano", {
    entity_id: plano,
    changes: { state: { next: JSON.stringify({ ...janela, sessions }) } },
  });
  expect((await pessoa.enviar(aceite)).corpo.receipt.result).toBe("applied");
  expect((await pessoa.enviar(aceite)).corpo.receipt.result).toBe("applied");
  expect(await naAgenda(pessoa, ids)).toEqual([...ids].sort());
  const planejadas = await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    sessoesPlanejadas({
      banco,
      titular: pessoa.titular,
      fuso: fuso(ZONA),
      agora: ambiente.relogio.agora(),
    }),
  );
  expect(planejadas.map(({ id }) => id).sort()).toEqual([...ids].sort());
  expect(planejadas[0]).toMatchObject({ planoId: plano, cursoId: curso });

  const outro = await pessoa.comando("aceitarPlano", {
    entity_id: ambiente.novoId(),
    changes: {
      state: {
        next: JSON.stringify({
          ...janela,
          sessions: sessions.map((sessao) => ({ ...sessao, id: ambiente.novoId() })),
        }),
      },
    },
  });
  expect(outro.corpo.receipt.result).toBe("rejected");

  const [fixada] = ids;
  const fixou = await pessoa.comando("fixarSessao", {
    entity_id: plano,
    observed_version: 1,
    changes: {
      session_id: { seen: fixada, next: fixada },
      fixed: { seen: false, next: true },
    },
  });
  expect(fixou.corpo.receipt.result).toBe("applied");
  const antes = (await pessoa.consulta("planoNaExclusaoDoCurso", { id: curso })).corpo.data;
  expect(antes).toMatchObject({ plans: 1, leaving: ids.length - 1 });
  expect(antes.staying).toHaveLength(1);

  const excluido = await pessoa.comando("excluirCurso", {
    entity_id: curso,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true } },
  });
  expect(excluido.corpo.receipt.result).toBe("applied");
  expect((await pessoa.consulta("planos")).corpo.data.items).toEqual([]);
  expect(await naAgenda(pessoa, ids)).toEqual([fixada]);
});

it("projeta hoje e atrasadas, soma registros da mesma sessão e reabre ao desfazer", async () => {
  const { pessoa, curso, janela } = await cenario();
  const lida = await previa(pessoa, janela);
  const sessions = lida.sessions.map(({ title: _, ...sessao }) => ({
    id: ambiente.novoId(),
    ...sessao,
  }));
  const plano = ambiente.novoId();
  expect(
    (
      await pessoa.comando("aceitarPlano", {
        entity_id: plano,
        changes: { state: { next: JSON.stringify({ ...janela, sessions }) } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const planejadas = await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    sessoesPlanejadas({
      banco,
      titular: pessoa.titular,
      fuso: fuso(ZONA),
      agora: ambiente.relogio.agora(),
    }),
  );
  const primeira = planejadas[0];
  if (!primeira) throw new Error("A prévia deveria criar uma sessão.");
  const projetar = (dia: string) =>
    ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      sessoesParaTarefas({
        banco,
        titular: pessoa.titular,
        fuso: fuso(ZONA),
        agora: instanteDaParede(`${dia}T12:00`, fuso(ZONA)) as Instante,
      }),
    );
  expect(
    (await projetar(somarDias(primeira.data, -1))).some(({ tarefa }) => tarefa.id === primeira.id),
  ).toBe(false);
  expect(
    (await projetar(somarDias(primeira.data, 1))).some(({ tarefa }) => tarefa.id === primeira.id),
  ).toBe(true);
  const registros = [];
  for (let numero = 0; numero < 2; numero++) {
    const id = ambiente.novoId();
    const state = JSON.stringify({
      course_id: curso,
      subject_id: primeira.materiaId,
      lesson_id: primeira.aulaId,
      plan_id: plano,
      planned_id: primeira.id,
      day: primeira.data,
      status: "concluida",
      accumulated_ms: 0,
      started_at: null,
      minutes: 30,
      note: "",
    });
    const pedido = pessoa.envelope("registrarSessaoEstudo", {
      entity_id: id,
      changes: { state: { next: state } },
    });
    expect((await pessoa.enviar(pedido)).corpo.receipt.result).toBe("applied");
    expect((await pessoa.enviar(pedido)).corpo.receipt.result).toBe("applied");
    registros.push({ id, state });
  }
  expect(
    (await projetar(primeira.data)).filter(({ tarefa }) => tarefa.id === primeira.id),
  ).toMatchObject([{ tarefa: { status: "done" } }]);
  expect((await pessoa.consulta("sessoesDeEstudo")).corpo.data.items).toHaveLength(2);
  for (const { id, state } of registros) {
    const desfeita = JSON.stringify({ ...JSON.parse(state), status: "desfeita" });
    expect(
      (
        await pessoa.comando("desfazerSessaoEstudo", {
          entity_id: id,
          observed_version: 1,
          changes: { state: { seen: state, next: desfeita } },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
  }
  expect(
    (await projetar(primeira.data)).find(({ tarefa }) => tarefa.id === primeira.id)?.tarefa.status,
  ).toBe("open");
});

it("com plano, a falha de leitura fica só em Estudos e a transação segue com o prazo que tinha", async () => {
  const { pessoa, janela } = await cenario();
  const { sessions } = await previa(pessoa, janela);
  const aceito = await pessoa.comando("aceitarPlano", {
    entity_id: ambiente.novoId(),
    changes: {
      state: {
        next: JSON.stringify({
          ...janela,
          sessions: sessions.map(({ title: _, ...sessao }) => ({
            id: ambiente.novoId(),
            ...sessao,
          })),
        }),
      },
    },
  });
  expect(aceito.corpo.receipt.result).toBe("applied");

  const enviados: unknown[] = [];
  ambiente.banco.conexoes.once("acquire", (conexao) => {
    const original = conexao.query.bind(conexao) as (...a: unknown[]) => unknown;
    conexao.query = ((...argumentos: unknown[]) => {
      enviados.push(argumentos[0]);
      return original(...argumentos);
    }) as typeof conexao.query;
  });
  await ambiente.comoAdmin("ALTER TABLE study_courses RENAME TO study_courses_fora");
  try {
    await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
      await expect(
        sessoesParaTarefas({
          banco,
          titular: pessoa.titular,
          fuso: fuso(ZONA),
          agora: ambiente.relogio.agora(),
        }),
      ).rejects.toThrow("Estudos não respondeu.");
      const { rows } = await sql`SHOW statement_timeout`.execute(banco);
      expect(rows).toEqual([{ statement_timeout: "10s" }]);
    });
    // Os dois comandos de cada ponta vão numa ida só.
    expect(enviados.filter((texto) => String(texto).includes("leitura_de_estudos"))).toEqual([
      "SAVEPOINT leitura_de_estudos; SET LOCAL statement_timeout = '2s'",
      "ROLLBACK TO SAVEPOINT leitura_de_estudos; RELEASE SAVEPOINT leitura_de_estudos",
    ]);
    expect((await pessoa.consulta("listaDeTarefas")).status).toBe(200);
  } finally {
    await ambiente.comoAdmin("ALTER TABLE study_courses_fora RENAME TO study_courses");
  }
});
