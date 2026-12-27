/**
 * O executor em processo próprio, para o teste matar com SIGKILL. O provedor mora no processo
 * do teste, que assim conta as chamadas e as gravações mesmo depois da morte deste.
 */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import type { PedidoExterno } from "@app/conectores/operacao";
import { criarBanco } from "../banco.ts";
import { criarOperacoes } from "../operacoes.ts";
import { criarExecutor } from "../trabalhos.ts";
import { contaDaFila } from "./fila-de-teste.ts";

export type Ponto = "antes-de-chamar" | "depois-da-resposta" | "nenhum";

const { conexao, agora, ponto } = JSON.parse(process.argv[2] ?? "");
const banco = criarBanco({ ...conexao, application_name: "filho" });
const relogio = relogioControlado(instante(agora));
const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });

async function pararEm(aqui: Ponto) {
  if (ponto !== aqui) return;
  process.stdout.write("parei\n");
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}

const noPai = <T>(tipo: "executar" | "conferir", pedido: PedidoExterno) =>
  new Promise<T>((pronto) => {
    process.once("message", (resposta) => pronto(resposta as T));
    process.send?.({ tipo, pedido });
  });

const operacoes = criarOperacoes({
  banco,
  chave: "filho",
  ids,
  relogio: async () => relogio.agora(),
  conectores: [
    {
      provedor: "simulador",
      gravaAteMs: 60_000,
      async executar(pedido) {
        await pararEm("antes-de-chamar");
        const resposta = await noPai<never>("executar", pedido);
        await pararEm("depois-da-resposta");
        return resposta;
      },
      conferir: (pedido) => noPai("conferir", pedido),
    },
  ],
});

await criarExecutor({
  banco,
  conta: contaDaFila,
  modulos: [operacoes.modulo],
  relogio,
  ids,
  chave: "filho",
  registrar: () => {},
}).executar();
await banco.fechar();
process.disconnect?.();
