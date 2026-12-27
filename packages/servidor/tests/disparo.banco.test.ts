/** Quem chama o executor: cada resposta da API e o agendador, com o segredo. */
import { setTimeout as pausa } from "node:timers/promises";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { criarApi } from "../api.ts";
import { type Banco, criarBanco } from "../banco.ts";
import { DA_IDENTIDADE } from "../lib/limpeza.ts";
import type { Trabalho } from "../modulo.ts";
import { novaAnotacao } from "./apoio.ts";
import { abrirFila, contar, executorDe, semear, situacao } from "./fila-apoio.ts";
import { efeitoDeReferencia, moduloDaFila } from "./fila-de-teste.ts";

const MINUTO = 60_000;
const SEGREDO = "segredo-sintetico-do-agendador";
let ambiente: Ambiente;
let a: Pessoa;
let outraConexao: Banco;
let gravar: Trabalho["gravar"];
const modulos = [
  moduloDaFila("efeitos", { gravar: (...partes) => gravar(...partes) }, ["anotacao"]),
];

beforeAll(async () => {
  ambiente = await abrirFila(modulos);
  outraConexao = criarBanco(ambiente.configuracao("app_service"));
  a = await ambiente.pessoa();
});
beforeEach(async () => {
  await ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM test_marks; DELETE FROM test_effects");
  gravar = efeitoDeReferencia.gravar;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await outraConexao?.fechar();
  await ambiente?.fechar();
});

const chamada = (cabecalho = `Bearer ${SEGREDO}`, resto = "") =>
  new Request(`${ORIGEM}/api/trabalhos${resto}`, {
    method: "POST",
    headers: cabecalho ? { authorization: cabecalho } : {},
  });

const escrever = (cabecalhos: Pessoa["cabecalhos"], corpo: unknown) =>
  new Request(`${ORIGEM}/api/v1/comandos`, {
    method: "POST",
    headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });

describe("depois de cada resposta", () => {
  const apiCom = (gatilho: () => void) => criarApi({ ...ambiente.fontes, gatilho });

  it("o trabalho que a pessoa criou começa em até 10 segundos", async () => {
    let comecou = 0;
    gravar = async () => {
      comecou = performance.now();
    };
    const executor = executorDe(ambiente);
    let disparo = Promise.resolve();
    // Como o `after` do Next: a função roda depois que a resposta saiu.
    const api = apiCom(() => {
      setImmediate(() => {
        disparo = executor.disparar();
      });
    });

    const resposta = await api.tratar(
      escrever(a.cabecalhos, a.envelope("criarAnotacao", novaAnotacao("já"))),
    );
    const respondeu = performance.now();
    expect(resposta.status).toBe(200);
    expect(comecou).toBe(0);
    while (!comecou) await pausa(5);
    await disparo;

    expect(comecou - respondeu).toBeLessThan(10_000);
    expect(await contar(ambiente, "jobs", "status = 'done'")).toBe(1);
  });

  it("vale para a consulta, que encontra o que venceu, e não para quem não entrou", async () => {
    const gatilho = vi.fn();
    const api = apiCom(gatilho);

    await api.tratar(new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`));
    await api.tratar(
      escrever(
        { cookie: "", "x-app-account": "" },
        a.envelope("criarAnotacao", novaAnotacao("sem sessão")),
      ),
    );
    expect(gatilho).not.toHaveBeenCalled();

    await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/listaDeAnotacoes`, {
        headers: a.cabecalhos,
      }),
    );
    expect(gatilho).toHaveBeenCalledTimes(1);
  });

  it("a falha do gatilho não muda a resposta, nem leva a mensagem", async () => {
    const api = apiCom(() => {
      throw new Error("MARCADOR do gatilho");
    });
    ambiente.diagnosticos.length = 0;

    const resposta = await api.tratar(
      escrever(a.cabecalhos, a.envelope("criarAnotacao", novaAnotacao("segue"))),
    );

    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toMatchObject({ receipt: { result: "applied" } });
    expect(ambiente.diagnosticos).toContainEqual(
      expect.objectContaining({ evento: "fila", codigo: "indisponivel" }),
    );
    expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("MARCADOR");
  });

  it("com o banco fora, o disparo não rejeita", async () => {
    ambiente.diagnosticos.length = 0;
    const executor = executorDe(ambiente, {
      banco: {
        ...ambiente.banco,
        comoExecutor: () => Promise.reject(new Error("MARCADOR do banco")),
      },
    });

    await expect(executor.disparar()).resolves.toBeUndefined();

    expect(ambiente.diagnosticos).toEqual([
      expect.objectContaining({ evento: "fila", falha: { tipo: "Error", sqlstate: null } }),
    ]);
  });
});

