/**
 * "O banco responde". Acorda o banco, por isso exige o segredo e só é pedida na publicação e
 * por quem opera. A resposta não leva mensagem de erro, nome de tabela nem endereço.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { type Banco, criarBanco } from "@app/servidor/banco";
import { responder, versao } from "../versao.ts";

export const dynamic = "force-dynamic";

/** Sobra para o banco que dorme acordar, e não prende o pedido quando ele sumiu. */
const ESPERA_MS = 20_000;

let banco: Banco | null = null;

const resumo = (texto: string) => createHash("sha256").update(texto).digest();

function autorizado(pedido: Request): boolean {
  const segredo = process.env.SAUDE_SEGREDO;
  if (!segredo) return false;
  const veio = pedido.headers.get("authorization") ?? "";
  return timingSafeEqual(resumo(veio), resumo(`Bearer ${segredo}`));
}

/** Qual instalação respondeu: quem publica confere que é a mesma que vai aprovar. */
function instalada(): { versao: string; implantacao?: string } {
  const dita = process.env.APP_IMPLANTACAO ?? "";
  return /^[0-9a-f-]{36}$/.test(dita)
    ? { versao: versao(), implantacao: dita }
    : { versao: versao() };
}

export async function GET(pedido: Request) {
  if (!autorizado(pedido)) return responder({}, 401);
  try {
    const connectionString = process.env.BANCO_SERVICO_URL;
    if (!connectionString) throw new Error("sem endereço");
    // A porta do banco confere o papel: com o que ignora políticas, não há resposta boa.
    banco ??= criarBanco({
      connectionString,
      max: 1,
      connectionTimeoutMillis: ESPERA_MS,
      query_timeout: ESPERA_MS,
    });
    await banco.conexoes.query("SELECT 1");
    return responder({ ...instalada(), banco: "ok" });
  } catch {
    return responder({ ...instalada(), banco: "indisponivel" }, 503);
  }
}
