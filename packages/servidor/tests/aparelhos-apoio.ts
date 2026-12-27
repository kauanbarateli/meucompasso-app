/** O app do Mac visto pelo serviço: o pedido no navegador, a troca e o que ele faz depois. */
import { createHash, randomBytes } from "node:crypto";
import { expect } from "vitest";
import { type Ambiente, ORIGEM, type Pessoa } from "../../testes/ambiente.ts";
import { confirmarAceite } from "./autorizacao-apoio.ts";

export const RETORNO_DO_MAC = "http://127.0.0.1:43000/retorno";
const VERIFICADOR = "v".repeat(64);

export const instalacaoNova = () => randomBytes(32).toString("base64url");

export interface Entrada {
  acesso: string;
  renovacao: string;
  conta: string;
  aparelho: string;
}

/** `consulta` é a que o app faz com o token: precisa existir nos módulos do ambiente. */
export function mac(ambiente: Ambiente, consulta = "listaDeAnotacoes") {
  const parametros = (escopo = "openid offline_access") =>
    new URLSearchParams({
      response_type: "code",
      client_id: "app-mac",
      redirect_uri: RETORNO_DO_MAC,
      scope: escopo,
      state: "estado-sintetico",
      code_challenge: createHash("sha256").update(VERIFICADOR).digest("base64url"),
      code_challenge_method: "S256",
    });

  const autorizar = async (pessoa: Pessoa) => {
    const resposta = await ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros()}`, {
        headers: { cookie: pessoa.cookie },
      }),
      ambiente.relogio.agora(),
    );
    return new URL(resposta.headers.get("location") ?? "", ORIGEM);
  };

  /** Pede no navegador, aceita e devolve o código que voltaria ao app. */
  const codigoDe = async (pessoa: Pessoa) => {
    const aceite = await confirmarAceite(ambiente, await autorizar(pessoa), pessoa.cookie);
    expect(aceite.status).toBe(303);
    return new URL(aceite.headers.get("location") ?? "").searchParams.get("code") ?? "";
  };

  const pedirToken = (corpo: Record<string, string>) =>
    ambiente.identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: "app-mac", ...corpo }),
      }),
      ambiente.relogio.agora(),
    );

  const trocar = (codigo: string, aparelho: Record<string, string>) =>
    pedirToken({
      grant_type: "authorization_code",
      redirect_uri: RETORNO_DO_MAC,
      code: codigo,
      code_verifier: VERIFICADOR,
      ...aparelho,
    });

  const dados = (instalacao: string, nome = "Mac de ensaio") => ({
    installation_id: instalacao,
    device_name: nome,
    app_version: "0.1.0",
  });

  const entrar = async (
    pessoa: Pessoa,
    instalacao = instalacaoNova(),
    nome?: string,
  ): Promise<Entrada> => {
    const resposta = await trocar(await codigoDe(pessoa), dados(instalacao, nome));
    expect(resposta.status).toBe(200);
    const corpo = (await resposta.json()) as Record<string, string>;
    return {
      acesso: corpo.access_token ?? "",
      renovacao: corpo.refresh_token ?? "",
      conta: corpo.account ?? "",
      aparelho: corpo.device_id ?? "",
    };
  };

  const renovar = async (renovacao: string) => {
    const resposta = await pedirToken({ grant_type: "refresh_token", refresh_token: renovacao });
    const corpo = (await resposta.json()) as Record<string, string>;
    return {
      status: resposta.status,
      erro: corpo.error,
      acesso: corpo.access_token ?? "",
      renovacao: corpo.refresh_token ?? "",
    };
  };

  const consultar = async (acesso: string) =>
    (
      await ambiente.api.tratar(
        new Request(`${ORIGEM}/api/v1/consultas/${consulta}`, {
          headers: { authorization: `Bearer ${acesso}` },
        }),
      )
    ).status;

  return { parametros, autorizar, codigoDe, pedirToken, trocar, dados, entrar, renovar, consultar };
}
