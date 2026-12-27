/**
 * O que a fila do Mac tem à espera da pessoa: campos em conflito e texto de tarefa excluída em
 * outro lugar. Só lê a visão do motor; quem decide é a escolha dela.
 */

import { catalogoLocalDaAgenda } from "@app/agenda/local";
import { ehDeCaptura } from "@app/captura/local";
import type { CampoEmConflito, ConflitoNaFila, RascunhoNaFila } from "@app/cliente/envio";
import { catalogoLocalDeHabitos } from "@app/habitos/local";
import { ehDeNota } from "@app/notas/local";
import { catalogoLocalDeProjetos } from "@app/projetos/local";
import { deCopiaRefeita, type OutroLado, type Visao } from "@app/sync/motor";
import { movimentoDaTarefa } from "@app/tarefas/contrato";
import {
  type AcaoDaTarefa,
  colunaDoQuadro,
  SITUACOES,
  type Situacao,
  situacaoDoMovimento,
  transicaoDaTarefa,
} from "@app/tarefas/dominio";
import { catalogoLocalDeTarefas } from "@app/tarefas/local";

export interface ConflitoParaResolver extends ConflitoNaFila {
  /** O outro lado como o cartão o mostra, e que a escolha devolve ao motor. */
  visto: OutroLado | null;
  /** Numa captura, o texto que o serviço tem: a escolha volta direto a ele. */
  captura?: { version: number; text: string };
  exclusaoOperacao?: string;
  /** O tipo do registro na fila; sem ele, é tarefa. */
  tipo?: string;
}

const PARADAS = new Set(["conflito", "corrigir", "atencao", "conferir", "defeito"]);

/** A única ação do cartão é descartar; uma orientação de reenvio seria enganosa. */
function avisoSemReenvio(mensagem: string | null): string | undefined {
  const aviso = mensagem
    ?.replace(/\s+e\s+tente de novo[.!?]?/gi, ".")
    .replace(/(?:^|(?<=[.!?])\s+)tente de novo[.!?]?/gi, "")
    .trim();
  return aviso || undefined;
}

