import { createHash } from "node:crypto";
import type { Autorizador, Concessao } from "../autorizacao.ts";
import { ESCOPO_DE_CALENDARIOS_GOOGLE } from "./calendarios.ts";
import { ESCOPO_DE_ARQUIVOS_SELECIONADOS, ESCOPO_DE_DRIVE_INTEIRO } from "./drive.ts";
import { ESCOPO_DE_ENVIO_GMAIL } from "./envio-gmail.ts";
import { ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE, ESCOPO_DE_EVENTOS_GOOGLE } from "./eventos.ts";
import { ESCOPO_DE_CONTATOS_GOOGLE } from "./fotos-api.ts";
import { ESCOPO_DE_LEITURA_GMAIL } from "./gmail.ts";

const CONSENTIMENTO = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const IDENTIDADE = "https://openidconnect.googleapis.com/v1/userinfo";
const REVOGACAO = "https://oauth2.googleapis.com/revoke";

type CredencialGoogle = Pick<Concessao, "acesso" | "renovacao" | "validadeSegundos">;

interface OpcoesDoGoogle {
  cliente: string;
  segredo: string;
  agora: () => number;
  transportar: (pedido: Request) => Promise<Response>;
}

function objeto(valor: unknown): Record<string, unknown> {
  if (typeof valor !== "object" || !valor || Array.isArray(valor)) throw new Error();
  return valor as Record<string, unknown>;
}

const texto = (valor: unknown) => (typeof valor === "string" && valor.trim() ? valor : null);

function credencial(dados: Record<string, unknown>): CredencialGoogle {
  const acesso = texto(dados.access_token);
  if (!acesso) throw new Error();
  const validade = dados.expires_in;
  return {
    acesso,
    renovacao: texto(dados.refresh_token),
    validadeSegundos:
      typeof validade === "number" && Number.isSafeInteger(validade) && validade > 0
        ? validade
        : null,
  };
}

async function codigoDoErro(resposta: Response) {
  if (resposta.status !== 400) return null;
  try {
    return texto(objeto(await resposta.json()).error);
  } catch {
    return null;
  }
}

/** Escopo que não está aqui nunca é pedido: cada um novo entra na lista e na prova. */
export function escoposDeAutorizacaoGoogle(escopos: readonly string[]) {
  const agenda = escopos.includes(ESCOPO_DE_CALENDARIOS_GOOGLE);
  const eventos = escopos.includes(ESCOPO_DE_EVENTOS_GOOGLE);
  const escritaPropria = escopos.includes(ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE);
  return [
    "openid",
    "email",
    ...(agenda ? [ESCOPO_DE_CALENDARIOS_GOOGLE] : []),
    ...(eventos ? [ESCOPO_DE_EVENTOS_GOOGLE] : []),
    ...(escritaPropria ? [ESCOPO_DE_ESCRITA_PROPRIA_GOOGLE] : []),
    ...(escopos.includes(ESCOPO_DE_ENVIO_GMAIL) ? [ESCOPO_DE_ENVIO_GMAIL] : []),
    ...(escopos.includes(ESCOPO_DE_LEITURA_GMAIL) ? [ESCOPO_DE_LEITURA_GMAIL] : []),
    ...(escopos.includes(ESCOPO_DE_ARQUIVOS_SELECIONADOS) ? [ESCOPO_DE_ARQUIVOS_SELECIONADOS] : []),
    ...(escopos.includes(ESCOPO_DE_DRIVE_INTEIRO) ? [ESCOPO_DE_DRIVE_INTEIRO] : []),
    ...(escopos.includes(ESCOPO_DE_CONTATOS_GOOGLE) ? [ESCOPO_DE_CONTATOS_GOOGLE] : []),
  ];
}

/** Só recebe o ID token da resposta HTTPS autenticada do endpoint de troca. */
function lerIdentidade(idToken: unknown, cliente: string, agoraMs: number, nonce: string) {
  if (typeof idToken !== "string") return null;
  const partes = idToken.split(".");
  if (partes.length !== 3 || partes.some((parte) => !/^[A-Za-z0-9_-]+$/.test(parte))) return null;
  const carga = partes[1];
  if (!carga) return null;

  try {
    const dados = objeto(JSON.parse(Buffer.from(carga, "base64url").toString("utf8")));
    if (dados.iss !== "https://accounts.google.com" && dados.iss !== "accounts.google.com")
      return null;
    const publico = Array.isArray(dados.aud) ? dados.aud : [dados.aud];
    if (publico.some((item) => typeof item !== "string") || !publico.includes(cliente)) return null;
    if ((publico.length > 1 || dados.azp !== undefined) && dados.azp !== cliente) return null;

    if (!Number.isFinite(agoraMs)) return null;
    const agora = Math.floor(agoraMs / 1000);
    const vence = dados.exp;
    const inicio = dados.nbf;
    if (typeof vence !== "number" || !Number.isSafeInteger(vence) || vence <= agora) return null;
    if (
      inicio !== undefined &&
      (typeof inicio !== "number" || !Number.isSafeInteger(inicio) || inicio > agora)
    )
      return null;

    if (dados.nonce !== nonce) return null;
    const id = dados.sub;
    if (typeof id !== "string" || !/^[\x21-\x7e]{1,255}$/.test(id)) return null;
    const email = texto(dados.email);
    return { id, rotulo: email && email.length <= 254 ? email : "Conta Google" };
  } catch {
    return null;
  }
}

