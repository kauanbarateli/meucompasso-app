/**
 * A ligação do envio com o site: conferir o módulo é a primeira coisa antes de chamar o Gmail, e
 * um erro ali não é falta de permissão.
 */
import { criarEnvioGmailSimulado } from "@app/conectores/google/simulador-envio-gmail";
import type { PedidoExterno } from "@app/conectores/operacao";
import { Desativado, Desligado } from "@app/servidor/interruptores";
import { expect, it } from "vitest";
import { ligarEnvioGmail } from "../servidor/envio-gmail.ts";

const pedido: PedidoExterno = {
  chave: "a".repeat(43),
  tipo: "gmail.enviar",
  titular: "00000000-0000-4000-8000-000000000001",
  conta: "00000000-0000-4000-8000-000000000002",
  alvo: "rascunho-a",
  versaoObservada: null,
  mudancas: [
    { campo: "para", antes: null, depois: '["destinatario@exemplo.invalid"]' },
    { campo: "cc", antes: null, depois: "[]" },
    { campo: "assunto", antes: null, depois: "Assunto sintético" },
    { campo: "texto", antes: null, depois: "Texto sintético" },
  ],
};

const proposta = { situacao: "limite_de_uso", esperarSegundos: 60, semResposta: true };

it.each([
  ["o banco falha", new Error("Banco sintético fora do ar."), proposta],
  ["quem opera desligou o módulo", new Desligado(), proposta],
  ["a pessoa desligou o módulo", new Desativado(), { situacao: "sem_permissao" }],
] as const)("quando %s, nada é chamado", async (_caso, erro, esperado) => {
  const fake = criarEnvioGmailSimulado();
  let leituras = 0;
  const conector = ligarEnvioGmail({
    banco: {
      // A primeira leitura é o endereço da conta, que pode faltar.
      async lerComoPessoa<T>(_titular: unknown, ler: (banco: never) => Promise<T>) {
        leituras += 1;
        return leituras === 1 ? (null as T) : ler({} as never);
      },
      async comoPessoa() {
        throw new Error("Nada é gravado.");
      },
    },
    conexoes: {
      async comAcessoDoConector() {
        throw new Error("Não chega a pedir o acesso.");
      },
    },
    transporte: fake.transporte,
    agora: () => "2026-03-16T12:00:00.000Z" as never,
    interruptores: {
      async exigirModulo() {
        throw erro;
      },
    },
  });

  expect(await conector.executar(pedido, new AbortController().signal)).toEqual(esperado);
  expect(fake.contagens().chamadas).toBe(0);
});
