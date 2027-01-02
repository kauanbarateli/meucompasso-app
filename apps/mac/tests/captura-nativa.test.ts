import { FalhaDeDados } from "@app/cliente/dados";
import { describe, expect, it, vi } from "vitest";
import { capturaNativa } from "../pacote/captura-nativa.ts";

const id = "01990000-0000-7000-8000-000000000001";
function montar(permitido: () => boolean = () => true) {
  const registrar = vi.fn(async () => ({ entityId: id, operationId: id }));
  const motor = {
    registrar,
    visao: async () => ({ registros: [], pendencias: [] }),
    temLeituraConferida: async () => true,
    retomar: vi.fn(),
  };
  return { motor, captura: capturaNativa({ conta: "a", motor, permitido }) };
}

describe("captura da janela nativa", () => {
  it("guarda uma vez na fila, inclusive quando a resposta se perde e o pedido é repetido", async () => {
    const { captura, motor } = montar();
    const respostas = await Promise.all([
      captura.guardar("a", id, "Ideia"),
      captura.guardar("a", id, "Ideia"),
    ]);
    expect(respostas).toEqual([true, true]);
    expect(await captura.guardar("a", id, "Ideia")).toBe(true);
    expect(motor.registrar).toHaveBeenCalledOnce();
    expect(motor.registrar).toHaveBeenCalledWith({
      command: "criarCaptura",
      entityId: id,
      changes: { text: "Ideia" },
    });
  });
  it("recusa outra conta, cópia bloqueada, texto inválido e pedido após encerramento", async () => {
    let liberado = false;
    const { captura, motor } = montar(() => liberado);
    expect(await captura.guardar("a", id, "Ideia")).toBe(false);
    liberado = true;
    expect(await captura.guardar("b", id, "Ideia")).toBe(false);
    expect(await captura.guardar("a", id, " ")).toBe(false);
    captura.encerrar();
    expect(await captura.guardar("a", id, "Ideia")).toBe(false);
    expect(motor.registrar).not.toHaveBeenCalled();
  });
});

it("não grava se a conta é bloqueada enquanto a leitura está em andamento", async () => {
  let permitido = true;
  let liberar!: (valor: boolean) => void;
  const conferencia = new Promise<boolean>((resolve) => {
    liberar = resolve;
  });
  const registrar = vi.fn(async () => ({ entityId: id, operationId: id }));
  const motor = {
    registrar,
    visao: async () => ({ registros: [], pendencias: [] }),
    temLeituraConferida: () => conferencia,
    retomar: vi.fn(),
  };
  const captura = capturaNativa({ conta: "a", motor, permitido: () => permitido });
  const resultado = captura.guardar("a", id, "Ideia");
  permitido = false;
  liberar(true);
  expect(await resultado).toBe(false);
  expect(registrar).not.toHaveBeenCalled();
});

it.each(["copia_trancada", "copia_trancada_com_fila"])(
  "com a cópia trancada (%s), diz à janela que falta a chave e guarda depois que ela abre",
  async (codigo) => {
    let trancada = true;
    const { captura, motor } = montar();
    motor.temLeituraConferida = async () => {
      if (trancada) throw new FalhaDeDados(codigo, "A cópia está trancada.");
      return true;
    };
    expect(await captura.guardar("a", id, "Ideia")).toBe("copia_trancada");
    expect(motor.registrar).not.toHaveBeenCalled();
    trancada = false;
    expect(await captura.guardar("a", id, "Ideia")).toBe(true);
    expect(motor.registrar).toHaveBeenCalledOnce();
  },
);

it("outra falha da cópia não vira pedido de chave", async () => {
  const { captura, motor } = montar();
  motor.temLeituraConferida = async () => {
    throw new FalhaDeDados("falha_local", "Não foi possível guardar.");
  };
  expect(await captura.guardar("a", id, "Ideia")).toBe(false);
});
