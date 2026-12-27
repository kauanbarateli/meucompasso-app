/**
 * O Google por trás dos arquivos escolhidos: a tela do projeto não espera por ele, o acesso
 * recusado ou vencido é renovado sem derrubar a conta, e a referência volta quando ela volta.
 */
import type { Id } from "@app/base/identificadores";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { contaNoServidor } from "@app/conta/servidor";
import { criarProjetosNoServidor } from "@app/projetos/servidor";
import { type Api, criarApi } from "@app/servidor/api";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { ORIGEM } from "@app/testes/ambiente";
import { afterEach, beforeEach, expect, it } from "vitest";
import { exigidos } from "../../legal/textos.ts";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

let bancada: Bancada;
let api: Api;
let google: ReturnType<typeof criarGoogleSimulado>;
/** Como o Drive responde à leitura de um arquivo. */
let drive: "responde" | "mudo" | "recusa_o_acesso" | "pede_espera";
let perguntas: number;
/** Os acessos com que o Drive foi chamado, e o que ele passou a recusar. */
let acessos: string[];
let recusado: string | null;
/** Roda dentro da próxima chamada, antes da resposta. */
let durante: (() => Promise<void>) | null;

beforeEach(async () => {
  drive = "responde";
  perguntas = 0;
  acessos = [];
  recusado = null;
  durante = null;
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  const transporte = async (pedido: Request): Promise<Response> => {
    const url = new URL(pedido.url);
    if (!url.pathname.startsWith("/drive/v3/files/")) return google.transportar(pedido);
    perguntas++;
    const acesso = pedido.headers.get("authorization") ?? "";
    acessos.push(acesso);
    // Quem chegou primeiro, mesmo que a resposta dele saia depois.
    if (drive === "recusa_o_acesso") recusado ??= acesso;
    const antes = durante;
    durante = null;
    await antes?.();
    if (drive === "mudo")
      return new Promise((_, falhar) =>
        pedido.signal.addEventListener("abort", () => falhar(pedido.signal.reason)),
      );
    // Só o acesso que o Drive viu primeiro deixou de valer: o renovado passa.
    if (drive === "recusa_o_acesso" && acesso === recusado)
      return new Response(null, { status: 401 });
    if (drive === "pede_espera")
      return Response.json(
        { error: { errors: [{ reason: "userRateLimitExceeded" }] } },
        { status: 403 },
      );
    return Response.json({
      id: url.pathname.split("/").at(-1),
      name: "Sintético",
      mimeType: "text/plain",
      trashed: false,
    });
  };
  bancada = await montarBancada(undefined, [
    provedorDoGoogle(
      google,
      transporte,
      {
        cliente: "sintetico",
        segredo: "sintetico",
        retorno: `${ORIGEM}/api/conexoes/google/seletor/retorno`,
      },
      true,
    ),
  ]);
  const modulos: ModuloNoServidor[] = [contaNoServidor, bancada.conexoes.modulo];
  modulos.push(criarProjetosNoServidor({ modulos: () => modulos }));
  api = criarApi({ ...bancada.ambiente.fontes, aceitesExigidos: exigidos(), modulos });
});
afterEach(() => bancada?.fechar());

async function autorizar(
  pessoa: Pessoa,
  identidade: string,
  conexao?: Id,
  finalidade?: "drive" | "drive_amplo",
) {
  const endereco = await bancada.abrir(pessoa, "google", conexao, finalidade);
  const fim = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(endereco, { conta: conta(identidade) }),
  );
  if (!fim.conexao) throw new Error("Conexão ausente.");
  return fim.conexao;
}

async function comDrive(pessoa: Pessoa, identidade: string) {
  const conexao = await autorizar(pessoa, identidade);
  await autorizar(pessoa, identidade, conexao, "drive");
  await autorizar(pessoa, identidade, conexao, "drive_amplo");
  return conexao;
}

async function lida(pessoa: Pessoa, conexao: Id) {
  const item = (await bancada.contas(pessoa)).conexoes.find(({ id }) => id === conexao);
  if (!item) throw new Error("Conexão ausente.");
  return item;
}

async function comando(
  pessoa: Pessoa,
  command: string,
  entity_id: Id,
  changes: object,
  observed_version: number | null = null,
) {
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGEM,
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        command,
        operation_id: bancada.ambiente.novoId(),
        entity_id,
        observed_version,
        after: null,
        created_at: bancada.ambiente.relogio.agora(),
        changes,
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
}

