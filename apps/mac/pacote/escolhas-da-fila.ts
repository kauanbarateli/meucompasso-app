/**
 * O que a fila do Mac tem à espera da pessoa: campos em conflito e texto de tarefa excluída em
 * outro lugar. Só lê a visão do motor; quem decide é a escolha dela.
 */
import { ehDeCaptura } from "@app/captura/local";
import type { ConflitoNaFila, RascunhoNaFila } from "@app/cliente/envio";
import { catalogoLocalDeHabitos } from "@app/habitos/local";
import { ehDeNota } from "@app/notas/local";
import type { OutroLado, Visao } from "@app/sync/motor";
import {
  type AcaoDaTarefa,
  SITUACOES,
  type Situacao,
  transicaoDaTarefa,
} from "@app/tarefas/dominio";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";

export interface ConflitoParaResolver extends ConflitoNaFila {
  /** O outro lado como o cartão o mostra, e que a escolha devolve ao motor. */
  visto: OutroLado | null;
  /** Numa captura, o texto que o serviço tem: a escolha volta direto a ele. */
  captura?: { version: number; text: string };
}

const PARADAS = new Set(["conflito", "corrigir", "atencao", "conferir", "defeito"]);

export function escolhasDaFila(visao: Visao): {
  conflitos: ConflitoParaResolver[];
  rascunhos: RascunhoNaFila[];
} {
  // Capturas e notas têm os seus cartões: o texto delas não é tarefa, nem se refaz pelo motor. Marca
  // de hábito não é conflito a escolher: a tela Hábitos diz o que parou e deixa descartar.
  const deTarefas = visao.pendencias.filter(
    ({ command }) =>
      Object.hasOwn(catalogoLocalDeTarefas, command) &&
      !ehDeCaptura(command) &&
      !ehDeNota(command) &&
      !Object.hasOwn(catalogoLocalDeHabitos, command),
  );
  const porRegistro = Map.groupBy(deTarefas, ({ entityId }) => entityId);
  const conflitos: ConflitoParaResolver[] = [];
  const rascunhos: RascunhoNaFila[] = [];
  for (const [id, pendencias] of porRegistro) {
    const guardadas = pendencias.filter(({ estado }) => estado === "rascunho");
    if (guardadas.length) {
      rascunhos.push({
        id,
        escrito: Object.fromEntries(
          guardadas.flatMap(({ changes }) =>
            Object.entries(changes).map(([campo, { next }]) => [campo, next]),
          ),
        ),
        momento: guardadas
          .map(({ criadaEm }) => criadaEm)
          .sort()
          .at(-1) as string,
      });
    }
    // Só a primeira parada se resolve; o que vem depois vai junto com ela.
    const primeira = pendencias.find(({ estado }) => PARADAS.has(estado));
    if (!primeira) continue;
    if (
      (primeira.command === "excluirTarefa" &&
        (primeira.estado === "conflito" || primeira.estado === "conferir")) ||
      (primeira.estado === "corrigir" && primeira.command !== "criarTarefa")
    ) {
      const titulo = primeira.atual?.fields.title;
      conflitos.push({
        id,
        titulo: typeof titulo === "string" ? titulo : "Tarefa",
        operacao: primeira.operationId,
        visto: primeira.atual,
        campos: [],
        acaoDaFila:
          primeira.command === "excluirTarefa" && primeira.estado !== "corrigir"
            ? "exclusao"
            : "recusa",
        ...(primeira.recibo?.message && { aviso: primeira.recibo.message }),
      });
      continue;
    }
    if (primeira.estado !== "conflito" || !primeira.recibo) continue;
    const minhas = pendencias.filter(
      ({ estado }) => estado !== "rascunho" && estado !== "recebido",
    );
    const campos = primeira.recibo.conflicts.flatMap(({ field, current }) => {
      // O que vale para "neste Mac" é a última vontade, mesmo escrita depois do conflito.
      const ultima = minhas.findLast(({ changes }) => Object.hasOwn(changes, field));
      const meu = ultima?.changes[field]?.next;
      if (!ultima || meu === undefined) return [];
      const outro = primeira.atual?.fields[field] ?? current ?? null;
      const acoes: Record<string, AcaoDaTarefa> = {
        iniciarTarefa: "iniciar",
        pausarTarefa: "pausar",
        cancelarTarefa: "cancelar",
        concluirTarefa: "concluir",
        reabrirTarefa: "reabrir",
      };
      const acao = acoes[ultima.command];
      const situacao = primeira.atual?.fields.status;
      const impossivel =
        field === "status" &&
        acao &&
        typeof situacao === "string" &&
        (SITUACOES as readonly string[]).includes(situacao) &&
        transicaoDaTarefa(situacao as Situacao, acao) !== meu;
      return [
        {
          campo: field,
          ...(impossivel ? { meuIndisponivel: true } : {}),
          meu,
          meuMomento: ultima.criadaEm,
          outro,
          outroMomento: primeira.recibo?.last_change?.at ?? null,
        },
      ];
    });
    if (!campos.length) continue;
    // Dia e hora formam uma única escolha, mesmo se só um deles veio no recibo.
    const conflitoDePrazo = campos.find(({ campo }) => campo === "due_on" || campo === "due_time");
    if (conflitoDePrazo) {
      const visivel = visao.registros.find(
        (registro) => registro.type === "tarefa" && registro.entity_id === id,
      )?.fields;
      for (const campo of ["due_on", "due_time"]) {
        if (campos.some((item) => item.campo === campo)) continue;
        const escrita = minhas.findLast(({ changes }) => Object.hasOwn(changes, campo));
        const mudanca = escrita?.changes[campo];
        const anterior = minhas.findLast(
          ({ camposVistos }) => camposVistos && Object.hasOwn(camposVistos, campo),
        );
        const guardado = anterior?.camposVistos;
        const meu = mudanca
          ? mudanca.next
          : guardado && Object.hasOwn(guardado, campo)
            ? (guardado[campo] ?? null)
            : (visivel?.[campo] ?? null);
        campos.push({
          campo,
          meu,
          meuMomento: escrita?.criadaEm ?? conflitoDePrazo.meuMomento,
          outro: primeira.atual?.fields[campo] ?? null,
          outroMomento: conflitoDePrazo.outroMomento,
        });
      }
      const dia = campos.find((item) => item.campo === "due_on");
      const hora = campos.find((item) => item.campo === "due_time");
      if (dia && hora) {
        if (dia.meu === null) hora.meu = null;
        if (dia.outro === null) hora.outro = null;
      }
    }
    const titulo =
      visao.registros.find((registro) => registro.type === "tarefa" && registro.entity_id === id)
        ?.fields.title ?? primeira.atual?.fields.title;
    conflitos.push({
      id,
      titulo: typeof titulo === "string" ? titulo : "Tarefa sem título",
      operacao: primeira.operationId,
      visto: primeira.atual,
      campos,
    });
  }
  return { conflitos, rascunhos };
}
