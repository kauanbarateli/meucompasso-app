import { setTimeout as pausa } from "node:timers/promises";
import { instante } from "@app/base/tempo";
import { sql } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { type Banco, criarBanco } from "../banco.ts";
import { consultaDeTomada } from "../lib/fila.ts";
import type { Alvo, Trabalho } from "../modulo.ts";
import { abrirFila, contar, executorDe, portao, semear, situacao } from "./fila-apoio.ts";
import { moduloDaFila } from "./fila-de-teste.ts";

let ambiente: Ambiente;
let a: Pessoa;
let outraConexao: Banco;
const vazio = async () => {};
/** O que cada módulo faz na preparação e na gravação, escolhido pelo teste. */
const esperas: Record<string, (alvo: Alvo) => Promise<void>> = {};
const trabalhos: Record<string, Trabalho["gravar"]> = {};
const modulos = ["lento", "rapido"].map((id) =>
  moduloDaFila(id, {
    preparar: (alvo) => (esperas[id] ?? vazio)(alvo),
    gravar: (...partes) => (trabalhos[id] ?? vazio)(...partes),
  }),
);
let permitido: NonNullable<Trabalho["permitido"]>;
modulos.push(
  moduloDaFila("guardado", {
    permitido: (...partes) => permitido(...partes),
    gravar: (...partes) => (trabalhos.guardado ?? vazio)(...partes),
  }),
);

beforeAll(async () => {
  ambiente = await abrirFila(modulos);
  outraConexao = criarBanco(ambiente.configuracao("app_service"));
});
beforeEach(async () => {
  await ambiente.comoAdmin("DELETE FROM jobs");
  a = await ambiente.pessoa();
  for (const nome of Object.keys(trabalhos)) delete trabalhos[nome];
  for (const nome of Object.keys(esperas)) delete esperas[nome];
  permitido = async () => true;
});
afterEach(() => {
  for (const soltar of presos.splice(0)) soltar();
});
afterAll(async () => {
  await outraConexao?.fechar();
  await ambiente?.fechar();
});

const ate = async (condicao: () => boolean | Promise<boolean>) => {
  while (!(await condicao())) await pausa(5);
};

/** Segura cada trabalho até `soltar`, contando quantos estiveram juntos por grupo. */
const presos: (() => void)[] = [];

function segurar(grupo: (entidade: string) => string) {
  const trava = portao();
  // Solto também no fim do teste: trabalho preso travaria a suíte em vez de fazê-la falhar.
  presos.push(trava.abrir);
  const juntos = new Map<string, number>();
  const maximo = new Map<string, number>();
  const iniciados: string[] = [];
  const esperar = async (alvo: Alvo) => {
    const nome = grupo(alvo.id);
    juntos.set(nome, (juntos.get(nome) ?? 0) + 1);
    maximo.set(nome, Math.max(maximo.get(nome) ?? 0, juntos.get(nome) ?? 0));
    iniciados.push(alvo.id);
    await trava.esperar;
    juntos.set(nome, (juntos.get(nome) ?? 1) - 1);
  };
  return { esperar, maximo, iniciados, soltar: trava.abrir };
}

const instanteEm = (minuto: number) => `2026-03-16T13:${String(minuto).padStart(2, "0")}:00.000Z`;

