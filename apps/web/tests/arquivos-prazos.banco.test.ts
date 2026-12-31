import { createHash } from "node:crypto";
import { criarArmazenamentoS3 } from "@app/conectores/armazenamento";
import { criarSimuladorS3 } from "@app/conectores/simulador-armazenamento";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { MODULO_DE_TESTE } from "@app/testes/modulo";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

async function bancada() {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora });
  const armazenamento = criarArmazenamentoS3({
    acesso,
    agora,
    origem: "https://armazenamento.exemplo.invalid",
    regiao: "local",
    bucket: "privado",
    enviar: simulador.atender,
    cabecalhosSeguros: true,
  });
  const exemplo = {
    ...MODULO_DE_TESTE,
    dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
    finalidadesDeArquivo: {
      documento: { tamanhoMaximo: 1024, tipos: ["application/pdf"], imagem: false },
    },
  };
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    modulos: [...ambiente.fontes.modulos, exemplo],
  });
  const enviar = (caminho: string, dados: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  const bytes = new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
  const dados = {
    operation_id: ambiente.novoId(),
    purpose: "documento",
    name: "sintetico.pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  const pedido = await enviar("pedir", dados);
  expect(pedido.status).toBe(200);
  const criado = (await pedido.json()).data;
  return { pessoa, enviar, simulador, criado, dados, bytes };
}

it("ao repetir pedido cujo endereço venceu, orienta pedir outro envio", async () => {
  const b = await bancada();
  await ambiente.comoAdmin(
    "UPDATE stored_versions SET created_at = statement_timestamp() - interval '20 minutes', expires_at = statement_timestamp() - interval '5 minutes' WHERE owner_id = $1 AND id = $2",
    [b.pessoa.titular, b.criado.version_id],
  );
  const resposta = await b.enviar("pedir", b.dados);
  expect(resposta.status).toBe(409);
  const erro = (await resposta.json()).error;
  expect(erro.code).toBe("envio_vencido");
  expect(erro.message).toMatch(/outro envio/i);
});

it("após 24 horas, finalização orienta pedir outro envio", async () => {
  const b = await bancada();
  expect(
    (
      await b.simulador.atender(
        new Request(b.criado.upload_url, {
          method: "PUT",
          headers: b.criado.upload_headers,
          body: b.bytes,
        }),
      )
    ).status,
  ).toBe(200);
  await ambiente.comoAdmin(
    "UPDATE stored_versions SET created_at = statement_timestamp() - interval '25 hours', expires_at = statement_timestamp() - interval '24 hours 45 minutes' WHERE owner_id = $1 AND id = $2",
    [b.pessoa.titular, b.criado.version_id],
  );
  await ambiente.comoAdmin(
    "UPDATE storage_private.removal_queue SET remove_after = statement_timestamp() - interval '1 hour', not_before = statement_timestamp() - interval '1 hour' WHERE storage_key = (SELECT arrival_key FROM stored_versions WHERE owner_id = $1 AND id = $2)",
    [b.pessoa.titular, b.criado.version_id],
  );
  const resposta = await b.enviar("finalizar", {
    operation_id: ambiente.novoId(),
    id: b.criado.id,
    version_id: b.criado.version_id,
  });
  expect(resposta.status).toBe(409);
  const erro = (await resposta.json()).error;
  expect(erro.code).toBe("envio_vencido");
  expect(erro.message).toMatch(/outro envio/i);
});
