/** Controles com dados próprios para consultas que a matriz genérica não consegue semear. */
import { criarAgendaNoServidor } from "@app/agenda/servidor";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import type { Id } from "@app/base/identificadores";
import { criarGmailSimulado } from "@app/conectores/google/simulador-gmail";
import { contasGoogleParaGmail, criarConexoes } from "@app/conexoes/servidor";
import { aceitar } from "@app/conta/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import type { Ler } from "@app/servidor/modulo";
import { criarOperacoes } from "@app/servidor/operacoes";
import { criarSegredos } from "@app/servidor/segredos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, expect, it } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let conexoes: ReturnType<typeof criarConexoes>;
const gmail = criarGmailSimulado();
const tokens = new Map<Id, string>();

beforeAll(async () => {
  const operacoes = criarOperacoes({
    banco: { comoPessoa: (titular, trabalhar) => ambiente.banco.comoPessoa(titular, trabalhar) },
    ids: { novo: () => ambiente.novoId() },
    chave: "chave-sintetica",
    conectores: [],
  });
  const arquivos = criarArquivosNoServidor({
    gmail: {
      habilitado: true,
      contas: contasGoogleParaGmail,
      transporte: gmail.transporte,
      geracaoDoConteudo: (contexto, alvo) => conexoes.geracaoDoConteudo(contexto, alvo),
      async comAcessoDoConector(ler: Ler, alvo, usar) {
        const geracao = await ler((contexto) => conexoes.geracaoDoConteudo(contexto, alvo));
        const token = tokens.get(alvo.conexao);
        if (geracao === null || !token) return false;
        await usar(token, geracao);
        return true;
      },
    },
  });
  const agenda = criarAgendaNoServidor(() => {}, {
    escritaDisponivel: true,
    operacoes,
    lerEvento: async () => null,
    verificarLeitura: () => null,
    resumirDescricao: () => "",
  });
  const modulos = MODULOS.map((modulo) =>
    modulo.id === "arquivos" ? arquivos : modulo.id === "agenda" ? agenda : modulo,
  );
  ambiente = await abrirAmbiente({ modulos, conta: CONTA });
  conexoes = criarConexoes({
    banco: ambiente.banco,
    conta: CONTA,
    provedores: [],
    segredos: criarSegredos(null),
    chaveDosResumos: "chave-sintetica",
    relogio: ambiente.relogio,
    ids: { novo: () => ambiente.novoId() },
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
});
afterAll(() => ambiente?.fechar());

async function pessoa() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, textosAtuais());
  return p;
}
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
const troca = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { seen: null, next }]));
async function comando(
  p: Pessoa,
  nome: string,
  id: string,
  versao: number | null,
  changes: Record<string, unknown>,
) {
  const r = await p.comando(nome, { entity_id: id, observed_version: versao, changes });
  expect(r.corpo.receipt.result).toBe("applied");
}
async function nota(p: Pessoa, titulo: string) {
  const id = ambiente.novoId();
  await comando(
    p,
    "criarNota",
    id,
    null,
    novos({ title: titulo, content: documentoDoTexto(titulo), notebook_id: null }),
  );
  return id;
}
async function conferir(p: Pessoa, nome: string, proprio: string, alheio: string) {
  const r = await p.consulta(nome);
  expect(r.status).toBe(200);
  const dado = JSON.stringify(r.corpo.data);
  expect(dado).toContain(proprio);
  expect(dado).not.toContain(alheio);
}

it("notasExcluidas: cada conta vê apenas sua nota excluída", async () => {
  const a = await pessoa(),
    b = await pessoa();
  const idA = await nota(a, "Nota sintética A"),
    idB = await nota(b, "Nota sintética B");
  await comando(a, "excluirNota", idA, 1, {});
  await comando(b, "excluirNota", idB, 1, {});
  await conferir(a, "notasExcluidas", idA, idB);
  await conferir(b, "notasExcluidas", idB, idA);
});

it("sobrasDeVersoes: cada conta vê apenas sua versão resolvida", async () => {
  const a = await pessoa(),
    b = await pessoa();
  async function criar(p: Pessoa, titulo: string) {
    const id = await nota(p, titulo),
      versao = ambiente.novoId();
    await comando(
      p,
      "salvarNota",
      id,
      1,
      troca({ content: documentoDoTexto(`${titulo} alterada`) }),
    );
    await comando(
      p,
      "guardarVersaoDaNota",
      versao,
      null,
      novos({ note_id: id, title: "", content: documentoDoTexto(`${titulo} concorrente`) }),
    );
    await comando(
      p,
      "escolherVersaoDaNota",
      versao,
      1,
      troca({ escolha: "nota", nota_vista: 2, nova_nota_id: null }),
    );
    return versao;
  }
  const idA = await criar(a, "Versão sintética A"),
    idB = await criar(b, "Versão sintética B");
  await conferir(a, "sobrasDeVersoes", idA, idB);
  await conferir(b, "sobrasDeVersoes", idB, idA);
});

