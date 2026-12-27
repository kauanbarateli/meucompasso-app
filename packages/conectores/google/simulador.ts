import { createHash } from "node:crypto";
import type { Concessao } from "../autorizacao.ts";
import { criarProvedorSimulado } from "../simulador-autorizacao.ts";
import { escoposDeAutorizacaoGoogle } from "./autorizacao.ts";
import { type CalendarioDoGoogle, ESCOPO_DE_CALENDARIOS_GOOGLE } from "./calendarios.ts";

interface OpcoesDoGoogleSimulado {
  endereco: string;
  calendarios: (identidade: string) => readonly CalendarioDoGoogle[];
}

type ConcessaoSimulada = Pick<Concessao, "identidade" | "escopos">;

export function criarGoogleSimulado({ endereco, calendarios }: OpcoesDoGoogleSimulado) {
  const autorizador = criarProvedorSimulado({ endereco });
  const nonces = new Map<string, string | null>();
  const porAcesso = new Map<string, ConcessaoSimulada>();
  const porRenovacao = new Map<string, ConcessaoSimulada>();

  return {
    ...autorizador,
    enderecoDeAutorizacao(pedido: Parameters<typeof autorizador.enderecoDeAutorizacao>[0]) {
      const url = new URL(
        autorizador.enderecoDeAutorizacao({
          ...pedido,
          escopos: escoposDeAutorizacaoGoogle(pedido.escopos),
        }),
      );
      url.searchParams.set("nonce", pedido.desafio);
      return url.toString();
    },
    decidir(endereco: string, decisao: Parameters<typeof autorizador.decidir>[1]) {
      const retorno = autorizador.decidir(endereco, decisao);
      const codigo = new URL(retorno).searchParams.get("code");
      if (codigo) nonces.set(codigo, new URL(endereco).searchParams.get("nonce"));
      return retorno;
    },
    async trocar(...args: Parameters<typeof autorizador.trocar>) {
      const esperado = createHash("sha256").update(args[0].verificador).digest("base64url");
      const nonce = nonces.get(args[0].codigo);
      nonces.delete(args[0].codigo);
      const concedida = await autorizador.trocar(...args);
      if (concedida.situacao === "concedido" && nonce !== esperado) {
        return {
          situacao: "identidade_indisponivel" as const,
          acesso: concedida.acesso,
          renovacao: concedida.renovacao,
          validadeSegundos: concedida.validadeSegundos,
        };
      }
      if (concedida.situacao === "concedido") {
        const dados = { identidade: concedida.identidade, escopos: concedida.escopos };
        porAcesso.set(concedida.acesso, dados);
        if (concedida.renovacao) porRenovacao.set(concedida.renovacao, dados);
      }
      return concedida;
    },
    async renovar(credencial: string, sinal: AbortSignal) {
      const renovada = await autorizador.renovar(credencial, sinal);
      const dados = porRenovacao.get(credencial);
      if (dados && renovada.situacao === "renovado") {
        porAcesso.set(renovada.acesso, dados);
        if (renovada.renovacao) porRenovacao.set(renovada.renovacao, dados);
      }
      return renovada;
    },
    async revogar(credencial: Parameters<typeof autorizador.revogar>[0], sinal: AbortSignal) {
      const dados = porAcesso.get(credencial.acesso);
      await autorizador.revogar(credencial, sinal);
      if (dados) autorizador.perder(dados.identidade.id, "revogada");
    },
    async transportar(pedido: Request) {
      pedido.signal.throwIfAborted();
      if (
        pedido.method !== "GET" ||
        pedido.url !== "https://www.googleapis.com/calendar/v3/users/me/calendarList"
      )
        return new Response(null, { status: 404 });

      const acesso = pedido.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
      const dados = acesso && porAcesso.get(acesso);
      if (!acesso || !dados || !autorizador.aceita(acesso))
        return new Response(null, { status: 401 });
      if (!dados.escopos.includes(ESCOPO_DE_CALENDARIOS_GOOGLE))
        return new Response(null, { status: 403 });

      return Response.json({
        items: calendarios(dados.identidade.id).map(({ id, nome }) => ({ id, summary: nome })),
      });
    },
  };
}