describe("limites", () => {
  it("cinco ao mesmo tempo por módulo, mesmo com dois executores", async () => {
    const preso = segurar(() => "lento");
    esperas.lento = preso.esperar;
    for (let i = 0; i < 12; i += 1) await semear(ambiente, a, "lento");

    const um = executorDe(ambiente).executar();
    await ate(() => preso.iniciados.length === 5);
    await executorDe(ambiente, { banco: outraConexao }).executar();

    expect(preso.iniciados).toHaveLength(5);
    expect(await contar(ambiente, "jobs", "status = 'pending'")).toBe(7);
    preso.soltar();
    await um;
    expect(preso.maximo.get("lento")).toBe(5);
    expect(await contar(ambiente, "jobs", "status = 'done' AND attempts = 1")).toBe(12);
  });

  it("tomadas ao mesmo tempo, de conexões separadas, não passam do limite", async () => {
    for (let rodada = 1; rodada <= 10; rodada += 1) {
      await ambiente.comoAdmin("DELETE FROM jobs");
      const preso = segurar(() => "lento");
      esperas.lento = preso.esperar;
      const conta = ambiente.novoId();
      for (let i = 0; i < 12; i += 1) await semear(ambiente, a, "lento");
      for (let i = 0; i < 3; i += 1) await semear(ambiente, a, "rapido", { conta });
      esperas.rapido = preso.esperar;

      const juntos = [
        executorDe(ambiente).executar(),
        executorDe(ambiente, { banco: outraConexao }).executar(),
      ];
      await ate(() => preso.iniciados.length >= 6);
      await pausa(20);

      try {
        // Cinco do lento e um da conta.
        expect(await contar(ambiente, "jobs", "status = 'running'"), `rodada ${rodada}`).toBe(6);
      } finally {
        preso.soltar();
        await Promise.all(juntos);
      }
      expect(await contar(ambiente, "jobs", "status = 'done'")).toBe(15);
    }
  });

  it("um por vez em cada conta conectada", async () => {
    const contas = [ambiente.novoId(), ambiente.novoId()];
    const daConta = new Map<string, string>();
    const preso = segurar((entidade) => daConta.get(entidade) as string);
    esperas.lento = preso.esperar;
    esperas.rapido = preso.esperar;
    for (let i = 0; i < 8; i += 1) {
      const conta = contas[i % 2] as string;
      // A mesma conta, em dois módulos.
      const { entidade } = await semear(ambiente, a, i < 4 ? "lento" : "rapido", { conta });
      daConta.set(entidade, conta);
    }

    const um = executorDe(ambiente).executar();
    await ate(() => preso.iniciados.length === 2);
    await executorDe(ambiente, { banco: outraConexao }).executar();

    expect(preso.iniciados.map((entidade) => daConta.get(entidade)).sort()).toEqual(contas.sort());
    preso.soltar();
    await um;
    expect([...preso.maximo.values()]).toEqual([1, 1]);
    expect(await contar(ambiente, "jobs", "status = 'done'")).toBe(8);
  });

  it("toma os vencidos mais antigos primeiro", async () => {
    const preso = segurar(() => "lento");
    esperas.lento = preso.esperar;
    const semeados = [];
    // Semeados do mais novo para o mais antigo.
    for (let minuto = 8; minuto >= 1; minuto -= 1) {
      semeados.unshift(await semear(ambiente, a, "lento", { criadoEm: instanteEm(minuto) }));
    }

    const um = executorDe(ambiente).executar();
    await ate(() => preso.iniciados.length === 5);

    expect([...preso.iniciados].sort()).toEqual(
      semeados
        .slice(0, 5)
        .map((t) => t.entidade)
        .sort(),
    );
    preso.soltar();
    await um;
  });

  it.each([
    [74_999, "done"],
    [75_000, "pending"],
  ])("a primeira tomada aos %i ms do passo deixa o trabalho %s", async (demora, status) => {
    let leituras = 0;
    // A primeira leitura marca o início; a tomada já acontece bem depois.
    const relogio = {
      agora: () => {
        const agora = Date.parse(ambiente.relogio.agora()) + (leituras++ ? demora : 0);
        return instante(new Date(agora).toISOString());
      },
    };
    const { id } = await semear(ambiente, a, "rapido");

    await executorDe(ambiente, { relogio }).executar();

    expect((await situacao(ambiente, id))?.status).toBe(status);
  });

  it("passado o teto, o resto fica para a próxima chamada", async () => {
    // Os cinco ficam presos até todos começarem: assim a ordem em que terminam não importa.
    const preso = segurar(() => "lento");
    esperas.lento = preso.esperar;
    for (let i = 0; i < 12; i += 1) await semear(ambiente, a, "lento");

    const passo = executorDe(ambiente).executar();
    await ate(() => preso.iniciados.length === 5);
    ambiente.relogio.avancar(75_000);
    preso.soltar();
    await passo;

    expect(await contar(ambiente, "jobs", "status = 'done'")).toBe(5);
    expect(await contar(ambiente, "jobs", "status = 'pending' AND attempts = 0")).toBe(7);
  });
});