async function anexo(p: Pessoa) {
  const objeto = ambiente.novoId(),
    versao = ambiente.novoId();
  await ambiente.banco.comoPessoa(p.titular, async (banco) => {
    await sql`INSERT INTO stored_objects (owner_id,id,purpose,original_name,created_at) VALUES (${p.titular},${objeto},'exemplo','sintetico.pdf',now())`.execute(
      banco,
    );
    const chaves = await sql<{
      storage_key: string;
      kind: string;
    }>`INSERT INTO stored_keys (owner_id,object_id,version_id,kind) VALUES (${p.titular},${objeto},${versao},'arrival'),(${p.titular},${objeto},${versao},'final') RETURNING storage_key,kind`.execute(
      banco,
    );
    const chegada = chaves.rows.find((x) => x.kind === "arrival")?.storage_key;
    const final = chaves.rows.find((x) => x.kind === "final")?.storage_key;
    if (!chegada || !final) throw new Error("Chaves sintéticas ausentes.");
    await sql`INSERT INTO stored_versions (owner_id,id,object_id,sequence,operation_id,original_name,arrival_key,declared_size,declared_sha256,created_at,expires_at) VALUES (${p.titular},${versao},${objeto},1,${ambiente.novoId()},'sintetico.pdf',${chegada},1,${Buffer.alloc(32)},now(),now()+interval '15 minutes')`.execute(
      banco,
    );
    await sql`UPDATE stored_versions SET status='ready',final_key=${final},stored_size=1,stored_sha256=${Buffer.alloc(32)},media_type='application/pdf',finished_at=now() WHERE owner_id=${p.titular} AND id=${versao}`.execute(
      banco,
    );
    await sql`INSERT INTO drive_entries (owner_id,id,object_id,name,origin,modified_at,channel) VALUES (${p.titular},${objeto},${objeto},'sintetico.pdf','web',now(),'web')`.execute(
      banco,
    );
    await sql`UPDATE stored_objects SET current_version_id=${versao},current_key=${final},current_sequence=1 WHERE owner_id=${p.titular} AND id=${objeto}`.execute(
      banco,
    );
  });
  return objeto;
}
it("anexosParaGmail: cada conta lista somente seus anexos prontos", async () => {
  const a = await pessoa(),
    b = await pessoa();
  const idA = await anexo(a),
    idB = await anexo(b);
  await conferir(a, "anexosParaGmail", idA, idB);
  await conferir(b, "anexosParaGmail", idB, idA);
});

async function conectar(p: Pessoa, nome: string) {
  const conexao = ambiente.novoId(),
    calendario = ambiente.novoId();
  const token = `token-sintetico-${conexao}`;
  tokens.set(conexao, token);
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google',$3,$4,now(),now(),'web')",
    [p.titular, conexao, conexao, nome],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_gmail',true),($1,$2,'consultar_eventos',true)",
    [p.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,is_owner,changed_at,changed_channel) VALUES ($1,$2,$3,'calendario-sintetico',$4,true,true,now(),'web')",
    [p.titular, calendario, conexao, nome],
  );
  gmail.registrar(token, [
    {
      id: "mensagem-sintetica",
      assunto: nome,
      remetente: "Remetente sintético",
      data: "2026-12-01",
      texto: "conteúdo sintético",
      html: null,
      anexos: [],
    },
  ]);
  return { conexao, calendario };
}
it("agendasGoogleParaCriar e regrasDeTranscricao: cada conta vê sua agenda e regra", async () => {
  const a = await pessoa(),
    b = await pessoa();
  const ca = await conectar(a, "Agenda sintética A"),
    cb = await conectar(b, "Agenda sintética B");
  for (const [p, c] of [
    [a, ca],
    [b, cb],
  ] as const) {
    await comando(
      p,
      "criarRegraDeTranscricao",
      ambiente.novoId(),
      null,
      novos({ calendar_id: c.calendario, enabled: false }),
    );
  }
  for (const nome of ["agendasGoogleParaCriar", "regrasDeTranscricao"]) {
    await conferir(a, nome, ca.calendario, cb.calendario);
    await conferir(b, nome, cb.calendario, ca.calendario);
  }
});
it("pesquisarGmail: B pesquisa sua conta e não pesquisa a conta de A", async () => {
  const a = await pessoa(),
    b = await pessoa();
  const ca = await conectar(a, "Mensagem sintética A"),
    cb = await conectar(b, "Mensagem sintética B");
  async function pedir(p: Pessoa, contas: string) {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/pesquisarGmail`, {
        method: "POST",
        headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ texto: "conteúdo sintético", contas }),
      }),
    );
    expect(resposta.status).toBe(200);
    const { request_id: _requestId, ...corpo } = (await resposta.json()) as Record<string, unknown>;
    return corpo;
  }
  expect(JSON.stringify(await pedir(a, ca.conexao))).toContain("Mensagem sintética A");
  expect(JSON.stringify(await pedir(b, cb.conexao))).toContain("Mensagem sintética B");
  expect(await pedir(b, ca.conexao)).toEqual(await pedir(b, ambiente.novoId()));
});

it("itensDoProjeto: cada conta lê somente os próprios vínculos", async () => {
  const a = await pessoa(),
    b = await pessoa();
  async function criar(p: Pessoa, titulo: string) {
    const projeto = ambiente.novoId(),
      vinculo = ambiente.novoId();
    const alvo = await nota(p, titulo);
    await comando(p, "criarProjeto", projeto, null, novos({ name: titulo }));
    await comando(
      p,
      "vincularRegistro",
      vinculo,
      null,
      novos({ project: projeto, kind: "nota", target: alvo }),
    );
    return { projeto, alvo };
  }
  const ca = await criar(a, "Projeto sintético A"),
    cb = await criar(b, "Projeto sintético B");
  for (const [p, propria, alheia] of [
    [a, ca, cb],
    [b, cb, ca],
  ] as const) {
    const propriaResposta = await p.consulta("itensDoProjeto", { id: propria.projeto });
    expect(propriaResposta.status).toBe(200);
    expect(JSON.stringify(propriaResposta.corpo.data)).toContain(propria.alvo);
    const deOutra = await p.consulta("itensDoProjeto", { id: alheia.projeto });
    const inexistente = await p.consulta("itensDoProjeto", { id: ambiente.novoId() });
    expect(deOutra.status).toBe(inexistente.status);
    expect(deOutra.corpo.data).toEqual(inexistente.corpo.data);
  }
});