export function criarAutorizadorGoogle({
  cliente,
  segredo,
  agora,
  transportar,
}: OpcoesDoGoogle): Autorizador {
  function enviar(endereco: string, campos: Record<string, string>, sinal: AbortSignal) {
    return transportar(
      new Request(endereco, {
        method: "POST",
        body: new URLSearchParams(campos),
        redirect: "error",
        signal: sinal,
      }),
    );
  }

  function postToken(campos: Record<string, string>, sinal: AbortSignal) {
    return enviar(TOKEN, { ...campos, client_id: cliente, client_secret: segredo }, sinal);
  }

  function consultarIdentidade(acesso: string, sinal: AbortSignal) {
    return transportar(
      new Request(IDENTIDADE, {
        headers: { authorization: `Bearer ${acesso}` },
        redirect: "error",
        signal: sinal,
      }),
    );
  }

  async function tentarRevogar(token: string, sinal: AbortSignal) {
    const resposta = await enviar(REVOGACAO, { token }, sinal);
    if (resposta.ok) return true;
    if ((await codigoDoErro(resposta)) === "invalid_token") return false;
    throw new Error();
  }

  return {
    enderecoDeAutorizacao({ retorno, estado, desafio, escopos, dicaDeConta }) {
      const url = new URL(CONSENTIMENTO);
      url.search = new URLSearchParams({
        client_id: cliente,
        redirect_uri: retorno,
        response_type: "code",
        state: estado,
        code_challenge: desafio,
        nonce: desafio,
        code_challenge_method: "S256",
        access_type: "offline",
        include_granted_scopes: "true",
        prompt: "consent select_account",
        scope: escoposDeAutorizacaoGoogle(escopos).join(" "),
      }).toString();
      if (dicaDeConta) url.searchParams.set("login_hint", dicaDeConta);
      return url.href;
    },

    async trocar({ codigo, verificador, retorno }, sinal) {
      try {
        const resposta = await postToken(
          {
            grant_type: "authorization_code",
            code: codigo,
            code_verifier: verificador,
            redirect_uri: retorno,
          },
          sinal,
        );
        if ((await codigoDoErro(resposta)) === "invalid_grant") return { situacao: "recusado" };
        if (!resposta.ok) throw new Error();
        const dados = objeto(await resposta.json());
        const recebida = credencial(dados);
        const nonce = createHash("sha256").update(verificador).digest("base64url");
        const identidade = lerIdentidade(dados.id_token, cliente, agora(), nonce);
        // A troca já emitiu acesso. A camada que chamou ainda precisa dar destino a ele.
        if (!identidade) return { situacao: "identidade_indisponivel", ...recebida };
        return {
          situacao: "concedido",
          ...recebida,
          identidade,
          escopos: texto(dados.scope)?.split(/\s+/) ?? [],
        };
      } catch {
        throw new Error("Não foi possível concluir a autorização do Google.");
      }
    },

    async renovar(renovacao, sinal) {
      try {
        const resposta = await postToken(
          { grant_type: "refresh_token", refresh_token: renovacao },
          sinal,
        );
        if ((await codigoDoErro(resposta)) === "invalid_grant") {
          return { situacao: "precisa_reconectar", motivo: "expirada" };
        }
        if (!resposta.ok) throw new Error();
        return { situacao: "renovado", ...credencial(objeto(await resposta.json())) };
      } catch {
        throw new Error("Não foi possível renovar o acesso do Google.");
      }
    },

    async revogar({ acesso, renovacao }, sinal) {
      try {
        const aceita = await tentarRevogar(renovacao ?? acesso, sinal);
        if (!aceita && renovacao && renovacao !== acesso) await tentarRevogar(acesso, sinal);
        // O Google pode aceitar o cancelamento antes de a revogação se propagar.
        if ((await consultarIdentidade(acesso, sinal)).status !== 401) throw new Error();
      } catch {
        throw new Error("Não foi possível confirmar a revogação no Google.");
      }
    },
  };
}
