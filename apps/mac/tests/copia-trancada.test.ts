import { FalhaDeDados, type Operacao, type PortaDeDados } from "@app/cliente/dados";
import { armazemEmMemoria } from "@app/sync/memoria";
import { criarMotor } from "@app/sync/motor";
import { expect, it } from "vitest";
import { cenario, geradorRepetivel } from "../../../packages/sync/tests/apoio.ts";
import { ligarCapturaAoMotor } from "../pacote/captura-do-motor.ts";

/** Depois de uma atualização, o armazém deste Mac não abre até a pessoa liberar a chave. */
function capturaComACopiaTrancada(codigo: string) {
  const mundo = cenario();
  const ids = geradorRepetivel(mundo.relogio, 453);
  const conta = "01990000-0000-7000-8000-000000000053";
  const motor = criarMotor({
    armazem: {
      ...armazemEmMemoria(conta),
      transacao: () => Promise.reject(new FalhaDeDados(codigo, "A cópia está trancada.")),
    },
    relogio: mundo.relogio,
    ids,
    catalogo: {},
    transporte: {
      titular: conta,
      async receber() {
        throw new Error("sem rede");
      },
      async enviar() {
        throw new Error("sem rede");
      },
    },
  });
  const enviados: Operacao[] = [];
  const base: PortaDeDados = {
    conta,
    async consultar() {
      return null;
    },
    async enviar(operacao) {
      enviados.push(operacao);
      return {
        operation_id: operacao.operation_id,
        entity_id: operacao.entity_id,
        result: "applied",
        code: null,
        message: null,
        version: 1,
      };
    },
  };
  const dados = ligarCapturaAoMotor(
    base,
    { ...motor, retomar: async () => {} },
    () => true,
    () => false,
  );
  const operacao: Operacao = {
    contract: "sync/v1",
    command: "criarCaptura",
    entity_id: ids.novo(),
    operation_id: ids.novo(),
    observed_version: null,
    after: null,
    created_at: mundo.relogio.agora(),
    changes: { text: { seen: null, next: "Texto que a pessoa escreveu" } },
  };
  return { dados, operacao, enviados };
}

it("com a cópia trancada e algo por enviar, o pedido novo não passa na frente", async () => {
  const { dados, operacao, enviados } = capturaComACopiaTrancada("copia_trancada_com_fila");
  await expect(dados.enviar(operacao)).rejects.toMatchObject({ codigo: "copia_trancada_com_fila" });
  expect(enviados).toEqual([]);
});
