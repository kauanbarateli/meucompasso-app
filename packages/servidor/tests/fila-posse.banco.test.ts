import { setTimeout as pausa } from "node:timers/promises";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ambiente, Pessoa } from "../../testes/ambiente.ts";
import { type Banco, criarBanco } from "../banco.ts";
import { EsperarAntes, type Trabalho } from "../modulo.ts";
import {
  abrirFila,
  bancoAtrasado,
  contar,
  executorDe,
  portao,
  semear,
  situacao,
} from "./fila-apoio.ts";
import { efeitoDeReferencia, moduloDaFila } from "./fila-de-teste.ts";

const MINUTO = 60_000;
let ambiente: Ambiente;
let a: Pessoa;
let outraConexao: Banco;
let gravar: Trabalho["gravar"];
const modulos = ["um", "dois", "tres", "quatro"].map((id) =>
  moduloDaFila(id, { gravar: (...partes) => gravar(...partes) }),
);

beforeAll(async () => {
  ambiente = await abrirFila(modulos);
  outraConexao = criarBanco(ambiente.configuracao("app_service"));
});
beforeEach(async () => {
  await ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM test_marks; DELETE FROM test_effects");
  a = await ambiente.pessoa();
  gravar = efeitoDeReferencia.gravar;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await outraConexao?.fechar();
  await ambiente?.fechar();
});

const marcas = () => contar(ambiente, "test_marks");
const avancarAlemDaPosse = () => ambiente.relogio.avancar(5 * MINUTO + 1);
const ate = async (condicao: () => Promise<boolean>) => {
  while (!(await condicao())) await pausa(5);
};
const codigos = () => ambiente.diagnosticos.map((registro) => registro.codigo);
const rodando = async (id: string) => (await situacao(ambiente, id))?.status === "running";

describe("dois executores", () => {
  it("com conexões separadas, nunca processam o mesmo trabalho", async () => {
    const um = executorDe(ambiente);
    const outro = executorDe(ambiente, { banco: outraConexao });

    for (let rodada = 0; rodada < 5; rodada += 1) {
      const feitos: string[] = [];
      gravar = async (_contexto, alvo) => {
        feitos.push(alvo.id);
        await pausa(2);
      };
      const semeados = await Promise.all(
        Array.from({ length: 24 }, (_, i) => semear(ambiente, a, modulos[i % 4]?.id as string)),
      );

      await Promise.all([um.executar(), outro.executar()]);

      expect(feitos.sort(), `rodada ${rodada}`).toEqual(semeados.map((t) => t.entidade).sort());
    }
    expect(await contar(ambiente, "jobs", "status <> 'done' OR attempts <> 1")).toBe(0);
  });
});

