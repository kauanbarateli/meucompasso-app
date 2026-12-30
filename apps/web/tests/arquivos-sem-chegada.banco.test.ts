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

it("repetir finalização sem chegada não cria chaves finais", async () => {
  const b = await bancada();
  const dados = {
    operation_id: ambiente.novoId(),
    id: b.criado.id,
    version_id: b.criado.version_id,
  };
  for (let n = 0; n < 3; n++) expect((await b.enviar("finalizar", dados)).status).toBe(400);
  const chaves = await ambiente.comoAdmin(
    "SELECT storage_key FROM stored_keys WHERE owner_id = $1 AND version_id = $2 AND kind = 'final'",
    [b.pessoa.titular, b.criado.version_id],
  );
  expect(chaves).toHaveLength(0);
});
