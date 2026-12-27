import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import { Recusa } from "@app/servidor/api";
import { type Banco, desistirDaExclusao } from "@app/servidor/banco";
import type { Identidade } from "@app/servidor/identidade";
import { sql } from "kysely";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";

const ESPERA_MS = 7 * 24 * 60 * 60 * 1000;

export function criarApiDaExclusao(fontes: {
  banco: Banco;
  identidade: Pick<Identidade, "sessaoDe" | "provarSenha" | "provarSessao">;
  relogio: Relogio;
  origem: string;
}) {
  const responder = (status: number, corpo: object) =>
    Response.json(corpo, { status, headers: { "cache-control": "no-store" } });
  return async (pedido: Request) => {
    try {
      if (pedido.headers.get("origin") !== fontes.origem) throw new Recusa("sem_permissao");
      const agora = fontes.relogio.agora();
      const sessao = await fontes.identidade.sessaoDe(pedido, agora, { renovar: false });
      if (
        sessao?.canal !== "web" ||
        !sessao.doAplicativo ||
        pedido.headers.get("x-app-account") !== sessao.titular
      )
        throw new Recusa("sem_sessao");
      const titular: Id = sessao.titular;
      if (pedido.method === "DELETE") {
        const provaDaSessao = await fontes.identidade.provarSessao(pedido, titular);
        if (!provaDaSessao) throw new Recusa("sem_sessao");
        const desistiu = await desistirDaExclusao(fontes.banco, titular, provaDaSessao, agora);
        if (!desistiu)
          return responder(409, {
            error: { code: "prazo_encerrado", message: "Não é possível desistir deste pedido." },
          });
        return responder(200, { data: { ok: true } });
      }
      if (pedido.method !== "POST" || !temCorpoJson(pedido)) throw new Recusa("invalido");
      const corpo = await lerCorpo(pedido);
      const senha = corpo && typeof corpo === "object" && "senha" in corpo ? corpo.senha : null;
      if (typeof senha !== "string" || !senha || senha.length > 1024) throw new Recusa("invalido");
      const prova = await fontes.identidade.provarSenha(pedido, titular, senha);
      if (!prova)
        return responder(403, { error: { code: "senha_incorreta", message: "Senha incorreta." } });
      const vence = await fontes.banco.comoPessoa(titular, async (banco) => {
        const solicitado = fontes.relogio.agora();
        const prazo = new Date(Date.parse(solicitado) + ESPERA_MS).toISOString();
        const { rows } = await sql<{
          confirmada: boolean;
        }>`SELECT confirmar_credencial_atual(${prova.derivado}, ${prova.sessao}::uuid, ${solicitado}::timestamptz) AS confirmada`.execute(
          banco,
        );
        if (!rows[0]?.confirmada) throw new Recusa("sem_sessao");
        const atualizada =
          await sql`UPDATE accounts SET deletion_requested_at = ${solicitado}, deletion_due_at = ${prazo}
          WHERE owner_id = ${titular} AND deletion_requested_at IS NULL`.execute(banco);
        if (atualizada.numAffectedRows !== 1n) throw new Recusa("sem_sessao");
        return prazo;
      });
      return responder(200, { data: { expires_at: vence } });
    } catch (erro) {
      if (erro instanceof Recusa)
        return responder(erro.status, { error: { code: erro.codigo, message: erro.message } });
      return responder(503, {
        error: { code: "indisponivel", message: "Não foi possível concluir. Tente novamente." },
      });
    }
  };
}
