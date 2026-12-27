import type { Id } from "@app/base/identificadores";
import { diaCivil, instante } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { expect, it, vi } from "vitest";
import { rascunhoDaJanela } from "../lib/edicao.ts";
import { eventoPendente, prepararEvento } from "../lib/eventos-pendentes.ts";

const id = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12" as Id;
const rascunho = rascunhoDaJanela({
  modo: "nova",
  posicao: { dia: diaCivil("2027-03-17"), minuto: 600 },
  acionador: {} as HTMLElement,
});
const comando = {
  command: "criarEvento",
  entity_id: id,
  observed_version: null,
  changes: { title: { next: "Consulta" } },
};

function clienteDeProva() {
  return {
    dados: { conta: "conta-sintetica", consultar: vi.fn(), enviar: vi.fn() },
    relogio: { agora: () => instante("2027-03-16T12:00:00Z") },
    ids: { novo: vi.fn(() => id) },
  };
}

it.each(["indisponivel", "erro_novo"])(
  "reaproveita o mesmo envelope quando %s é a primeira falha, mesmo com outra recusa depois",
  async (codigo) => {
    const cliente = clienteDeProva();
    const { dados } = cliente;
    const recibo = { result: "applied", entity_id: id };
    dados.enviar
      .mockRejectedValueOnce(new FalhaDeDados(codigo, "Sem confirmação."))
      .mockRejectedValueOnce(new FalhaDeDados("sem_sessao", "Entre de novo."))
      .mockResolvedValueOnce(recibo);

    await expect(prepararEvento(cliente, comando, rascunho).enviar()).rejects.toMatchObject({
      codigo,
    });
    const retomada = eventoPendente(dados);
    if (!retomada) throw new Error("O pedido precisa continuar disponível após fechar.");
    await expect(retomada.enviar()).rejects.toMatchObject({ codigo: "sem_sessao" });
    expect(eventoPendente(dados)).toBe(retomada);
    await expect(retomada.enviar()).resolves.toBe(recibo);
    expect(dados.enviar).toHaveBeenCalledTimes(3);
    expect(dados.enviar).toHaveBeenNthCalledWith(2, dados.enviar.mock.calls[0]?.[0]);
    expect(dados.enviar).toHaveBeenNthCalledWith(3, dados.enviar.mock.calls[0]?.[0]);
    expect(cliente.ids.novo).toHaveBeenCalledTimes(1);
    expect(eventoPendente(dados)).toBeUndefined();
  },
);

it("libera um novo pedido quando a primeira resposta é uma recusa definitiva", async () => {
  const cliente = clienteDeProva();
  cliente.dados.enviar.mockRejectedValueOnce(new FalhaDeDados("invalido", "Pedido recusado."));
  await expect(prepararEvento(cliente, comando, rascunho).enviar()).rejects.toMatchObject({
    codigo: "invalido",
  });
  expect(eventoPendente(cliente.dados)).toBeUndefined();
});
