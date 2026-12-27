import { cancelarEmailDeAviso } from "@app/avisos/servidor";
import { identificador } from "@app/base/identificadores";
import { criarCancelamentoDeEmail, segredoDoEmail } from "@app/servidor/email";
import { montagem } from "../../../servidor/montagem.ts";

const CABECALHOS = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

/** Abrir o link não altera a preferência, inclusive quando um leitor o visita sozinho. */
export function GET(pedido: Request) {
  const codigo = new URL(pedido.url).searchParams.get("codigo") ?? "";
  const pagina = new URL("/cancelar-avisos", pedido.url);
  pagina.searchParams.set("codigo", codigo);
  return new Response(null, { status: 303, headers: { ...CABECALHOS, location: pagina.href } });
}

export async function POST(pedido: Request) {
  try {
    const url = new URL(pedido.url);
    const codigo = url.searchParams.get("codigo") ?? "";
    const segredo = segredoDoEmail(process.env.EMAIL_SEGREDO, {
      deVerdade: process.env.NODE_ENV === "production",
    });
    const prova = criarCancelamentoDeEmail(segredo).conferir(codigo);
    if (prova?.tipo !== "contaapagar")
      return new Response(null, { status: 400, headers: CABECALHOS });
    const tipoDoCorpo = pedido.headers.get("content-type") ?? "";
    if (
      !/^(?:application\/x-www-form-urlencoded|multipart\/form-data)(?:\s*;|$)/i.test(tipoDoCorpo)
    )
      return new Response(null, { status: 400, headers: CABECALHOS });
    const partes: Uint8Array[] = [];
    let tamanho = 0;
    for await (const parte of pedido.body ?? []) {
      tamanho += parte.byteLength;
      if (tamanho > 8 * 1024) return new Response(null, { status: 400, headers: CABECALHOS });
      partes.push(parte);
    }
    let corpo: FormData;
    try {
      corpo = await new Response(new Uint8Array(Buffer.concat(partes)), {
        headers: { "content-type": tipoDoCorpo },
      }).formData();
    } catch {
      return new Response(null, { status: 400, headers: CABECALHOS });
    }
    if (corpo.get("List-Unsubscribe") !== "One-Click")
      return new Response(null, { status: 400, headers: CABECALHOS });
    const { banco, relogio } = montagem();
    await banco.comoPessoa(identificador(prova.conta), (transacao) =>
      cancelarEmailDeAviso(transacao, prova.conta, prova.tipo, relogio.agora()),
    );
    return new Response(
      "Os avisos por e-mail foram desligados. A central de avisos continua ligada.",
      {
        status: 200,
        headers: { ...CABECALHOS, "content-type": "text/plain; charset=utf-8" },
      },
    );
  } catch {
    return new Response("Não foi possível cancelar agora. Tente novamente.", {
      status: 503,
      headers: CABECALHOS,
    });
  }
}
