/** A fila como o aplicativo a monta: o gatilho do Next, a rota e o agendamento declarado. */
import { readFileSync } from "node:fs";
import { aceitar } from "@app/conta/servidor";
import { TETO_DA_TOMADA_MS } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const depois = vi.hoisted(() => [] as (() => unknown)[]);
let quebrar = false;
vi.mock("next/server", () => ({
  after: (tarefa: () => unknown) => {
    if (quebrar) throw new Error("fora de um pedido");
    depois.push(tarefa);
  },
}));

const SEGREDO = "segredo-sintetico-do-agendador";
let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  a = await ambiente.pessoa();
  // O serviço montado pelo aplicativo só atende quem aceitou os textos (LG-03).
  await aceitar(ambiente.banco, a.titular, textosAtuais());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  depois.length = 0;
  quebrar = false;
});
afterAll(() => ambiente?.fechar());

/** A montagem e a rota de produção, carregadas do zero, como num processo novo. */
async function aplicacao(segredo: string | null = SEGREDO) {
  const { host, port, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://app_service@${host}:${port}/${database}`);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("CRON_SECRET", segredo ?? undefined);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.resetModules();
  const rota = await import("../app/api/trabalhos/route.ts");
  const { api } = await import("../servidor/montagem.ts");
  return {
    agendador: (cabecalho = `Bearer ${segredo}`) =>
      rota.POST(
        new Request(`${ORIGEM}/api/trabalhos`, {
          method: "POST",
          headers: { authorization: cabecalho },
        }),
      ),
    consulta: () =>
      api().tratar(
        new Request(`${ORIGEM}/api/v1/consultas/listaDeTarefas`, {
          headers: a.cabecalhos,
        }),
      ),
  };
}

/** Cada comando mandado ao banco, inclusive a conferência de papel de conexão nova. */
function contarBanco() {
  const consultas = vi.spyOn(pg.Client.prototype, "query");
  const conexoes = vi.spyOn(pg.Client.prototype, "connect");
  return () => ({ conexoes: conexoes.mock.calls.length, consultas: consultas.mock.calls.length });
}

const agendamento = () =>
  JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));

describe("agendamento da hospedagem", () => {
  it("chama a rota a cada 30 minutos, por POST", () => {
    expect(agendamento().schedules).toEqual({
      trabalhos: { schedule: "*/30 * * * *", path: "/api/trabalhos", requestMethod: "POST" },
    });
  });

  it("a rota vive 15 s além do teto em que a fila ainda toma trabalho", async () => {
    const { maxDuration } = await import("../app/api/trabalhos/route.ts");

    // Mudou um dos dois? Mude o outro, com a mesma margem.
    expect(maxDuration * 1000 - TETO_DA_TOMADA_MS).toBe(15_000);
  });

  it("sem segredo no ambiente, a rota se recusa", async () => {
    const { agendador } = await aplicacao(null);

    expect((await agendador("Bearer ")).status).toBe(503);
  });

  it("parado e com a fila vazia por uma hora, só a reserva consulta, três vezes", async () => {
    // Só o relógio e os temporizadores: a rede continua de verdade.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval"] });
    vi.setSystemTime(new Date("2026-03-16T12:00:00Z"));
    const { agendador, consulta } = await aplicacao();
    // Alguém usa o produto e vai embora.
    expect((await consulta()).status).toBe(200);
    await Promise.all(depois.splice(0).map((tarefa) => tarefa()));
    await vi.advanceTimersByTimeAsync(60_000);
    const contagem = contarBanco();

    // A hora inteira, das 12h01 às 13h01: a reserva cai às 12h30 e 13h00; na janela fechada
    // cabe mais uma, a das 13h30 não.
    const visitas: ReturnType<typeof contagem>[] = [];
    let antes = contagem();
    for (let visita = 0; visita < 3; visita += 1) {
      await vi.advanceTimersByTimeAsync(visita ? 30 * 60_000 : 0);
      expect(contagem(), "consulta fora da reserva").toEqual(antes);
      expect((await agendador()).status).toBe(204);
      const agora = contagem();
      visitas.push({
        conexoes: agora.conexoes - antes.conexoes,
        consultas: agora.consultas - antes.consultas,
      });
      antes = agora;
    }
    await vi.advanceTimersByTimeAsync(60_000);

    expect(contagem()).toEqual(antes);
    expect(depois).toEqual([]);
    // Uma conexão nova e sete comandos por visita: conferência do papel, begin, papel do
    // executor, trava, vencidas, tomada e commit.
    expect(visitas).toEqual(Array.from({ length: 3 }, () => ({ conexoes: 1, consultas: 7 })));
  });

  it("pedido sem o segredo não chega ao banco", async () => {
    const { agendador } = await aplicacao();
    const contagem = contarBanco();

    expect((await agendador("Bearer errado")).status).toBe(401);

    expect(contagem()).toEqual({ conexoes: 0, consultas: 0 });
  });
});

describe("gatilho depois da resposta", () => {
  it("fica para depois da resposta e então passa na fila", async () => {
    const { consulta } = await aplicacao();

    expect((await consulta()).status).toBe(200);
    expect(depois).toHaveLength(1);
    const contagem = contarBanco();
    await depois[0]?.();

    expect(contagem().consultas).toBeGreaterThan(0);
  });

  it("se o Next recusar adiar, a resposta sai igual", async () => {
    const { consulta } = await aplicacao();
    quebrar = true;

    const resposta = await consulta();

    expect([resposta.status, (await resposta.json()).data]).toEqual([200, { tarefas: [] }]);
  });
});
