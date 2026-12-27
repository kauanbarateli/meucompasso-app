"use client";

import {
  identificadorDoCofre,
  type MetadadosDoCofre,
  prepararAbertura,
  prepararConfiguracao,
} from "./lib/formato.ts";

/** O titular é o da sessão entregue pela casca. O material claro fica como estado da página. */
export function criptografiaDoCofre(titular: string) {
  const dono = identificadorDoCofre(titular);
  return {
    preparar: (senha: string, cancelar?: AbortSignal) =>
      prepararConfiguracao(dono, senha, cancelar),
    porSenha: (metadados: MetadadosDoCofre, senha: string, cancelar?: AbortSignal) =>
      prepararAbertura(dono, metadados, "senha", senha, cancelar),
    porChave: (metadados: MetadadosDoCofre, chave: string) =>
      prepararAbertura(dono, metadados, "recuperacao", chave),
  };
}

export { TelaDoCofre, useCofreLiberado } from "./lib/tela.tsx";
