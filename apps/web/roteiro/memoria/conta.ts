import type { Fuso } from "@app/base/tempo";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";

/** Dados sintéticos da consulta para o roteiro em memória. */
export function comContaSintetica(porta: PortaDeDados, fuso: Fuso | null): PortaDeDados {
  const contaInvalida = new URLSearchParams(location.search).get("contaInvalida");
  return {
    ...porta,
    consultar(nome, parametros) {
      if (nome === "exemploLento")
        return new Promise((resolve) =>
          setTimeout(() => resolve({ texto: "Chegou depois" }), 5500),
        );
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
      return Promise.resolve({
        nome: "Clara Sintética",
        email: "clara@exemplo.invalid",
        fuso: fuso ?? "America/Sao_Paulo",
        aparencia: { theme: "sistema", transparency: true, reduce_motion: false, version: 1 },
      });
    },
  };
}