export function escolhasDaFila(visao: Visao): {
  conflitos: ConflitoParaResolver[];
  rascunhos: RascunhoNaFila[];
} {
  // Capturas e notas têm os seus cartões: o texto delas não é tarefa, nem se refaz pelo motor. Marca
  // de hábito e mudança da Agenda não são conflito a escolher: a tela de cada uma diz o que parou e
  // deixa descartar.
  const deTarefas = visao.pendencias.filter(
    ({ command }) =>
      Object.hasOwn(catalogoLocalDeTarefas, command) &&
      !ehDeCaptura(command) &&
      !ehDeNota(command) &&
      !Object.hasOwn(catalogoLocalDeHabitos, command) &&
      !Object.hasOwn(catalogoLocalDaAgenda, command),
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
    const depoisDaParada = pendencias.slice(pendencias.indexOf(primeira));
    const exclusao = depoisDaParada.find(
      (pendencia) =>
        pendencia.command === "excluirTarefa" &&
        pendencia.estado !== "recebido" &&
        pendencia.estado !== "rascunho",
    );
    if (exclusao && PARADAS.has(primeira.estado)) {
      const outro = primeira.atual?.fields;
      const campos = ["title", "description", "due_on", "due_time", "status"].flatMap((campo) => {
        const valor = outro?.[campo];
        if (valor === undefined) return [];
        const original = depoisDaParada.find(({ changes }) => changes[campo]?.seen !== undefined)
          ?.changes[campo]?.seen;
        return [
          {
            campo,
            meu: original ?? null,
            outro: valor,
            meuMomento: primeira.criadaEm,
            outroMomento: primeira.recibo?.last_change?.at ?? null,
          },
        ];
      });
      const titulo =
        outro?.title ??
        depoisDaParada.findLast(({ changes }) => typeof changes.title?.next === "string")?.changes
          .title?.next;
      conflitos.push({
        id,
        titulo: typeof titulo === "string" ? titulo : "Tarefa",
        operacao: primeira.operationId,
        exclusaoOperacao: exclusao.operationId,
        visto: primeira.atual,
        campos,
        acaoDaFila: "exclusao",
      });
      continue;
    }
    if (primeira.estado === "corrigir" && primeira.recibo && primeira.command !== "criarTarefa") {
      const titulo = primeira.atual?.fields.title;
      const aviso = avisoSemReenvio(primeira.recibo.message);
      conflitos.push({
        id,
        titulo: typeof titulo === "string" ? titulo : "Tarefa",
        operacao: primeira.operationId,
        visto: primeira.atual,
        campos: [],
        acaoDaFila: "recusa",
        ...(aviso && { aviso }),
      });
      continue;
    }
    if (primeira.estado !== "conflito" || !primeira.recibo) continue;
    const minhas = pendencias.filter(
      ({ estado }) => estado !== "rascunho" && estado !== "recebido",
    );
    const divergencias = [...primeira.recibo.conflicts];
    const outroLado = primeira.atual?.fields;
    if (outroLado) {
      for (const pendencia of minhas) {
        for (const field of Object.keys(pendencia.changes)) {
          if (divergencias.some((item) => item.field === field) || !Object.hasOwn(outroLado, field))
            continue;
          const indice = minhas.findIndex(({ changes }) => Object.hasOwn(changes, field));
          const primeiraMudanca = minhas[indice]?.changes[field];
          if (primeiraMudanca?.seen === undefined) continue;
          // Uma ação anterior do próprio Mac pode ter alterado o campo indiretamente.
          const anterior = minhas
            .slice(0, indice)
            .find(({ camposVistos }) => camposVistos && Object.hasOwn(camposVistos, field));
          const visto = anterior?.camposVistos?.[field] ?? primeiraMudanca.seen;
          const atual = outroLado[field];
          if (atual === undefined) continue;
          const movimentoAnterior =
            field === "status"
              ? minhas.slice(0, indice).flatMap((item) => {
                  if (item.command !== "moverTarefa") return [];
                  const lido = movimentoDaTarefa.safeParse({
                    board_move: item.changes.board_move?.next,
                  });
                  return lido.success &&
                    lido.data.board_move.source_column !== lido.data.board_move.column
                    ? [lido.data.board_move]
                    : [];
                })[0]
              : undefined;
          const alterado =
            movimentoAnterior &&
            typeof atual === "string" &&
            (SITUACOES as readonly string[]).includes(atual)
              ? colunaDoQuadro(atual as Situacao) !== movimentoAnterior.source_column
              : JSON.stringify(visto) !== JSON.stringify(atual);
          if (alterado) divergencias.push({ field, current: atual });
        }
      }
    }
    const campos: CampoEmConflito[] = divergencias.flatMap(({ field, current }) => {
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
    // Quando há mudança real de coluna e ação de situação, a escolha cobre as duas.
    const mover = minhas.findLast(({ command, changes }) => {
      if (command !== "moverTarefa") return false;
      const lido = movimentoDaTarefa.safeParse({ board_move: changes.board_move?.next });
      return lido.success && lido.data.board_move.source_column !== lido.data.board_move.column;
    });
    const ultimaSituacao = minhas.findLast(({ changes }) => changes.status?.next !== undefined);
    const movimentoSituacao = Boolean(
      mover &&
        ultimaSituacao &&
        campos.some(({ campo }) => campo === "status" || campo === "board_move"),
    );
    if (movimentoSituacao && mover && ultimaSituacao) {
      const movimento = minhas.findLast(({ command }) => command === "moverTarefa") ?? mover;
      const proximo = movimento.changes.board_move?.next;
      const status = ultimaSituacao.changes.status?.next;
      const atual = primeira.atual?.fields.status;
      if (proximo !== undefined && status !== undefined && atual !== undefined) {
        if (!campos.some(({ campo }) => campo === "board_move"))
          campos.push({
            campo: "board_move",
            meu: proximo,
            outro: null,
            meuMomento: movimento.criadaEm,
            outroMomento: primeira.recibo?.last_change?.at ?? null,
          });
        if (!campos.some(({ campo }) => campo === "status"))
          campos.push({
            campo: "status",
            meu: status,
            outro: atual,
            meuMomento: ultimaSituacao.criadaEm,
            outroMomento: primeira.recibo?.last_change?.at ?? null,
          });
        const item = campos.find(({ campo }) => campo === "status");
        let simulada =
          typeof atual === "string" && (SITUACOES as readonly string[]).includes(atual)
            ? (atual as Situacao)
            : null;
        let valida = simulada !== null;
        for (const pendencia of minhas) {
          if (!simulada || !valida) break;
          if (pendencia.command === "moverTarefa") {
            const lido = movimentoDaTarefa.safeParse({
              board_move: pendencia.changes.board_move?.next,
            });
            if (!lido.success) {
              valida = false;
              break;
            }
            if (lido.data.board_move.source_column !== lido.data.board_move.column) {
              simulada = situacaoDoMovimento(simulada, lido.data.board_move.column);
              if (!simulada) valida = false;
            }
          }
          const proxima = pendencia.changes.status?.next;
          if (proxima !== undefined && simulada) {
            const acoes: Record<string, AcaoDaTarefa> = {
              iniciarTarefa: "iniciar",
              pausarTarefa: "pausar",
              cancelarTarefa: "cancelar",
              concluirTarefa: "concluir",
              reabrirTarefa: "reabrir",
            };
            const acao = acoes[pendencia.command];
            if (!acao || (simulada !== proxima && transicaoDaTarefa(simulada, acao) !== proxima))
              valida = false;
            else simulada = proxima as Situacao;
          }
        }
        if (item) {
          if (valida && simulada) {
            const nomes: Record<Situacao, string> = {
              open: "A fazer",
              in_progress: "Em andamento",
              paused: "Pausada",
              done: "Concluída",
              cancelled: "Cancelada",
            };
            const outroTexto =
              typeof atual === "string" && (SITUACOES as readonly string[]).includes(atual)
                ? nomes[atual as Situacao]
                : String(atual);
            item.textos = { meu: nomes[simulada], outro: outroTexto };
          }
          if (valida) delete item.meuIndisponivel;
          else item.meuIndisponivel = true;
        }
      }
    }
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
      ...(movimentoSituacao && { movimentoSituacao: true }),
    });
  }
  return { conflitos, rascunhos };
}

