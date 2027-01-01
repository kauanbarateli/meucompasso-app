/** A central pela API e pela fila, com Tarefas de verdade e o relógio controlado (MC28-01). */
import { respostaCentral } from "@app/avisos/contrato";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
let comeco: number;
beforeEach(async () => {
  comeco = Date.parse(ambiente.relogio.agora());
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
// Cada teste parte de 16/03/2026, 11h em São Paulo.
afterEach(() => ambiente.relogio.avancar(comeco - Date.parse(ambiente.relogio.agora())));
afterAll(() => ambiente?.fechar());

const ate = (momento: string) =>
  ambiente.relogio.avancar(Date.parse(momento) - Date.parse(ambiente.relogio.agora()));
const fila = () =>
  criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "avisos"),
  }).executar();

/** 17h de 16/03 em São Paulo. */
const AS_17 = "2026-03-16T20:00:00.000Z";

async function aplicar(pessoa: Pessoa, comando: string, dados: Record<string, unknown>) {
  const resposta = await pessoa.comando(comando, dados);
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}

async function tarefaComAviso(pessoa: Pessoa, titulo = "Pagar o boleto", dia = "2026-03-16") {
  const id = ambiente.novoId();
  await aplicar(pessoa, "criarTarefa", {
    entity_id: id,
    changes: {
      title: { next: titulo },
      description: { next: "" },
      due_on: { next: dia },
      due_time: { next: "17:00" },
    },
  });
  await aplicar(pessoa, "marcarAviso", {
    entity_id: id,
    changes: { item_type: { next: "tarefa" }, lead: { next: "na_hora" }, hour: { next: null } },
  });
  return id;
}

const central = async (pessoa: Pessoa) =>
  respostaCentral.parse((await pessoa.consulta("centralDeAvisos")).corpo.data);
const linhas = (pessoa: Pessoa) =>
  ambiente.comoAdmin("SELECT * FROM notices WHERE owner_id = $1 ORDER BY mark", [pessoa.titular]);

describe("do pedido ao toque", () => {
  it("chega a hora e a central mostra um aviso que leva à tarefa", async () => {
    const tarefa = await tarefaComAviso(a);
    expect(await central(a)).toMatchObject({
      proximos: [{ item: tarefa, titulo: "Pagar o boleto", horario: AS_17 }],
      historico: [],
      naoVistos: 0,
    });

    ate(AS_17);
    await fila();

    expect(await central(a)).toMatchObject({
      proximos: [],
      historico: [{ item: tarefa, horario: AS_17, atrasado: false, visto: false }],
      naoVistos: 1,
    });
    expect(await linhas(a)).toHaveLength(1);
  });

  it("mudar o prazo leva o aviso junto, e nada aparece às 17h", async () => {
    const tarefa = await tarefaComAviso(a);
    await aplicar(a, "editarTarefa", {
      entity_id: tarefa,
      observed_version: 1,
      changes: {
        due_on: { seen: "2026-03-16", next: "2026-03-17" },
        due_time: { seen: "17:00", next: "10:00" },
      },
    });
    await fila();
    ate(AS_17);
    await fila();

    expect(await central(a)).toMatchObject({
      proximos: [{ horario: "2026-03-17T13:00:00.000Z" }],
      historico: [],
    });
  });

  it("concluir antes da hora cancela", async () => {
    const tarefa = await tarefaComAviso(a);
    await aplicar(a, "concluirTarefa", {
      entity_id: tarefa,
      observed_version: 1,
      changes: { status: { seen: "open", next: "done" } },
    });
    await fila();
    ate(AS_17);
    await fila();

    expect(await central(a)).toMatchObject({ proximos: [], historico: [], naoVistos: 0 });
  });

  it("a mesma ocorrência não vira dois registros, por mais que o item mude", async () => {
    const tarefa = await tarefaComAviso(a);
    for (const [versao, titulo] of [
      [1, "Um"],
      [2, "Dois"],
    ] as const) {
      await aplicar(a, "editarTarefa", {
        entity_id: tarefa,
        observed_version: versao,
        changes: { title: { seen: versao === 1 ? "Pagar o boleto" : "Um", next: titulo } },
      });
    }
    await fila();
    await fila();

    expect(await linhas(a)).toHaveLength(1);
  });

  it("atrasado por queda do serviço aparece com o horário original", async () => {
    await tarefaComAviso(a);
    ate("2026-03-16T22:00:00.000Z");
    await fila();

    expect((await central(a)).historico).toMatchObject([{ horario: AS_17, atrasado: true }]);
  });

  it("recusa o horário que já passou, e diz o motivo", async () => {
    const tarefa = await tarefaComAviso(a);
    ate("2026-03-16T19:30:00.000Z");

    const resposta = await a.comando("mudarAviso", {
      entity_id: tarefa,
      observed_version: 1,
      changes: { lead: { seen: "na_hora", next: "1_hora" } },
    });

    expect(resposta.corpo.receipt).toMatchObject({
      result: "rejected",
      code: "horario_passado",
    });
  });
});

