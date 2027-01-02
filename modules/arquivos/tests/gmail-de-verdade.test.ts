/** O que as consultas fazem com o transporte de verdade: o dia da pessoa, a renovação e a recusa. */
import { RecusaDoGmail, type TransporteDoGmail } from "@app/conectores/google/gmail";
import type { Ler } from "@app/servidor/modulo";
import { expect, it } from "vitest";
import { consultasDoGmail, type FontesDoGmail } from "../lib/gmail.ts";

const CONTA = "0198c3a0-0000-7000-8000-0000000000aa";
const ler = (async (fn: (contexto: unknown) => unknown) =>
  fn({ fuso: "America/Sao_Paulo" })) as unknown as Ler;

function bancada(transporte: TransporteDoGmail, extra: Partial<FontesDoGmail> = {}) {
  const passos: string[] = [];
  const consultas = consultasDoGmail({
    habilitado: true,
    contas: async () => [{ id: CONTA as never, nome: "Conta sintética" }],
    geracaoDoConteudo: async () => 1,
    emDia: async () => {
      passos.push("renovar");
    },
    async comAcessoDoConector(_ler, _alvo, usar) {
      passos.push("chamar");
      try {
        await usar("acesso-sintetico", 1);
      } catch {
        throw new Error("O conector não concluiu a chamada.");
      }
      return true;
    },
    transporte,
    ...extra,
  });
  const pedir = <T>(nome: keyof typeof consultas, pedido: object) =>
    consultas[nome].deFora?.(ler, pedido as never, () => {}, ler) as Promise<T>;
  return { pedir, passos };
}

const resumo = {
  id: "m1",
  assunto: "Assunto sintético",
  remetente: "ana@exemplo.invalid",
  data: "2026-12-31T00:00:00.000Z",
  anexos: [],
};
const aberta = {
  ...resumo,
  texto: "Texto sintético",
  html: null,
  resposta: {
    conversa: "t1",
    messageId: "<o@exemplo.invalid>",
    referencias: [],
    replyTo: [],
    from: "ana@exemplo.invalid",
    to: [],
    cc: [],
  },
};
type Lista = { resultados: { mensagens: { data: string }[]; falha: string | null }[] };

it("o dia da mensagem e o intervalo pesquisado são os do fuso da pessoa", async () => {
  let filtro: unknown;
  const { pedir, passos } = bancada({
    async procurar(_acesso, recebido) {
      filtro = recebido;
      return [resumo];
    },
    abrir: async () => aberta,
  });

  const { resultados } = await pedir<Lista>("pesquisarGmail", {
    depois: "2026-12-01",
    antes: "2026-12-31",
  });

  expect(resultados[0]?.mensagens[0]?.data).toBe("2026-12-30");
  expect(filtro).toMatchObject({ limites: { desde: 1_796_094_000, ate: 1_798_772_400 } });
  expect(passos).toEqual(["renovar", "chamar"]);
});

it.each(["reconectar", "sem_permissao"] as const)(
  "a recusa do Gmail chega à tela como %s",
  async (motivo) => {
    const { pedir } = bancada({
      procurar: async () => {
        throw new RecusaDoGmail(motivo);
      },
      abrir: async () => null,
    });

    const { resultados } = await pedir<Lista>("pesquisarGmail", {});

    expect(resultados[0]?.falha).toBe(motivo);
  },
);

it("sem envio montado, a mensagem aberta não oferece resposta", async () => {
  const transporte = { procurar: async () => [], abrir: async () => aberta };
  const pedido = { conta: CONTA, mensagem: "m1" };

  const soLeitura = bancada(transporte, { somenteLeitura: true });
  expect(await soLeitura.pedir("mensagemGmail", pedido)).not.toHaveProperty("resposta");

  const completa = bancada(transporte);
  expect(await completa.pedir("mensagemGmail", pedido)).toHaveProperty("resposta");
});
