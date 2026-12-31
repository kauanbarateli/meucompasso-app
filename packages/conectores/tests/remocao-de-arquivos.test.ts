import { expect, test } from "vitest";
import { criarArmazenamentoS3 } from "../armazenamento.ts";
import { criarSimuladorS3 } from "../simulador-armazenamento.ts";

function cenario() {
  const acesso = { accessKeyId: "teste-gravacao", secretAccessKey: "sintetico" };
  const acessoRemocao = { accessKeyId: "teste-remocao", secretAccessKey: "outro-sintetico" };
  const agora = () => new Date("2026-12-26T12:00:00Z");
  const simulador = criarSimuladorS3({ acesso, acessoRemocao, agora });
  const configuracao = {
    acesso,
    origem: "https://arquivos.invalid",
    regiao: "teste",
    bucket: "sintetico",
    agora,
    enviar: simulador.atender,
  };
  const arquivos = criarArmazenamentoS3({ ...configuracao, acessoRemocao });
  return { arquivos, simulador, semCredencial: criarArmazenamentoS3(configuracao) };
}

test("a remoção da chave exata pode repetir depois de uma falha antes ou depois do efeito", async () => {
  const { arquivos, simulador, semCredencial } = cenario();
  for (const chave of ["arquivo", "arquivo-outro"]) {
    await arquivos.gravar({
      chave,
      tamanho: 1,
      bytes: new ReadableStream({
        start(controle) {
          controle.enqueue(Uint8Array.of(42));
          controle.close();
        },
      }),
    });
  }

  await expect(semCredencial.remover("arquivo")).rejects.toMatchObject({
    codigo: "remocao_desativada",
  });
  simulador.falharProximaRemocao("antes");
  await expect(arquivos.remover("arquivo")).rejects.toMatchObject({ codigo: "indisponivel" });
  expect(await arquivos.ler("arquivo")).not.toBeNull();

  simulador.falharProximaRemocao("depois");
  await expect(arquivos.remover("arquivo")).rejects.toMatchObject({ codigo: "indisponivel" });
  expect(await arquivos.ler("arquivo")).toBeNull();
  await expect(arquivos.remover("arquivo")).resolves.toBeUndefined();
  expect(await arquivos.ler("arquivo-outro")).not.toBeNull();
});