type Pendencia = Visao["pendencias"][number];

const DE_EXCLUSAO = new Set(["excluirProjeto", "desvincularRegistro"]);
const ROTULOS: Record<string, string> = {
  name: "Nome do projeto",
  archived: "Arquivamento",
  project: "Projeto",
};

export const ehComandoDeProjeto = (comando: string) =>
  Object.hasOwn(catalogoLocalDeProjetos, comando);

/** Cada registro de Projetos com o que ele ainda tem na fila, na ordem. */
function filaDosProjetos({ pendencias }: Visao) {
  const doModulo = pendencias.filter(({ command }) => ehComandoDeProjeto(command));
  const porRegistro = Map.groupBy(
    doModulo,
    ({ command, entityId }) => `${catalogoLocalDeProjetos[command]?.type}~${entityId}`,
  );
  return [...porRegistro].map(([chave, todas]) => {
    const [type = "", id = ""] = chave.split("~");
    return { type, id, porSair: todas.filter(({ estado }) => estado !== "recebido") };
  });
}

const escrito = (porSair: Pendencia[], campo: string) =>
  porSair.findLast(({ changes }) => changes[campo]?.next !== undefined)?.changes[campo]?.next;

/** Como a pessoa reconhece o registro: o nome do projeto ou o título da tarefa. */
function nomes(visao: Visao) {
  const de = (type: string, id: unknown) => {
    const fields = visao.registros.find((r) => r.type === type && r.entity_id === id)?.fields;
    const nome = fields?.name ?? fields?.title;
    return typeof nome === "string" ? nome : null;
  };
  return (type: string, id: string, atual: Pendencia["atual"], porSair: Pendencia[]) => {
    if (type === "projeto_da_tarefa") return de("tarefa", id) ?? "Projeto de uma tarefa";
    if (type === "vinculo_de_projeto") {
      const projeto =
        atual?.fields.project ??
        escrito(porSair, "project") ??
        visao.registros.find((r) => r.type === type && r.entity_id === id)?.fields.project;
      const nome = de("projeto", projeto);
      return nome ? `Vínculo com ${nome}` : "Vínculo de um projeto";
    }
    const nome = atual?.fields.name ?? de("projeto", id) ?? escrito(porSair, "name");
    return typeof nome === "string" ? nome : "Projeto";
  };
}

/**
 * Os conflitos de Projetos, resolvidos como os das tarefas: por campo, ou pela ação quando é uma
 * exclusão ou uma recusa.
 */
