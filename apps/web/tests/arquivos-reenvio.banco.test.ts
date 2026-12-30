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
function pdfSintetico(): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode("%PDF-1.4\n%%EOF\n");
}

it("reenviar outros bytes pelo mesmo endereço não altera o arquivo conferido", async () => {
  const pessoa = await ambiente.pessoa();
  const agora = () => new Date(ambiente.relogio.agora());
  const acesso = { accessKeyId: "SINTETICA", secretAccessKey: "segredo-sintetico" };
  const simulador = criarSimuladorS3({ acesso, agora, respeitarCondicao: false });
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
  const bytes = pdfSintetico();
  const pedido = await enviar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "documento",
    name: "sintetico.pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(pedido.status).toBe(200);
  const criado = (await pedido.json()).data;
  const upload = (corpo: Uint8Array<ArrayBuffer>) =>
    simulador.atender(
      new Request(criado.upload_url, {
        method: "PUT",
        headers: criado.upload_headers,
        body: corpo,
      }),
    );
  expect((await upload(bytes)).status).toBe(200);
  expect(
    (
      await enviar("finalizar", {
        operation_id: ambiente.novoId(),
        id: criado.id,
        version_id: criado.version_id,
      })
    ).status,
  ).toBe(200);
  expect((await upload(new Uint8Array(bytes.length).fill(88))).status).toBe(200);
  const leitura = (
    await (
      await api.tratar(
        new Request(`${ORIGEM}/api/v1/arquivos/${criado.id}`, { headers: pessoa.cabecalhos }),
      )
    ).json()
  ).data;
  expect(
    Buffer.from(await (await simulador.atender(new Request(leitura.url))).arrayBuffer()),
  ).toEqual(Buffer.from(bytes));
});
