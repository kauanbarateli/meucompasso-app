import { AwsV4Signer } from "aws4fetch";
import { expect, it } from "vitest";
import { criarArmazenamentoS3 } from "../armazenamento.ts";
import { criarSimuladorS3 } from "../simulador-armazenamento.ts";

it("protege a cópia contra a credencial da rotina e contra expurgo antes do prazo", async () => {
  const copia = { accessKeyId: "copia-sintetica", secretAccessKey: "segredo-copia" };
  const limpeza = { accessKeyId: "limpeza-sintetica", secretAccessKey: "segredo-limpeza" };
  let instante = new Date("2026-12-27T10:00:00Z");
  const agora = () => instante;
  const retencaoMs = 30 * 24 * 60 * 60_000;
  const simulador = criarSimuladorS3({ acesso: copia, acessoRemocao: limpeza, agora, retencaoMs });
  const adaptador = criarArmazenamentoS3({
    acesso: copia,
    acessoRemocao: limpeza,
    agora,
    origem: "https://s3.exemplo.invalid",
    regiao: "local",
    bucket: "copia-sintetica",
    enviar: simulador.atender,
  });
  const bytes = new TextEncoder().encode("dado sintético");
  await adaptador.gravar({
    chave: "ponto",
    tamanho: bytes.length,
    bytes: new Blob([bytes]).stream(),
  });
  async function removerComo(acesso: typeof copia) {
    const data = instante.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const assinador = new AwsV4Signer({
      url: "https://s3.exemplo.invalid/copia-sintetica/ponto?X-Amz-Expires=60",
      method: "DELETE",
      ...acesso,
      service: "s3",
      region: "local",
      datetime: data,
      signQuery: true,
    });
    return simulador.atender(new Request((await assinador.sign()).url, { method: "DELETE" }));
  }
  expect((await removerComo(copia)).status).toBe(403);
  expect((await removerComo(limpeza)).status).toBe(403);
  expect(await adaptador.ler("ponto")).not.toBeNull();
  instante = new Date(instante.getTime() + retencaoMs);
  expect((await removerComo(limpeza)).status).toBe(204);
  expect(await adaptador.ler("ponto")).toBeNull();
});
