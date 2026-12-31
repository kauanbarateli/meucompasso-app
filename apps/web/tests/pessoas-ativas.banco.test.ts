import { identificador } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";
import { criarApi } from "@app/servidor/api";
import {
  calcularPessoasAtivas,
  definirAtividade,
  listarTotaisDeAtividade,
  versaoDasAcoes,
} from "@app/servidor/atividade";
import { criarEliminacao } from "@app/servidor/eliminacao";
import type { Canal } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, apagarLinhaDaConta, ORIGEM } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterEach, beforeEach, expect, it } from "vitest";
import { armazemEmMemoria } from "../../../packages/sync/memoria.ts";
import { criarMotor } from "../../../packages/sync/motor.ts";
import { CONTA, definirModulos, MODULOS } from "../servidor/montagem.ts";
import { camposParaCriarEvento, definicaoAgendaSintetica } from "./fixtures/agenda.ts";

let ambiente: Ambiente;
beforeEach(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterEach(() => ambiente?.fechar());

const DIA = 86_400_000;
const tarefa = {
  title: { next: "Título sintético privado" },
  description: { next: "" },
  due_on: { next: null },
};

function serieAtual() {
  const serie = versaoDasAcoes(MODULOS);
  if (!serie) throw new Error("Esperava uma ação útil registrada.");
  return serie;
}

const atualizar = (modulos: Parameters<typeof definirAtividade>[0] = MODULOS) => {
  const definicao = definirAtividade(modulos);
  if (!definicao) throw new Error("Esperava uma ação útil registrada.");
  return calcularPessoasAtivas(
    ambiente.banco,
    definicao.versao,
    ambiente.relogio.agora(),
    definicao.comandos,
  );
};

it("fecha os dias que faltaram e usa o dia civil da ação feita sem rede", async () => {
  const pessoa = await ambiente.pessoa();
  ambiente.relogio.avancar(DIA);
  const salva = await pessoa.comando("criarTarefa", {
    created_at: "2026-03-17T01:00:00Z",
    changes: tarefa,
  });
  expect(salva.corpo.receipt.result).toBe("applied");
  ambiente.relogio.avancar(3 * DIA - 7 * 60 * 60 * 1000);
  const executor = criarExecutor(ambiente.fontes);
  const segredo = "segredo-sintetico-do-agendador";
  const fecharDias = () =>
    executor.atender(
      new Request(ORIGEM, { headers: { authorization: `Bearer ${segredo}` } }),
      segredo,
    );
  expect((await fecharDias()).status).toBe(204);
  const dias = () =>
    ambiente.comoAdmin(
      "SELECT day::text, active_people, first_actions FROM activity_private.active_people_daily ORDER BY day",
    );
  const antes = await dias();
  expect(antes).toEqual([
    { day: "2026-03-16", active_people: 1, first_actions: null },
    { day: "2026-03-17", active_people: 1, first_actions: null },
    { day: "2026-03-18", active_people: 1, first_actions: null },
    { day: "2026-03-19", active_people: 1, first_actions: null },
    { day: "2026-03-20", active_people: 1, first_actions: null },
  ]);
  expect((await fecharDias()).status).toBe(204);
  expect(await dias()).toEqual(antes);
});

it("conta 96 de 160, atravessa aparelhos e exclui as contas marcadas como teste e carga", async () => {
  const contas = Array.from({ length: 160 }, () => ambiente.novoId());
  await ambiente.comoAdmin(
    `INSERT INTO accounts(owner_id, timezone, created_at)
     SELECT id, 'UTC', $2 FROM unnest($1::uuid[]) AS id`,
    [contas, ambiente.relogio.agora()],
  );
  const salvar = async (titular: string, canal: Canal) => {
    const api = criarApi({
      ...ambiente.fontes,
      sessoes: {
        sessaoDe: async () => ({
          titular: identificador(titular),
          canal,
          cliente: canal,
          doAplicativo: canal === "mac",
          capacidades: "todas",
        }),
      },
    });
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGEM },
        body: JSON.stringify({
          contract: "sync/v1",
          command: "criarTarefa",
          entity_id: ambiente.novoId(),
          operation_id: ambiente.novoId(),
          created_at: ambiente.relogio.agora(),
          after: null,
          observed_version: null,
          changes: tarefa,
        }),
      }),
    );
    expect(await resposta.json()).toMatchObject({ receipt: { result: "applied" } });
  };
  for (const titular of contas.slice(0, 98)) await salvar(titular, "web");
  for (const titular of contas.slice(0, 12)) await salvar(titular, "mac");

  const teste = identificador(contas[96] ?? "");
  for (const comando of [
    sql`SELECT owner_id FROM activity_private.test_accounts`,
    sql`INSERT INTO activity_private.test_accounts(owner_id) VALUES (${teste})`,
    sql`SELECT activity_private.mark_test_account(${teste})`,
  ]) {
    await expect(
      ambiente.banco.comoPessoa(teste, (banco) => comando.execute(banco)),
    ).rejects.toMatchObject({ code: "42501" });
  }
  for (const conta of contas.slice(96, 98)) {
    await ambiente.comoAdmin("SELECT activity_private.mark_test_account($1::uuid)", [conta]);
  }

  expect(await atualizar()).toMatchObject({ ativos: 96, primeirasAcoes: 96 });
  const projecao = await ambiente.comoAdmin("SELECT * FROM activity_private.useful_activity");
  expect(projecao).toHaveLength(98);
  expect(Object.keys(projecao[0] ?? {}).sort()).toEqual(["day", "owner_id", "series"]);
  const saida = JSON.stringify(await listarTotaisDeAtividade(ambiente.banco));
  expect(saida).not.toContain("Título sintético privado");
  expect(saida).not.toContain(contas[0]);
});

