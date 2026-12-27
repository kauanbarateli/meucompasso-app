/**
 * A entrada com e-mail e senha de uma conta que já existe. Os atributos do cookie vêm da
 * identidade, os mesmos do cadastro e da renovação.
 */
import { LIMITES } from "@app/conta/contrato";
import { recusarPorVersao } from "@app/servidor/api";
import { cookieDeRascunhoNaEntrada } from "@app/servidor/rascunho";
import { montagem, VERSOES_MINIMAS } from "./montagem.ts";

const RECUSA = "E-mail ou senha incorretos.";

export const responder = (status: number, corpo: object, cabecalhos = new Headers()) => {
  cabecalhos.set("cache-control", "no-store");
  return Response.json(corpo, { status, headers: cabecalhos });
};
const recusar = (status: number, code: string) =>
  responder(status, { error: { code, message: RECUSA } });

async function credenciais(pedido: Request) {
  try {
    const { email, senha } = await pedido.json();
    // A senha tem o limite de leitura do cadastro: o que foi aceito lá sempre entra aqui.
    const curtos = (
      [
        [email, 320],
        [senha, LIMITES.senhaLida],
      ] as const
    ).every(([valor, limite]) => typeof valor === "string" && valor && valor.length <= limite);
    return curtos ? { email: email as string, senha: senha as string } : null;
  } catch {
    return null;
  }
}

export async function entrar(pedido: Request): Promise<Response> {
  const antigo = recusarPorVersao(pedido, VERSOES_MINIMAS);
  if (antigo) return antigo;
  const { identidade, origem } = montagem();
  // Sem isto, outro site poderia pôr o navegador da pessoa numa conta que não é a dela.
  if (pedido.headers.get("origin") !== origem) return recusar(403, "sem_permissao");
  const dados = await credenciais(pedido);
  if (!dados) return recusar(400, "invalido");

  const sessao = await identidade.abrirSessao(dados).catch(() => null);
  if (!sessao) return recusar(401, "sem_sessao");
  const cabecalhos = new Headers();
  for (const cookie of sessao.cookies) cabecalhos.append("set-cookie", cookie);
  const cookieDoNavegador = cookieDeRascunhoNaEntrada(pedido);
  if (cookieDoNavegador) cabecalhos.append("set-cookie", cookieDoNavegador);
  // Quem não é o navegador, como o app de Mac, não tem a primeira pintura para saber a conta.
  return responder(200, { data: { ok: true, conta: sessao.titular } }, cabecalhos);
}