describe("fuso da conta", () => {
  const trocar = async (pessoa: Pessoa, para: string) => {
    await aplicar(pessoa, "trocarFuso", {
      entity_id: pessoa.titular,
      observed_version: 1,
      changes: { timezone: { seen: "America/Sao_Paulo", next: para } },
    });
    await fila();
  };

  it("recalcula o que ainda não tocou", async () => {
    await tarefaComAviso(a);
    await trocar(a, "America/Manaus");

    expect((await central(a)).proximos).toMatchObject([{ horario: "2026-03-16T21:00:00.000Z" }]);
    expect(await linhas(a)).toHaveLength(1);
  });

  it("não repete o que já tocou", async () => {
    await tarefaComAviso(a);
    ate(AS_17);
    await fila();
    await trocar(a, "America/Manaus");
    ate("2026-03-16T21:00:00.000Z");
    await fila();

    expect(await central(a)).toMatchObject({ proximos: [], historico: [{ horario: AS_17 }] });
    expect(await linhas(a)).toHaveLength(1);
  });

  it("o que caiu no intervalo toca na hora da troca", async () => {
    await tarefaComAviso(a);
    ate("2026-03-16T19:30:00.000Z");
    // Em Noronha as 17h da tarefa foram às 19h UTC.
    await trocar(a, "America/Noronha");
    await fila();

    expect(await central(a)).toMatchObject({
      proximos: [],
      historico: [{ horario: "2026-03-16T19:00:00.000Z", atrasado: true }],
    });
  });
});

describe("adiar, ver e desligar", () => {
  async function tocado(pessoa: Pessoa) {
    await tarefaComAviso(pessoa);
    ate(AS_17);
    await fila();
    const [linha] = (await central(pessoa)).historico;
    if (!linha) throw new Error("O aviso não tocou.");
    return linha;
  }

  it("adiar muda a mesma ocorrência, que volta a tocar", async () => {
    const linha = await tocado(a);
    await aplicar(a, "adiarAviso", {
      entity_id: linha.id,
      observed_version: linha.version,
      changes: { snooze: { seen: null, next: "10_minutos" } },
    });
    expect((await central(a)).proximos).toMatchObject([
      { id: linha.id, horario: AS_17, devido: "2026-03-16T20:10:00.000Z", adiado: true },
    ]);

    ate("2026-03-16T20:10:00.000Z");
    await fila();

    expect((await central(a)).historico).toMatchObject([{ id: linha.id, horario: AS_17 }]);
    expect(await linhas(a)).toHaveLength(1);
  });

  it("marcar como visto tira do número do sino", async () => {
    const linha = await tocado(a);
    await aplicar(a, "marcarAvisoVisto", {
      entity_id: linha.id,
      observed_version: linha.version,
      changes: { seen: { seen: false, next: true } },
    });

    expect(await central(a)).toMatchObject({ naoVistos: 0, historico: [{ visto: true }] });
  });

  it("desligar o tipo cancela os próximos e mantém o histórico; religar devolve", async () => {
    await tocado(a);
    // A segunda é para o dia seguinte, para ainda estar por vir.
    const outra = await tarefaComAviso(a, "Depois", "2026-03-17");
    const preferencia = ambiente.novoId();
    await aplicar(a, "criarPreferenciaDeAviso", {
      entity_id: preferencia,
      changes: { item_type: { next: "tarefa" }, enabled: { next: false } },
    });

    expect(await central(a)).toMatchObject({
      proximos: [],
      historico: [{ horario: AS_17 }],
      tipos: [
        { tipo: "tarefa", ligado: false },
        { tipo: "contaapagar", ligado: true },
        { tipo: "propostadoassistente", ligado: true },
        { tipo: "regrapessoal", ligado: true },
        { tipo: "compromisso", ligado: true },
      ],
    });

    await aplicar(a, "editarPreferenciaDeAviso", {
      entity_id: preferencia,
      observed_version: 1,
      changes: { enabled: { seen: false, next: true } },
    });

    expect((await central(a)).proximos).toMatchObject([{ item: outra }]);
  });
});

