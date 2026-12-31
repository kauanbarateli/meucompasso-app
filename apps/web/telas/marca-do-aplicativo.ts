/**
 * Quem criou a conta a partir do aplicativo e conecta o Google no meio volta por uma carga
 * inteira, em Ajustes. A marca é fixa, sem conta e sem conteúdo: só muda o aviso do fim.
 */
const CHAVE = "primeiro-acesso.do-aplicativo";

export function marcarDoAplicativo() {
  try {
    sessionStorage.setItem(CHAVE, "1");
  } catch {}
}

export function veioDoAplicativo() {
  try {
    return sessionStorage.getItem(CHAVE) === "1";
  } catch {
    return false;
  }
}

/** No fim, ao sair no meio, ao encerrar a sessão e ao entrar com qualquer conta. */
export function esquecerDoAplicativo() {
  try {
    sessionStorage.removeItem(CHAVE);
  } catch {}
}
