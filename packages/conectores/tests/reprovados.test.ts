/** A bateria tem de reprovar quem quebra o contrato: aqui ficam conectores errados de propósito. */
import { expect, it } from "vitest";
import type { Conector } from "../operacao.ts";
import { criarSimulador } from "../simulador.ts";
import { bancadaDoSimulador, reprovadas } from "./bateria.ts";

const errado = (mudar: (base: Conector) => Partial<Conector>) => async () => {
  const simulador = criarSimulador({ gravaAteMs: 60_000 });
  const bancada = bancadaDoSimulador(simulador);
  return { ...bancada, conector: { ...bancada.conector, ...mudar(bancada.conector) } };
};

it("reprova o que declara um prazo menor do que o da origem", async () => {
  const mentiroso = errado(() => ({ gravaAteMs: 1 }));

  expect(await reprovadas(mentiroso)).toEqual([
    "nenhuma gravação passa do prazo que o conector declara",
  ]);
});

it("reprova o que envia outra vez por conta própria", async () => {
  const insistente = errado((base) => ({
    async executar(pedido, sinal) {
      const resposta = await base.executar(pedido, sinal);
      if (resposta.situacao === "feito") await base.executar(pedido, sinal);
      return resposta;
    },
  }));

  expect(await reprovadas(insistente)).toContain(
    "grava uma vez, responde e depois encontra o que gravou",
  );
});
