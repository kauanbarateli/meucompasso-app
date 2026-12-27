/** A Agenda percorre a API, a operação confirmada e somente o Google sintético. */
import { createHash } from "node:crypto";
import { criarAgendaNoServidor } from "@app/agenda/servidor";
import type { Id } from "@app/base/identificadores";
import { criarConectorDaAgendaGoogle } from "@app/conectores/google/escrita";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import type { Conexoes } from "@app/conexoes/servidor";
import { criarOperacoes } from "@app/servidor/operacoes";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  leituraDaAgendaGoogle,
  resumoDaDescricaoDaAgenda,
  verificarLeituraDaAgenda,
} from "../servidor/alteracao-agenda.ts";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";

const chave = "chave-sintetica-da-agenda";
let ambiente: Ambiente;
let negar = false;
let acessoVencido = false;
let googleMudo = false;
let emudecerAoPerderResposta = false;
const tokens = new Map<string, { acesso: string; titular: Id }>();
const google = criarGoogleSimulado({
  endereco: "https://google.exemplo.invalid/consentimento",
  calendarios: () => [{ id: "agenda-a", nome: "Agenda sintética", propria: true }],
  eventos: () => [
    {
      id: "evento-a",
      etag: '"v1"',
      summary: "Reunião sintética",
      description: "Descrição anterior sintética",
      organizer: { self: true },
      start: { dateTime: "2026-03-16T15:00:00.000Z" },
      end: { dateTime: "2026-03-16T16:00:00.000Z" },
      attendees: [{ email: "convidado@exemplo.invalid" }],
      attendeesOmitted: false,
    },
  ],
});
const transportar = async (pedido: Request) => {
  if (acessoVencido) return new Response(null, { status: 401 });
  if (pedido.method === "GET" && pedido.url.includes("/events/evento-a") && negar)
    return new Response(null, { status: 403 });
  if (pedido.method === "GET" && pedido.url.includes("/events/evento-a") && googleMudo)
    return new Response(null, { status: 503 });
  try {
    return await google.transportar(pedido);
  } catch (erro) {
    if (emudecerAoPerderResposta && pedido.method === "PATCH") googleMudo = true;
    throw erro;
  }
};
const conexoes = {
  async comAcessoDoConector(ler, alvo, usar) {
    const conta = tokens.get(alvo.conexao);
    const permitido = conta && (await ler(async (contexto) => contexto.titular === conta.titular));
    if (!conta || !permitido) return false;
    await usar(conta.acesso, 1);
    return true;
  },
  async geracaoDoConteudo() {
    return 1;
  },
  async acessoGoogleEmDia() {},
} satisfies Pick<Conexoes, "comAcessoDoConector" | "geracaoDoConteudo" | "acessoGoogleEmDia">;

beforeAll(async () => {
  const conector = criarConectorDaAgendaGoogle({
    transportar,
    resumirDescricao: (titular, conexao, alvo, texto) =>
      resumoDaDescricaoDaAgenda(chave, titular, conexao, alvo, texto),
    async comAcesso(titular, conexao, usar) {
      const conta = tokens.get(conexao);
      if (!conta || conta.titular !== titular) return false;
      await usar(conta.acesso);
      return true;
    },
  });
  const operacoes = criarOperacoes({
    banco: { comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho) },
    conectores: [conector],
    chave,
    ids: { novo: () => ambiente.novoId() },
    relogio: async () => ambiente.relogio.agora(),
  });
  const agenda = criarAgendaNoServidor(() => {}, {
    escritaDisponivel: true,
    operacoes,
    lerEvento: leituraDaAgendaGoogle({ conexoes, transportar, chave, operacoes }),
    verificarLeitura: (token, esperado) => verificarLeituraDaAgenda(chave, token, esperado),
    resumirDescricao: (titular, conexao, alvo, texto) =>
      resumoDaDescricaoDaAgenda(chave, titular, conexao, alvo, texto),
  });
  ambiente = await abrirAmbiente({
    modulos: comConfigurados(MODULOS, [agenda, operacoes.modulo]),
    conta: CONTA,
  });
});
beforeEach(() => {
  negar = false;
  googleMudo = false;
  emudecerAoPerderResposta = false;
  acessoVencido = false;
});
afterAll(() => ambiente?.fechar());