describe("posse com prazo", () => {
  it("o executor antigo que acorda depois do prazo não grava por cima do novo", async () => {
    const trava = portao();
    // Toma o trabalho e para antes de abrir a transação dele.
    const antigo = executorDe(ambiente, {
      banco: bancoAtrasado(ambiente.banco, 1, trava.esperar),
    });
    const { id } = await semear(ambiente, a, "um");
    const doAntigo = antigo.executar();
    await ate(async () => (await situacao(ambiente, id))?.status === "running");
    const novo = executorDe(ambiente, { banco: outraConexao });

    await novo.executar();
    expect((await situacao(ambiente, id))?.status).toBe("running");
    avancarAlemDaPosse();
    await novo.executar();
    trava.abrir();
    await doAntigo;

    expect(await marcas()).toBe(1);
    expect(await situacao(ambiente, id)).toMatchObject({ status: "done", attempts: 2 });
    expect(codigos().slice(-2)).toEqual(["ok", "posse_perdida"]);
  });

  it("o que passa do prazo no meio do efeito desfaz tudo, sem ser atropelado", async () => {
    const trava = portao();
    const gravou = portao();
    gravar = async (...partes) => {
      await efeitoDeReferencia.gravar(...partes);
      gravou.abrir();
      await trava.esperar;
    };
    const { id } = await semear(ambiente, a, "um");
    const lento = executorDe(ambiente).executar();
    await gravou.esperar;
    avancarAlemDaPosse();

    // A linha está travada: o outro passa direto, sem esperar e sem repetir o efeito.
    const outro = executorDe(ambiente, { banco: outraConexao });
    await outro.executar();
    trava.abrir();
    await lento;
    expect(await marcas()).toBe(0);
    expect(await contar(ambiente, "test_effects")).toBe(0);

    gravar = efeitoDeReferencia.gravar;
    await outro.executar();
    expect(await marcas()).toBe(1);
    expect(await situacao(ambiente, id)).toMatchObject({ status: "done", attempts: 2 });
  });

  it("a falha que o antigo registra tarde não sobrescreve o desfecho do novo", async () => {
    const trava = portao();
    let vezes = 0;
    gravar = async (...partes) => {
      if (++vezes === 1) throw new Error("caiu");
      await efeitoDeReferencia.gravar(...partes);
    };
    // A primeira transação é o efeito; a segunda, o registro da falha.
    const antigo = executorDe(ambiente, {
      banco: bancoAtrasado(ambiente.banco, 2, trava.esperar),
    });
    const { id } = await semear(ambiente, a, "um");
    const doAntigo = antigo.executar();
    await ate(async () => vezes === 1);
    avancarAlemDaPosse();
    await executorDe(ambiente, { banco: outraConexao }).executar();
    trava.abrir();
    await doAntigo;

    expect(await situacao(ambiente, id)).toMatchObject({ status: "done", error_type: null });
    expect(await marcas()).toBe(1);
    expect(codigos().at(-1)).toBe("posse_perdida");
  });

  it("sem sucessor, a falha registrada depois do prazo também é recusada", async () => {
    const trava = portao();
    let vezes = 0;
    gravar = async (...partes) => {
      if (++vezes === 1) throw new EsperarAntes(3600);
      await efeitoDeReferencia.gravar(...partes);
    };
    const antigo = executorDe(ambiente, {
      banco: bancoAtrasado(ambiente.banco, 2, trava.esperar),
    });
    const { id } = await semear(ambiente, a, "um");
    const doAntigo = antigo.executar();
    await ate(async () => vezes === 1);
    avancarAlemDaPosse();
    // O passo do antigo já venceu: ele não toma o trabalho de novo.
    trava.abrir();
    await doAntigo;

    expect(await situacao(ambiente, id)).toMatchObject({
      status: "running",
      attempts: 1,
      run_at: null,
      error_type: null,
    });
    expect(codigos().at(-1)).toBe("posse_perdida");
    await executorDe(ambiente, { banco: outraConexao }).executar();
    expect(await situacao(ambiente, id)).toMatchObject({ status: "done", attempts: 2 });
    expect(await marcas()).toBe(1);
  });

  it.each([
    ["ao começar", 1],
    ["ao registrar a falha", 2],
  ])(
    "com o novo ainda de posse, o antigo que acorda %s não toca no trabalho",
    async (_caso, ordem) => {
      const [doVelho, doNovo] = [portao(), portao()];
      let vezes = 0;
      gravar = async (...partes) => {
        // Só a execução do antigo falha; ela existe quando ele chega a registrar a falha.
        if (ordem === 2 && ++vezes === 1) throw new Error("caiu");
        await efeitoDeReferencia.gravar(...partes);
      };
      const { id } = await semear(ambiente, a, "um");
      const antigo = executorDe(ambiente, {
        banco: bancoAtrasado(ambiente.banco, ordem, doVelho.esperar),
      }).executar();
      await ate(async () => (ordem === 1 ? await rodando(id) : vezes === 1));
      avancarAlemDaPosse();
      // Toma o trabalho e para antes de abrir a transação: a posse é dele, sem linha travada.
      const novo = executorDe(ambiente, {
        banco: bancoAtrasado(outraConexao, 1, doNovo.esperar),
      }).executar();
      await ate(async () => (await situacao(ambiente, id))?.attempts === 2);

      doVelho.abrir();
      await antigo;
      const noMeio = await situacao(ambiente, id);
      const marcasNoMeio = await marcas();
      doNovo.abrir();
      await novo;

      expect(noMeio).toMatchObject({ status: "running", attempts: 2 });
      expect(marcasNoMeio).toBe(0);
      expect(await marcas()).toBe(1);
      expect(await situacao(ambiente, id)).toMatchObject({ status: "done", attempts: 2 });
    },
  );

  it("o trabalho que derruba o processo oito vezes vira falha definitiva", async () => {
    // Toma e não consegue abrir a transação, como um processo que morre.
    const caido = executorDe(ambiente, {
      banco: { ...ambiente.banco, comoPessoa: () => Promise.reject(new Error("caiu")) },
    });
    const { id } = await semear(ambiente, a, "um");

    for (let vez = 1; vez <= 8; vez += 1) {
      await caido.executar();
      expect(await situacao(ambiente, id)).toMatchObject({ status: "running", attempts: vez });
      avancarAlemDaPosse();
    }
    await executorDe(ambiente).executar();

    expect(await situacao(ambiente, id)).toMatchObject({
      status: "failed",
      attempts: 8,
      error_type: "PosseVencida",
      lease_until: null,
    });
    expect(await marcas()).toBe(0);
    expect(codigos().at(-1)).toBe("falha_definitiva");
  });
});

