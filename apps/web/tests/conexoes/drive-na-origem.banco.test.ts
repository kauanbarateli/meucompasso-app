/**
 * O Google por trás dos arquivos escolhidos: a tela do projeto não espera por ele, a recusa dele
 * pede reconexão ou espera, e a referência volta quando a mesma conta volta.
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

beforeEach(async () => {
  drive = "responde";
  perguntas = 0;
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  const transporte = async (pedido: Request): Promise<Response> => {
    const url = new URL(pedido.url);
    if (!url.pathname.startsWith("/drive/v3/files/")) return google.transportar(pedido);
    perguntas++;
    if (drive === "mudo")
      return new Promise((_, falhar) =>
        pedido.signal.addEventListener("abort", () => falhar(pedido.signal.reason)),
      );
    if (drive === "recusa_o_acesso") return new Response(null, { status: 401 });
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

it("o Drive que recusa o acesso deixa a conta pedindo reconexão", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await comDrive(pessoa, "origem-a");
  const projeto = await projetoComArquivo(pessoa, conexao);
  drive = "recusa_o_acesso";

  await consultar(pessoa, `itensDoProjeto?id=${projeto}&fora=sim`);

  // A lista de contas não conta o motivo quando o serviço é o Google: ele fica só no banco.
  expect(await lida(pessoa, conexao)).toMatchObject({
    situacao: "precisa_reconectar",
    motivo: null,
  });
  expect(
    await bancada.ambiente.comoAdmin("SELECT reason FROM connections WHERE owner_id=$1 AND id=$2", [
      pessoa.titular,
      conexao,
    ]),
  ).toEqual([{ reason: "refused" }]);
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
  await bancada.executor.executar();
  bancada.ambiente.relogio.avancar(60_000);
  await bancada.executor.executar();

  const itens = () => consultar(pessoa, `itensDoProjeto?id=${projeto}&fora=sim`);
  const orientado = grupo({
    indisponivel: "sem_acesso",
    situacao: "Conecte a conta Google usada para escolher este arquivo",
  });
  expect((await itens()).data.grupos).toEqual(orientado);

  // Outra conta Google da mesma pessoa não herda a referência.
  await comDrive(pessoa, "origem-b");
  expect((await itens()).data.grupos).toEqual(orientado);

  await comDrive(pessoa, "origem-a");
  expect((await itens()).data.grupos).toEqual(grupo({ titulo: "Sintético", indisponivel: null }));

  const [guardado] = await bancada.ambiente.comoAdmin<{ google_identity: string }>(
    "SELECT google_identity FROM google_drive_items WHERE owner_id=$1",
    [pessoa.titular],
  );
  expect(guardado?.google_identity).not.toContain("@");
});