export function escolhasDosProjetos(visao: Visao): ConflitoParaResolver[] {
  const titulo = nomes(visao);
  const projeto = (valor: unknown) => {
    if (valor === null) return "Sem projeto";
    const fields = visao.registros.find(
      (r) => r.type === "projeto" && r.entity_id === valor,
    )?.fields;
    return typeof fields?.name === "string" ? fields.name : "Outro projeto";
  };
  const escrever = (campo: string, valor: unknown) => {
    if (campo === "archived") return valor === true ? "Arquivado" : "Ativo";
    if (campo === "project") return projeto(valor);
    return String(valor ?? "");
  };

  return filaDosProjetos(visao).flatMap(({ type, id, porSair }): ConflitoParaResolver[] => {
    // O guardado que ainda não foi solto só espera o envio: a fila o solta sozinha, e não há o que
    // escolher. De cópia refeita, quem decide é a pessoa.
    const primeira = porSair.find(
      (p) => PARADAS.has(p.estado) && (p.estado !== "conferir" || deCopiaRefeita(p)),
    );
    if (!primeira) return [];
    const comum = {
      id,
      tipo: type,
      titulo: titulo(type, id, primeira.atual, porSair),
      operacao: primeira.operationId,
      visto: primeira.atual,
    };
    const depois = porSair.slice(porSair.indexOf(primeira));
    const exclusao = depois.find(({ command }) => DE_EXCLUSAO.has(command));
    if (exclusao) {
      const campos = ["name", "archived"].flatMap((campo) => {
        const outro = primeira.atual?.fields[campo];
        if (outro === undefined) return [];
        return [
          {
            campo,
            rotulo: ROTULOS[campo] as string,
            meu: null,
            outro,
            textos: { meu: "", outro: escrever(campo, outro) },
            meuMomento: primeira.criadaEm,
            outroMomento: primeira.recibo?.last_change?.at ?? null,
          },
        ];
      });
      const frase =
        type === "projeto"
          ? "Este projeto mudou desde que você pediu a exclusão."
          : "Este vínculo mudou desde que você pediu para tirá-lo.";
      return [
        {
          ...comum,
          frase,
          campos,
          acaoDaFila: "exclusao",
          exclusaoOperacao: exclusao.operationId,
        },
      ];
    }
    if (primeira.estado === "corrigir" && primeira.recibo) {
      const aviso = avisoSemReenvio(primeira.recibo.message);
      return [{ ...comum, campos: [], acaoDaFila: "recusa", ...(aviso && { aviso }) }];
    }
    if (primeira.estado !== "conflito" || !primeira.recibo) return [];
    const campos = primeira.recibo.conflicts.flatMap(({ field, current }) => {
      // O que vale para "neste Mac" é a última vontade, mesmo escrita depois do conflito.
      const meu = escrito(porSair, field);
      if (meu === undefined) return [];
      const outro = primeira.atual?.fields[field] ?? current ?? null;
      return [
        {
          campo: field,
          rotulo: ROTULOS[field] ?? field,
          meu,
          outro,
          textos: { meu: escrever(field, meu), outro: escrever(field, outro) },
          meuMomento: primeira.criadaEm,
          outroMomento: primeira.recibo?.last_change?.at ?? null,
        },
      ];
    });
    return campos.length ? [{ ...comum, campos }] : [];
  });
}

/** O que o serviço não levou e não se resolve escolhendo um lado: continua à vista. */
export function presasDeProjetos(visao: Visao) {
  const titulo = nomes(visao);
  return filaDosProjetos(visao).flatMap(({ type, id, porSair }) => {
    const presa = porSair.find(
      (p) => p.estado === "atencao" || p.estado === "defeito" || deCopiaRefeita(p),
    );
    const primeira = presa ?? porSair.find(({ estado }) => estado === "rascunho");
    if (!primeira) return [];
    return [
      {
        id,
        operacao: presa?.operationId ?? null,
        motivo: presa?.recibo?.message ?? presa?.recusa?.message ?? null,
        texto: titulo(type, id, primeira.atual, porSair),
        momento: (porSair.at(-1) ?? primeira).criadaEm,
        emConflito: false,
        destino: null,
        outroMomento: null,
        sobre: "projeto" as const,
        tipoDaFila: type as "projeto" | "projeto_da_tarefa" | "vinculo_de_projeto",
      },
    ];
  });
}