describe("processo que cai na última tentativa", () => {
  const cairOitoVezes = async (desistir: () => Promise<void>) => {
    const comDesistencia = [
      moduloDaFila("um", { gravar: efeitoDeReferencia.gravar, desistir } as Trabalho),
    ];
    const caido = executorDe(ambiente, {
      modulos: comDesistencia,
      banco: { ...ambiente.banco, comoPessoa: () => Promise.reject(new Error("caiu")) },
    });
    const { id } = await semear(ambiente, a, "um");
    for (let vez = 1; vez <= 8; vez += 1) {
      await caido.executar();
      avancarAlemDaPosse();
    }
    return { id, executor: executorDe(ambiente, { modulos: comDesistencia }) };
  };

  it("a desistência do módulo roda junto da falha", async () => {
    const desistir = vi.fn(async () => {});
    const { id, executor } = await cairOitoVezes(desistir);

    await executor.executar();

    expect(desistir).toHaveBeenCalledTimes(1);
    expect(await situacao(ambiente, id)).toMatchObject({
      status: "failed",
      attempts: 8,
      error_type: "PosseVencida",
      lease_until: null,
    });
  });

  it("se a desistência falha, o trabalho não é dado por falho e volta a ser encerrado", async () => {
    let vezes = 0;
    const { id, executor } = await cairOitoVezes(async () => {
      vezes += 1;
      if (vezes === 1) throw new Error("ainda não");
    });

    await executor.executar();
    expect(await situacao(ambiente, id)).toMatchObject({ status: "running", attempts: 8 });
    avancarAlemDaPosse();
    await executor.executar();

    expect(vezes).toBe(2);
    expect(await situacao(ambiente, id)).toMatchObject({ status: "failed", attempts: 8 });
  });
});

describe("novas tentativas", () => {
  const proxima = async (id: string) =>
    ((await situacao(ambiente, id))?.run_at?.getTime() ?? 0) - Date.parse(ambiente.relogio.agora());

  it("espera cada vez mais, de 1 minuto a 6 horas, e desiste na oitava", async () => {
    let vezes = 0;
    gravar = async (...partes) => {
      vezes += 1;
      await efeitoDeReferencia.gravar(...partes);
      throw new TypeError("sempre");
    };
    const executor = executorDe(ambiente);
    const { id } = await semear(ambiente, a, "um");

    const esperas: number[] = [];
    for (let vez = 1; vez <= 7; vez += 1) {
      await executor.executar();
      const espera = await proxima(id);
      esperas.push(espera / MINUTO);
      ambiente.relogio.avancar(espera - 1);
      await executor.executar();
      expect(vezes).toBe(vez);
      ambiente.relogio.avancar(1);
    }
    await executor.executar();
    ambiente.relogio.avancar(24 * 60 * MINUTO);
    await executor.executar();

    expect(esperas).toEqual([1, 5, 15, 30, 60, 180, 360]);
    expect(vezes).toBe(8);
    expect(await situacao(ambiente, id)).toMatchObject({
      status: "failed",
      attempts: 8,
      error_type: "TypeError",
    });
    // O que cada tentativa escreveu foi desfeito.
    expect(await marcas()).toBe(0);
    expect(codigos().at(-1)).toBe("falha_definitiva");
  });

  it("uma espera de 120 segundos pedida pelo provedor reagenda para depois dela", async () => {
    let vezes = 0;
    gravar = async (...partes) => {
      if (++vezes === 1) throw new EsperarAntes(120);
      await efeitoDeReferencia.gravar(...partes);
    };
    const executor = executorDe(ambiente);
    const { id } = await semear(ambiente, a, "um");

    await executor.executar();
    expect(await proxima(id)).toBe(120_000);
    ambiente.relogio.avancar(119_999);
    await executor.executar();
    expect(vezes).toBe(1);

    ambiente.relogio.avancar(1);
    await executor.executar();
    expect(vezes).toBe(2);
    expect((await situacao(ambiente, id))?.status).toBe("done");
  });

  it("entre a espera pedida e o intervalo crescente, vale a maior", async () => {
    let pedido = 1;
    gravar = async () => {
      throw new EsperarAntes(pedido);
    };
    const executor = executorDe(ambiente);
    const { id } = await semear(ambiente, a, "um");

    await executor.executar();
    expect(await proxima(id)).toBe(MINUTO);
    ambiente.relogio.avancar(MINUTO);
    pedido = 3600;
    await executor.executar();
    expect(await proxima(id)).toBe(60 * MINUTO);
  });
});

describe("sem conteúdo", () => {
  it("da falha ficam classe, código, duração e tentativa, nunca a mensagem", async () => {
    const MARCA = "MARCADOR-que-nao-pode-vazar";
    const saidas = (["log", "info", "warn", "error"] as const).map((saida) =>
      vi.spyOn(console, saida),
    );
    gravar = async (_contexto, _alvo, acoes) => {
      await acoes.comandar("criarEfeito", {
        entityId: crypto.randomUUID(),
        changes: { label: { next: MARCA } },
      });
      const erro = new Error(`o provedor disse: ${MARCA}`);
      Object.assign(erro, { code: MARCA, detail: MARCA });
      throw erro;
    };
    const { id } = await semear(ambiente, a, "um");

    await executorDe(ambiente).executar();

    const linha = await situacao(ambiente, id);
    expect(linha).toMatchObject({ error_type: "Error", error_code: null, attempts: 1 });
    expect(linha).toHaveProperty("duration_ms", expect.any(Number));
    const guardado = JSON.stringify([
      linha,
      ambiente.diagnosticos,
      saidas.flatMap((saida) => saida.mock.calls),
      await ambiente.comoAdmin("SELECT * FROM operation_receipts WHERE owner_id = $1", [a.titular]),
    ]);
    expect(guardado).not.toContain(MARCA);
  });
});
