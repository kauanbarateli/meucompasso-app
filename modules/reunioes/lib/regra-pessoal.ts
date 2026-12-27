/**
 * O modelo de regra das reuniões (ADR 0126): vira tarefa o que a própria pessoa prometer nas
 * reuniões de um calendário. Só vale a fala de quem tem o nome confirmado.
 */
import { lerTranscricaoInteira } from "@app/arquivos/servidor";
import { identificador } from "@app/base/identificadores";
import {
  calendarioPodeFornecerTranscricao,
  calendariosParaTranscricao,
} from "@app/conexoes/servidor";
import type { Contexto, ModeloDeRegra } from "@app/servidor/modulo";
import { lerTitulosDeTarefas } from "@app/tarefas/servidor";
import { sql } from "kysely";
import { z } from "zod";
import { tituloRelacionado } from "../dominio.ts";
import {
  calendarioDaTranscricao,
  criarPortasDePromessas,
  type Promessa,
  procurarPorRegra,
  titulosDasSugestoes,
} from "./sugestoes.ts";

const escopoDaRegra = z.strictObject({
  calendar_id: z.uuid(),
  name: z.string().trim().min(1).max(80),
  tasks: z.enum(["all", "with_due_date"]),
});

type Escopo = z.infer<typeof escopoDaRegra>;

const DIA_MS = 24 * 60 * 60 * 1000;
const EXEMPLOS = 5;

const mesmoNome = (nome: string) =>
  nome.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("pt-BR");

/** Nome provisório ou sugerido não conta: a sugestão espera a revisão da pessoa. */
const ehDaPessoa = (falante: { rotulo: string; situacao: string }, escopo: Escopo) =>
  falante.situacao === "confirmed" && mesmoNome(falante.rotulo) === mesmoNome(escopo.name);

function cabe(promessa: Promessa, escopo: Escopo) {
  return (
    promessa.calendario === escopo.calendar_id &&
    ehDaPessoa(promessa.falante, escopo) &&
    (escopo.tasks === "all" || promessa.prazo !== null) &&
    // Título que não vem da fala não é cadastrado sozinho.
    (promessa.estado === "aceita" || tituloRelacionado(promessa.titulo, promessa.dito))
  );
}

/** As portas leem sem criar; só `executar` e `desfazer` precisam dos meios. */
const semMeios = {
  seguidores: () => [],
  novoId: (): never => {
    throw new Error("Leitura não cria.");
  },
};

async function nomeDoCalendario(contexto: Contexto, id: string) {
  const calendarios = await calendariosParaTranscricao(contexto);
  return calendarios.find((calendario) => calendario.id === id)?.name ?? null;
}

