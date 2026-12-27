/**
 * Um executor em processo próprio, para o teste matar com SIGKILL. Recebe o banco, o instante
 * e o ponto onde parar; ao chegar nele, avisa pela saída e fica esperando a morte.
 */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { instante } from "@app/base/tempo";
import { criarBanco } from "../banco.ts";
import { criarExecutor } from "../trabalhos.ts";
import { contaDaFila, efeitoDeReferencia, moduloDaFila } from "./fila-de-teste.ts";

export type Ponto =
  "na-preparacao" | "antes-do-efeito" | "depois-do-efeito" | "depois-de-concluir" | "nenhum";

const { conexao, agora, chave, ponto } = JSON.parse(process.argv[2] ?? "");
const banco = criarBanco({ ...conexao, application_name: "filho" });
const relogio = relogioControlado(instante(agora));

async function pararEm(aqui: Ponto) {
  if (ponto !== aqui) return;
  process.stdout.write("parei\n");
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}

const executor = criarExecutor({
  banco,
  conta: contaDaFila,
  modulos: [
    moduloDaFila("efeitos", {
      preparar: () => pararEm("na-preparacao"),
      async gravar(...partes) {
        await pararEm("antes-do-efeito");
        await efeitoDeReferencia.gravar(...partes);
        await pararEm("depois-do-efeito");
      },
    }),
  ],
  relogio,
  ids: criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync }),
  chave,
  registrar: () => {},
});

await executor.executar();
await pararEm("depois-de-concluir");
await banco.fechar();
