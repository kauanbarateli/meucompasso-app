import { abrirDadosDoMac, type CanalDaPonte } from "@app/cliente/mac";
import { describe, expect, it, vi } from "vitest";
import { canalComCopia, sondarVoltaDaRede } from "../pacote/dados-do-painel.ts";

const id = "01990000-0000-7000-8000-000000000001";
const hora = "2026-03-16T14:00:00.000Z";
const agora = () => new Date(hora);
const tarefa = {
  id,
  version: 1,
  title: "Tarefa sintética do Mac",
  description: "",
  due_on: "2026-03-16",
  due_time: "11:00",
  status: "open",
  completed_at: null,
};
const contrato = { contract: "ponte-mac/v1" };
const falha = (code: string) => ({
  ...contrato,
  ok: false,
  error: { code, message: "Falha sintética" },
});

function simular() {
  const pedidos: Record<string, unknown>[] = [];
  let codigo = "sem_internet";
  const canal: CanalDaPonte = {
    async postMessage(mensagem) {
      const pedido = mensagem as Record<string, unknown>;
      pedidos.push(pedido);
      if (pedido.type === "conta") return { ...contrato, ok: true, account: "conta-a" };
      if (pedido.type !== "copia")
        return codigo ? falha(codigo) : { ...contrato, ok: true, data: [], server_time: hora };
      return {
        ...contrato,
        ok: true,
        data: {
          leitura: "1d9f1dbc-36fe-4586-96ba-b231c38f2952",
          hora,
          fuso: "America/Sao_Paulo",
          tarefas: pedido.leitura ? [tarefa] : [],
          proxima: pedido.leitura ? null : 1,
        },
      };
    },
  };
  return { canal, pedidos, definaFalha: (valor: string) => (codigo = valor) };
}

describe("dados do Painel do Mac", () => {
  it("lê Hoje e a Lista filtrada pelas páginas de um mesmo instante quando o serviço não responde por falta de rede", async () => {
    const { canal, pedidos } = simular();
    const dados = await abrirDadosDoMac({ canal: canalComCopia(canal, agora) });
    await expect(dados.consultar("tarefasDeHoje")).resolves.toMatchObject({
      hoje: "2026-03-16",
      fuso: "America/Sao_Paulo",
      tarefas: [{ ...tarefa, atrasada: false }],
    });
    await expect(dados.consultar("listaDeTarefas", { status: "open" })).resolves.toEqual({
      tarefas: [tarefa],
    });
    expect(pedidos).toContainEqual({
      ...contrato,
      type: "copia",
      action: "ler",
      leitura: "1d9f1dbc-36fe-4586-96ba-b231c38f2952",
      pagina: 1,
    });
  });

  it("abre Seu dia com a cópia local e não inventa Agenda sem rede", async () => {
    const { canal } = simular();
    const dados = await abrirDadosDoMac({ canal: canalComCopia(canal, agora) });
    await expect(dados.consultar("tarefasDoSeuDia")).resolves.toMatchObject({ tarefas: [tarefa] });
    await expect(dados.consultar("agendaDoSeuDia")).rejects.toMatchObject({
      codigo: "sem_internet",
    });
    // As demais consultas preservam a convenção antiga da ponte.
    await expect(dados.consultar("semanaDaAgenda")).rejects.toMatchObject({
      codigo: "sem_resposta",
    });
  });

  it("não sinaliza uma resposta local como confirmação do serviço", async () => {
    const { canal } = simular();
    const avisos: Array<string | null> = [];
    const dados = await abrirDadosDoMac({
      canal: canalComCopia(canal, agora),
      aoResponder: (falha) => avisos.push(falha?.codigo ?? null),
    });
    avisos.length = 0;
    await expect(dados.consultar("tarefasDeHoje")).resolves.toMatchObject({ tarefas: [tarefa] });
    expect(avisos).toEqual(["sem_internet"]);
  });

  it("só carimba a consulta quando ela traz a hora de uma resposta do serviço", async () => {
    const { canal, definaFalha } = simular();
    const aoResponder = vi.fn();
    const dados = await abrirDadosDoMac({ canal: canalComCopia(canal, agora), aoResponder });

    await dados.consultar("tarefasDeHoje");
    expect(aoResponder).toHaveBeenLastCalledWith(
      expect.objectContaining({ codigo: "sem_internet" }),
      expect.not.objectContaining({ leituraDoServico: expect.anything() }),
    );

    definaFalha("");
    await dados.consultar("tarefasDeHoje");
    expect(aoResponder).toHaveBeenLastCalledWith(
      null,
      expect.objectContaining({ leituraDoServico: { consulta: "tarefasDeHoje", hora } }),
    );
  });

  it("usa o serviço vivo e nunca oferece a cópia numa recusa de sessão ou de aceite", async () => {
    const { canal, pedidos, definaFalha } = simular();
    const dados = await abrirDadosDoMac({ canal: canalComCopia(canal, agora) });
    for (const codigo of ["sem_sessao", "aceite_pendente"]) {
      definaFalha(codigo);
      await expect(dados.consultar("tarefasDeHoje")).rejects.toMatchObject({ codigo });
    }
    definaFalha("");
    await expect(dados.consultar("tarefasDeHoje")).resolves.toEqual([]);
    expect(pedidos.filter((pedido) => pedido.type === "copia")).toHaveLength(0);
  });
});

