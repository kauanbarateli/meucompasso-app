/**
 * Sonda da revisão do LG-02 em c9d0a508 (junta/lg02-69). NÃO foi rodada por quem escreveu.
 * Destino: apps/web/tests/sonda-envios-juntos.banco.test.ts
 * Comando: pnpm vitest run apps/web/tests/sonda-envios-juntos.banco.test.ts
 *
 * O Drive manda um pedido por arquivo escolhido, todos ao mesmo tempo. O teste afirma o CERTO:
 * todos passam. Pela leitura, reprova em c9d0a508 com 40P01 (503 "indisponivel"): `comoPessoa`
 * toma FOR SHARE em `accounts`, e `arquivos-pedir.ts:102` pede FOR UPDATE depois do contador.
 * CONTROLE: rode também em junta/leva-69, trocando `excluirDoTitular` por `excluir` na bancada.
 * Lá tem de passar. É corrida: repete dez rodadas, com pessoa nova em cada uma.
 */
import { createHash } from "node:crypto";
import { criarArmazenamentoS3 } from "@app/conectores/armazenamento";
import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { MODULO_DE_TESTE } from "@app/testes/modulo";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

function api() {
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const agora = () => new Date(ambiente.relogio.agora());
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: criarSimuladorS3({ acesso, agora }).atender,
    cabecalhosSeguros: true,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      documento: { tamanhoMaximo: 1024, tipos: ["application/pdf"], imagem: false },
    },
  };
  return criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
}

it("três arquivos escolhidos juntos são aceitos", { timeout: 120_000 }, async () => {
  const arquivos = api();
  const situacoes: number[][] = [];
  for (let rodada = 0; rodada < 10; rodada++) {
    const pessoa = await ambiente.pessoa();
    const pedir = () =>
      arquivos.tratar(
        new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
          method: "POST",
          headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({
            operation_id: ambiente.novoId(),
            purpose: "documento",
            name: "sintetico.pdf",
            size: 1,
            sha256: createHash("sha256").update("x").digest("hex"),
          }),
        }),
      );
    situacoes.push((await Promise.all([pedir(), pedir(), pedir()])).map(({ status }) => status));
  }
  expect(situacoes.flat().filter((status) => status !== 200)).toEqual([]);
});
