/** O que a fila faz: depois de uma mudança, e na hora de um aviso. Sempre relendo o estado. */
import type { Id } from "@app/base/identificadores";
import { type Contexto, type Trabalho, travarContadorDeMudancas } from "@app/servidor/modulo";
import { sql } from "kysely";
import { atrasado, devidoEm, podeTocar } from "../dominio.ts";
import { OLHAR_ADIANTE, OLHAR_AGORA, varrerCompromissos } from "./compromissos.ts";
import { avisosDoTitular, escolhasDoTitular, preferenciaDe } from "./leitura.ts";
import { acordarEm, type Meios } from "./meios.ts";
import { reconciliar } from "./reconciliar.ts";
import { tabelas } from "./tabelas.ts";

async function tocar(contexto: Contexto, meios: Meios, id: Id) {
  const [antes] = await avisosDoTitular(contexto, { id });
  if (!antes) return;
  // O agendamento não prova nada: o item, a escolha, a preferência e o fuso são lidos agora.
  const marcados = await reconciliar(contexto, meios, antes.tipo, antes.item, "trabalho");
  const [aviso] = await avisosDoTitular(contexto, { id });
  if (!aviso || aviso.cancelado || aviso.tocadoEm) return;
  if (!podeTocar(aviso, contexto.agora)) {
    // Acordou cedo (o horário mudou): volta na hora certa, se o plano já não marcou.
    if (!marcados.has(id)) await acordarEm(contexto, meios, id, devidoEm(aviso));
    return;
  }
  const porEmail =
    aviso.tipo === "contaapagar" && (await preferenciaDe(contexto, aviso.tipo)).emailLigado;
  if (aviso.tipo === meios.compromissos?.tipo && atrasado(aviso, contexto.agora)) {
    meios.registrar?.({ evento: "avisos_de_compromisso", atrasados: 1 });
  }
  await tabelas(contexto)
    .updateTable("notices")
    .set({
      rang_at: contexto.agora,
      email_pending: sql<boolean>`CASE WHEN email_requested THEN email_pending ELSE ${porEmail} END`,
      email_requested: sql<boolean>`email_requested OR ${porEmail}`,
      version: sql<number>`version + 1`,
      changed_at: contexto.agora,
      changed_channel: "trabalho",
    })
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .execute();
}

export function trabalho(meios: Meios): Trabalho {
  return {
    async gravar(contexto, { tipo, id }) {
      // Duas entregas do mesmo item não se atravessam, nem com um comando da pessoa.
      await travarContadorDeMudancas(contexto);
      if (tipo === "aviso") return tocar(contexto, meios, id);
      const mudouAgenda =
        tipo === OLHAR_AGORA ||
        tipo === OLHAR_ADIANTE ||
        meios.compromissos?.acompanha.includes(tipo);
      if (mudouAgenda) {
        await varrerCompromissos(contexto, meios, "trabalho");
        return;
      }
      if (tipo === "conta" || tipo === "modulo") {
        // Troca de fuso, ou área desativada e reativada: só o que ainda não tocou muda.
        const pendentes = await avisosDoTitular(contexto, { pendentes: true });
        const itens = new Map(pendentes.map((aviso) => [aviso.item, aviso.tipo]));
        for (const escolha of await escolhasDoTitular(contexto)) {
          if (escolha.antecedencia) itens.set(escolha.item, escolha.tipo);
        }
        for (const fonte of meios.fontes.values()) {
          for (const item of (await fonte.itensComAviso?.(contexto)) ?? []) {
            itens.set(item, fonte.tipo);
          }
        }
        for (const [item, deQue] of itens) {
          // O compromisso é um instante marcado: trocar o fuso não o move.
          if (deQue === meios.compromissos?.tipo) continue;
          await reconciliar(contexto, meios, deQue, item, "trabalho");
        }
        // Agenda desativada ou reativada: os compromissos são olhados de novo.
        if (tipo === "modulo") await varrerCompromissos(contexto, meios, "trabalho");
        return;
      }
      await reconciliar(contexto, meios, tipo, id, "trabalho");
    },
  };
}