describe("o agendador", () => {
  it.each([
    ["sem segredo configurado", undefined, `Bearer ${SEGREDO}`, 503],
    ["com o segredo vazio", "", "Bearer ", 503],
    ["com um segredo curto demais", "curto", "Bearer curto", 503],
    ["sem cabeçalho", SEGREDO, "", 401],
    ["com o segredo errado", SEGREDO, `Bearer ${SEGREDO}x`, 401],
    ["com o começo do segredo", SEGREDO, `Bearer ${SEGREDO.slice(0, -1)}`, 401],
    ["sem o esquema", SEGREDO, SEGREDO, 401],
  ])("%s, recusa sem tocar no banco", async (_caso, segredo, cabecalho, status) => {
    const { id } = await semear(ambiente, a, "efeitos");
    const consultas = vi.spyOn(pg.Client.prototype, "query");

    const resposta = await executorDe(ambiente).atender(chamada(cabecalho), segredo);

    expect(resposta.status).toBe(status);
    expect(await resposta.text()).toBe("");
    expect(consultas).not.toHaveBeenCalled();
    consultas.mockRestore();
    expect((await situacao(ambiente, id))?.status).toBe("pending");
  });

  it("roda cada trabalho pelo titular dele e não conta nada a quem chamou", async () => {
    const b = await ambiente.pessoa();
    await semear(ambiente, a, "efeitos");
    const executor = executorDe(ambiente);

    // O pedido tenta escolher a conta: não há nada a escolher.
    const comTrabalho = await executor.atender(
      chamada(undefined, `?owner_id=${b.titular}`),
      SEGREDO,
    );
    const semTrabalho = await executor.atender(chamada(), SEGREDO);

    for (const resposta of [comTrabalho, semTrabalho]) {
      expect([resposta.status, await resposta.text()]).toEqual([204, ""]);
    }
    expect(await contar(ambiente, "test_marks", `owner_id = '${a.titular}'`)).toBe(1);
    expect(await contar(ambiente, "test_marks", `owner_id = '${b.titular}'`)).toBe(0);
  });

  it("entregue duas vezes ao mesmo tempo, roda cada trabalho uma vez", async () => {
    const um = executorDe(ambiente);
    const outro = executorDe(ambiente, { banco: outraConexao });

    for (let rodada = 1; rodada <= 5; rodada += 1) {
      for (let i = 0; i < 6; i += 1) await semear(ambiente, a, "efeitos");

      const respostas = await Promise.all([
        um.atender(chamada(), SEGREDO),
        outro.atender(chamada(), SEGREDO),
      ]);

      expect(respostas.map((resposta) => resposta.status)).toEqual([204, 204]);
      expect(await contar(ambiente, "test_marks"), `rodada ${rodada}`).toBe(rodada * 6);
    }
    expect(await contar(ambiente, "jobs", "status <> 'done' OR attempts <> 1")).toBe(0);
  });

  it("com o produto parado, um trabalho com hora marcada começa em até 45 minutos", async () => {
    // Reserva a cada 30 minutos, com até 15 de atraso da hospedagem.
    const inicio = ambiente.relogio.agora();
    const para = new Date(Date.parse(inicio) + 1000).toISOString();
    const { id } = await semear(ambiente, a, "efeitos", { para });
    const executor = executorDe(ambiente);

    await executor.atender(chamada(), SEGREDO);
    expect((await situacao(ambiente, id))?.status).toBe("pending");
    ambiente.relogio.avancar(45 * MINUTO);
    await executor.atender(chamada(), SEGREDO);

    expect((await situacao(ambiente, id))?.status).toBe("done");
  });

  it("só a chamada das 7h UTC faz a limpeza do dia", async () => {
    const executor = executorDe(ambiente);
    const limpezas = () => ambiente.diagnosticos.filter((d) => d.evento === "limpeza").length;
    /** Avança até a próxima vez que o relógio marcar essa hora em UTC. */
    const irPara = (hora: string) => {
      const agora = Date.parse(ambiente.relogio.agora());
      const alvo = Date.parse(`${ambiente.relogio.agora().slice(0, 10)}T${hora}:00.000Z`);
      ambiente.relogio.avancar(alvo - agora + (alvo <= agora ? 24 * 60 * MINUTO : 0));
    };
    ambiente.diagnosticos.length = 0;

    for (const [hora, esperado] of [
      ["06:45", 0],
      ["07:00", 1],
      ["07:29", 2],
      ["07:30", 2],
      ["19:00", 2],
    ] as const) {
      irPara(hora);
      await executor.atender(chamada(), SEGREDO);
      // Cada limpeza diz o resumo do dia e uma linha por tabela de autorização.
      expect(limpezas(), hora).toBe(esperado * (1 + DA_IDENTIDADE.length));
    }
  });

  it("com o banco fora, responde que não deu, sem dizer por quê", async () => {
    const executor = executorDe(ambiente, {
      banco: {
        ...ambiente.banco,
        comoExecutor: () => Promise.reject(new Error("MARCADOR do banco")),
      },
    });

    const resposta = await executor.atender(chamada(), SEGREDO);

    expect([resposta.status, await resposta.text()]).toEqual([503, ""]);
  });
});
