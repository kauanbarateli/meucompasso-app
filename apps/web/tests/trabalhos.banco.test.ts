/** A fila como o aplicativo a monta: o gatilho do Next, a rota e o agendamento declarado. */
import { readFileSync } from "node:fs";
import { PRAZO_DO_DOWNLOAD_DA_COPIA_MS } from "@app/arquivos/contrato";
import { LIMITES_DE_ARQUIVOS } from "@app/conectores/armazenamento";
import { aceitar } from "@app/conta/servidor";
import { POSSE_DO_TRABALHO_MS } from "@app/servidor/modulo";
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
    agendador: (cabecalho = `Bearer ${segredo}`, pessoa: Record<string, string> = {}) =>
      rota.POST(
        new Request(`${ORIGEM}/api/trabalhos`, {
          method: "POST",
          headers: { ...pessoa, authorization: cabecalho },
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

  it("a rota cobre o trabalho mais demorado tomado no fim, e menos que a posse", async () => {
    const { maxDuration } = await import("../app/api/trabalhos/route.ts");

    // O mais demorado: o download da cópia do Drive ou a finalização, que vale a conferência
    // inteira. Mudou um deles, a janela ou a rota? Mude os outros.
    const maisDemorado = Math.max(
      PRAZO_DO_DOWNLOAD_DA_COPIA_MS,
      LIMITES_DE_ARQUIVOS.conferenciaSegundos * 1000,
    );
    expect(maxDuration * 1000 - TETO_DA_TOMADA_MS - maisDemorado).toBe(15_000);
    expect(maxDuration * 1000).toBeLessThan(POSSE_DO_TRABALHO_MS);
  });

  it("sem segredo no ambiente, a rota se recusa", async () => {
    const { agendador } = await aplicacao(null);

    expect((await agendador("Bearer ")).status).toBe(503);
  });

  it("parado e com a fila vazia por uma hora, só a reserva consulta, três vezes", async () => {
    // A contagem e o diagnóstico estão ligados também durante o repouso.
    vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
    // Só o relógio e os temporizadores: a rede continua de verdade.
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval"] });
    vi.setSystemTime(new Date("2026-03-16T12:00:00Z"));
    const { agendador, consulta } = await aplicacao();
    // Alguém usa o produto e vai embora.
    expect((await consulta()).status).toBe(200);
    await Promise.all(depois.splice(0).map((tarefa) => tarefa()));
    await vi.advanceTimersByTimeAsync(60_000);
    const contagem = contarBanco();

    // Simula as visitas no início, no meio e no fim da janela de uma hora.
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
    // Uma conexão por visita. Aos sete comandos da tomada somam-se os quatro da transação
    // que procura chaves de arquivos sem titular: begin, papel do executor, busca e commit.
    expect(visitas).toEqual(Array.from({ length: 3 }, () => ({ conexoes: 1, consultas: 11 })));
  });

  it("a reserva existente abre e encerra o alerta de fila atrasada", async () => {
    vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval"] });
    vi.setSystemTime(new Date("2026-03-16T12:00:00Z"));
    const { agendador } = await aplicacao();
    const id = ambiente.novoId();
    await ambiente.comoAdmin(
      "UPDATE operation_diagnostics.episodes SET active = false WHERE code = 'fila_atrasada'",
    );
    await ambiente.comoAdmin(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       VALUES ($1, $2, 'sem_executor_sintetico', 'tarefa', $2, '2026-03-16T10:00:00Z')`,
      [a.titular, id],
    );
    const contagem = async () =>
      (
        await ambiente.comoAdmin<{ total: number }>(
          "SELECT count(*)::int AS total FROM operation_diagnostics.alerts WHERE code = 'fila_atrasada'",
        )
      )[0]?.total ?? 0;
    try {
      const antes = await contagem();
      expect((await agendador()).status).toBe(204);
      expect(await contagem()).toBe(antes + 1);
      expect((await agendador()).status).toBe(204);
      expect(await contagem()).toBe(antes + 1);
      await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 AND id = $2", [a.titular, id]);
      expect((await agendador()).status).toBe(204);
      expect(
        await ambiente.comoAdmin(
          "SELECT active FROM operation_diagnostics.episodes WHERE code = 'fila_atrasada'",
        ),
      ).toEqual([{ active: false }]);
    } finally {
      await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 AND id = $2", [a.titular, id]);
      await ambiente.comoAdmin(
        "UPDATE operation_diagnostics.episodes SET active = false WHERE code = 'fila_atrasada'",
      );
    }
  });

  it("falha do diagnóstico não impede a visita da fila", async () => {
    vi.stubEnv("DIAGNOSTICO_ATIVO", "1");
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "setInterval"] });
    vi.setSystemTime(new Date("2026-03-16T12:00:00Z"));
    const { agendador } = await aplicacao();
    const id = ambiente.novoId();
    await ambiente.comoAdmin(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       VALUES ($1, $2, 'sem_executor_sintetico', 'tarefa', $2, '2026-03-16T10:00:00Z')`,
      [a.titular, id],
    );
    await ambiente.comoAdmin(
      "REVOKE UPDATE (active) ON operation_diagnostics.episodes FROM app_worker",
    );
    try {
      expect((await agendador()).status).toBe(204);
    } finally {
      await ambiente.comoAdmin(
        "GRANT UPDATE (active) ON operation_diagnostics.episodes TO app_worker",
      );
      await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 AND id = $2", [a.titular, id]);
    }
  });

  it("o agendador desperta o correio vencido e deixa a mensagem futura", async () => {
    const { agendador } = await aplicacao();
    const vencido = ambiente.novoId();
    const futuro = ambiente.novoId();
    await ambiente.comoAdmin(
      `INSERT INTO identity.email_outbox (id, owner_id, kind, address_hash, sealed, next_attempt_at, expires_at)
       VALUES ($1, $3, 'senha_trocada', repeat('a', 43), decode('00', 'hex'), now() - interval '1 minute', now() + interval '1 hour'),
              ($2, $3, 'email_trocado', repeat('b', 43), decode('00', 'hex'), now() + interval '1 hour', now() + interval '2 hours')`,
      [vencido, futuro, a.titular],
    );
    try {
      expect((await agendador()).status).toBe(204);
      expect(
        await ambiente.comoAdmin("SELECT id FROM identity.email_outbox WHERE id = ANY($1)", [
          [vencido, futuro],
        ]),
      ).toEqual([{ id: futuro }]);
    } finally {
      await ambiente.comoAdmin("DELETE FROM identity.email_outbox WHERE id = ANY($1)", [
        [vencido, futuro],
      ]);
    }
  });

  it("pedido sem o segredo não chega ao banco, qualquer que seja a sessão", async () => {
    const b = await ambiente.pessoa();
    const { agendador } = await aplicacao();
    const contagem = contarBanco();
    const deA = await agendador("Bearer errado", a.cabecalhos);
    const deB = await agendador("Bearer errado", b.cabecalhos);
    const semSessao = await agendador("Bearer errado");
    expect([deA.status, deB.status, semSessao.status]).toEqual([401, 401, 401]);
    expect(await deA.text()).toBe(await deB.text());
    expect(await semSessao.text()).toBe("");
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
    const normal = await consulta();
    const { request_id: idNormal, ...corpoNormal } = (await normal.json()) as {
      request_id: string;
      data: { tarefas: unknown[] };
    };
    expect(normal.status).toBe(200);
    expect(corpoNormal.data.tarefas).toEqual([]);
    expect(depois).toHaveLength(1);

    quebrar = true;
    const resposta = await consulta();

    expect(resposta.status).toBe(normal.status);
    const { request_id: idComFalha, ...corpoComFalha } = (await resposta.json()) as {
      request_id: string;
      data: { tarefas: unknown[] };
    };
    expect(idNormal).toEqual(expect.any(String));
    expect(idComFalha).toEqual(expect.any(String));
    expect(corpoComFalha).toEqual(corpoNormal);
    expect(depois).toHaveLength(1);
  });
});
