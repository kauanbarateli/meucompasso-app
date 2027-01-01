/**
 * O que a bateria de acesso cruzado usa para se montar sozinha: a massa de uma conta, o retrato
 * dela e entradas geradas do próprio contrato de cada operação.
 */
import { documentoDoTexto } from "@app/notas/dominio";
import type { Ambiente, Pessoa } from "@app/testes/ambiente";
import { sql as query } from "kysely";
import { z } from "zod";
import {
  entradaSinteticaDaConsulta,
  semearExemplares,
} from "../../../packages/testes/tests/exemplares.ts";
import { camposParaCriarEvento, definicaoAgendaSintetica } from "./fixtures/agenda.ts";

/** A palavra que só a conta A escreve. Sem acento, é o que a outra digita na busca. */
export const PROCURA = "zirconio";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;

interface Esquema {
  type?: string | string[];
  const?: unknown;
  enum?: unknown[];
  anyOf?: Esquema[];
  oneOf?: Esquema[];
  format?: string;
  pattern?: string;
  minimum?: number;
  minItems?: number;
  items?: Esquema;
  properties?: Record<string, Esquema>;
  required?: string[];
}

const ehIdentificador = (esquema: Esquema) =>
  esquema.format === "uuid" ||
  Boolean(esquema.pattern?.includes("[0-9a-fA-F]{4}")) ||
  Boolean(esquema.pattern?.includes("[0-9a-f]{8}"));

/** Um valor que o contrato aceita, sempre que dá; o identificador é o que se pede. */
function amostra(esquema: Esquema, id: string): unknown {
  if (esquema.const !== undefined) return esquema.const;
  if (esquema.enum) return esquema.enum[0];
  const alternativas = esquema.anyOf ?? esquema.oneOf;
  if (alternativas) {
    const primeira = alternativas.find((item) => item.type !== "null") ?? alternativas[0];
    return primeira ? amostra(primeira, id) : null;
  }
  if (ehIdentificador(esquema)) return id;
  const tipo = Array.isArray(esquema.type) ? esquema.type[0] : esquema.type;
  if (tipo === "boolean") return true;
  if (tipo === "integer" || tipo === "number") return esquema.minimum ?? 1;
  if (tipo === "null") return null;
  if (tipo === "array")
    return esquema.minItems && esquema.items ? [amostra(esquema.items, id)] : [];
  if (tipo === "object" || esquema.properties) return objeto(esquema, id);
  if (esquema.format === "date") return "2026-03-16";
  if (esquema.format === "date-time") return "2026-03-16T14:00:00Z";
  const candidatos = [PROCURA, "2026-03-16", "2026-03", "09:00", "1"];
  if (!esquema.pattern) return PROCURA;
  const molde = new RegExp(esquema.pattern);
  return candidatos.find((texto) => molde.test(texto)) ?? PROCURA;
}

/** O obrigatório, os identificadores e os textos livres; o resto fica de fora. */
function objeto(esquema: Esquema, id: string): Record<string, unknown> {
  const exigidas = new Set(esquema.required ?? []);
  return Object.fromEntries(
    Object.entries(esquema.properties ?? {})
      .filter(
        ([nome, item]) =>
          exigidas.has(nome) ||
          ehIdentificador(item) ||
          (item.type === "string" && !item.enum && !item.pattern && !item.format),
      )
      .map(([nome, item]) => [nome, amostra(item, id)]),
  );
}

export const esquemaDe = (tipo: z.ZodType) =>
  z.toJSONSchema(tipo, { io: "input", unrepresentable: "any" }) as unknown as Esquema;

export const entradaDe = (tipo: z.ZodType, id: string, nome?: string) =>
  (nome && entradaSinteticaDaConsulta(nome, id)) || objeto(esquemaDe(tipo), id);