describe("capa guardada no Mac", () => {
  it("usa a miniatura da conta ativa sem rede, mas não após recusa de sessão", async () => {
    let codigo = "sem_internet";
    const pedidos: Record<string, unknown>[] = [];
    const canal: CanalDaPonte = {
      async postMessage(mensagem) {
        const pedido = mensagem as Record<string, unknown>;
        pedidos.push(pedido);
        if (pedido.type === "conta") return { ...contrato, ok: true, account: id };
        if (pedido.type === "copia" && pedido.action === "capaLer")
          return {
            ...contrato,
            ok: true,
            data: {
              account: id,
              image_id: id,
              version: 2,
              focus_x: 2500,
              focus_y: 7500,
              type: "image/png",
              bytes: "aW1hZ2Vt",
            },
          };
        return falha(codigo);
      },
    };
    const dados = await abrirDadosDoMac({ canal: canalComCopia(canal, agora) });
    await expect(dados.consultar("capaDoPainel")).resolves.toEqual({
      id,
      version: 2,
      cover: { image_id: id, focus_x: 2500, focus_y: 7500 },
    });
    // Quem pede só o serviço recebe a falha, e não a cópia.
    await expect(
      dados.consultar("capaDoPainel", undefined, { somenteServico: true }),
    ).rejects.toMatchObject({ codigo: "sem_resposta" });
    const antes = pedidos.length;
    codigo = "sem_sessao";
    await expect(dados.consultar("capaDoPainel")).rejects.toMatchObject({ codigo });
    expect(pedidos.slice(antes).some((pedido) => pedido.action === "capaLer")).toBe(false);
  });

  it("não entrega uma miniatura guardada para outra conta", async () => {
    const canal: CanalDaPonte = {
      async postMessage(mensagem) {
        const pedido = mensagem as Record<string, unknown>;
        if (pedido.type === "conta") return { ...contrato, ok: true, account: id };
        if (pedido.type === "copia")
          return {
            ...contrato,
            ok: true,
            data: {
              account: "outra-conta",
              image_id: id,
              version: 1,
              focus_x: 5000,
              focus_y: 5000,
              type: "image/png",
              bytes: "aW1hZ2Vt",
            },
          };
        return falha("sem_internet");
      },
    };
    const dados = await abrirDadosDoMac({ canal: canalComCopia(canal, agora) });
    await expect(dados.consultar("capaDoPainel")).rejects.toMatchObject({ codigo: "sem_resposta" });
  });
});

describe("retomada do serviço sem depender da cópia", () => {
  it("aumenta a espera e encerra as sondas após o serviço responder", async () => {
    vi.useFakeTimers();
    const consultar = vi.fn().mockRejectedValueOnce("sem internet").mockResolvedValue({});
    const revalidar = vi.fn();
    try {
      const parar = sondarVoltaDaRede(consultar, revalidar);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(consultar).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(consultar).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(3_999);
      expect(consultar).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      expect(consultar).toHaveBeenCalledTimes(2);
      expect(revalidar).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(consultar).toHaveBeenCalledTimes(2);
      parar();
    } finally {
      vi.useRealTimers();
    }
  });
});