export const modeloDePromessas: ModeloDeRegra = {
  nome: "reunioes.promessas",
  titulo: "Tarefas do que eu prometer em reuniões",
  descricao:
    "Quando chega uma reunião do calendário escolhido, a inteligência artificial procura as tarefas, e as que forem de falas suas, com o seu nome confirmado, são cadastradas.",
  risco: "reversivel",
  fonte: "arquivos",
  modulos: ["reunioes", "tarefas"],
  escopo: escopoDaRegra,

  async conferir(contexto, escopo) {
    const { calendar_id } = escopo as Escopo;
    return (await calendarioPodeFornecerTranscricao(contexto, calendar_id))
      ? null
      : { code: "calendario_indisponivel", message: "Este calendário não está disponível." };
  },

  async formulario(contexto) {
    const calendarios = (await calendariosParaTranscricao(contexto)).map(({ id, name }) => ({
      id: identificador(id),
      nome: name as string,
    }));
    const desde = new Date(Date.parse(contexto.agora) - 30 * DIA_MS).toISOString();
    const vistos = new Set<string>();
    const exemplos: { titulo: string; escopo: Escopo }[] = [];
    for (const promessa of await criarPortasDePromessas(semMeios).promessas(contexto, { desde })) {
      if (promessa.estado !== "aceita" || promessa.falante.situacao !== "confirmed") continue;
      const calendario = calendarios.find((item) => item.id === promessa.calendario);
      const chave = `${promessa.calendario}:${mesmoNome(promessa.falante.rotulo)}`;
      if (!calendario || vistos.has(chave)) continue;
      vistos.add(chave);
      exemplos.push({
        titulo: `Como em “${promessa.titulo}”: ${promessa.falante.rotulo}, em ${calendario.nome}`,
        escopo: { calendar_id: calendario.id, name: promessa.falante.rotulo, tasks: "all" },
      });
      if (exemplos.length === EXEMPLOS) break;
    }
    return { calendarios, exemplos };
  },

  async resumir(contexto, escopo) {
    const { calendar_id, name, tasks } = escopo as Escopo;
    const calendario = await nomeDoCalendario(contexto, calendar_id);
    const onde = calendario ? `Calendário ${calendario}` : "Calendário indisponível";
    return `${onde}, falas de ${name}${tasks === "with_due_date" ? ", só com prazo" : ""}.`;
  },

  async interessa(contexto, escopo, origem) {
    return (await calendarioDaTranscricao(contexto, origem)) === (escopo as Escopo).calendar_id;
  },

  async trechosDoEscopo(contexto, escopo, origem) {
    const transcricao = await lerTranscricaoInteira(contexto.banco, contexto.titular, origem);
    if (!transcricao) return [];
    const daPessoa = new Set(
      transcricao.speakers
        .filter((falante) =>
          ehDaPessoa({ rotulo: falante.label, situacao: falante.labelStatus }, escopo as Escopo),
        )
        .map((falante) => falante.id),
    );
    return transcricao.utterances
      .filter((fala) => daPessoa.has(fala.speakerId))
      .map((fala) => fala.id);
  },

  async analisar(contexto, origem, centavos, _novoId, trechos) {
    await procurarPorRegra(contexto, origem, centavos, trechos);
  },

  async titulos(contexto, chaves) {
    // O que a reunião ainda guarda diz o que a regra fez; retirada ela, sobra o nome da tarefa.
    const sugeridas = await titulosDasSugestoes(contexto, chaves);
    const tarefas = await lerTitulosDeTarefas(
      contexto,
      chaves.filter((chave) => !sugeridas.has(chave)),
    );
    return new Map([...tarefas, ...sugeridas]);
  },

  async candidatos(contexto, escopo, filtro) {
    const { promessas } = criarPortasDePromessas(semMeios);
    const lidas = await promessas(
      contexto,
      "origem" in filtro ? { transcricao: filtro.origem } : filtro,
    );
    return lidas
      .filter((promessa) => cabe(promessa, escopo as Escopo))
      .filter((promessa) => "origem" in filtro || promessa.reuniaoEm >= filtro.desde)
      .map((promessa) => ({
        chave: identificador(promessa.chave),
        titulo: promessa.titulo,
        origem: identificador(promessa.transcricao),
        quando: promessa.reuniaoEm,
        feito: promessa.estado === "aceita",
      }));
  },

  async semAnalise(contexto, escopo, desde) {
    const { calendar_id } = escopo as Escopo;
    const { banco, titular } = contexto;
    const { rows } = await sql<{ id: string }>`
      SELECT document_id AS id FROM meeting_publications
        WHERE owner_id = ${titular} AND document_id IS NOT NULL AND authorized_at >= ${desde}
      UNION
      SELECT document_id AS id FROM meeting_event_links
        WHERE owner_id = ${titular} AND starts_at >= ${desde}`.execute(banco);
    let faltam = 0;
    for (const { id } of rows) {
      const transcricao = await lerTranscricaoInteira(banco, titular, id);
      if (!transcricao || new Date(transcricao.startedAt).toISOString() < desde) continue;
      if ((await calendarioDaTranscricao(contexto, id)) !== calendar_id) continue;
      const pronta = await sql`SELECT 1 FROM meeting_suggestion_state WHERE owner_id = ${titular}
        AND id = ${id} AND status = 'pronto' AND source_revision = ${transcricao.revision}`.execute(
        banco,
      );
      if (!pronta.rows.length) faltam++;
    }
    return faltam;
  },

  async executar(contexto, chave, meios) {
    const feito = await criarPortasDePromessas(meios).aceitarPromessa(contexto, chave);
    return "recusa" in feito ? feito : { registro: feito.tarefa, versao: feito.versao };
  },

  async desfazer(contexto, chave, meios, versao) {
    return criarPortasDePromessas(meios).desfazerPromessa(contexto, chave, versao);
  },
};