/** Campos de comando cujo contrato não pode ser preenchido só pelo JSON Schema. */
export function entradaDoComando(tipo: z.ZodType, id: string, nome: string) {
  switch (nome) {
    case "alterarPreferenciaGoogle":
      return { filter: { own_visible: false, hidden_connections: [] } };
    case "editarPreferenciaDeAviso":
      return { enabled: false };
    case "mudarRepeticao":
      return { paused: true };
    case "criarPasta":
      return { name: "Pasta sintética", parent_id: null };
    case "salvarOnboarding":
      return { current_step: "perfil" };
    case "trocarFuso":
      return { timezone: "America/Sao_Paulo" };
    case "recusarFuso":
      return { declined_timezone: "America/Sao_Paulo" };
    case "marcarDia":
      return { day_2026_03_16: true };
    case "desmarcarDia":
      return { day_2026_03_16: false };
    case "salvarAtalhos":
      return { combos: '{"captura.capturar":"Alt+Shift+KeyV"}' };
    case "alterarFonteDaIa":
      return { enabled: false };
    case "mudarAparencia":
      return { theme: "claro" };
    case "mudarPreferenciaDoMenu":
      return { format: "veleiro" };
    case "mudarPersonagemDeHabitos":
      return { tone: "tom_2" };
    case "alterarCapaDoPainel":
      return { cover: { image_id: null, focus_x: 5000, focus_y: 5000 } };
    case "escolherCapaDoPainel":
      return { choice: "gravura_2" };
    case "apagarFotoDaCapa":
      return { photo_id: null };
    case "criarPreferenciaDeAviso":
      return { item_type: "contaapagar", enabled: true };
    case "organizarNota":
      return { notebook_id: null, archived: false };
    case "criarNota":
      return {
        title: "Nota sintética",
        content: documentoDoTexto("Texto sintético"),
        notebook_id: null,
      };
    case "salvarNota":
      return { title: "Nota sintética", content: documentoDoTexto("Texto sintético") };
    case "guardarVersaoDaNota":
      return { note_id: id, title: "Nota sintética", content: documentoDoTexto("Texto sintético") };
    case "criarEscolhaDeModulo":
      return { module: "habitos", hidden: false, disabled: false };
    case "mudarEscolhaDeModulo":
      return { hidden: true };
    case "criarEvento":
      return Object.fromEntries(
        Object.entries(camposParaCriarEvento(definicaoAgendaSintetica)).map(([campo, valor]) => [
          campo,
          valor.next,
        ]),
      );
    case "registrarAssistido":
      return { work_id: id, season: null, episode: null, minute: 20, confirmed_rewind: false };
    case "alterarCapaDoLivro":
      return { photo_id: null };
    case "alterarCapaDoProjeto":
      return { cover_id: null };
    case "iniciarSessaoEstudo":
    case "registrarSessaoEstudo": {
      const andando = nome === "iniciarSessaoEstudo";
      return {
        state: JSON.stringify({
          course_id: id,
          subject_id: id,
          lesson_id: null,
          plan_id: null,
          planned_id: null,
          day: "2026-03-16",
          status: andando ? "andando" : "concluida",
          accumulated_ms: 0,
          started_at: andando ? "2026-03-16T14:00:00Z" : null,
          minutes: andando ? null : 30,
          complete_lesson: false,
          note: "Sintética",
        }),
      };
    }
    case "aceitarCurso":
      return {
        state: JSON.stringify({
          name: "Curso sintético",
          project_id: null,
          notebook_id: null,
          subjects: [],
        }),
        notebook_name: null,
      };
    case "aceitarPlano":
      return {
        state: JSON.stringify({
          course_id: id,
          subject_id: id,
          exam_on: "2026-03-20",
          minutes_per_day: 30,
          weekdays: [1],
          from: 540,
          to: 600,
          removed: [],
          sessions: [],
        }),
      };
    default:
      return entradaDe(tipo, id);
  }
}

/** O mesmo, para o esquema que a ferramenta de um agente publica. */
export const entradaDoEsquema = (esquema: object, id: string) => objeto(esquema as Esquema, id);

/** A entrada tem lugar para um identificador: vale a pena tentar com os da outra conta. */
export const pedeIdentificador = (tipo: z.ZodType, nome?: string) =>
  nome === "previaDoPlano" || Object.values(esquemaDe(tipo).properties ?? {}).some(ehIdentificador);