describe("a vaga que abre", () => {
  /** Segura cada trabalho no próprio portão, para soltar um de cada vez. */
  function umAUm() {
    const soltar = new Map<string, () => void>();
    esperas.lento = async (alvo) => {
      const trava = portao();
      presos.push(trava.abrir);
      soltar.set(alvo.id, trava.abrir);
      await trava.esperar;
    };
    return { iniciados: () => [...soltar.keys()], soltar: (id: string) => soltar.get(id)?.() };
  }

  async function cheio(preso: ReturnType<typeof umAUm>) {
    for (let i = 0; i < 5; i += 1) await semear(ambiente, a, "lento");
    const dono = executorDe(ambiente).executar();
    await ate(() => preso.iniciados().length === 5);
    const sexto = await semear(ambiente, a, "lento");
    // Como o disparo da resposta que o criou: não há vaga.
    await executorDe(ambiente, { banco: outraConexao }).executar();
    expect((await situacao(ambiente, sexto.id))?.status).toBe("pending");
    return { dono, sexto };
  }

  async function soltarTudo(preso: ReturnType<typeof umAUm>, dono: Promise<void>, total: number) {
    for (const id of preso.iniciados()) preso.soltar(id);
    await dono;
    expect(await contar(ambiente, "jobs", "status = 'done' AND attempts = 1")).toBe(total);
  }

  it.each([
    ["no começo do passo", 0],
    ["aos 61 s", 61_000],
  ])("com cinco presos, solto um, o sexto começa em seguida, %s", async (_caso, demora) => {
    const preso = umAUm();
    const { dono, sexto } = await cheio(preso);
    ambiente.relogio.avancar(demora);

    preso.soltar(preso.iniciados()[0] as string);

    await ate(() => preso.iniciados().includes(sexto.entidade));
    expect(await contar(ambiente, "jobs", "status = 'running'")).toBe(5);
    await soltarTudo(preso, dono, 6);
  });

  it("a vaga que abre aos 76 s fica para o disparo seguinte, sem gastar tentativa", async () => {
    const preso = umAUm();
    const { dono, sexto } = await cheio(preso);
    ambiente.relogio.avancar(76_000);

    preso.soltar(preso.iniciados()[0] as string);
    await ate(async () => (await contar(ambiente, "jobs", "status = 'done'")) === 1);
    await pausa(50);
    expect(await situacao(ambiente, sexto.id)).toMatchObject({ status: "pending", attempts: 0 });
    expect(await contar(ambiente, "jobs", "status = 'running'")).toBe(4);

    // Como a resposta seguinte: a vaga está livre e ele começa.
    const seguinte = executorDe(ambiente, { banco: outraConexao }).disparar();
    await ate(() => preso.iniciados().includes(sexto.entidade));
    preso.soltar(sexto.entidade);
    await seguinte;
    expect(await situacao(ambiente, sexto.id)).toMatchObject({ status: "done", attempts: 1 });
    for (const id of preso.iniciados()) preso.soltar(id);
    await dono;
  });

  it("a vaga que abre durante uma tomada não se perde", async () => {
    const preso = umAUm();
    for (let i = 0; i < 7; i += 1) await semear(ambiente, a, "lento");
    let tomadas = 0;
    const banco: Banco = {
      ...ambiente.banco,
      async comoExecutor(trabalho) {
        const feito = await ambiente.banco.comoExecutor(trabalho);
        // A segunda tomada já confirmou, levando só o sexto, e outra vaga abre agora.
        if (++tomadas === 2) {
          preso.soltar(preso.iniciados()[1] as string);
          await ate(async () => (await contar(ambiente, "jobs", "status = 'done'")) === 2);
          await pausa(50);
        }
        return feito;
      },
    };
    const dono = executorDe(ambiente, { banco }).executar();
    await ate(() => preso.iniciados().length === 5);

    // Abre uma vaga, que provoca a segunda tomada; a outra abre no meio dela.
    preso.soltar(preso.iniciados()[0] as string);

    await ate(() => preso.iniciados().length === 7);
    await soltarTudo(preso, dono, 7);
  });
});

