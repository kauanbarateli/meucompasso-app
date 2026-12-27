import type { Fuso } from "@app/base/tempo";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { regiaoConhecida } from "@app/conta/dominio";

/** Dados sintéticos da consulta para o roteiro em memória. */
export function comContaSintetica(porta: PortaDeDados, fuso: Fuso | null): PortaDeDados {
  const contaInvalida = new URLSearchParams(location.search).get("contaInvalida");
  const daConta = {
    id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a41",
    version: 1,
    fuso: fuso ?? "America/Sao_Paulo",
    recusados: [] as string[],
  };
  const conhecido = () => regiaoConhecida(daConta.fuso);
  return {
    ...porta,
    enviar(operacao) {
      if (operacao.command !== "trocarFuso" && operacao.command !== "recusarFuso")
        return porta.enviar(operacao);
      const troca = operacao.command === "trocarFuso";
      const campo = troca ? operacao.changes.timezone : operacao.changes.declined_timezone;
      const escolhido = String(campo?.next);
      const conflito = troca && campo?.seen !== daConta.fuso && escolhido !== daConta.fuso;
      if (!conflito) {
        daConta.version++;
        if (troca) daConta.fuso = escolhido as Fuso;
        else if (!daConta.recusados.includes(escolhido)) daConta.recusados.push(escolhido);
      }
      return Promise.resolve({
        operation_id: operacao.operation_id,
        result: conflito ? "conflict" : "applied",
        entity_id: daConta.id,
        version: daConta.version,
        code: null,
        message: null,
      });
    },
    consultar(nome, parametros) {
      if (nome === "exemploLento")
        return new Promise((resolve) =>
          setTimeout(() => resolve({ texto: "Chegou depois" }), 5500),
        );
      if (nome === "fusoDaConta")
        return Promise.resolve({
          ...daConta,
          recusados: [...daConta.recusados],
          reconhecido: conhecido() !== null,
        });
      if (nome !== "minhaConta") return porta.consultar(nome, parametros);
      if (new URLSearchParams(location.search).has("contaLenta")) return new Promise(() => {});
      if (new URLSearchParams(location.search).has("semConta"))
        return Promise.reject(new FalhaDeDados("sem_resposta", "Sem resposta."));
      if (contaInvalida === "nula") return Promise.resolve(null);
      if (contaInvalida === "ausente")
        return Promise.resolve({ email: "clara@exemplo.invalid", fuso: "America/Sao_Paulo" });
      if (contaInvalida === "vazia")
        return Promise.resolve({
          nome: "  ",
          email: "clara@exemplo.invalid",
          fuso: "America/Sao_Paulo",
        });
      if (contaInvalida === "fuso")
        return Promise.resolve({
          nome: "Clara Sintética",
          email: "clara@exemplo.invalid",
          fuso: "Fuso/Desconhecido",
        });
      const separada = new URLSearchParams(location.search).has("contaSeparada");
      return Promise.resolve({
        nome: "Clara Sintética",
        emailConfirmado: false,
        trocaEmailPendente: separada,
        email: separada ? null : "clara@exemplo.invalid",
        fuso: conhecido() ?? "America/Sao_Paulo",
      });
    },
  };
}
