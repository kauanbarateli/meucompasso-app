/** O simulador de provedor: passa na bateria e segue o roteiro que o teste programa. */
import { describe, expect, it } from "vitest";
import { criarSimulador, type Simulador } from "../simulador.ts";
import { bancadaDoSimulador, bateriaDeConector } from "./bateria.ts";

const PRAZO_DE_GRAVACAO = 60_000;

const pedidoDe = (simulador: Simulador, chave = "pedido-1") => {
  const { versao } = simulador.ler("conta-1", "tarefa-1");
  return {
    chave,
    tipo: "tarefa.alterar",
    conta: "conta-1",
    alvo: "tarefa-1",
    mudancas: [{ campo: "Status", antes: "Aberta", depois: "Concluída" }],
    titular: "titular-1",
    versaoObservada: versao,
  };
};

bateriaDeConector("simulador", async () =>
  bancadaDoSimulador(criarSimulador({ gravaAteMs: PRAZO_DE_GRAVACAO })),
);

const sinal = () => AbortSignal.timeout(5_000);

describe("simulador de provedor", () => {
  it("segue o roteiro na ordem e depois responde normalmente", async () => {
    const simulador = criarSimulador();
    simulador.programar("sem_permissao", "limite_de_uso");

    const respostas = [];
    for (const chave of ["a", "b", "c"]) {
      respostas.push((await simulador.executar(pedidoDe(simulador, chave), sinal())).situacao);
    }

    expect(respostas).toEqual(["sem_permissao", "limite_de_uso", "feito"]);
  });

  it("grava duas vezes se for chamado duas vezes, mesmo com a mesma chave", async () => {
    const simulador = criarSimulador();
    const pedido = { ...pedidoDe(simulador), versaoObservada: null };

    await simulador.executar(pedido, sinal());
    await simulador.executar(pedido, sinal());

    expect(simulador.chamadas).toHaveLength(2);
    expect(simulador.gravacoes).toHaveLength(2);
    expect(simulador.ler("conta-1", "tarefa-1")).toEqual({
      versao: "3",
      campos: { Status: "Concluída" },
    });
  });

  it("versão que mudou é respondida com o que está lá", async () => {
    const simulador = criarSimulador();
    simulador.programar("versao_mudou");

    expect(await simulador.executar(pedidoDe(simulador), sinal())).toEqual({
      situacao: "versao_mudou",
      versao: "2",
      atual: { Status: "Mudado por outra pessoa" },
    });
    expect(simulador.gravacoes).toEqual([]);
  });

  it("demora: só grava e responde quando o teste solta", async () => {
    const simulador = criarSimulador();
    let soltar = () => {};
    simulador.programar({
      esperar: new Promise<void>((pronto) => {
        soltar = pronto;
      }),
    });

    const resposta = simulador.executar(pedidoDe(simulador), sinal());
    expect(simulador.chamadas).toHaveLength(1);
    expect(simulador.gravacoes).toEqual([]);
    soltar();

    expect(await resposta).toEqual({ situacao: "feito" });
    expect(simulador.gravacoes).toHaveLength(1);
  });

  it("quem desiste de esperar não impede a origem de gravar depois", async () => {
    const simulador = criarSimulador();
    let soltar = () => {};
    simulador.programar({
      esperar: new Promise<void>((pronto) => {
        soltar = pronto;
      }),
    });
    const desistencia = new AbortController();

    const resposta = simulador.executar(pedidoDe(simulador), desistencia.signal);
    desistencia.abort();
    await expect(resposta).rejects.toThrow();
    soltar();
    await new Promise((pronto) => setImmediate(pronto));

    expect(simulador.gravacoes).toHaveLength(1);
  });

  it("pode não saber conferir, ou falhar ao conferir", async () => {
    const simulador = criarSimulador();
    simulador.programarConferencia("nao_sabe", "falha");
    const pedido = pedidoDe(simulador);

    expect(await simulador.conferir(pedido, sinal())).toEqual({ situacao: "nao_da_para_provar" });
    await expect(simulador.conferir(pedido, sinal())).rejects.toThrow();
    expect(await simulador.conferir(pedido, sinal())).toEqual({ situacao: "nada_mudou" });
    expect(simulador.conferencias).toHaveLength(3);
  });
});

describe("simulador: contas separadas", () => {
  it("a gravação de uma conta não aparece na conferência de outra, nem muda a origem dela", async () => {
    const simulador = criarSimulador();
    const pedido = { ...pedidoDe(simulador), versaoObservada: null };

    await simulador.executar(pedido, sinal());

    expect(await simulador.conferir({ ...pedido, conta: "conta-2" }, sinal())).toEqual({
      situacao: "nada_mudou",
    });
    expect(simulador.ler("conta-2", "tarefa-1")).toEqual({ versao: "1", campos: {} });
  });
});
