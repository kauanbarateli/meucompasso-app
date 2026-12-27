/** Código opaco e autenticado para desligar um canal sem abrir sessão. */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { lerSegredoDoEmail } from "./segredo-do-email.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIPO = /^[a-z]{1,40}$/;
const USO = Buffer.from("cancelamento-de-email/1");

export function criarCancelamentoDeEmail(segredo: string) {
  const { atual, porNumero } = lerSegredoDoEmail(segredo);
  const chave = (numero: number) => {
    const valor = porNumero.get(numero);
    return valor && Buffer.from(hkdfSync("sha256", valor, "", USO, 32));
  };
  return {
    emitir(conta: string, tipo: string) {
      if (!UUID.test(conta) || !TIPO.test(tipo)) throw new Error("Cancelamento inválido.");
      const nonce = randomBytes(12);
      const cifra = createCipheriv("aes-256-gcm", chave(atual) as Buffer, nonce);
      cifra.setAAD(USO);
      const texto = Buffer.concat([
        cifra.update(JSON.stringify({ conta, tipo }), "utf8"),
        cifra.final(),
      ]);
      return Buffer.concat([Buffer.of(atual), nonce, cifra.getAuthTag(), texto]).toString(
        "base64url",
      );
    },
    conferir(codigo: string): { conta: string; tipo: string } | null {
      if (codigo.length > 512 || !/^[A-Za-z0-9_-]+$/.test(codigo)) return null;
      try {
        const bytes = Buffer.from(codigo, "base64url");
        if (bytes.length < 30 || bytes.toString("base64url") !== codigo) return null;
        const segredoDaVersao = chave(bytes[0] ?? 0);
        if (!segredoDaVersao) return null;
        const cifra = createDecipheriv("aes-256-gcm", segredoDaVersao, bytes.subarray(1, 13));
        cifra.setAAD(USO);
        cifra.setAuthTag(bytes.subarray(13, 29));
        const dados: unknown = JSON.parse(
          Buffer.concat([cifra.update(bytes.subarray(29)), cifra.final()]).toString("utf8"),
        );
        if (!dados || typeof dados !== "object" || !("conta" in dados) || !("tipo" in dados))
          return null;
        const { conta, tipo } = dados;
        return typeof conta === "string" &&
          UUID.test(conta) &&
          typeof tipo === "string" &&
          TIPO.test(tipo)
          ? { conta, tipo }
          : null;
      } catch {
        return null;
      }
    },
  };
}
