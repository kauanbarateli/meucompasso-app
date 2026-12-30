/** TB-CONJUNTO: cliente Swift real contra serviço local e Postgres sintético. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { criarIaSimulada } from "@app/conectores/simulador-ia";
import { aceitar } from "@app/conta/servidor";
import { criarApiDoTimbro, criarReunioesNoServidor } from "@app/reunioes/servidor";
import { criarApi } from "@app/servidor/api";
import { criarIdentidade } from "@app/servidor/identidade";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { OPCOES_DOS_CLIENTES } from "../servidor/aplicativos.ts";
import { fonteDeOcorrenciasDeTranscricao } from "../servidor/fonte-de-transcricao.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { criarResumoComIa } from "../servidor/resumo-ia.ts";

const executar = promisify(execFile);
const conjuntoDisponivel = Boolean(process.env.TB_CONJUNTO_TIMBRO);
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let pessoa: Pessoa;
let online = true;
let cairNoEnvio = false;
let porta = 0;
let identidade: ReturnType<typeof criarIdentidade>;
let api: ReturnType<typeof criarApiDoTimbro>;
let ia: ReturnType<typeof criarResumoComIa>;
let apiPessoa: ReturnType<typeof criarApi>;
let documentoInspecionado = "";

async function pedido(entrada: IncomingMessage): Promise<Request> {
  const partes: Buffer[] = [];
  for await (const parte of entrada) partes.push(Buffer.from(parte));
  const headers = new Headers();
  for (const [nome, valor] of Object.entries(entrada.headers)) {
    if (typeof valor === "string") headers.set(nome, valor);
    else if (valor) for (const item of valor) headers.append(nome, item);
  }
  const body = Buffer.concat(partes);
  return new Request(`${ORIGEM}${entrada.url}`, {
    method: entrada.method ?? "GET",
    headers,
    ...(body.length ? { body } : {}),
  });
}

async function autorizar(p: Request): Promise<Response> {
  const inicio = await identidade.tratarAutorizacao(
    new Request(p.url, { headers: { cookie: pessoa.cookie } }),
    ambiente.relogio.agora(),
  );
  const destino = inicio.headers.get("location");
  if (!destino) throw new Error(`Autorização sem página: ${inicio.status}`);
  const pagina = new URL(destino, ORIGEM);
  const tela = await identidade.tratarAceite(
    new Request(pagina, { headers: { cookie: pessoa.cookie } }),
  );
  const assinatura = (await tela.text()).match(
    /name="permissoes_assinatura" value="([a-f0-9]+)"/,
  )?.[1];
  if (!assinatura) throw new Error(`Aceite sem assinatura: ${tela.status}`);
  const aceite = await identidade.tratarAceite(
    new Request(pagina, {
      method: "POST",
      headers: { cookie: pessoa.cookie, origin: ORIGEM },
      body: new URLSearchParams({ aceitar: "sim", permissoes_assinatura: assinatura }),
    }),
  );
  const retorno = aceite.headers.get("location");
  if (!retorno) throw new Error(`Aceite sem retorno: ${aceite.status}`);
  return new Response(null, { status: 302, headers: { location: retorno } });
}

async function comandoPessoa(nome: string, dados: Record<string, unknown>) {
  const resposta = await apiPessoa.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify(a.envelope(nome, dados)),
    }),
  );
  const json = (await resposta.json()) as { receipt: { result: string; code?: string } };
  if (json.receipt.result !== "applied")
    throw new Error(`${nome}: ${json.receipt.code ?? json.receipt.result}`);
}

async function consultarSugestoes(id: string) {
  const resposta = await apiPessoa.tratar(
    new Request(
      `${ORIGEM}/api/v1/consultas/sugestoesDaReuniao?${new URLSearchParams({ id, estimate: "1" })}`,
      { headers: a.cabecalhos },
    ),
  );
  if (!resposta.ok) throw new Error(`Sugestões: ${resposta.status}`);
  return (
    (await resposta.json()) as {
      data: {
        revision: number;
        version: number | null;
        estimated_cents: number | null;
        status: string;
        items: unknown[];
      };
    }
  ).data;
}

async function conferirAntesDaRetirada(sessao: string) {
  const [linha] = await ambiente.comoAdmin<{ id: string; version: number }>(
    "SELECT id,version FROM drive_transcripts WHERE owner_id=$1 AND content->>'sessionId'=$2",
    [a.titular, sessao],
  );
  if (linha?.version !== 2) throw new Error("Drive não tem a revisão 2 da reunião sintética.");
  documentoInspecionado = linha.id;
  const executor = criarExecutor({
    ...ambiente.fontes,
    modulos: [criarReunioesNoServidor(ia.prever), ia.modulo],
  });
  await executor.executar();
  const indexadas = await ambiente.comoAdmin(
    "SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2",
    [a.titular, linha.id],
  );
  if (!indexadas.length) throw new Error("A reunião sintética não entrou na busca.");
  await comandoPessoa("autorizarFonteDaIa", {
    changes: { source: { next: { module: "arquivos" } }, policy: { next: "teste-conjunto" } },
  });
  const previsao = await consultarSugestoes(linha.id);
  await comandoPessoa("procurarTarefasNaReuniao", {
    entity_id: linha.id,
    changes: {
      revision: { next: previsao.revision },
      search_version: { next: previsao.version },
      estimated_cents: { next: previsao.estimated_cents },
    },
  });
  await executor.executar();
  const prontas = await consultarSugestoes(linha.id);
  if (prontas.status !== "pronto" || prontas.items.length === 0)
    throw new Error("A sugestão sintética não ficou pronta.");
}

async function conferirDepoisDaRetirada() {
  if (!documentoInspecionado) throw new Error("Falta a conferência anterior à retirada.");
  for (const [tabela, coluna] of [
    ["drive_transcripts", "id"],
    ["meeting_search_entries", "transcript_id"],
    ["meeting_suggestion_state", "id"],
    ["meeting_derivatives", "transcript_id"],
  ] as const) {
    const linhas = await ambiente.comoAdmin(
      `SELECT 1 FROM ${tabela} WHERE owner_id=$1 AND ${coluna}=$2`,
      [a.titular, documentoInspecionado],
    );
    if (linhas.length) throw new Error(`${tabela}: dados da reunião retirada ainda existem.`);
  }
}

const servidor = createServer(async (entrada: IncomingMessage, saida: ServerResponse) => {
  try {
    const p = await pedido(entrada);
    const path = new URL(p.url).pathname;
    let resposta: Response;
    if (path === "/__conjunto/conferir-antes") {
      const sessao = new URL(p.url).searchParams.get("sessao");
      if (!sessao) throw new Error("Falta a sessão sintética.");
      await conferirAntesDaRetirada(sessao);
      resposta = Response.json({ ok: true });
    } else if (path === "/__conjunto/conferir-depois") {
      await conferirDepoisDaRetirada();
      resposta = Response.json({ ok: true });
    } else if (path === "/__conjunto/cair") {
      cairNoEnvio = true;
      resposta = Response.json({ ok: true });
    } else if (path.startsWith("/api/v1/timbro/transcripts/") && cairNoEnvio) {
      cairNoEnvio = false;
      online = false;
      saida.destroy();
      return;
    } else if (path === "/__conjunto/offline") {
      online = false;
      resposta = Response.json({ ok: true });
    } else if (path === "/__conjunto/online") {
      online = true;
      resposta = Response.json({ ok: true });
    } else if (path === "/__conjunto/conta-b") {
      pessoa = b;
      resposta = Response.json({ ok: true });
    } else if (path === "/oauth/oauth2/authorize") resposta = await autorizar(p);
    else if (path.startsWith("/oauth/"))
      resposta = await identidade.tratarAutorizacao(p, ambiente.relogio.agora());
    else if (path.startsWith("/api/v1/timbro/"))
      resposta = online
        ? await api.tratar(p)
        : Response.json({ code: "indisponivel" }, { status: 503 });
    else resposta = new Response(null, { status: 404 });
    saida.writeHead(resposta.status, Object.fromEntries(resposta.headers));
    saida.end(Buffer.from(await resposta.arrayBuffer()));
  } catch (error) {
    console.error("Bancada sintética:", error);
    saida.writeHead(500);
    saida.end();
  }
});

beforeAll(async () => {
  if (!conjuntoDisponivel) return;
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
  identidade = criarIdentidade({
    conexoes: ambiente.banco.conexoes,
    segredo: ambiente.fontes.chave,
    origem: ORIGEM,
    ...OPCOES_DOS_CLIENTES,
  });
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  pessoa = a;
  await aceitar(ambiente.banco, a.titular, textosAtuais());
  await aceitar(ambiente.banco, b.titular, textosAtuais());
  const conexao = ambiente.novoId(),
    calendario = ambiente.novoId(),
    evento = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google','sintetica','Sintética',now(),now(),'web')",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO connection_permissions (owner_id,connection_id,permission) VALUES ($1,$2,'consultar_eventos')",
    [a.titular, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel) VALUES ($1,$2,$3,'calendario','Trabalho',true,now(),'web')",
    [a.titular, calendario, conexao],
  );
  await ambiente.comoAdmin(
    "INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,start_zone,end_zone,ical_uid,changed_at) VALUES ($1,$2,$3,'evento','Reunião sintética','2026-03-16T13:59:00Z','2026-03-16T14:30:00Z','UTC','UTC','sintetico',now())",
    [a.titular, evento, calendario],
  );
  const regra = ambiente.novoId();
  const criar = await a.comando("criarRegraDeTranscricao", {
    entity_id: regra,
    changes: { calendar_id: { next: calendario }, enabled: { next: false } },
  });
  expect(criar.corpo.receipt.result).toBe("applied");
  const ligar = await a.comando("alterarRegraDeTranscricao", {
    entity_id: regra,
    observed_version: 1,
    changes: { enabled: { seen: false, next: true } },
  });
  expect(ligar.corpo.receipt.result).toBe("applied");
  ia = criarResumoComIa({
    banco: ambiente.banco,
    conta: CONTA,
    aceitesExigidos: {},
    relogio: ambiente.relogio,
    ids: ambiente.fontes.ids,
    configuracao: {
      fornecedor: "Simulador",
      retencao: "Nenhuma",
      politica: "teste-conjunto",
      tetoEmCentavos: 10,
      provedor: criarIaSimulada(),
    },
  });
  apiPessoa = criarApi({
    ...ambiente.fontes,
    modulos: [
      ...MODULOS.filter(({ id }) => id !== "reunioes" && id !== "assistente"),
      criarReunioesNoServidor(ia.prever),
      ia.modulo,
    ],
  });
  api = criarApiDoTimbro(
    { ...ambiente.fontes, sessoes: identidade },
    {
      fonteDeOcorrencias: fonteDeOcorrenciasDeTranscricao,
      aoChegarTranscricao: ia.aoChegarTranscricao,
    },
  );
  await new Promise<void>((resolve) => servidor.listen(0, "127.0.0.1", resolve));
  porta = (servidor.address() as AddressInfo).port;
});
afterAll(async () => {
  if (!conjuntoDisponivel) return;
  await new Promise<void>((resolve) => servidor.close(() => resolve()));
  await ambiente?.fechar();
});

it.skipIf(!conjuntoDisponivel)(
  "pareia e envia pelo cliente real, com revisão, retirada, calendário e troca de conta",
  async () => {
    const raiz = process.env.TB_CONJUNTO_TIMBRO;
    if (!raiz) throw new Error("Informe a pasta isolada do Timbro por TB_CONJUNTO_TIMBRO.");
    const swift = await executar(
      "swift",
      [
        "test",
        "--package-path",
        "Packages/TimbroKit",
        "--jobs",
        "4",
        "--disable-automatic-resolution",
        "--filter",
        "JointPublicationTests",
      ],
      {
        cwd: raiz,
        timeout: 180_000,
        maxBuffer: 2_000_000,
        env: { ...process.env, TB_CONJUNTO_ORIGEM: `http://127.0.0.1:${porta}` },
      },
    );
    expect(swift.stdout).toContain("1 test in 1 suite passed");
    const transcricoes = await ambiente.comoAdmin<{ id: string; version: number }>(
      "SELECT id,version FROM drive_transcripts WHERE owner_id=$1 ORDER BY id",
      [a.titular],
    );
    expect(transcricoes).toHaveLength(3);
    expect(
      await ambiente.comoAdmin("SELECT id FROM drive_transcripts WHERE owner_id=$1", [b.titular]),
    ).toEqual([]);
    await criarExecutor({
      ...ambiente.fontes,
      modulos: [criarReunioesNoServidor(ia.prever), ia.modulo],
    }).executar();
    const indexadas = await ambiente.comoAdmin(
      "SELECT id FROM meeting_search_entries WHERE owner_id=$1",
      [a.titular],
    );
    expect(indexadas.length).toBeGreaterThan(0);
    for (const { id } of transcricoes) {
      const sugestoes = await a.consulta("sugestoesDaReuniao", { id });
      expect(sugestoes.status).toBe(200);
    }
    // A concessão sintética recebe um código real e o banco de teste o faz vencer.
    pessoa = a;
    const verificador = "v".repeat(64);
    const retorno = "http://127.0.0.1:45001/retorno";
    const parametros = new URLSearchParams({
      response_type: "code",
      client_id: "timbro",
      redirect_uri: retorno,
      scope: "openid offline_access",
      state: "estado-sintetico",
      code_challenge: createHash("sha256").update(verificador).digest("base64url"),
      code_challenge_method: "S256",
    });
    const autorizado = await autorizar(
      new Request(`${ORIGEM}/oauth/oauth2/authorize?${parametros}`),
    );
    const codigo = new URL(autorizado.headers.get("location") ?? "").searchParams.get("code");
    expect(codigo).toBeTruthy();
    await ambiente.comoAdmin(
      `UPDATE identity."verification" SET "expiresAt" = clock_timestamp() - interval '1 second'`,
    );
    const vencido = await identidade.tratarAutorizacao(
      new Request(`${ORIGEM}/oauth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: "timbro",
          grant_type: "authorization_code",
          code: codigo ?? "",
          redirect_uri: retorno,
          code_verifier: verificador,
          installation_id: "a".repeat(43),
          device_name: "Mac sintético",
          app_version: "1.0.0",
        }),
      }),
      ambiente.relogio.agora(),
    );
    expect(vencido.status).toBe(400);
  },
  240_000,
);