async function preparar() {
  const pessoa = await ambiente.pessoa();
  const conexao = ambiente.novoId(),
    calendario = ambiente.novoId(),
    evento = ambiente.novoId();
  const identidade = `conta-${conexao}`;
  const verificador = "verificador-sintetico",
    retorno = "https://app.exemplo.invalid/retorno";
  const endereco = google.enderecoDeAutorizacao({
    estado: "estado-sintetico",
    desafio: createHash("sha256").update(verificador).digest("base64url"),
    retorno,
    escopos: [
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events.readonly",
      "https://www.googleapis.com/auth/calendar.events.owned",
    ],
  });
  const resposta = new URL(
    google.decidir(endereco, { conta: { id: identidade, rotulo: "Conta sintética" } }),
  );
  const codigo = resposta.searchParams.get("code");
  if (!codigo) throw new Error("Faltou autorização sintética.");
  const permissao = await google.trocar(
    { codigo, verificador, retorno },
    new AbortController().signal,
  );
  if (permissao.situacao !== "concedido") throw new Error("Autorização sintética recusada.");
  tokens.set(conexao, { acesso: permissao.acesso, titular: pessoa.titular });
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google',$3,'Conta sintética',now(),now(),'web')",
    [pessoa.titular, conexao, identidade],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_eventos',true),($1,$2,'alterar_eventos',true)",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,is_owner,changed_at,changed_channel) VALUES ($1,$2,$3,'agenda-a','Agenda sintética',true,true,now(),'web')",
    [pessoa.titular, calendario, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,source_etag,organizer_self,changed_at) VALUES ($1,$2,$3,'evento-a','Reunião sintética','2026-03-16T15:00:00Z','2026-03-16T16:00:00Z','\"v1\"',true,now())",
    [pessoa.titular, evento, calendario],
  );
  return { pessoa, evento };
}
async function propor(pessoa: Pessoa, evento: Id) {
  const resposta = await ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/leituraAgendaGoogle`, {
      method: "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ evento, alcance: "este" }),
    }),
  );
  expect(resposta.status).toBe(200);
  const lida = (await resposta.json()).data as {
    etag: string;
    selo: string;
    titulo: string;
    convidados: unknown[];
  };
  expect(lida.convidados).toHaveLength(1);
  const id = ambiente.novoId();
  const proposta = await pessoa.comando("proporAlteracaoAgendaGoogle", {
    entity_id: id,
    changes: {
      evento: { next: evento },
      etag: { next: lida.etag },
      selo: { next: lida.selo },
      alcance: { next: "este" },
      avisar: { next: false },
      changes: { next: [{ field: "title", before: lida.titulo, after: "Reunião alterada" }] },
    },
  });
  expect(proposta.corpo.receipt.result).toBe("applied");
  return id;
}
async function confirmar(pessoa: Pessoa, id: Id) {
  const detalhe = (await pessoa.consulta("detalheDaOperacao", { id })).corpo.data;
  return pessoa.comando("confirmarOperacao", {
    entity_id: id,
    observed_version: detalhe.version,
    changes: {
      status: { seen: "proposed", next: "confirmed" },
      seal: { seen: detalhe.seal, next: detalhe.seal },
      expired: { seen: false, next: false },
    },
  });
}
const executar = () => criarExecutor(ambiente.fontes).executar();

async function anteriorNaoEstaNoBanco() {
  const tabelas = await ambiente.comoAdmin<{ nome: string }>(
    "SELECT c.relname AS nome FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')",
  );
  for (const { nome } of tabelas) {
    const identificador = `"${nome.replaceAll('"', '""')}"`;
    const achou = await ambiente.comoAdmin<{ encontrou: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM public.${identificador} AS linha WHERE position($1 in to_jsonb(linha)::text)>0) AS encontrou`,
      ["Descrição anterior sintética"],
    );
    expect(achou[0]?.encontrou, nome).toBe(false);
  }
}

it("lê, propõe, confirma e conclui com uma escrita", async () => {
  const { pessoa, evento } = await preparar();
  const id = await propor(pessoa, evento);
  await anteriorNaoEstaNoBanco();
  expect((await confirmar(pessoa, id)).corpo.receipt.result).toBe("applied");
  await executar();
  expect((await pessoa.consulta("detalheDaOperacao", { id })).corpo.data).toMatchObject({
    status: "done",
    content: null,
  });
  await anteriorNaoEstaNoBanco();
});
it("uma recusa definitiva informa o resultado e apaga conteúdo", async () => {
  const { pessoa, evento } = await preparar();
  const id = await propor(pessoa, evento);
  await confirmar(pessoa, id);
  negar = true;
  await executar();
  expect((await pessoa.consulta("detalheDaOperacao", { id })).corpo.data).toMatchObject({
    status: "refused",
    content: null,
  });
});
it("401 preserva o conteúdo enquanto a resposta está em dúvida", async () => {
  const { pessoa, evento } = await preparar();
  const id = await propor(pessoa, evento);
  await confirmar(pessoa, id);
  acessoVencido = true;
  await executar();
  expect((await pessoa.consulta("detalheDaOperacao", { id })).corpo.data).toMatchObject({
    status: "uncertain",
    content: { changes: [{ field: "title", after: "Reunião alterada" }] },
  });
});
it("resposta perdida e Google mudo ficam a conferir sem reenviar", async () => {
  const { pessoa, evento } = await preparar();
  const id = await propor(pessoa, evento);
  await confirmar(pessoa, id);
  const antes = google.escritas.length;
  emudecerAoPerderResposta = true;
  google.perderProximaResposta();
  await executar();
  expect((await pessoa.consulta("detalheDaOperacao", { id })).corpo.data.status).toBe("uncertain");
  for (let passo = 0; passo < 20; passo++) {
    ambiente.relogio.avancar(24 * 60 * 60 * 1000);
    await executar();
  }
  expect((await pessoa.consulta("detalheDaOperacao", { id })).corpo.data.status).toBe(
    "manual_review",
  );
  expect(google.escritas.length - antes).toBe(1);
});
it("cancelar uma proposta não envia nada", async () => {
  const { pessoa, evento } = await preparar();
  const id = await propor(pessoa, evento);
  const detalhe = (await pessoa.consulta("detalheDaOperacao", { id })).corpo.data;
  const antes = google.escritas.length;
  await pessoa.comando("cancelarOperacao", {
    entity_id: id,
    observed_version: detalhe.version,
    changes: { status: { seen: "proposed", next: "canceled" } },
  });
  await executar();
  expect((await pessoa.consulta("detalheDaOperacao", { id })).corpo.data).toMatchObject({
    status: "canceled",
    content: null,
  });
  expect(google.escritas.length).toBe(antes);
});
