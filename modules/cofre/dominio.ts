import { ehPadrao } from "@app/base/padroes-de-senha";
import { SENHAS_LONGAS_CONHECIDAS } from "../../packages/base/senhas-longas-conhecidas.ts";

export const FORMATO_DO_COFRE = 1;
export const CUSTO_DA_SENHA = {
  algorithm: "argon2id",
  version: 19,
  memory_kib: 131072,
  iterations: 3,
  parallelism: 1,
  salt_bytes: 16,
} as const;

export const SENHA_MINIMA = 15;
export const SENHA_MAXIMA = 256;

const SENHAS_COMUNS = new Set([
  "",
  "111111111111111",
  "123456789012345",
  "1234567890123456",
  "12345678901234567890",
  "0123456789012345",
  "abcdefghijklmnop",
  "qwertyuiopasdfgh",
  "qwertyuiopasdfghjkl",
  "qwertyuiop123456",
  "passwordpassword",
  "password123456789",
  "senhasenhasenha",
  "minhasenhasecreta",
  "minhasenha123456",
  "senhasecreta123",
  "euamoportugal123",
  "euteamo123456789",
  "meunomeesucesso",
  "adminadminadmin",
  "administrador123",
  "iloveyouiloveyou",
  "letmeinletmeinletmein",
  "passwordpasswordpassword",
  "password12345678",
  "senha1234567890",
  "senhadocofre123",
  "senhadomeucofre",
  "senhaultrasecreta",
  "senhasupersecreta",
  "senha123senha123",
  "minhasenhaemeuemail",
  "cofrecofrecofre",
  "1234567890qwerty",
  "qwerty123456789",
  "qwertyuiop0987654321",
  "zaq12wsxzaq12wsx",
  "1qaz2wsx3edc4rfv",
  "corrigindominhasenha",
  "estanaoeaminhasenha",
  "naovoutecontar123",
  "odeioesquecersenha",
  "euteamoeuteamo123",
  "minhasafesenha123",
  "thequickbrownfox",
  "thequickbrownfoxjumpsoverthelazydog",
  "correcthorsebatterystaple",
  "letmein123456789",
  "opensesame123456",
]);

export function normalizarSenhaDoCofre(senha: string): string {
  return senha.replace(/\p{Zs}/gu, " ").normalize("NFC");
}

export function recusaDaSenhaDoCofre(senha: string): string | null {
  const normalizada = normalizarSenhaDoCofre(senha);
  const tamanho = [...normalizada].length;
  if (normalizada !== normalizada.trim()) return "Retire os espaços do início e do fim da senha.";
  if (tamanho < SENHA_MINIMA) return `Use pelo menos ${SENHA_MINIMA} caracteres.`;
  if (tamanho > SENHA_MAXIMA) return `Use até ${SENHA_MAXIMA} caracteres.`;
  if (/[\p{Cc}\p{Cs}\p{Cn}]/u.test(normalizada)) return "A senha contém um caractere inválido.";
  const comparada = normalizada.toLowerCase();
  if (
    ehPadrao([...comparada]) ||
    SENHAS_COMUNS.has(comparada) ||
    SENHAS_LONGAS_CONHECIDAS.has(comparada)
  ) {
    return "Escolha uma senha menos previsível. Evite repetições, sequências e senhas comuns.";
  }
  return null;
}

export function senhaDoCofreAceita(senha: string): boolean {
  return recusaDaSenhaDoCofre(senha) === null;
}