it("ignora entrada, consulta, sincronização sem escrita, recibo recusado e relógio inválido", async () => {
  const entrou = await ambiente.pessoa();
  expect((await atualizar()).ativos).toBe(0);
  expect((await entrou.consulta("listaDeTarefas")).status).toBe(200);
  expect((await atualizar()).ativos).toBe(0);

  // O transporte de puxada do produto ainda é simulado. Nesta prova, a puxada vazia
  // passa por uma leitura real, com a mesma sessão, e o motor não pode enviar comandos.
  const motor = criarMotor({
    armazem: armazemEmMemoria(entrou.titular),
    relogio: ambiente.relogio,
    ids: ambiente.fontes.ids,
    catalogo: {},
    transporte: {
      titular: entrou.titular,
      async enviar() {
        throw new Error("A sincronização vazia não envia comandos.");
      },
      async receber(pedido) {
        const leitura = await entrou.consulta("listaDeTarefas");
        expect(leitura.corpo.data).toEqual({ tarefas: [] });
        return {
          contract: "sync/v1",
          request_id: pedido.request_id,
          status: "ok",
          server_time: ambiente.relogio.agora(),
          epoch: "1",
          snapshot: pedido.cursor === null,
          changes: [],
          cursor: "0",
          has_more: false,
        };
      },
    },
  });
  expect((await motor.sincronizar()).situacao).toBe("em_dia");
  expect((await atualizar()).ativos).toBe(0);

  expect((await entrou.comando("criarTarefa")).corpo.receipt.result).toBe("rejected");
  expect((await atualizar()).ativos).toBe(0);

  for (const created_at of ["2026-02-31T14:00:00Z", "1901-01-01T00:00:00Z"]) {
    const resposta = await entrou.comando("criarTarefa", { created_at, changes: tarefa });
    expect(resposta.corpo.receipt.result).toBe("applied");
  }
  expect((await atualizar()).ativos).toBe(0);
  for (const created_at of ["2030-03-16T14:00:00Z", "2026-03-16T13:59:00Z"]) {
    const resposta = await entrou.comando("criarTarefa", { created_at, changes: tarefa });
    expect(resposta.corpo.receipt.result).toBe("applied");
    expect(
      await ambiente.comoAdmin(
        "SELECT activity_day::text FROM operation_receipts WHERE operation_id = $1",
        [resposta.corpo.receipt.operation_id],
      ),
    ).toEqual([{ activity_day: "2026-03-16" }]);
  }
  expect((await atualizar()).ativos).toBe(1);
});

