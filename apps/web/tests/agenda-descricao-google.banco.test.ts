import { criarAgendaNoServidor } from "@app/agenda/servidor";
import { criarOperacoes } from "@app/servidor/operacoes";
import { type Ambiente, abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { resumoDaDescricaoDaAgenda } from "../servidor/alteracao-agenda.ts";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
const chave = "chave-sintetica-de-teste";
const anterior = "TEXTO-ANTERIOR-SINTETICO-EXCLUSIVO-7E842CA";
const nova = "Texto novo escolhido pela pessoa sintética";

beforeAll(async () => {
  const operacoes = criarOperacoes({
    banco: { comoPessoa: (titular, trabalho) => ambiente.banco.comoPessoa(titular, trabalho) },
    conectores: [],
    chave,
    ids: { novo: () => ambiente.novoId() },
    relogio: async () => ambiente.relogio.agora(),
  });
  const agenda = criarAgendaNoServidor(() => {}, {
    operacoes,
    escritaDisponivel: true,
    lerEvento: async () => null,
    verificarLeitura: (selo) => (selo === "selo-sintetico" ? { evento: "evento-sintetico" } : null),
    resumirDescricao: (titular, conexao, alvo, texto) =>
      resumoDaDescricaoDaAgenda(chave, titular, conexao, alvo, texto),
  });
  ambiente = await abrirAmbiente({
    modulos: comConfigurados(MODULOS, [agenda, operacoes.modulo]),
    conta: CONTA,
  });
});
afterAll(() => ambiente?.fechar());

it("guarda a descrição nova em operação aberta, mas não grava a anterior em nenhuma tabela", async () => {
  const pessoa = await ambiente.pessoa();
  const outra = await ambiente.pessoa();
  const conexao = ambiente.novoId();
  const calendario = ambiente.novoId();
  const evento = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google','conta-sintetica','Conta sintética',now(),now(),'web')",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_eventos',true),($1,$2,'alterar_eventos',true)",
    [pessoa.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,is_owner,changed_at,changed_channel) VALUES ($1,$2,$3,'calendario-sintetico','Agenda sintética',true,true,now(),'web')",
    [pessoa.titular, calendario, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_day,end_day,source_etag,organizer_self,changed_at) VALUES ($1,$2,$3,'evento-sintetico','Evento sintético','2026-03-16','2026-03-17','etag-sintetica',true,now())",
    [pessoa.titular, evento, calendario],
  );
  const alvo = JSON.stringify({
    calendario: "calendario-sintetico",
    evento: "evento-sintetico",
    avisar: false,
  });
  const resumo = resumoDaDescricaoDaAgenda(chave, pessoa.titular, conexao, alvo, anterior);
  const mudancas = {
    evento: { next: evento },
    etag: { next: "etag-sintetica" },
    selo: { next: "selo-sintetico" },
    avisar: { next: false },
    alcance: { next: "este" },
    changes: { next: [{ field: "description", before: resumo, after: nova }] },
  };
  const operacao = ambiente.novoId();
  const recusada = await outra.comando("proporAlteracaoAgendaGoogle", {
    entity_id: ambiente.novoId(),
    changes: mudancas,
  });
  expect(recusada.corpo.receipt?.result).not.toBe("applied");
  const resposta = await pessoa.comando("proporAlteracaoAgendaGoogle", {
    entity_id: operacao,
    changes: mudancas,
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  const linhas = await ambiente.comoAdmin<{ content: { changes: unknown[] } }>(
    "SELECT content FROM external_operations WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, operacao],
  );
  expect(linhas[0]?.content.changes).toEqual([
    { field: "description", before: resumo, after: nova },
  ]);
  const tabelas = await ambiente.comoAdmin<{ nome: string }>(
    "SELECT c.relname AS nome FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')",
  );
  async function conferirTodasAsTabelas() {
    for (const { nome } of tabelas) {
      const identificador = `"${nome.replaceAll('"', '""')}"`;
      const achou = await ambiente.comoAdmin<{ encontrou: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM public.${identificador} AS linha WHERE position($1 in to_jsonb(linha)::text)>0) AS encontrou`,
        [anterior],
      );
      expect(achou[0]?.encontrou, `texto anterior em ${nome}`).toBe(false);
    }
  }
  await conferirTodasAsTabelas();
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain(anterior);
  const cancelada = await pessoa.comando("cancelarOperacao", {
    entity_id: operacao,
    observed_version: 1,
    changes: { status: { seen: "proposed", next: "canceled" } },
  });
  expect(cancelada.corpo.receipt.result).toBe("applied");
  const depois = await ambiente.comoAdmin<{ content: unknown }>(
    "SELECT content FROM external_operations WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, operacao],
  );
  expect(depois[0]?.content).toBeNull();
  const apenasTitulo = ambiente.novoId();
  expect(
    (
      await pessoa.comando("proporAlteracaoAgendaGoogle", {
        entity_id: apenasTitulo,
        changes: {
          ...mudancas,
          changes: { next: [{ field: "title", before: "Evento sintético", after: "Título novo" }] },
        },
      })
    ).corpo.receipt?.result,
  ).toBe("applied");
  const titulo = await ambiente.comoAdmin<{ content: { changes: unknown[] } }>(
    "SELECT content FROM external_operations WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, apenasTitulo],
  );
  expect(titulo[0]?.content.changes).toEqual([
    { field: "title", before: "Evento sintético", after: "Título novo" },
  ]);
  expect(
    (
      await pessoa.comando("cancelarOperacao", {
        entity_id: apenasTitulo,
        observed_version: 1,
        changes: { status: { seen: "proposed", next: "canceled" } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const mista = ambiente.novoId();
  expect(
    (
      await pessoa.comando("proporAlteracaoAgendaGoogle", {
        entity_id: mista,
        changes: {
          ...mudancas,
          changes: {
            next: [
              { field: "title", before: "Evento sintético", after: "Título novo" },
              { field: "description", before: resumo, after: nova },
            ],
          },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect(
    (await pessoa.consulta("pendenciaAgendaGoogle", { evento, alcance: "este" })).corpo.data,
  ).toMatchObject({ id: mista, situacao: "proposed" });
  const substituta = ambiente.novoId();
  const escolha = { original: { next: mista }, versao: { next: 1 } };
  expect(
    (
      await outra.comando("proporAgendaSemDescricao", {
        entity_id: ambiente.novoId(),
        changes: escolha,
      })
    ).corpo.receipt?.result,
  ).not.toBe("applied");
  const envelope = pessoa.envelope("proporAgendaSemDescricao", {
    entity_id: substituta,
    changes: escolha,
  });
  const primeiro = await pessoa.enviar(envelope);
  expect(primeiro.corpo.receipt.result).toBe("applied");
  expect((await pessoa.enviar(envelope)).corpo.receipt).toEqual(primeiro.corpo.receipt);
  const retirada = await ambiente.comoAdmin<{
    status: string;
    content: { changes: unknown[] } | null;
  }>("SELECT status, content FROM external_operations WHERE owner_id=$1 AND id=$2", [
    pessoa.titular,
    mista,
  ]);
  expect(retirada[0]).toMatchObject({ status: "canceled", content: null });
  const semDescricao = await ambiente.comoAdmin<{
    status: string;
    content: { changes: unknown[] };
  }>("SELECT status, content FROM external_operations WHERE owner_id=$1 AND id=$2", [
    pessoa.titular,
    substituta,
  ]);
  expect(semDescricao[0]).toMatchObject({
    status: "proposed",
    content: { changes: [{ field: "title", before: "Evento sintético", after: "Título novo" }] },
  });
  await conferirTodasAsTabelas();
  const excluir = ambiente.novoId();
  expect(
    (
      await pessoa.comando("proporAlteracaoAgendaGoogle", {
        entity_id: excluir,
        changes: {
          ...mudancas,
          acao: { next: "excluir" },
          changes: { next: [{ field: "title", before: "Evento sintético", after: null }] },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const exclusao = await ambiente.comoAdmin<{ kind: string }>(
    "SELECT kind FROM external_operations WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, excluir],
  );
  expect(exclusao[0]?.kind).toBe("agenda.excluir");
  const criacaoDeOutra = await outra.comando("proporCriacaoAgendaGoogle", {
    entity_id: ambiente.novoId(),
    changes: {
      calendario: { next: calendario },
      evento_google: { next: "abcde12345" },
      avisar: { next: false },
      changes: {
        next: [
          { field: "title", before: null, after: "Evento novo" },
          { field: "start", before: null, after: "2026-03-16T14:00:00Z" },
          { field: "end", before: null, after: "2026-03-16T15:00:00Z" },
        ],
      },
    },
  });
  expect(criacaoDeOutra.corpo.receipt?.result).not.toBe("applied");
  const criar = ambiente.novoId();
  expect(
    (
      await pessoa.comando("proporCriacaoAgendaGoogle", {
        entity_id: criar,
        changes: {
          calendario: { next: calendario },
          evento_google: { next: "abcde12345" },
          avisar: { next: false },
          changes: {
            next: [
              { field: "title", before: null, after: "Evento novo" },
              { field: "start", before: null, after: "2026-03-16T14:00:00Z" },
              { field: "end", before: null, after: "2026-03-16T15:00:00Z" },
            ],
          },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const criacao = await ambiente.comoAdmin<{ kind: string; content: { target: string } }>(
    "SELECT kind, content FROM external_operations WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, criar],
  );
  expect(criacao[0]?.kind).toBe("agenda.criar");
  expect(JSON.parse(criacao[0]?.content.target ?? "{}")).toMatchObject({ evento: "abcde12345" });
});