async function consultar(pessoa: Pessoa, caminho: string) {
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/${caminho}`, {
      headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular },
    }),
  );
  return resposta.json();
}

/** Um projeto com um arquivo do Drive ligado a ele. */
async function projetoComArquivo(pessoa: Pessoa, conexao: Id) {
  const [arquivo, projeto] = [bancada.ambiente.novoId(), bancada.ambiente.novoId()];
  await comando(pessoa, "registrarArquivoGoogle", arquivo, {
    connection_id: { next: conexao },
    external_id: { next: "arquivo-a" },
  });
  await comando(pessoa, "criarProjeto", projeto, { name: { next: "Projeto sintético" } });
  await comando(pessoa, "vincularRegistro", bancada.ambiente.novoId(), {
    project: { next: projeto },
    kind: { next: "arquivo_google" },
    target: { next: arquivo },
  });
  return projeto;
}

const grupo = (item: object) => [
  expect.objectContaining({ tipo: "arquivo_google", itens: [expect.objectContaining(item)] }),
];

it("com o Google mudo, o projeto responde sem ele, e o pedido do nome desiste no prazo", async () => {
  const pessoa = await bancada.pessoa();
  const projeto = await projetoComArquivo(pessoa, await comDrive(pessoa, "origem-a"));
  drive = "mudo";
  perguntas = 0;

  const tela = await consultar(pessoa, `itensDoProjeto?id=${projeto}`);
  expect(tela.data.grupos).toEqual(grupo({ indisponivel: null }));
  expect(perguntas).toBe(0);

  const nomes = await consultar(pessoa, `itensDoProjeto?id=${projeto}&fora=sim`);
  expect(nomes.data.grupos).toEqual(grupo({ titulo: null, indisponivel: "sem_acesso" }));
  expect(perguntas).toBe(1);
});

const itensDeFora = (pessoa: Pessoa, projeto: Id) =>
  consultar(pessoa, `itensDoProjeto?id=${projeto}&fora=sim`);

const situacaoNoBanco = (pessoa: Pessoa, conexao: Id) =>
  bancada.ambiente.comoAdmin("SELECT status, reason FROM connections WHERE owner_id=$1 AND id=$2", [
    pessoa.titular,
    conexao,
  ]);

async function filaEmDia() {
  await bancada.executor.executar();
  await bancada.executor.executar();
}

/** Um evento já copiado, para conferir que a Agenda não some. */
async function eventoNaAgenda(pessoa: Pessoa, conexao: Id) {
  const [calendario, evento] = [bancada.ambiente.novoId(), bancada.ambiente.novoId()];
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel)
     VALUES ($1,$2,$3,'calendario','Agenda',true,now(),'web')`,
    [pessoa.titular, calendario, conexao],
  );
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,attendees,attendees_verified,changed_at)
     VALUES ($1,$2,$3,'evento','Encontro','2026-12-27T12:00Z','2026-12-27T13:00Z','[]'::jsonb,true,now())`,
    [pessoa.titular, evento, calendario],
  );
}

it("o acesso que o Drive recusa é renovado pela fila, sem derrubar a conta", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await comDrive(pessoa, "origem-a");
  const projeto = await projetoComArquivo(pessoa, conexao);
  await eventoNaAgenda(pessoa, conexao);
  drive = "recusa_o_acesso";
  acessos = [];

  await itensDeFora(pessoa, projeto);

  expect(await situacaoNoBanco(pessoa, conexao)).toEqual([{ status: "active", reason: null }]);
  expect(JSON.stringify(await consultar(pessoa, `eventosDoGoogle?conexao=${conexao}`))).toContain(
    "Encontro",
  );

  await filaEmDia();
  const depois = await itensDeFora(pessoa, projeto);

  expect(depois.data.grupos).toEqual(grupo({ titulo: "Sintético", indisponivel: null }));
  expect(acessos.at(-1)).not.toBe(acessos[0]);
});

it("a renovação recusada é que pede reconexão", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await comDrive(pessoa, "origem-a");
  const projeto = await projetoComArquivo(pessoa, conexao);
  google.perder("origem-a", "revogada");
  drive = "recusa_o_acesso";

  await itensDeFora(pessoa, projeto);
  await filaEmDia();

  // A lista de contas não conta o motivo quando o serviço é o Google: ele fica só no banco.
  expect(await lida(pessoa, conexao)).toMatchObject({
    situacao: "precisa_reconectar",
    motivo: null,
  });
  expect(await situacaoNoBanco(pessoa, conexao)).toMatchObject([{ reason: "revoked" }]);
});

it("o acesso vencido é renovado antes da chamada", async () => {
  const pessoa = await bancada.pessoa();
  const projeto = await projetoComArquivo(pessoa, await comDrive(pessoa, "origem-a"));
  const antigo = acessos.at(-1);
  acessos = [];
  bancada.ambiente.relogio.avancar(2 * 60 * 60_000);

  const nomes = await itensDeFora(pessoa, projeto);

  expect(nomes.data.grupos).toEqual(grupo({ titulo: "Sintético", indisponivel: null }));
  expect(acessos).toHaveLength(1);
  expect(acessos[0]).not.toBe(antigo);
  expect(google.chamadas.renovar).toBe(1);
});

it("o acesso trocado durante a chamada não é renovado de novo", async () => {
  const pessoa = await bancada.pessoa();
  const projeto = await projetoComArquivo(pessoa, await comDrive(pessoa, "origem-a"));
  drive = "recusa_o_acesso";
  durante = async () => {
    bancada.ambiente.relogio.avancar(2 * 60 * 60_000);
    await itensDeFora(pessoa, projeto);
  };

  await itensDeFora(pessoa, projeto);

  expect(google.chamadas.renovar).toBe(1);
  const pendentes = await bancada.ambiente.comoAdmin<{ run_at: Date }>(
    "SELECT run_at FROM jobs WHERE owner_id=$1 AND entity_type='renovarConexao' AND status='pending'",
    [pessoa.titular],
  );
  const agora = Date.parse(bancada.ambiente.relogio.agora());
  expect(pendentes.map(({ run_at }) => run_at.getTime() > agora)).toEqual([true]);
});

it("quem o Google não respondeu continua na lista de escolha, e a lista diz", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await comDrive(pessoa, "origem-a");
  const [arquivo, projeto] = [bancada.ambiente.novoId(), bancada.ambiente.novoId()];
  await comando(pessoa, "registrarArquivoGoogle", arquivo, {
    connection_id: { next: conexao },
    external_id: { next: "arquivo-a" },
  });
  await comando(pessoa, "criarProjeto", projeto, { name: { next: "Projeto sintético" } });
  drive = "mudo";

  const escolha = await consultar(pessoa, `registrosVinculaveis?id=${projeto}&tipo=arquivo_google`);

  expect(JSON.stringify(escolha.data)).toContain(arquivo);
  expect(JSON.stringify(escolha.data)).toContain("O Google não respondeu");
});

it("o limite de chamadas pede espera e não derruba a conta", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await comDrive(pessoa, "origem-a");
  const projeto = await projetoComArquivo(pessoa, conexao);
  drive = "pede_espera";

  expect(await consultar(pessoa, `itensDoProjeto?id=${projeto}&fora=sim`)).toMatchObject({
    error: {
      code: "indisponivel",
      message: "O Google pediu para esperar um pouco. Tente de novo.",
    },
  });
  expect((await lida(pessoa, conexao)).situacao).not.toBe("precisa_reconectar");
});

it("desconectar solta o arquivo e diz o que fazer; a mesma conta o religa", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await comDrive(pessoa, "origem-a");
  const projeto = await projetoComArquivo(pessoa, conexao);
  await comando(
    pessoa,
    "desconectarServico",
    conexao,
    { connected: { seen: true, next: false } },
    (await lida(pessoa, conexao)).version,
  );
  const itens = () => itensDeFora(pessoa, projeto);
  const orientado = grupo({
    indisponivel: "sem_acesso",
    situacao: "Conecte a conta Google usada para escolher este arquivo",
  });
  // Desde o clique, antes de a revogação acabar: nenhum endereço na tela.
  expect((await itens()).data.grupos).toEqual(orientado);
  expect((await consultar(pessoa, `itensDoProjeto?id=${projeto}`)).data.grupos).toEqual(orientado);

  await bancada.executor.executar();
  bancada.ambiente.relogio.avancar(60_000);
  await bancada.executor.executar();
  expect((await itens()).data.grupos).toEqual(orientado);

  // Outra conta Google da mesma pessoa não herda a referência.
  await comDrive(pessoa, "origem-b");
  expect((await itens()).data.grupos).toEqual(orientado);

  await comDrive(pessoa, "origem-a");
  expect((await itens()).data.grupos).toEqual(grupo({ titulo: "Sintético", indisponivel: null }));
});

it("o resumo da mesma conta Google é diferente para cada titular, e nunca o número", async () => {
  const resumos: string[] = [];
  for (const pessoa of [await bancada.pessoa(), await bancada.pessoa()]) {
    const conexao = await comDrive(pessoa, "origem-a");
    await projetoComArquivo(pessoa, conexao);
    await comando(
      pessoa,
      "desconectarServico",
      conexao,
      { connected: { seen: true, next: false } },
      (await lida(pessoa, conexao)).version,
    );
    await bancada.executor.executar();
    bancada.ambiente.relogio.avancar(60_000);
    await bancada.executor.executar();
    const [guardado] = await bancada.ambiente.comoAdmin<{ resumo: Buffer }>(
      "SELECT google_identity_hash AS resumo FROM google_drive_items WHERE owner_id=$1",
      [pessoa.titular],
    );
    expect(guardado?.resumo).toHaveLength(32);
    expect(guardado?.resumo.toString("latin1")).not.toContain("origem-a");
    resumos.push(guardado?.resumo.toString("hex") ?? "");
  }
  expect(new Set(resumos).size).toBe(2);
});
