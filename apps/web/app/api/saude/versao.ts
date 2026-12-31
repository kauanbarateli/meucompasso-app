/** Commit curto ou inteiro, ou número de versão. A rota é pública: nada além disso sai. */
const FORMATO = /^(?:[0-9a-f]{7,40}|v?\d{1,4}\.\d{1,4}\.\d{1,4})$/;

/** Quem publica define `APP_VERSAO`; na hospedagem ligada ao Git, vem o commit. */
export function versao(): string {
  const dita = process.env.APP_VERSAO || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || "";
  return FORMATO.test(dita) ? dita : "desconhecida";
}

export const responder = (corpo: object, status = 200) =>
  Response.json(corpo, { status, headers: { "cache-control": "no-store" } });
