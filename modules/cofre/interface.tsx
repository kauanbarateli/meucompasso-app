"use client";

import {
  cifrarItem,
  decifrarItem,
  identificadorDoCofre,
  type MetadadosDoCofre,
  prepararAbertura,
  prepararConfiguracao,
  prepararTroca,
} from "./lib/formato.ts";

/** O titular é o da sessão entregue pela casca. O material claro fica como estado da página. */
export function criptografiaDoCofre(titular: string) {
  const dono = identificadorDoCofre(titular);
  return {
    cifrarItem: (
      cofre: string,
      chave: CryptoKey,
      item: string,
      versao: number,
      conteudo: import("./contrato.ts").ConteudoDoItem,
    ) => cifrarItem(dono, cofre, chave, item, versao, conteudo),
    decifrarItem: (
      cofre: string,
      chave: CryptoKey,
      item: string,
      versao: number,
      envelope: string,
    ) => decifrarItem(dono, cofre, chave, item, versao, envelope),
    preparar: (senha: string, cancelar?: AbortSignal) =>
      prepararConfiguracao(dono, senha, cancelar),
    prepararTroca: (
      metadados: MetadadosDoCofre,
      via: "senha" | "recuperacao",
      credencial: string,
      envelope: string,
      novaSenha: string,
      cancelar?: AbortSignal,
    ) => prepararTroca(dono, metadados, via, credencial, envelope, novaSenha, cancelar),
    porSenha: (metadados: MetadadosDoCofre, senha: string, cancelar?: AbortSignal) =>
      prepararAbertura(dono, metadados, "senha", senha, cancelar),
    porChave: (metadados: MetadadosDoCofre, chave: string) =>
      prepararAbertura(dono, metadados, "recuperacao", chave),
  };
}

export { TelaDoCofre, useCofreLiberado, useCofreRespondeu } from "./lib/tela.tsx";
