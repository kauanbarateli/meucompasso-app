/**
 * A ligação do envio com o site, no que vem antes de chamar o Gmail: conferir o módulo e ler o
 * anexo. Um erro ali não é falta de permissão nem anexo que mudou.
 */
import { createHash } from "node:crypto";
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

const bytes = new TextEncoder().encode("arquivo sintético");
const anexado: PedidoExterno = {
  ...pedido,
  mudancas: [
    ...pedido.mudancas,
    {
      campo: "anexos",
      antes: null,
      depois: JSON.stringify([
        {
          id: "00000000-0000-4000-8000-000000000003",
          versao: "00000000-0000-4000-8000-000000000004",
          nome: "arquivo.pdf",
          tamanho: bytes.length,
          tipo: "application/pdf",
          sha256: createHash("sha256").update(bytes).digest("hex"),
        },
      ]),
    },
  ],
};
const sumiu = { situacao: "nao_enviado", motivo: "anexo_indisponivel" };
const fluxoDe = (conteudo: Uint8Array) => async (): Promise<ReadableStream<Uint8Array>> =>
  new ReadableStream<Uint8Array>({
    start(controle) {
      controle.enqueue(conteudo);
      controle.close();
    },
  });
const foraDoAr = async () => {
  throw new Error("Armazenamento sintético fora do ar.");
};
const cortado = async () =>
  new ReadableStream<Uint8Array>({
    pull(controle) {
      controle.error(new Error("Leitura sintética cortada."));
    },
  });

it.each([
  ["o banco falha", new Error("Banco sintético fora do ar."), fluxoDe(bytes), proposta],
  ["o armazenamento está fora do ar", "chave", foraDoAr, proposta],
  ["a leitura é cortada no meio", "chave", cortado, proposta],
  ["não há armazenamento", "chave", null, proposta],
  ["o arquivo sumiu do registro", null, fluxoDe(bytes), sumiu],
  ["o arquivo sumiu do armazenamento", "chave", async (): Promise<null> => null, sumiu],
  ["o conteúdo mudou", "chave", fluxoDe(new Uint8Array(bytes.length)), sumiu],
  ["o arquivo cresceu", "chave", fluxoDe(new Uint8Array(bytes.length + 1)), sumiu],
] as const)("no anexo, quando %s, nada é chamado", async (_caso, linha, ler, esperado) => {
  const fake = criarEnvioGmailSimulado();
  // O endereço da conta, e depois a chave do arquivo.
  const leituras: unknown[] = [null, linha];
  const conector = ligarEnvioGmail({
    banco: {
      async lerComoPessoa<T>() {
        const lido = leituras.shift();
        if (lido instanceof Error) throw lido;
        return lido as T;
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
    ...(ler && { armazenamento: { ler } as never }),
    transporte: fake.transporte,
    agora: () => "2026-03-16T12:00:00.000Z" as never,
  });

  expect(await conector.executar(anexado, new AbortController().signal)).toEqual(esperado);
  expect(fake.contagens().chamadas).toBe(0);
});