it("mede a primeira ação, a espera e os retornos nos dias exatos", async () => {
  const pessoas = [];
  for (let indice = 0; indice < 5; indice += 1) pessoas.push(await ambiente.pessoa());
  ambiente.relogio.avancar(2 * DIA);
  for (const [indice, pessoa] of pessoas.entries()) {
    const comando = pessoa.envelope("criarTarefa", { changes: tarefa });
    expect((await pessoa.enviar(comando)).corpo.receipt.result).toBe("applied");
    expect((await pessoa.enviar(comando)).corpo.receipt.result).toBe("applied");
    if (indice === 3) {
      expect(await atualizar()).toMatchObject({
        primeirasAcoes: "menos de 5",
        diasAtePrimeiraAcao: "menos de 5",
        voltaramNoDia1: "menos de 5",
        voltaramNoDia7: "menos de 5",
      });
    }
  }
  ambiente.relogio.avancar(DIA);
  for (const pessoa of pessoas.slice(0, 2)) {
    expect((await pessoa.comando("criarTarefa", { changes: tarefa })).corpo.receipt.result).toBe(
      "applied",
    );
  }
  ambiente.relogio.avancar(6 * DIA);
  for (const pessoa of pessoas.slice(0, 3)) {
    expect((await pessoa.comando("criarTarefa", { changes: tarefa })).corpo.receipt.result).toBe(
      "applied",
    );
  }

  expect((await atualizar()).ativos).toBe(5);
  expect(await listarTotaisDeAtividade(ambiente.banco)).toContainEqual({
    dia: "2026-03-18",
    serie: serieAtual(),
    ativos: 5,
    primeirasAcoes: 5,
    diasAtePrimeiraAcao: 10,
    voltaramNoDia1: 2,
    voltaramNoDia7: 3,
  });
  ambiente.relogio.avancar(29 * DIA);
  expect((await atualizar()).ativos).toBe(3);
  ambiente.relogio.avancar(DIA);
  expect((await atualizar()).ativos).toBe(0);
});

