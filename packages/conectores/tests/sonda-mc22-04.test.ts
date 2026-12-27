// Copiar para packages/conectores/tests/sonda-mc22-04.test.ts
// Não rodada. Hoje deve falhar: o conector lança antes de falar com o Gmail, e a operação vira
// dúvida ("a resposta se perdeu") mesmo sem nada ter saído.
import { expect, it } from "vitest";
import { criarConectorDeEnvioGmail } from "../google/envio-gmail.ts";
import { criarEnvioGmailSimulado } from "../google/simulador-envio-gmail.ts";
import type { PedidoExterno } from "../operacao.ts";

const anexo = {
  id: "00000000-0000-4000-8000-000000000001",
  versao: "00000000-0000-4000-8000-000000000002",
  nome: "arquivo.pdf",
  tamanho: 10,
  tipo: "application/pdf",
  sha256: "a".repeat(64),
};
const pedido: PedidoExterno = {
  chave: "a".repeat(43),
  tipo: "gmail.enviar",
  titular: "titular-a",
  conta: "conexao-a",
  alvo: "rascunho-a",
  versaoObservada: null,
  mudancas: [
    { campo: "para", antes: null, depois: '["destinatario@exemplo.invalid"]' },
    { campo: "cc", antes: null, depois: "[]" },
    { campo: "assunto", antes: null, depois: "Assunto sintético" },
    { campo: "texto", antes: null, depois: "Texto sintético" },
    { campo: "anexos", antes: null, depois: JSON.stringify([anexo]) },
  ],
};

it("anexo retirado depois da confirmação: responde que nada saiu, sem virar dúvida", async () => {
  const fake = criarEnvioGmailSimulado();
  fake.registrar("acesso-a");
  const conector = criarConectorDeEnvioGmail({
    transporte: fake.transporte,
    comAcesso: async (_t, _c, _p, usar) => {
      await usar("acesso-a");
      return true;
    },
    resolverAnexos: async () => {
      throw new Error("Anexo indisponível.");
    },
  });
  // Exceção do conector é lida como resposta perdida. Aqui a certeza é a contrária.
  const resposta = await conector.executar(pedido, new AbortController().signal);
  expect(resposta.situacao).not.toBe("feito");
  expect(fake.contagens().chamadas).toBe(0);
});
