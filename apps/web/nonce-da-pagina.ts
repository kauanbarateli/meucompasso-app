export function paginaTemNonce(): boolean {
  return (
    typeof document !== "undefined" &&
    Boolean(document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce)
  );
}