it("a linha da conta diz quando os valores estão à mostra, e a da tarefa nunca", async () => {
  const conta = ambiente.novoId();
  await aplicar(a, "criarContaAPagar", {
    entity_id: conta,
    changes: {
      name: { next: "Aluguel 2 de 12" },
      amount_cents: { next: 1234567 },
      due_on: { next: "2026-03-16" },
      alert_time: { next: "17:00" },
    },
  });
  const tarefa = await tarefaComAviso(a);
  // O aviso da conta a pagar nasce na fila, e não no comando que a cria.
  await fila();
  const porItem = async () =>
    new Map((await central(a)).proximos.map((linha) => [linha.item, linha]));
  const ocultar = (versao: number, oculto: boolean) =>
    aplicar(a, "mudarValoresOcultos", {
      entity_id: a.titular,
      observed_version: versao,
      changes: { hidden: { seen: !oculto, next: oculto } },
    });

  expect((await porItem()).get(conta)).toMatchObject({
    titulo: "Aluguel 2 de 12",
    valoresAVista: true,
  });
  expect((await porItem()).get(tarefa)).not.toHaveProperty("valoresAVista");

  await ocultar(1, true);
  // O nome continua vindo: quem decide o que escrever é a Central.
  expect((await porItem()).get(conta)).toMatchObject({ titulo: "Aluguel 2 de 12" });
  expect((await porItem()).get(conta)).not.toHaveProperty("valoresAVista");

  await ocultar(2, false);
  expect((await porItem()).get(conta)).toHaveProperty("valoresAVista", true);
});

it("o canal de e-mail começa desligado e a escolha é isolada por conta", async () => {
  const preferencias = async (pessoa: Pessoa) =>
    (
      (await pessoa.consulta("preferenciasDeAvisos")).corpo.data as {
        tipos: { tipo: string; emailLigado: boolean; ligado: boolean }[];
      }
    ).tipos.find(({ tipo }) => tipo === "contaapagar");
  expect(await preferencias(a)).toMatchObject({ emailLigado: false, ligado: true });
  expect(await preferencias(b)).toMatchObject({ emailLigado: false, ligado: true });
  const id = ambiente.novoId();
  await aplicar(a, "criarPreferenciaDeAviso", {
    entity_id: id,
    changes: {
      item_type: { next: "contaapagar" },
      enabled: { next: true },
      email_enabled: { next: true },
    },
  });
  expect(await preferencias(a)).toMatchObject({ emailLigado: true, ligado: true });
  expect(await preferencias(b)).toMatchObject({ emailLigado: false, ligado: true });
  await aplicar(a, "editarPreferenciaDeAviso", {
    entity_id: id,
    observed_version: 1,
    changes: { email_enabled: { seen: true, next: false } },
  });
  expect(await preferencias(a)).toMatchObject({ emailLigado: false, ligado: true });
});