describe("mil trabalhos parados em um módulo", () => {
  beforeEach(async () => {
    await ambiente.comoAdmin(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       SELECT $1, gen_random_uuid(), 'lento', 'avulso', gen_random_uuid(),
              timestamptz '2026-03-16T12:00:00Z' + n * interval '1 second'
       FROM generate_series(1, 1000) AS n`,
      [a.titular],
    );
  });

  it("não atrasam o trabalho de outro, criado depois de todos eles", async () => {
    const preso = segurar(() => "lento");
    esperas.lento = preso.esperar;
    const { id } = await semear(ambiente, a, "rapido");

    const um = executorDe(ambiente).executar();
    // O de outro módulo termina com os cinco do lento ainda presos.
    await ate(async () => (await situacao(ambiente, id))?.status === "done");

    expect(await contar(ambiente, "jobs", "kind = 'lento' AND status = 'running'")).toBe(5);
    expect(await contar(ambiente, "jobs", "kind = 'lento' AND status = 'pending'")).toBe(995);
    // Passa o teto antes de soltar, para os 995 não rodarem aqui.
    ambiente.relogio.avancar(75_000);
    preso.soltar();
    await um;
    expect(await contar(ambiente, "jobs", "kind = 'lento' AND status = 'pending'")).toBe(995);
  });

  it("a escolha lê só o que vai tomar, pelo índice", async () => {
    await semear(ambiente, a, "rapido");
    await ambiente.comoAdmin("ANALYZE jobs");
    const desfazer = new Error("só o plano");
    let plano: Record<string, unknown> = {};

    await ambiente.banco
      .comoExecutor(async (banco) => {
        const { rows } = await sql<{ "QUERY PLAN": [{ Plan: Record<string, unknown> }] }>`
          EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
          ${consultaDeTomada(["lento", "rapido"], ambiente.relogio.agora())}
        `.execute(banco);
        plano = rows[0]?.["QUERY PLAN"][0].Plan as Record<string, unknown>;
        throw desfazer;
      })
      .catch((erro) => {
        if (erro !== desfazer) throw erro;
      });

    type No = Record<string, unknown> & { Plans?: No[] };
    const nos = (no: No): No[] => [no, ...(no.Plans ?? []).flatMap(nos)];
    const leituras = nos(plano as No).filter((no) => no["Index Name"] === "jobs_vencidos");
    const escolha = leituras.find((no) => no.Alias === "j");
    // Uma leitura por módulo, cada uma parando no limite: 5 do lento e 1 do rápido.
    expect(escolha).toMatchObject({ "Actual Loops": 2, "Actual Rows": 3 });
    expect(nos(plano as No).filter((no) => no["Node Type"] === "Seq Scan")).toEqual([]);
    console.log(
      `plano: ${escolha?.["Node Type"]} em jobs_vencidos, ${escolha?.["Actual Rows"]} linhas ` +
        `por volta em ${escolha?.["Actual Loops"]} voltas, ${plano["Shared Hit Blocks"]} blocos`,
    );
  });
});

describe("na hora de executar", () => {
  const cancelado = async (outras?: Parameters<typeof executorDe>[1]) => {
    let feitos = 0;
    trabalhos.guardado = async () => {
      feitos += 1;
    };
    const { id } = await semear(ambiente, a, "guardado");
    await executorDe(ambiente, outras).executar();
    ambiente.relogio.avancar(24 * 60 * 60_000);
    await executorDe(ambiente, outras).executar();
    return { feitos, linha: await situacao(ambiente, id) };
  };

  it("o trabalho que perdeu a permissão termina cancelado, sem efeito", async () => {
    permitido = async (contexto) => contexto.titular !== a.titular;

    expect(await cancelado()).toMatchObject({
      feitos: 0,
      linha: { status: "canceled", attempts: 1 },
    });
    expect(ambiente.diagnosticos.at(-1)).toMatchObject({ codigo: "cancelado" });
  });

  it("o trabalho de um módulo desligado termina cancelado, sem efeito", async () => {
    const moduloAtivo = async (_contexto: unknown, modulo: string) => modulo !== "guardado";

    expect(await cancelado({ moduloAtivo })).toMatchObject({
      feitos: 0,
      linha: { status: "canceled" },
    });
  });

  it("o trabalho de uma conta que não existe mais também", async () => {
    expect(await cancelado({ conta: { ler: async () => null } })).toMatchObject({
      feitos: 0,
      linha: { status: "canceled" },
    });
  });

  it("um módulo não chama o comando de outro", async () => {
    trabalhos.guardado = async (_contexto, _alvo, acoes) => {
      await acoes.comandar("criarAnotacao", { entityId: ambiente.novoId() });
    };
    const { id } = await semear(ambiente, a, "guardado");

    await executorDe(ambiente).executar();

    expect(await situacao(ambiente, id)).toMatchObject({
      status: "pending",
      error_type: "Recusa",
      error_code: "invalido",
    });
    expect(await contar(ambiente, "test_notes")).toBe(0);
  });
});
