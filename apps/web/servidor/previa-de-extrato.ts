/** A leitura é limitada antes da transação; nada do arquivo vai para URL ou diagnóstico. */
import { identificador } from "@app/base/identificadores";
import { mapaDoExtrato } from "@app/financas/contrato";
import { lerExtratoCsv, lerExtratoOfx, MoedaDoOfxInvalida } from "@app/financas/dominio";
import { conferirLinhasDoExtrato } from "@app/financas/servidor";
import { contaComAceite, type FontesDaApi, Recusa, recusarPorVersao } from "@app/servidor/api";
import { z } from "zod";
import { responder } from "./entrada.ts";
import { VERSOES_MINIMAS } from "./montagem.ts";

const arquivoMaximo = 2_000_000;
const corpoMaximo = Math.ceil(arquivoMaximo / 3) * 4 + 16_384;
const entrada = z
  .strictObject({
    account_id: z.uuid(),
    content: z.string().max(Math.ceil(arquivoMaximo / 3) * 4),
    format: z.enum(["csv", "ofx"]).optional(),
    mapping: mapaDoExtrato.optional(),
  })
  .refine((dados) => dados.format === "ofx" || dados.mapping !== undefined);

async function lerPedido(pedido: Request) {
  if (!/^application\/json\b/i.test(pedido.headers.get("content-type") ?? ""))
    throw new Recusa("invalido");
  const partes: Uint8Array[] = [];
  let tamanho = 0;
  for await (const parte of pedido.body ?? []) {
    tamanho += parte.byteLength;
    if (tamanho > corpoMaximo) throw new Recusa("invalido");
    partes.push(parte);
  }
  try {
    const dados = entrada.parse(JSON.parse(Buffer.concat(partes).toString("utf8")));
    if (dados.content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(dados.content))
      throw new Error("Formato.");
    const bytes = Buffer.from(dados.content, "base64");
    if (bytes.byteLength > arquivoMaximo || bytes.toString("base64") !== dados.content)
      throw new Error("Tamanho.");
    const conta = identificador(dados.account_id);
    if (dados.format === "ofx") return { conta, lido: lerExtratoOfx(bytes) };
    const { separador, ...mapa } = mapaDoExtrato.parse(dados.mapping);
    return {
      conta,
      lido: lerExtratoCsv(bytes, {
        ...mapa,
        ...(separador === undefined ? {} : { separador }),
      }),
    };
  } catch (erro) {
    if (erro instanceof MoedaDoOfxInvalida) throw erro;
    throw new Recusa("invalido", "Confira o formato e o tamanho do extrato.");
  }
}

export function criarRotaDaPreviaDeExtrato(fontes: FontesDaApi) {
  return async (pedido: Request): Promise<Response> => {
    const antiga = recusarPorVersao(pedido, VERSOES_MINIMAS);
    if (antiga) return antiga;
    try {
      const sessao = await fontes.sessoes.sessaoDe(pedido, fontes.relogio.agora());
      if (!sessao) throw new Recusa("sem_sessao");
      if (!sessao.doAplicativo) throw new Recusa("nao_encontrado");
      if (sessao.canal === "web" && pedido.headers.get("origin") !== fontes.origem)
        throw new Recusa("sem_permissao");
      if (pedido.headers.has("cookie") && pedido.headers.get("x-app-account") !== sessao.titular)
        throw new Recusa("sem_sessao");
      if (sessao.capacidades !== "todas" && !sessao.capacidades.has("financas.ler"))
        throw new Recusa("sem_permissao");
      const modulo = fontes.modulos.find((item) => item.id === "financas");
      if (!modulo || modulo.liberado?.(sessao.titular) === false)
        throw new Recusa("nao_encontrado");
      // O aceite dos textos vem antes de o arquivo ser lido: quem não aceitou não tem o que
      // mandar conferir (ADR 0026).
      await fontes.banco.lerComoPessoa(sessao.titular, (banco) =>
        contaComAceite(fontes, banco, sessao.titular),
      );
      const dados = await lerPedido(pedido);
      const resultado = await fontes.banco.lerComoPessoa(sessao.titular, async (banco) => {
        const conta = await contaComAceite(fontes, banco, sessao.titular);
        await fontes.interruptores?.exigirModulo(modulo, conta.fuso);
        return conferirLinhasDoExtrato(
          {
            banco,
            titular: sessao.titular,
            fuso: conta.fuso,
            cadastro: conta.cadastro,
            agora: fontes.relogio.agora(),
            temCapacidade: (capacidade) =>
              sessao.capacidades === "todas" || sessao.capacidades.has(capacidade),
          },
          dados.conta,
          dados.lido.linhas,
          "instituicao" in dados.lido
            ? {
                instituicao: dados.lido.instituicao,
                agencia: dados.lido.agencia,
                conta: dados.lido.conta,
              }
            : undefined,
        );
      });
      if (!resultado) throw new Recusa("nao_encontrado");
      return responder(200, {
        data: {
          ...resultado,
          codificacao: dados.lido.codificacao,
          separador: "separador" in dados.lido ? dados.lido.separador : null,
        },
      });
    } catch (erro) {
      if (erro instanceof MoedaDoOfxInvalida)
        return responder(400, {
          error: {
            code: "moeda_ofx_invalida",
            message: "O extrato precisa estar em real brasileiro (BRL).",
          },
        });
      const recusa = erro instanceof Recusa ? erro : new Recusa("indisponivel");
      return responder(recusa.status, { error: { code: recusa.codigo, message: recusa.message } });
    }
  };
}
