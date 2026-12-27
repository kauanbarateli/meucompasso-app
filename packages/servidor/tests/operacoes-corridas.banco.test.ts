/** Quem chega atrasado não desfaz nem repete o que outro já fez, e prova não passa de conta. */
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Pessoa } from "../../testes/ambiente.ts";
import { criarExecutor } from "../trabalhos.ts";
import {
  abrirOperacoes,
  type Cena,
  CONTEUDO,
  confirmada,
  confirmar,
  detalhe,
  propor,
  renovar,
} from "./operacoes-apoio.ts";

const SEGUNDO = 1_000;
const MINUTO = 60 * SEGUNDO;
const DIA = 24 * 60 * MINUTO;

/** Para uma vez quem passar por aqui, até o teste soltar. */
function portao() {
  let armado = false;
  let chegar = () => {};
  let soltar = () => {};
  const chegou = new Promise<void>((pronto) => {
    chegar = pronto;
  });
  const solto = new Promise<void>((pronto) => {
    soltar = pronto;
  });
  return {
    armar: () => {
      armado = true;
    },
    chegou,
    soltar: () => soltar(),
    async passar() {
      if (!armado) return;
      armado = false;
      chegar();
      await solto;
    },
  };
}

let cena: Cena;
let a: Pessoa;
let pausa = portao();
beforeAll(async () => {
  cena = await abrirOperacoes({
    async depoisDeGravar(devolvido) {
      if ((devolvido as { acao?: string } | null)?.acao === "executar") await pausa.passar();
    },
  });
});
beforeEach(async () => {
  await cena.ambiente.comoAdmin("DELETE FROM jobs; DELETE FROM external_operations");
  a = await cena.ambiente.pessoa();
  cena.novoSimulador({ gravaAteMs: 0 });
  pausa = portao();
});
afterAll(async () => {
  await cena?.ambiente.fechar();
});

const na = () => ({
  chamadas: cena.simulador.chamadas.length,
  gravacoes: cena.simulador.gravacoes.length,
});

/** Um executor que gravou "em andamento" e congelou antes de chamar o provedor. */
async function congelado() {
  pausa.armar();
  const id = await confirmada(cena, a, { conteudo: { ...CONTEUDO, observed_version: null } });
  const preso = cena.executar();
  await pausa.chegou;
  return { id, preso };
}

describe("executor que acorda atrasado", () => {
  it("depois de a pessoa confirmar outra vez, não chama: há uma gravação só", async () => {
    const { id, preso } = await congelado();
    try {
      cena.ambiente.relogio.avancar(11 * MINUTO);
      await cena.executar();
      expect(await detalhe(a, id)).toMatchObject({ status: "proposed", reason: "not_applied" });
      expect((await confirmar(a, id)).corpo.receipt.result).toBe("applied");
      await cena.executar();
      expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
    } finally {
      pausa.soltar();
      await preso;
    }
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
    expect((await detalhe(a, id)).status).toBe("done");
  });

  it("fora do prazo de início, mesmo sem ninguém ter passado, não chama e confere", async () => {
    const { id, preso } = await congelado();

    cena.ambiente.relogio.avancar(10 * SEGUNDO + 1);
    pausa.soltar();
    await preso;

    expect(na()).toEqual({ chamadas: 0, gravacoes: 0 });
    expect((await detalhe(a, id)).status).toBe("uncertain");
  });

  it("no último instante do prazo de início, chama", async () => {
    const { id, preso } = await congelado();

    cena.ambiente.relogio.avancar(10 * SEGUNDO);
    pausa.soltar();
    await preso;

    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
    expect((await detalhe(a, id)).status).toBe("done");
  });
});

/** Um executor que tomou o trabalho e congelou antes de decidir: nada foi gravado ainda. */
function paradoAntesDeDecidir() {
  const parada = portao();
  parada.armar();
  const { banco } = cena.ambiente.fontes;
  const passo = criarExecutor({
    ...cena.ambiente.fontes,
    banco: {
      ...banco,
      async lerComoPessoa(titular, trabalho) {
        const lido = await banco.lerComoPessoa(titular, trabalho);
        await parada.passar();
        return lido;
      },
    },
  }).executar();
  return { ...parada, passo };
}

const gravada = async (id: string) =>
  (
    await cena.ambiente.comoAdmin<{ status: string; called_at: Date | null }>(
      "SELECT status, called_at FROM external_operations WHERE id = $1",
      [id],
    )
  )[0];

