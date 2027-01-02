/**
 * O identificador de uma ocorrência, calculado da regra e do período: gerar duas vezes não duplica.
 * O serviço e o app sem conta têm de chegar ao mesmo valor.
 */
import { type Id, identificador } from "@app/base/identificadores";
import { sha256 } from "@app/base/sha256";

export { sha256 };

export function idDaOcorrencia(serie: Id, periodo: string): Id {
  const bytes = sha256(`ocorrencia:${serie}:${periodo}`);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return identificador(hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-"));
}