it("isola o registro por conta, apaga a projeção na exclusão e conserva o total passado", async () => {
  // A exclusão cria a separação entre o passado e o dia de hoje pelo relógio do banco.
  const [data] = await ambiente.comoAdmin<{ dia: string }>(
    "SELECT (now() AT TIME ZONE 'UTC')::date::text AS dia",
  );
  if (!data) throw new Error("Dia do banco ausente.");
  const hoje = instante(`${data.dia}T14:00:00Z`);
  ambiente.relogio.avancar(Date.parse(hoje) - Date.parse(ambiente.relogio.agora()) - DIA);
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  expect((await a.comando("criarTarefa", { changes: tarefa })).corpo.receipt.result).toBe(
    "applied",
  );
  const ontem = await atualizar();
  expect(ontem.ativos).toBe(1);
  const linhas = (titular: typeof a.titular) =>
    ambiente.banco.comoPessoa(
      titular,
      async (banco) =>
        (await sql`SELECT owner_id FROM activity_private.useful_activity`.execute(banco)).rows,
    );
  expect(await linhas(a.titular)).toEqual([{ owner_id: a.titular }]);
  expect(await linhas(b.titular)).toEqual([]);
  await expect(
    ambiente.banco.comoExecutor((banco) =>
      sql`SELECT owner_id FROM activity_private.useful_activity`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  await expect(
    ambiente.banco.comoPessoa(b.titular, (banco) =>
      sql`SELECT active_people FROM activity_private.active_people_daily`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  const exportar = (titular: typeof a.titular) =>
    ambiente.banco.comoPessoa(titular, (banco) =>
      CONTA.dadosDaConta.exportar({ banco, titular, fuso: fuso("UTC"), agora: hoje }),
    );
  expect(await exportar(a.titular)).toMatchObject({
    atividade: [{ day: ontem.dia, series: ontem.serie }],
  });
  expect(await exportar(b.titular)).toMatchObject({ atividade: [] });
  await expect(
    ambiente.banco.comoPessoa(b.titular, (banco) =>
      sql`INSERT INTO activity_private.useful_activity (owner_id, series, day)
        VALUES (${a.titular}, ${ontem.serie}, ${data.dia}::date)`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });

  ambiente.relogio.avancar(DIA);
  await excluirConta(a.titular);
  expect(await linhas(a.titular)).toEqual([]);
  expect((await atualizar()).ativos).toBe(1);
  ambiente.relogio.avancar(30 * DIA);
  await atualizar();
  expect(
    await ambiente.comoAdmin(
      "SELECT active_people, deleted_active FROM activity_private.active_people_daily WHERE day = $1",
      [ontem.dia],
    ),
  ).toEqual([{ active_people: 0, deleted_active: 0 }]);
});

it("abre uma nova série só ao mudar as ações e recusa qualquer declaração do Cofre", async () => {
  const a = await ambiente.pessoa();
  expect((await a.comando("criarTarefa", { changes: tarefa })).corpo.receipt.result).toBe(
    "applied",
  );
  expect((await atualizar()).ativos).toBe(1);
  const tarefas = tarefasNoServidor;
  const criarTarefa = tarefas.comandos.criarTarefa;
  if (!criarTarefa) throw new Error("Comando criarTarefa ausente.");
  const novaVersao = [
    {
      ...tarefas,
      comandos: { ...tarefas.comandos, salvarOutraTarefa: criarTarefa },
    },
  ];
  const novaSerie = versaoDasAcoes(novaVersao);
  expect(versaoDasAcoes([...MODULOS].reverse())).toBe(serieAtual());
  expect(novaSerie).not.toBe(serieAtual());
  expect((await atualizar(novaVersao)).ativos).toBe(1);
  const aMais = await ambiente.pessoa();
  expect((await aMais.comando("criarTarefa", { changes: tarefa })).corpo.receipt.result).toBe(
    "applied",
  );
  ambiente.relogio.avancar(DIA);
  expect((await atualizar(novaVersao)).ativos).toBe(2);
  const totais = await listarTotaisDeAtividade(ambiente.banco);
  expect(totais.find((total) => total.serie === serieAtual())).toMatchObject({
    dia: "2026-03-16",
    ativos: 2,
  });
  expect(totais.find((total) => total.serie === novaSerie)).toMatchObject({
    dia: "2026-03-17",
    ativos: 2,
  });
  expect(() => definirModulos([{ ...tarefas, id: "cofre" }])).toThrow(
    "O Cofre não declara ações úteis.",
  );
  expect(() => definirAtividade([{ ...tarefas, id: "cofre" }])).toThrow(
    "O Cofre não declara ações úteis.",
  );
});

async function excluirConta(titular: ReturnType<Ambiente["novoId"]>) {
  // A fila não tem cascata. O fluxo inteiro é provado na eliminação da conta.
  await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1", [titular]);
  await ambiente.comoAdmin("DELETE FROM change_log WHERE owner_id = $1", [titular]);
  await ambiente.comoAdmin("DELETE FROM used_identifiers WHERE owner_id = $1", [titular]);
  await ambiente.comoAdmin("DELETE FROM change_counters WHERE owner_id = $1", [titular]);
  await ambiente.banco.comoPessoa(titular, async (banco) => {
    const contexto = { banco, titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() };
    await tarefasNoServidor.dadosDaConta.excluirDoTitular(contexto);
    await CONTA.dadosDaConta.excluirDoTitular(contexto);
  });
  await apagarLinhaDaConta(ambiente.banco, titular);
}

it("a exclusão considera recibo pendente, apaga a coorte pequena e só arquiva o ativo", async () => {
  const [data] = await ambiente.comoAdmin<{ dia: string }>(
    "SELECT (now() AT TIME ZONE 'UTC')::date::text AS dia",
  );
  if (!data) throw new Error("Dia do banco ausente.");
  ambiente.relogio.avancar(
    Date.parse(`${data.dia}T14:00:00Z`) - Date.parse(ambiente.relogio.agora()) - DIA,
  );
  const pessoas = [];
  for (let indice = 0; indice < 6; indice += 1) pessoas.push(await ambiente.pessoa());
  for (const pessoa of pessoas.slice(0, 5)) {
    expect((await pessoa.comando("criarTarefa", { changes: tarefa })).corpo.receipt.result).toBe(
      "applied",
    );
  }
  const ontem = await atualizar();
  expect(ontem).toMatchObject({ ativos: 5, primeirasAcoes: 5 });

  const primeira = pessoas[0];
  const pendente = pessoas[5];
  if (!primeira || !pendente) throw new Error("Pessoa de teste ausente.");
  expect((await pendente.comando("criarTarefa", { changes: tarefa })).corpo.receipt.result).toBe(
    "applied",
  );
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM activity_private.useful_activity WHERE owner_id = $1", [
      pendente.titular,
    ]),
  ).toEqual([]);
  ambiente.relogio.avancar(DIA);
  await excluirConta(pendente.titular);
  await excluirConta(primeira.titular);
  expect((await atualizar()).ativos).toBe(6);
  expect(await listarTotaisDeAtividade(ambiente.banco)).toContainEqual({
    ...ontem,
    ativos: 4,
    primeirasAcoes: "menos de 5",
    diasAtePrimeiraAcao: "menos de 5",
    voltaramNoDia1: "menos de 5",
    voltaramNoDia7: "menos de 5",
  });
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM operation_receipts WHERE owner_id = ANY($1)", [
      [primeira.titular, pendente.titular],
    ]),
  ).toEqual([]);
});

