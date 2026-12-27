/** Chave de rascunho: só a sessão web da própria tela recebe a chave da sua conta. */
import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { contaComAceite, type FontesDaApi, Recusa } from "./api.ts";
import { temCookieDeSessao } from "./identidade.ts";
import type { Diagnostico } from "./lib/diagnostico.ts";
import { codigoPorVersao } from "./lib/versao.ts";

export function criarApiDeRascunhos(fontes: FontesDaApi) {
  return {
    async tratar(pedido: Request): Promise<Response> {
      const inicio = performance.now();
      const diagnostico: Diagnostico = {
        evento: "consulta",
        nome: "chaveDeRascunho",
        canal: null,
        codigo: "ok",
        duracao_ms: 0,
        request_id: fontes.ids.novo(),
      };
      let status = 200;
      let corpo: object;
      try {
        const antigo = fontes.versoesMinimas && codigoPorVersao(pedido, fontes.versoesMinimas);
        if (antigo) throw new Recusa(antigo);
        if (pedido.method !== "POST" || new URL(pedido.url).pathname !== "/api/v1/rascunhos/chave")
          throw new Recusa("nao_encontrado");
        if (!temCookieDeSessao(pedido.headers.get("cookie"))) throw new Recusa("sem_sessao");
        if (pedido.headers.has("authorization")) throw new Recusa("sem_permissao");
        const sessao = await fontes.sessoes.sessaoDe(pedido, fontes.relogio.agora());
        if (!sessao) throw new Recusa("sem_sessao");
        diagnostico.canal = sessao.canal;
        if (sessao.canal !== "web" || !sessao.doAplicativo) throw new Recusa("sem_permissao");
        const conta = pedido.headers.get("x-app-account");
        if (!conta) throw new Recusa("invalido");
        if (conta !== sessao.titular) throw new Recusa("sem_sessao");
        if (pedido.headers.get("origin") !== fontes.origem) throw new Recusa("sem_permissao");
        const chave = await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
          await contaComAceite(fontes, banco, sessao.titular);
          await sql`INSERT INTO draft_keys (owner_id, key_bytes)
            VALUES (${sessao.titular}, ${randomBytes(32)}) ON CONFLICT (owner_id) DO NOTHING`.execute(
            banco,
          );
          const resultado = await sql<{ key_bytes: Buffer }>`SELECT key_bytes FROM draft_keys
            WHERE owner_id = ${sessao.titular}`.execute(banco);
          const encontrada = resultado.rows[0]?.key_bytes;
          if (encontrada?.length !== 32) throw new Recusa("indisponivel");
          return encontrada.toString("base64");
        });
        corpo = { data: { chave } };
      } catch (erro) {
        const recusa = erro instanceof Recusa ? erro : new Recusa("indisponivel");
        status = recusa.status;
        diagnostico.codigo = recusa.codigo;
        corpo = { error: { code: recusa.codigo, message: recusa.message } };
      }
      diagnostico.contagem = status === 200 ? 1 : 0;
      diagnostico.duracao_ms = Math.max(0, Math.round(performance.now() - inicio));
      fontes.registrar(diagnostico);
      return Response.json(corpo, { status, headers: { "cache-control": "no-store" } });
    },
  };
}
