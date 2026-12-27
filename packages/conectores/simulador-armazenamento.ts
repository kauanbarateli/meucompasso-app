/** Simulador sintético: confere a assinatura e as condições antes de aceitar os bytes. */
import { timingSafeEqual } from "node:crypto";
import { AwsV4Signer } from "aws4fetch";
import { type AcessoS3, LIMITES_DE_ARQUIVOS } from "./armazenamento.ts";

export function criarSimuladorS3({
  acesso,
  acessoRemocao,
  agora,
  respeitarCondicao = true,
  retencaoMs = 0,
}: {
  acesso: AcessoS3;
  acessoRemocao?: AcessoS3;
  agora: () => Date;
  respeitarCondicao?: boolean;
  /** Prazo sintético de retenção de cada objeto. */
  retencaoMs?: number;
}) {
  if (!Number.isSafeInteger(retencaoMs) || retencaoMs < 0) throw new Error("Retenção inválida.");
  const protegidosAte = new Map<string, number>();
  const objetos = new Map<string, ArrayBuffer>();
  let falhaNaRemocao: "antes" | "depois" | undefined;

  async function atender(pedido: Request): Promise<Response> {
    const credencialDaOperacao = pedido.method === "DELETE" ? acessoRemocao : acesso;
    if (!credencialDaOperacao) return new Response(null, { status: 403 });
    const url = new URL(pedido.url);
    const parametros = url.searchParams;
    const nomes = [...parametros.keys()];
    if (new Set(nomes).size !== nomes.length) return new Response(null, { status: 403 });
    const assinatura = parametros.get("X-Amz-Signature") ?? "";
    const data = parametros.get("X-Amz-Date") ?? "";
    const expira = Number(parametros.get("X-Amz-Expires"));
    const credencial = parametros.get("X-Amz-Credential") ?? "";
    const partes = credencial.split("/");
    const assinados = parametros.get("X-Amz-SignedHeaders") ?? "";
    if (
      !/^[a-f0-9]{64}$/.test(assinatura) ||
      !/^\d{8}T\d{6}Z$/.test(data) ||
      !Number.isInteger(expira) ||
      expira < 1 ||
      expira > LIMITES_DE_ARQUIVOS.envioSegundos ||
      partes.length !== 5 ||
      partes[0] !== credencialDaOperacao.accessKeyId ||
      partes[1] !== data.slice(0, 8) ||
      !/^[a-z0-9-]{1,64}$/.test(partes[2] ?? "") ||
      parametros.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256" ||
      partes[3] !== "s3" ||
      partes[4] !== "aws4_request" ||
      (assinados !== "host" && assinados !== "content-length;host;if-none-match")
    ) {
      return new Response(null, { status: 403 });
    }
    const instante = Date.parse(
      `${data.slice(0, 4)}-${data.slice(4, 6)}-${data.slice(6, 8)}T${data.slice(9, 11)}:${data.slice(11, 13)}:${data.slice(13, 15)}Z`,
    );
    if (
      !Number.isFinite(instante) ||
      agora().getTime() < instante ||
      agora().getTime() >= instante + expira * 1000
    ) {
      return new Response(null, { status: 403 });
    }
    const cabecalhos = new Headers();
    for (const nome of assinados.split(";")) {
      if (nome === "host") continue;
      const valor = pedido.headers.get(nome);
      if (valor === null) return new Response(null, { status: 403 });
      cabecalhos.set(nome, valor);
    }
    parametros.delete("X-Amz-Signature");
    const assinador = new AwsV4Signer({
      url: url.toString(),
      method: pedido.method,
      headers: cabecalhos,
      ...credencialDaOperacao,
      service: "s3",
      region: partes[2] ?? "",
      datetime: data,
      signQuery: true,
      allHeaders: true,
    });
    const esperada = (await assinador.sign()).url.searchParams.get("X-Amz-Signature") ?? "";
    if (
      !/^[a-f0-9]{64}$/.test(esperada) ||
      !timingSafeEqual(Buffer.from(assinatura, "hex"), Buffer.from(esperada, "hex"))
    ) {
      return new Response(null, { status: 403 });
    }
    if (pedido.method === "PUT") {
      if (
        assinados !== "content-length;host;if-none-match" ||
        pedido.headers.get("if-none-match") !== "*"
      ) {
        return new Response(null, { status: 403 });
      }
      const tamanho = Number(pedido.headers.get("content-length"));
      if (
        !Number.isSafeInteger(tamanho) ||
        tamanho < 1 ||
        tamanho > LIMITES_DE_ARQUIVOS.arquivoBytes
      ) {
        return new Response(null, { status: 400 });
      }
      if (!pedido.body) return new Response(null, { status: 400 });
      const leitor = pedido.body.getReader();
      const pedacos: Uint8Array[] = [];
      let recebidos = 0;
      try {
        while (true) {
          const parte = await leitor.read();
          if (parte.done) break;
          recebidos += parte.value.byteLength;
          if (recebidos > tamanho) {
            await leitor.cancel();
            return new Response(null, { status: 400 });
          }
          pedacos.push(parte.value);
        }
      } finally {
        leitor.releaseLock();
      }
      if (recebidos !== tamanho) return new Response(null, { status: 400 });
      if (objetos.has(url.pathname) && agora().getTime() < (protegidosAte.get(url.pathname) ?? 0)) {
        return new Response(null, { status: 403 });
      }
      if (respeitarCondicao && objetos.has(url.pathname))
        return new Response(null, { status: 412 });
      const bytes = new Uint8Array(recebidos);
      let posicao = 0;
      for (const pedaco of pedacos) {
        bytes.set(pedaco, posicao);
        posicao += pedaco.byteLength;
      }
      objetos.set(url.pathname, bytes.buffer);
      protegidosAte.set(url.pathname, agora().getTime() + retencaoMs);
      return new Response(null, { status: 200 });
    }
    if (pedido.method === "DELETE") {
      if (assinados !== "host") return new Response(null, { status: 403 });
      if (agora().getTime() < (protegidosAte.get(url.pathname) ?? 0)) {
        return new Response(null, { status: 403 });
      }
      const falha = falhaNaRemocao;
      falhaNaRemocao = undefined;
      if (falha === "antes") return new Response(null, { status: 503 });
      objetos.delete(url.pathname);
      protegidosAte.delete(url.pathname);
      return new Response(null, { status: falha === "depois" ? 503 : 204 });
    }
    if (pedido.method === "GET") {
      const bytes = objetos.get(url.pathname);
      if (!bytes) return new Response(null, { status: 404 });
      const tipo = parametros.get("response-content-type") ?? "application/octet-stream";
      const disposicao = parametros.get("response-content-disposition") ?? "attachment";
      return new Response(bytes.slice(0), {
        headers: {
          "content-type": tipo,
          "content-disposition": disposicao,
          "x-content-type-options": "nosniff",
        },
      });
    }
    return new Response(null, { status: 403 });
  }
  return {
    atender,
    falharProximaRemocao(etapa: "antes" | "depois") {
      falhaNaRemocao = etapa;
    },
  };
}