it("grava o dia de criação, edição, conclusão e reabertura e ignora a exclusão", async () => {
  const pessoa = await ambiente.pessoa();
  const id = ambiente.novoId();
  const pedidos = [
    { nome: "criarTarefa", versao: null, changes: tarefa },
    {
      nome: "editarTarefa",
      versao: 1,
      changes: { title: { seen: tarefa.title.next, next: "Editada" } },
    },
    { nome: "concluirTarefa", versao: 2, changes: { status: { seen: "open", next: "done" } } },
    { nome: "reabrirTarefa", versao: 3, changes: { status: { seen: "done", next: "open" } } },
    { nome: "excluirTarefa", versao: 4, changes: {} },
  ];
  for (const pedido of pedidos) {
    const resposta = await pessoa.comando(pedido.nome, {
      entity_id: id,
      observed_version: pedido.versao,
      changes: pedido.changes,
    });
    expect(resposta.corpo.receipt.result).toBe("applied");
    ambiente.relogio.avancar(DIA);
  }
  expect(await ambiente.comoAdmin("SELECT 1 FROM activity_private.useful_activity")).toEqual([]);
  await atualizar();
  expect(
    await ambiente.comoAdmin("SELECT day::text FROM activity_private.useful_activity ORDER BY day"),
  ).toEqual(["2026-03-16", "2026-03-17", "2026-03-18", "2026-03-19"].map((day) => ({ day })));
});

it("a limpeza apaga dias com mais de 90 dias e o recibo recente não os repõe", async () => {
  const [data] = await ambiente.comoAdmin<{ dia: string }>(
    "SELECT (now() AT TIME ZONE 'UTC')::date::text AS dia",
  );
  if (!data) throw new Error("Dia do banco ausente.");
  const hoje = Date.parse(`${data.dia}T14:00:00Z`);
  ambiente.relogio.avancar(hoje - 91 * DIA - Date.parse(ambiente.relogio.agora()));
  const pessoa = await ambiente.pessoa({ fuso: "UTC" });
  const antigo = ambiente.relogio.agora();
  ambiente.relogio.avancar(60 * DIA);
  expect(
    (await pessoa.comando("criarTarefa", { created_at: antigo, changes: tarefa })).corpo.receipt
      .result,
  ).toBe("applied");
  ambiente.relogio.avancar(DIA);
  const limite = instante(new Date(Date.parse(antigo) + DIA).toISOString());
  expect(
    (await pessoa.comando("criarTarefa", { created_at: limite, changes: tarefa })).corpo.receipt
      .result,
  ).toBe("applied");
  await atualizar();
  ambiente.relogio.avancar(30 * DIA);
  await criarExecutor(ambiente.fontes).limpar();
  expect(
    await ambiente.comoAdmin(
      "SELECT activity_day::text FROM operation_receipts ORDER BY recorded_at",
    ),
  ).toEqual([{ activity_day: null }, { activity_day: limite.slice(0, 10) }]);
  await atualizar();
  expect(
    await ambiente.comoAdmin("SELECT day::text FROM activity_private.useful_activity"),
  ).toEqual([{ day: limite.slice(0, 10) }]);
});

