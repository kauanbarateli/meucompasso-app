import { montagem } from "../../../servidor/montagem.ts";
import { usoLocal } from "../../../servidor/uso-local.ts";

const cabecalhos = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

type Rota = { params: Promise<{ servico: string }> };

async function pedidoSimulado(pedido: Request, { params }: Rota) {
  if (process.env.NODE_ENV === "production" && !usoLocal()) return null;
  const { origem, simulados } = montagem();
  const { servico } = await params;
  const provedor = simulados.find((registro) => registro.servico === servico);
  if (!provedor) return null;
  const url = new URL(pedido.url);
  const { searchParams } = url;
  if (
    url.origin !== origem ||
    searchParams.get("redirect_uri") !== `${origem}/api/conexoes/${servico}/retorno` ||
    searchParams.get("code_challenge_method") !== "S256" ||
    !/^[A-Za-z0-9_-]{43}$/.test(searchParams.get("state") ?? "") ||
    !/^[A-Za-z0-9_-]{43}$/.test(searchParams.get("code_challenge") ?? "")
  )
    return null;
  return { origem, provedor, url };
}

export async function GET(pedido: Request, rota: Rota) {
  const simulado = await pedidoSimulado(pedido, rota);
  if (!simulado) return new Response(null, { status: 404, headers: cabecalhos });
  const { provedor, url } = simulado;
  // O cadastro fornece os nomes; o pedido escolhe quais alcances estão sendo autorizados.
  const solicitados = new Set((url.searchParams.get("scope") ?? "").split(" "));
  const permissoes = provedor.permissoes
    .filter(({ escopos }) => escopos.every((escopo) => solicitados.has(escopo)))
    .map(({ nome }) => `<li>${nome}</li>`)
    .join("");
  const parte = provedor.servico === "google" ? "Conceder só a identidade" : "Conceder consulta";
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${provedor.nome}</title><main><h1>${provedor.nome}</h1><p>Isto é uma simulação: nada sai deste computador.</p><ul>${permissoes}</ul><form method="post"><label for="conta">Conta de teste</label><select name="conta" id="conta"><option value="1">Conta 1</option><option value="2">Conta 2</option><option value="3">Conta 3</option><option value="4">Conta 4</option></select><p><button name="decisao" value="conceder">Conceder tudo</button> <button name="decisao" value="parcial">${parte}</button> <button name="decisao" value="recusar">Recusar</button></p></form></main></html>`;
  return new Response(html, {
    headers: {
      ...cabecalhos,
      // O envio do formulário é para a mesma origem e precisa chegar com Origin.
      "referrer-policy": "same-origin",
      "content-type": "text/html; charset=utf-8",
    },
  });
}

export async function POST(pedido: Request, rota: Rota) {
  const simulado = await pedidoSimulado(pedido, rota);
  if (!simulado) return new Response(null, { status: 404, headers: cabecalhos });
  const { origem, provedor, url } = simulado;
  if (pedido.headers.get("origin") !== origem)
    return new Response(null, { status: 403, headers: cabecalhos });
  if (!/^application\/x-www-form-urlencoded\b/i.test(pedido.headers.get("content-type") ?? ""))
    return new Response(null, { status: 400, headers: cabecalhos });
  if (Number(pedido.headers.get("content-length")) > 1024)
    return new Response(null, { status: 400, headers: cabecalhos });
  const formulario = new URLSearchParams(await pedido.text());
  const escolha = formulario.get("conta");
  const decisao = formulario.get("decisao");
  if (
    (escolha !== "1" && escolha !== "2" && escolha !== "3" && escolha !== "4") ||
    (decisao !== "conceder" && decisao !== "parcial" && decisao !== "recusar")
  )
    return new Response(null, { status: 400, headers: cabecalhos });
  const google = provedor.servico === "google";
  const escopos = [
    ...(google ? ["openid", "email"] : []),
    ...provedor.permissoes
      .filter((p) => decisao !== "parcial" || (!google && p.acesso === "consultar"))
      .flatMap((p) => p.escopos),
  ];
  const location = provedor.autorizador.decidir(
    url.href,
    decisao === "recusar"
      ? decisao
      : {
          conta: { id: `conta-${escolha}`, rotulo: `Conta ${escolha}` },
          escopos,
        },
  );
  return new Response(null, { status: 303, headers: { ...cabecalhos, location } });
}