/** Toda tabela com dado de uma conta, venha ela de módulo ou do serviço. */
export async function tabelasComTitular(ambiente: Ambiente) {
  const linhas = await ambiente.comoAdmin<{ nome: string }>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS nome
       FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE a.attname = 'owner_id' AND NOT a.attisdropped AND c.relkind IN ('r', 'p')
        AND left(n.nspname, 3) <> 'pg_' ORDER BY 1`,
  );
  return linhas.map(({ nome }) => nome);
}

export async function linhasDe(ambiente: Ambiente, tabelas: readonly string[], titular: string) {
  const linhas: Record<string, string[]> = {};
  for (const tabela of tabelas) {
    linhas[tabela] = (
      await ambiente.comoAdmin<{ linha: string }>(
        `SELECT to_jsonb(t)::text AS linha FROM ${tabela} AS t WHERE owner_id = $1 ORDER BY 1`,
        [titular],
      )
    ).map(({ linha }) => linha);
  }
  return linhas;
}

export const identificadoresEm = (texto: string) => texto.match(UUID) ?? [];

/** Os textos sintéticos que aparecem nas linhas. */
export function frasesEm(linhas: Record<string, string[]>) {
  const frases = new Set<string>();
  const visitar = (valor: unknown) => {
    if (typeof valor === "string") {
      if (/zircônio|sintétic/i.test(valor)) frases.add(valor);
    } else if (valor && typeof valor === "object") Object.values(valor).forEach(visitar);
  };
  for (const linha of Object.values(linhas).flat()) visitar(JSON.parse(linha));
  return frases;
}

/**
 * Enche a conta: o que a recuperação já semeia, mais o pouco que só nasce por comando, e um
 * arquivo. Tabela de módulo novo entra pelo exemplar dele, sem caso novo aqui.
 */
export async function semearConta(ambiente: Ambiente, pessoa: Pessoa) {
  const comandos = [
    [
      "criarTarefa",
      { title: "Zircônio: tarefa da conta A", description: "Zircônio", due_on: "2026-03-18" },
    ],
    [
      "criarNota",
      {
        title: "Zircônio: nota da conta A",
        content: documentoDoTexto("Zircônio"),
        notebook_id: null,
      },
    ],
    [
      "criarLivro",
      {
        title: "Zircônio: livro da conta A",
        author: null,
        edition: null,
        page_count: 240,
        initial_page: 84,
      },
    ],
    ["criarProjeto", { name: "Zircônio: projeto da conta A" }],
  ] as const;
  for (const [comando, campos] of comandos) {
    const changes = Object.fromEntries(
      Object.entries(campos).map(([nome, next]) => [nome, { next }]),
    );
    const { corpo } = await pessoa.comando(comando, { changes });
    if (corpo.receipt?.result !== "applied")
      throw new Error(`Semente ${comando}: ${JSON.stringify(corpo)}`);
  }
  const evento = await pessoa.comando("criarEvento", {
    changes: {
      ...camposParaCriarEvento(definicaoAgendaSintetica),
      title: { next: "Zircônio: compromisso da conta A" },
    },
  });
  if (evento.corpo.receipt?.result !== "applied")
    throw new Error(`Semente criarEvento: ${JSON.stringify(evento.corpo)}`);

  const sql = (texto: string, valores?: unknown[]) => ambiente.comoAdmin(texto, valores);
  await semearExemplares(sql, pessoa.titular);
  // O pedido de exclusão dos exemplares deixaria a conta fora do ar.
  await sql("DELETE FROM account_erasures WHERE owner_id = $1", [pessoa.titular]);
  const objetoDeArquivo = ambiente.novoId();
  const versao = ambiente.novoId();
  // As chaves estrangeiras entre a versão e a chave dela são conferidas no fim da transação: as
  // três linhas entram juntas, como a API de arquivos grava.
  await ambiente.banco.comoPessoa(pessoa.titular, async (banco) => {
    await query`INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
      VALUES (${pessoa.titular}, ${objetoDeArquivo}, 'exemplo', 'zirconio-sintetico.pdf', now())
    `.execute(banco);
    const chaves = await query<{ storage_key: string }>`
      INSERT INTO stored_keys (owner_id, object_id, version_id, kind)
      VALUES (${pessoa.titular}, ${objetoDeArquivo}, ${versao}, 'arrival') RETURNING storage_key
    `.execute(banco);
    await query`INSERT INTO stored_versions
      (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key, declared_size,
       declared_sha256, created_at, expires_at)
      VALUES (${pessoa.titular}, ${versao}, ${objetoDeArquivo}, 1, ${ambiente.novoId()},
        'zirconio-sintetico.pdf', ${chaves.rows[0]?.storage_key}, 1, ${Buffer.alloc(32)}, now(),
        now() + interval '15 minutes')
    `.execute(banco);
  });
  return { arquivo: objetoDeArquivo, versao };
}
