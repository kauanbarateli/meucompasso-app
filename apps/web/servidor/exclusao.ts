import type { Id } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import type { EnviarEmail } from "@app/conectores/email";
import { contaComAceite, Recusa } from "@app/servidor/api";
import { type Banco, desistirDaExclusao } from "@app/servidor/banco";
import { modeloDeEmail } from "@app/servidor/email";
import { type Identidade, lerComSessao } from "@app/servidor/identidade";
import { sql } from "kysely";
import { lerCorpo, temCorpoJson } from "./corpo-json.ts";

import { dataPorExtenso } from "./data-por-extenso.ts";
import { limitarSenha } from "./limite-de-senha.ts";

/**
 * Cópia atrasada pausa a escrita, e não o pedido de quem quer sair (OP-11). O pedido grava na
 * linha da conta: toma a trava forte na abertura, ou dois pedidos juntos se esperariam.
 */
const PEDIDO = { exclusaoDaConta: true, escreveNaConta: true } as const;

export function criarApiDaExclusao(fontes: {
  banco: Banco;
  identidade: Pick<Identidade, "sessaoDe" | "provarSenha" | "provarSessao">;
  relogio: Relogio;
  origem: string;
  /** Sem registro de exclusões configurado, o pedido é recusado: o caminho é o contato. */
  exclusaoDisponivel: boolean;
  /** A conta e os textos em vigor: pedir a exclusão fica preso ao aceite, desistir não. */
  aceite: Parameters<typeof contaComAceite>[0];
  enviarEmail?: EnviarEmail;
}) {
  const responder = (status: number, corpo: object) =>
    Response.json(corpo, { status, headers: { "cache-control": "no-store" } });
  return async (pedido: Request) => {
    try {
      if (pedido.headers.get("origin") !== fontes.origem) throw new Recusa("sem_permissao");
      const agora = fontes.relogio.agora();
      const sessaoInicial = await fontes.identidade.sessaoDe(pedido, agora, { renovar: false });
      if (
        sessaoInicial?.canal !== "web" ||
        !sessaoInicial.doAplicativo ||
        pedido.headers.get("x-app-account") !== sessaoInicial.titular
      )
        throw new Recusa("sem_sessao");
      const titular: Id = sessaoInicial.titular;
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
      if (pedido.method !== "POST") throw new Recusa("invalido");
      // Antes do corpo: com texto por aceitar, o pedido nem é lido (ADR 0026).
      await fontes.banco.comoPessoa(
        titular,
        (banco) => contaComAceite(fontes.aceite, banco, titular),
        { exclusaoDaConta: true },
      );
      if (!temCorpoJson(pedido)) throw new Recusa("invalido");
      if (!fontes.exclusaoDisponivel)
        return responder(409, {
          error: {
            code: "exclusao_indisponivel",
            message: "A exclusão pela tela não está disponível. Peça pelo contato.",
          },
        });
      const lido = await lerComSessao(
        sessaoInicial,
        fontes.relogio,
        () => lerCorpo(pedido),
        (momento) => fontes.identidade.sessaoDe(pedido, momento, { renovar: false }),
        agora,
      );
      const sessao = lido.sessao;
      if (sessao.canal !== "web" || !sessao.doAplicativo) throw new Recusa("sem_sessao");
      const corpo = lido.corpo;
      const senha = corpo && typeof corpo === "object" && "senha" in corpo ? corpo.senha : null;
      if (typeof senha !== "string" || !senha || senha.length > 1024) throw new Recusa("invalido");
      if (!sessao.idDaSessao) throw new Recusa("sem_sessao");
      const reserva = await limitarSenha(fontes.banco.conexoes, null, {
        credencial: sessao.idDaSessao,
      });
      if (reserva.situacao !== "permitido")
        return responder(429, {
          error: { code: "limite", message: "Muitas tentativas. Aguarde e tente novamente." },
        });
      const prova = await fontes.identidade.provarSenha(pedido, titular, senha);
      await reserva.concluir(Boolean(prova));
      if (!prova)
        return responder(403, { error: { code: "senha_incorreta", message: "Senha incorreta." } });
      const { vence, fuso } = await fontes.banco.comoPessoa(
        titular,
        async (banco) => {
          const solicitado = fontes.relogio.agora();
          const { rows } = await sql<{ prazo: Date | null; fuso: string }>`
          SELECT pedir_exclusao_atual(${prova.derivado}, ${prova.sessao}::uuid,
              ${solicitado}::timestamptz) AS prazo,
            (SELECT timezone FROM accounts WHERE owner_id = ${titular}) AS fuso
        `.execute(banco);
          const prazo = rows[0]?.prazo;
          if (!prazo) throw new Recusa("sem_sessao");
          return { vence: prazo.toISOString(), fuso: rows[0]?.fuso ?? "Etc/UTC" };
        },
        PEDIDO,
      );
      // O pedido já está feito: o correio que falhar não o desfaz.
      try {
        const prazo = dataPorExtenso(new Date(vence), fuso);
        await fontes.enviarEmail?.({
          tipo: "exclusao",
          para: prova.email,
          conta: titular,
          link: `${fontes.origem}/conta-suspensa`,
          prazo,
          ...modeloDeEmail("exclusao", { prazo }),
        });
      } catch {}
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
