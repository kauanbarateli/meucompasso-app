import { describe, expect, it } from "vitest";
import { criarConectorClickUp, lerTarefaClickUp } from "../clickup/escrita.ts";
import { criarClickUpSimulado } from "../clickup/simulador.ts";
import type { PedidoExterno } from "../operacao.ts";
import { type Bancada, bateriaDeConector } from "./bateria.ts";

const ACESSO = "acesso-sintetico";
const sinal = () => AbortSignal.timeout(5_000);
const PRAZO = "1773748800000";
const FORMATADA = "Conferir **cada linha**\n\n- orçamento\n- gasto";

function origem() {
  const simulado = criarClickUpSimulado();
  simulado.registrar(ACESSO, {
    workspace: "10",
    spaces: [{ id: "20", name: "Aurora" }],
    folders: {},
    lists: { "20": [{ id: "30", name: "Campanha" }] },
    tasks: [
      {
        id: "tarefa-1",
        name: "Revisar os custos",
        description: "Conferir cada linha",
        markdown_description: FORMATADA,
        space: { id: "20" },
        list: { id: "30" },
        status: { status: "in progress", type: "custom" },
        assignees: [{ id: "minha" }],
        due_date: PRAZO,
        date_updated: "100",
      },
    ],
  });
  let autorizado = true;
  const conector = criarConectorClickUp({
    transportar: simulado.transportar,
    async comAcesso(_titular, _conexao, usar) {
      if (autorizado) await usar(ACESSO);
      return autorizado;
    },
  });
  const pedido = (mudancas: PedidoExterno["mudancas"]): PedidoExterno => ({
    chave: "pedido-1",
    tipo: "tarefa.alterar",
    titular: "titular-1",
    conta: "conexao-1",
    alvo: "tarefa-1",
    mudancas,
    versaoObservada: simulado.ler(ACESSO, "tarefa-1")?.date_updated ?? null,
  });
  return {
    simulado,
    conector,
    pedido,
    revogar() {
      autorizado = false;
    },
  };
}

const concluir = [{ campo: "situacao", antes: "in progress", depois: "complete" }];

describe("escrita no ClickUp", () => {
  it("mudar só o prazo não toca na descrição nem na formatação", async () => {
    const { conector, pedido, simulado } = origem();

    const resposta = await conector.executar(
      pedido([{ campo: "prazo", antes: PRAZO, depois: "1773835200000" }]),
      sinal(),
    );

    expect(resposta).toEqual({ situacao: "feito" });
    expect(simulado.escritas).toEqual([{ tarefa: "tarefa-1", corpo: { due_date: 1773835200000 } }]);
    expect(simulado.ler(ACESSO, "tarefa-1")?.markdown_description).toBe(FORMATADA);
  });

  it("a descrição vai com a formatação", async () => {
    const { conector, pedido, simulado } = origem();
    const nova = `${FORMATADA}\n- margem`;

    await conector.executar(
      pedido([{ campo: "descricao", antes: FORMATADA, depois: nova }]),
      sinal(),
    );

    const lida = await lerTarefaClickUp({
      acesso: ACESSO,
      sinal: sinal(),
      transportar: simulado.transportar,
      tarefa: "tarefa-1",
    });
    expect(lida).toMatchObject({ situacao: "ok", dados: { markdown: nova } });
  });

  it("concluída por outra pessoa enquanto se confirma: responde o que há lá, e nada é enviado", async () => {
    const { conector, pedido, simulado } = origem();
    const confirmado = pedido(concluir);
    simulado.mudar(ACESSO, "tarefa-1", { status: "complete" });

    expect(await conector.executar(confirmado, sinal())).toMatchObject({
      situacao: "versao_mudou",
      atual: { situacao: "complete" },
    });
    expect(simulado.escritas).toEqual([]);
  });

  it("o que já está como a pessoa quer não é enviado", async () => {
    const { conector, pedido, simulado } = origem();
    simulado.mudar(ACESSO, "tarefa-1", { status: "complete" });

    const resposta = await conector.executar(
      pedido([{ campo: "situacao", antes: "complete", depois: "complete" }]),
      sinal(),
    );

    expect(resposta).toEqual({ situacao: "feito" });
    expect(simulado.escritas).toEqual([]);
  });

  it("sem acesso à conta, nada é chamado, e a conferência não prova nada", async () => {
    const { conector, pedido, simulado, revogar } = origem();
    const confirmado = pedido(concluir);
    revogar();

    expect(await conector.executar(confirmado, sinal())).toEqual({ situacao: "sem_permissao" });
    expect(await conector.conferir(confirmado, sinal())).toEqual({
      situacao: "nao_da_para_provar",
    });
    expect(simulado.quantidadeDePedidos()).toBe(0);
  });
});

async function bancada(): Promise<Bancada> {
  const { conector, pedido, simulado } = origem();
  const montado = pedido(concluir);
  return {
    conector,
    porEstado: true,
    pedido: async () => montado,
    contar: async () => ({
      chamadas: simulado.escritas.length,
      gravacoes: simulado.gravacoes.length,
    }),
    mudarNaOrigem: async () => simulado.mudar(ACESSO, "tarefa-1", { status: "to do" }),
    falhar: (falha) => simulado.falhar(falha),
    relogio: () => simulado.relogio(),
    passarTempo: async (ms) => simulado.passarTempo(ms),
    ultimaGravacao: async () => simulado.gravacoes.at(-1)?.em ?? null,
  };
}

bateriaDeConector("ClickUp", bancada);