describe("contas A e B", () => {
  it("B não vê nem mexe no aviso de A", async () => {
    const tarefa = await tarefaComAviso(a, "Só de A");
    ate(AS_17);
    await fila();
    const [linha] = (await central(a)).historico;
    const antes = await linhas(a);

    expect(await central(b)).toMatchObject({ proximos: [], historico: [], naoVistos: 0 });
    expect(
      (await b.consulta("avisoDoItem", { tipo: "tarefa", id: tarefa })).corpo.data,
    ).toMatchObject({ escolha: null, item: null, proximo: null });
    for (const [comando, changes] of [
      ["marcarAvisoVisto", { seen: { seen: false, next: true } }],
      ["adiarAviso", { snooze: { seen: null, next: "1_hora" } }],
    ] as const) {
      const resposta = await b.comando(comando, {
        entity_id: linha?.id,
        observed_version: linha?.version,
        changes,
      });
      expect(resposta.corpo.receipt, comando).toMatchObject({ code: "nao_encontrado" });
    }
    const pedido = await b.comando("marcarAviso", {
      entity_id: tarefa,
      changes: { item_type: { next: "tarefa" }, lead: { next: "na_hora" }, hour: { next: null } },
    });
    expect(pedido.corpo.receipt).toMatchObject({ code: "item_indisponivel" });
    expect(await linhas(a)).toEqual(antes);
  });
});

it("a elegibilidade do endereço confirmado respeita conta e supressão", async () => {
  const { contaPodeReceberAviso } = await import("@app/conta/servidor");
  const [usuario] = await ambiente.comoAdmin<{ email: string }>(
    'SELECT email FROM identity."user" WHERE id = $1',
    [a.titular],
  );
  if (!usuario) throw new Error("Conta sintética ausente.");
  const resumo = "s".repeat(43);
  const conexao = await ambiente.banco.conexoes.connect();
  const confirmar = (vale: boolean) =>
    conexao.query('UPDATE identity."user" SET "emailVerified" = $2 WHERE id = $1', [
      a.titular,
      vale,
    ]);
  // A conferência trava a linha da conta até a transação acabar (`FOR SHARE`). Quem grava a conta
  // por outra conexão esperaria por ela para sempre: solta antes, e começa outra depois.
  async function gravarPorFora(consulta: string, parametros: unknown[]) {
    await conexao.query("ROLLBACK");
    await ambiente.comoAdmin(consulta, parametros);
    await conexao.query("BEGIN");
    await confirmar(true);
  }
  try {
    await conexao.query("BEGIN");
    await confirmar(false);
    const conferir = () =>
      contaPodeReceberAviso(
        (consulta, parametros) => conexao.query(consulta, [...parametros]),
        a.titular,
        usuario.email,
        [resumo],
        ambiente.relogio.agora(),
      );
    expect(await conferir()).toBe(false);
    await confirmar(true);
    expect(await conferir()).toBe(true);
    // As datas da exclusão só mudam pelas funções (ADR 0070): o teste as grava por fora.
    await gravarPorFora(
      "UPDATE accounts SET deletion_requested_at = $2, deletion_due_at = $2::timestamptz + interval '7 days' WHERE owner_id = $1",
      [a.titular, ambiente.relogio.agora()],
    );
    expect(await conferir()).toBe(false);
    await gravarPorFora(
      "UPDATE accounts SET deletion_requested_at = NULL, deletion_due_at = NULL WHERE owner_id = $1",
      [a.titular],
    );
    expect(await conferir()).toBe(true);
    await conexao.query(
      "INSERT INTO identity.email_suppression (address_hash, reason, expires_at) VALUES ($1, 'devolvido', $2::timestamptz + interval '1 day')",
      [resumo, ambiente.relogio.agora()],
    );
    expect(await conferir()).toBe(false);
    expect(
      await contaPodeReceberAviso(
        (consulta, parametros) => conexao.query(consulta, [...parametros]),
        b.titular,
        usuario.email,
        [],
        ambiente.relogio.agora(),
      ),
    ).toBe(false);
  } finally {
    await conexao.query("ROLLBACK");
    conexao.release();
  }
});
