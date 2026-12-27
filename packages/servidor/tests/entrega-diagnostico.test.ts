import { instante } from "@app/base/tempo";
import { describe, expect, it, vi } from "vitest";
import { criarEntregaDiagnostica, criarSondaDeSaude, type Diagnostico } from "../diagnostico.ts";

const evento: Diagnostico = {
  evento: "consulta",
  nome: null,
  canal: "web",
  codigo: "indisponivel",
  duracao_ms: 10,
  request_id: "00000000-0000-7000-8000-000000000001",
};
const agora = instante("2026-12-26T14:00:00.000Z");

describe("entrega de diagnóstico", () => {
  it("retorna antes do destino demorado e limita os registros enquanto ele está ocupado", async () => {
    const tarefas: (() => Promise<void>)[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    const salvar = vi.fn(() => promise);
    const entrega = criarEntregaDiagnostica({
      relogio: { agora: () => agora },
      depois: (tarefa) => tarefas.push(tarefa),
      salvar,
      capacidade: 2,
    });

    expect(entrega.registrar(evento)).toBeUndefined();
    expect(salvar).not.toHaveBeenCalled();
    const emCurso = tarefas[0]?.();
    expect(salvar).toHaveBeenCalledOnce();
    entrega.registrar(evento);
    entrega.registrar(evento);
    entrega.registrar(evento);
    expect(entrega.contadores()).toEqual({ descartados: 1, falhas: 0 });
    resolve();
    await emCurso;
    expect(salvar).toHaveBeenCalledTimes(2);
  });

  it("conta a falha de envio e aceita novos registros", async () => {
    const tarefas: (() => Promise<void>)[] = [];
    const salvar = vi
      .fn()
      .mockRejectedValueOnce(new Error("MARCADOR"))
      .mockResolvedValue(undefined);
    const entrega = criarEntregaDiagnostica({
      relogio: { agora: () => agora },
      depois: (tarefa) => tarefas.push(tarefa),
      salvar,
    });
    entrega.registrar(evento);
    await tarefas.shift()?.();
    entrega.registrar(evento);
    await tarefas.shift()?.();
    expect(entrega.contadores()).toEqual({ descartados: 1, falhas: 1 });
  });
});

describe("conferência de saúde de fora", () => {
  it("avisa na segunda falha seguida e só rearma após uma resposta válida", async () => {
    const respostas = [503, 503, 503, 204, 503, 503];
    const buscar = vi.fn(async () => new Response(null, { status: respostas.shift() ?? 503 }));
    const enviarAlerta = vi.fn();
    const sonda = criarSondaDeSaude({
      endereco: "https://exemplo.invalid/api/operacao/vivo",
      relogio: { agora: () => agora },
      buscar,
      enviarAlerta,
    });
    await sonda.conferir();
    expect(enviarAlerta).not.toHaveBeenCalled();
    await sonda.conferir();
    expect(enviarAlerta).toHaveBeenCalledWith({
      codigo: "servico_sem_resposta",
      contagem: 2,
      horario: agora,
    });
    for (let i = 0; i < 4; i++) await sonda.conferir();
    expect(enviarAlerta).toHaveBeenCalledTimes(2);
  });
});

it("mantém o episódio da sonda após reiniciar", async () => {
  let contagem = 0;
  const estado = {
    ler: async () => contagem,
    guardar: async (valor: number) => {
      contagem = valor;
    },
  };
  const enviarAlerta = vi.fn();
  const fontes = {
    endereco: "https://exemplo.invalid/api/operacao/vivo",
    relogio: { agora: () => agora },
    buscar: async () => new Response(null, { status: 503 }),
    enviarAlerta,
    estado,
  };
  await criarSondaDeSaude(fontes).conferir();
  await criarSondaDeSaude(fontes).conferir();
  await criarSondaDeSaude(fontes).conferir();
  expect(enviarAlerta).toHaveBeenCalledOnce();
});

it("repete alerta que falha com espera crescente e prazo por tentativa", async () => {
  vi.useFakeTimers();
  try {
    const enviarAlerta = vi
      .fn()
      .mockRejectedValueOnce(new Error("fora"))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValue(undefined);
    const sonda = criarSondaDeSaude({
      endereco: "https://exemplo.invalid/vivo",
      relogio: { agora: () => agora },
      buscar: async () => new Response(null, { status: 503 }),
      enviarAlerta,
    });
    await sonda.conferir();
    await sonda.conferir();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(enviarAlerta).toHaveBeenCalledTimes(3);
    expect(sonda.contadores().falhasDeEnvio).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});