describe("só envia quem ainda tem a posse do trabalho", () => {
  const POSSE = 5 * MINUTO;

  it("posse que passou a outro, dentro do prazo e na mesma revisão: não chama", async () => {
    const { id, preso } = await congelado();
    await cena.ambiente.comoAdmin("UPDATE jobs SET version = version + 1 WHERE entity_id = $1", [
      id,
    ]);

    pausa.soltar();
    await preso;

    expect(na()).toEqual({ chamadas: 0, gravacoes: 0 });
    expect((await detalhe(a, id)).status).toBe("uncertain");
  });

  it("parado até quase o fim da posse: não grava nem chama, e outra tentativa envia uma vez", async () => {
    const id = await confirmada(cena, a, { conteudo: { ...CONTEUDO, observed_version: null } });
    const velho = paradoAntesDeDecidir();
    await velho.chegou;

    cena.ambiente.relogio.avancar(POSSE - SEGUNDO);
    velho.soltar();
    await velho.passo;

    expect(na()).toEqual({ chamadas: 0, gravacoes: 0 });
    expect(await gravada(id)).toEqual({ status: "confirmed", called_at: null });

    cena.ambiente.relogio.avancar(2 * MINUTO);
    await cena.executar();
    expect(na()).toEqual({ chamadas: 1, gravacoes: 1 });
  });

  it("retomado depois de a oitava posse vencer: não grava nem chama", async () => {
    const id = await confirmada(cena, a);
    await cena.ambiente.comoAdmin("UPDATE jobs SET attempts = 7 WHERE entity_id = $1", [id]);
    const velho = paradoAntesDeDecidir();
    await velho.chegou;

    cena.ambiente.relogio.avancar(POSSE + SEGUNDO);
    await cena.executar();
    velho.soltar();
    await velho.passo;

    expect(na()).toEqual({ chamadas: 0, gravacoes: 0 });
    // A fila desistiu do trabalho e a linha já voltou a proposta. Nada foi chamado.
    expect(await gravada(id)).toEqual({ status: "proposed", called_at: null });
    expect(await detalhe(a, id)).toMatchObject({ status: "proposed", reason: "not_applied" });
  });
});

describe("'nada mudou' espera início, chamada e gravação", () => {
  it("antes da soma dos três, a operação não volta a proposta", async () => {
    cena.novoSimulador({ gravaAteMs: MINUTO });
    cena.simulador.programar("nao_grava_sem_responder");
    const id = await confirmada(cena, a);
    await cena.executar();

    // 60 s: dentro dos 10 s de início, 30 s de chamada e 60 s de gravação.
    cena.ambiente.relogio.avancar(MINUTO);
    await cena.executar();
    expect((await detalhe(a, id)).status).toBe("uncertain");

    cena.ambiente.relogio.avancar(5 * MINUTO);
    await cena.executar();
    expect((await detalhe(a, id)).status).toBe("proposed");
  });
});

/**
 * Segura a resposta da leitura que a limpeza faz das operações desta conta, como se o processo
 * dela congelasse ali. A limpeza percorre todas as contas: as outras passam direto.
 */
function segurarLeituraDaLimpeza(titular: string) {
  const parada = portao();
  parada.armar();
  const original = pg.Client.prototype.query;
  const restaurar = () => {
    pg.Client.prototype.query = original;
  };
  pg.Client.prototype.query = function (this: pg.Client, ...argumentos: unknown[]) {
    const consulta = argumentos[0] as string | { text: string };
    const texto = typeof consulta === "string" ? consulta : consulta.text;
    const resultado = (original as (...a: unknown[]) => Promise<unknown>).apply(this, argumentos);
    const daConta = JSON.stringify(argumentos[1] ?? []).includes(titular);
    if (!daConta || !texto.includes('as "cuidada"') || !texto.includes('"proposed_at" <')) {
      return resultado;
    }
    restaurar();
    return resultado.then(async (dados) => {
      await parada.passar();
      return dados;
    });
  } as typeof original;
  return { ...parada, restaurar };
}

describe("limpeza com leitura velha", () => {
  it("não desfaz a execução que a pessoa começou depois", async () => {
    const id = await confirmada(cena, a, { conteudo: { ...CONTEUDO, observed_version: null } });
    await cena.ambiente.comoAdmin("UPDATE jobs SET status = 'failed', attempts = 8");
    cena.ambiente.relogio.avancar(32 * DIA);
    const leitura = segurarLeituraDaLimpeza(a.titular);
    let envio = () => {};
    let limpeza: Promise<void> | undefined;
    let execucao: Promise<void> | undefined;
    try {
      limpeza = criarExecutor(cena.ambiente.fontes).limpar();
      await leitura.chegou;
      expect((await renovar(a, id)).corpo.receipt.result).toBe("applied");
      expect((await confirmar(a, id)).corpo.receipt.result).toBe("applied");
      cena.simulador.programar({
        esperar: new Promise<void>((pronto) => {
          envio = pronto;
        }),
      });
      execucao = cena.executar();
      await expect.poll(() => cena.simulador.chamadas.length).toBe(1);

      leitura.soltar();
      await limpeza;

      expect((await detalhe(a, id)).status).toBe("executing");
    } finally {
      leitura.restaurar();
      leitura.soltar();
      envio();
      await Promise.allSettled([limpeza, execucao]);
    }
  });
});

describe("a prova é de uma conta, um destino, uma operação e uma revisão", () => {
  it.each([
    ["outra conta conectada e outro alvo", false],
    ["a mesma conta conectada e o mesmo alvo", true],
  ])("o mesmo identificador em outra pessoa, com %s", async (_caso, mesmos) => {
    const b = await cena.ambiente.pessoa();
    const conta = cena.ambiente.novoId();
    const conteudo = { ...CONTEUDO, observed_version: null };
    const id = await confirmada(cena, a, { conta, conteudo });
    await cena.executar();
    expect((await detalhe(a, id)).status).toBe("done");

    await propor(cena, b, {
      id,
      conta: mesmos ? conta : cena.ambiente.novoId(),
      conteudo: mesmos ? conteudo : { ...conteudo, target: "outro-alvo-sintetico" },
    });
    await confirmar(b, id);
    cena.simulador.programar("nao_grava_sem_responder");
    await cena.executar();

    expect((await detalhe(b, id)).status).toBe("uncertain");
    expect(cena.simulador.chamadas[0]?.chave).not.toBe(cena.simulador.chamadas[1]?.chave);
  });
});