it("a exclusão deixa contribuição anônima apenas no próprio dia e ela vence em 30 dias", async () => {
  const [data] = await ambiente.comoAdmin<{ dia: string }>(
    "SELECT (now() AT TIME ZONE 'UTC')::date::text AS dia",
  );
  if (!data) throw new Error("Dia do banco ausente.");
  ambiente.relogio.avancar(
    Date.parse(`${data.dia}T14:00:00Z`) - Date.parse(ambiente.relogio.agora()) - DIA,
  );
  const pessoa = await ambiente.pessoa({ fuso: "UTC" });
  await pessoa.comando("criarTarefa", { changes: tarefa });
  await atualizar();
  ambiente.relogio.avancar(DIA);
  await excluirConta(pessoa.titular);
  await atualizar();
  expect(
    await ambiente.comoAdmin(
      "SELECT day::text, deleted_active FROM activity_private.active_people_daily WHERE deleted_active > 0 ORDER BY day",
    ),
  ).toEqual([{ day: data.dia, deleted_active: 1 }]);
  expect((await atualizar()).ativos).toBe(1);
  ambiente.relogio.avancar(30 * DIA);
  expect((await atualizar()).ativos).toBe(0);
  expect(
    await ambiente.comoAdmin(
      "SELECT 1 FROM activity_private.active_people_daily WHERE deleted_active > 0",
    ),
  ).toEqual([]);
});

it("a exclusão efetiva conta o recibo pendente antes de apagar os recibos", async () => {
  const [data] = await ambiente.comoAdmin<{ dia: string }>(
    "SELECT (now() AT TIME ZONE 'UTC')::date::text AS dia",
  );
  if (!data) throw new Error("Dia do banco ausente.");
  ambiente.relogio.avancar(
    Date.parse(`${data.dia}T14:00:00Z`) - Date.parse(ambiente.relogio.agora()) - DIA,
  );
  const pessoa = await ambiente.pessoa({ fuso: "UTC" });
  expect((await pessoa.comando("criarTarefa", { changes: tarefa })).corpo.receipt.result).toBe(
    "applied",
  );
  ambiente.relogio.avancar(DIA);
  // Os sete dias já passaram, sem adiantar o dia de hoje que o banco e a apuração veem.
  await ambiente.comoAdmin(
    `UPDATE accounts SET deletion_requested_at = $2::timestamptz - interval '8 days',
         deletion_due_at = $2::timestamptz - interval '1 day'
     WHERE owner_id = $1`,
    [pessoa.titular, ambiente.relogio.agora()],
  );
  await criarEliminacao({
    ...ambiente.fontes,
    registrar: () => {},
    registroDeExclusoes: simularRegistroDeExclusoes(),
  }).executar();
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM accounts WHERE owner_id = $1", [pessoa.titular]),
  ).toEqual([]);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM operation_receipts WHERE owner_id = $1", [
      pessoa.titular,
    ]),
  ).toEqual([]);
  expect(
    await ambiente.comoAdmin(
      "SELECT day::text, deleted_active FROM activity_private.active_people_daily WHERE deleted_active > 0",
    ),
  ).toEqual([{ day: data.dia, deleted_active: 1 }]);
});

it("ações gravadas de hábitos, livros, agenda e arquivos entram pela API na apuração", async () => {
  const pedidos = [
    {
      nome: "criarHabito",
      changes: {
        name: { next: "Sintético" },
        icon: { next: "target" },
        weekly_target: { next: 3 },
      },
    },
    {
      nome: "criarLivro",
      changes: {
        title: { next: "Sintético" },
        author: { next: null },
        edition: { next: null },
        page_count: { next: 200 },
        initial_page: { next: null },
      },
    },
    { nome: "criarEvento", changes: camposParaCriarEvento(definicaoAgendaSintetica) },
    { nome: "criarPasta", changes: { name: { next: "Sintética" }, parent_id: { next: null } } },
  ];
  expect((await atualizar()).ativos).toBe(0);
  for (const pedido of pedidos) {
    const pessoa = await ambiente.pessoa();
    const resultado = await pessoa.comando(pedido.nome, { changes: pedido.changes });
    expect(resultado.corpo.receipt.result, pedido.nome).toBe("applied");
  }
  expect((await atualizar()).ativos).toBe(4);
});
