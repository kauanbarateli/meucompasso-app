import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { type Api, criarApi } from "../api.ts";
import { abrirAnotacoes, novaAnotacao } from "./apoio.ts";

let ambiente: Ambiente;
let a: Pessoa;
beforeAll(async () => {
  ambiente = await abrirAnotacoes();
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

/** A mesma API, atendendo A como um Mac: cada entrada dele tem um `client_id` novo. */
const comoMac = (cliente: string) =>
  criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: a.titular,
        canal: "mac",
        cliente,
        doAplicativo: false,
        capacidades: "todas",
      }),
    },
  });

async function enviarPor(api: Api, envelope: unknown) {
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(envelope),
    }),
  );
  return (await resposta.json()) as { receipt?: { result: string; code: string | null } };
}

describe("operação citada em after", () => {
  it("de outro tipo de registro é inválida, mesmo com o mesmo identificador", async () => {
    const id = ambiente.novoId();
    const nota = a.envelope("criarAnotacao", { entity_id: id, ...novaAnotacao("nota") });
    await a.enviar(nota);
    await a.comando("criarRascunho", { entity_id: id, ...novaAnotacao("rascunho") });

    const resposta = await a.comando("editarRascunho", {
      entity_id: id,
      observed_version: 1,
      after: nota.operation_id,
      changes: { label: { seen: "rascunho", next: "trocado" } },
    });

    expect(resposta.corpo.receipt).toMatchObject({ result: "rejected", code: "invalido" });
  });

  // O cliente não se compara: quem entra de novo no Mac recebe outro `client_id`, e as
  // pendências enfileiradas antes ficariam presas para sempre.
  it("vale depois de uma nova entrada, com outro cliente", async () => {
    const primeira = a.envelope("criarAnotacao", novaAnotacao("antes de sair"));
    const segunda = a.envelope("editarAnotacao", {
      entity_id: primeira.entity_id,
      observed_version: null,
      after: primeira.operation_id,
      changes: { label: { seen: "antes de sair", next: "depois de entrar" } },
    });
    await enviarPor(comoMac("mac-antes"), primeira);

    const resposta = await enviarPor(comoMac("mac-depois"), segunda);

    expect(resposta.receipt).toMatchObject({ result: "applied", code: null });
    const clientes = await ambiente.comoAdmin<{ client_id: string }>(
      "SELECT client_id FROM operation_receipts WHERE owner_id = $1 ORDER BY change_number",
      [a.titular],
    );
    expect(clientes.map((linha) => linha.client_id)).toEqual(["mac-antes", "mac-depois"]);
  });
});
