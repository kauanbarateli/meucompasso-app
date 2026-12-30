import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { respostaDaBusca } from "@app/busca/contrato";
import { criarBuscaNoServidor } from "@app/busca/servidor";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { type ContaSintetica, criarDriveSimulado } from "@app/conectores/google/simulador-drive";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { contaNoServidor } from "@app/conta/servidor";
import { criarProjetosNoServidor } from "@app/projetos/servidor";
import { criarApi } from "@app/servidor/api";
import type { Contexto, ModuloNoServidor } from "@app/servidor/modulo";
import { ORIGEM } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { exigidos } from "../../legal/textos.ts";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
let drive: ReturnType<typeof criarDriveSimulado>;
let durante: (() => Promise<void>) | null;
const FAKE_RETORNO = `${ORIGEM}/api/conexoes/google/seletor/retorno`;

beforeEach(async () => {
  durante = null;
  const contas: ContaSintetica[] = [];
  drive = criarDriveSimulado(contas);
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  const autorizador = {
    ...google,
    async trocar(...args: Parameters<typeof google.trocar>) {
      const concessao = await google.trocar(...args);
      if (concessao.situacao === "concedido") {
        const id = `arquivo-${concessao.identidade.id}`;
        contas.push({
          acesso: concessao.acesso,
          amplo: true,
          selecionados: [id],
          arquivos: [{ id, nome: "Sintético", tipo: "text/plain", pasta: "root", unidade: null }],
          unidades: [],
        });
      }
      return concessao;
    },
  };
  const transporte = async (pedido: Request) => {
    const url = new URL(pedido.url);
    if (url.hostname === "oauth2.googleapis.com")
      return Response.json({ access_token: "token-descartado" });
    if (url.pathname.startsWith("/drive/v3/")) {
      const resposta = await drive.transportar(pedido);
      if (durante) {
        const acao = durante;
        durante = null;
        await acao();
      }
      return resposta;
    }
    return google.transportar(pedido);
  };
  bancada = await montarBancada(undefined, [
    provedorDoGoogle(
      autorizador,
      transporte,
      {
        cliente: "sintetico",
        segredo: "sintetico",
        retorno: FAKE_RETORNO,
      },
      true,
    ),
  ]);
});
afterEach(() => bancada?.fechar());

async function conectarDrive(pessoa: Pessoa, identidade = "a"): Promise<Id> {
  const endereco = await bancada.abrir(pessoa, "google");
  const conectado = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(endereco, { conta: conta(identidade) }),
  );
  if (!conectado.conexao) throw new Error("Conexão ausente.");
  const resposta = await bancada.iniciarNaApi(
    pessoa,
    "google",
    conectado.conexao,
    undefined,
    "drive",
  );
  const url = ((await resposta.json()) as { data: { endereco: string } }).data.endereco;
  await bancada.concluir(pessoa, "google", google.decidir(url, { conta: conta(identidade) }));
  return conectado.conexao;
}
async function abrir(pessoa: Pessoa, conexao: Id) {
  const resposta = await bancada.abrirSeletorNaApi(pessoa, conexao);
  expect(resposta.status).toBe(200);
  const endereco = ((await resposta.json()) as { data: { endereco: string } }).data.endereco;
  const estado = new URL(endereco).searchParams.get("state");
  if (!estado) throw new Error("Faltou estado.");
  const volta = new URL(FAKE_RETORNO);
  volta.searchParams.set("state", estado);
  volta.searchParams.set("code", "codigo-sintetico");
  volta.searchParams.set("picked_file_ids", "arquivo-b,arquivo-a");
  return { estado, volta: volta.href };
}
const linhas = (pessoa: Pessoa) =>
  bancada.ambiente.comoAdmin<{ external_id: string }>(
    "SELECT external_id FROM google_drive_items WHERE owner_id=$1 ORDER BY external_id",
    [pessoa.titular],
  );

it("state é resumido, pertence à sessão e vale uma vez; seleção de outra conta não é aceita", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const conexao = await conectarDrive(a);
  const { estado, volta } = await abrir(a, conexao);
  const guardados = await bancada.ambiente.comoAdmin<{ state_hash: Buffer }>(
    "SELECT state_hash FROM connection_requests WHERE owner_id=$1 AND service='google_drive_seletor'",
    [a.titular],
  );
  expect(guardados).toHaveLength(1);
  expect(guardados[0]?.state_hash.toString()).not.toContain(estado);
  await bancada.voltarSeletorNaApi(b, volta);
  expect(await linhas(a)).toEqual([]);
  const recebido = await bancada.voltarSeletorNaApi(a, volta);
  expect(recebido.status).toBe(303);
  expect(recebido.headers.get("location")).toBe(`${ORIGEM}/drive#selecao-parcial`);
  expect(await linhas(a)).toEqual([{ external_id: "arquivo-a" }]);
  await bancada.voltarSeletorNaApi(a, volta);
  expect(await linhas(a)).toEqual([{ external_id: "arquivo-a" }]);
  expect(await linhas(b)).toEqual([]);
});

it("as rotas do seletor não usam conexão nem estado de outra conta", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const conexao = await conectarDrive(b);
  const { volta } = await abrir(b, conexao);
  const inexistente = bancada.ambiente.novoId();
  const voltaAusente = new URL(volta);
  voltaAusente.searchParams.set("state", "z".repeat(43));
  const pedidos = () =>
    bancada.ambiente.comoAdmin(
      "SELECT * FROM connection_requests WHERE owner_id = $1 ORDER BY id",
      [b.titular],
    );
  const antes = { itens: await linhas(b), pedidos: await pedidos() };
  vi.doMock("../../servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../../servidor/montagem.ts")>()),
    montagem: () => ({ rotasDeConexao: bancada.rotas }),
  }));
  try {
    const autorizacao = await import("../../app/api/conexoes/google/seletor/autorizar/route.ts");
    const retorno = await import("../../app/api/conexoes/google/seletor/retorno/route.ts");
    const iniciar = (id: Id) =>
      autorizacao.POST(
        new Request(`${ORIGEM}/api/conexoes/google/seletor/autorizar`, {
          method: "POST",
          headers: {
            cookie: a.cookie,
            origin: ORIGEM,
            "x-app-account": a.titular,
            "content-type": "application/json",
          },
          body: JSON.stringify({ conexao: id }),
        }),
      );
    const alheia = await iniciar(conexao);
    const ausente = await iniciar(inexistente);
    expect(alheia.status).toBe(ausente.status);
    expect(await alheia.text()).toBe(await ausente.text());
    const voltar = (url: string) =>
      retorno.GET(new Request(url, { headers: { cookie: a.cookie } }));
    const estadoAlheio = await voltar(volta);
    const estadoAusente = await voltar(voltaAusente.href);
    expect(estadoAlheio.status).toBe(estadoAusente.status);
    expect(estadoAlheio.headers.get("location")).toBe(estadoAusente.headers.get("location"));
    expect(await estadoAlheio.text()).toBe(await estadoAusente.text());
    expect({ itens: await linhas(b), pedidos: await pedidos() }).toEqual(antes);
    expect((await bancada.voltarSeletorNaApi(b, volta)).status).toBe(303);
    expect(await linhas(b)).toEqual([{ external_id: "arquivo-a" }]);
  } finally {
    vi.doUnmock("../../servidor/montagem.ts");
  }
});

it("se a geração muda durante a consulta, não grava a escolha", async () => {
  const a = await bancada.pessoa();
  const conexao = await conectarDrive(a);
  const { volta } = await abrir(a, conexao);
  const lida = (await bancada.contas(a)).conexoes.find((item) => item.id === conexao);
  if (!lida) throw new Error("Conexão ausente.");
  durante = async () => {
    const resposta = await bancada.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: {
          cookie: a.cookie,
          origin: ORIGEM,
          "x-app-account": a.titular,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          contract: "sync/v1",
          command: "desligarDriveDoGoogle",
          operation_id: bancada.ambiente.novoId(),
          entity_id: conexao,
          observed_version: lida.version,
          after: null,
          created_at: bancada.ambiente.relogio.agora(),
          changes: { drive_enabled: { seen: true, next: false } },
        }),
      }),
    );
    expect((await resposta.json()).receipt.result).toBe("applied");
  };
  await bancada.voltarSeletorNaApi(a, volta);
  expect(await linhas(a)).toEqual([]);
});

it("o estado vence em dez minutos e outra sessão do mesmo titular não o consome", async () => {
  const a = await bancada.pessoa();
  const outraSessao = await a.entrarDeNovo();
  const conexao = await conectarDrive(a);
  const { volta } = await abrir(a, conexao);
  await bancada.voltarSeletorNaApi(outraSessao, volta);
  expect(await linhas(a)).toEqual([]);
  bancada.ambiente.relogio.avancar(10 * 60_000);
  await bancada.voltarSeletorNaApi(a, volta);
  expect(await linhas(a)).toEqual([]);
});

it("retornos concorrentes só publicam uma escolha", async () => {
  const a = await bancada.pessoa();
  const conexao = await conectarDrive(a);
  const { volta } = await abrir(a, conexao);
  await Promise.all([bancada.voltarSeletorNaApi(a, volta), bancada.voltarSeletorNaApi(a, volta)]);
  expect(await linhas(a)).toEqual([{ external_id: "arquivo-a" }]);
  const pedidos = await bancada.ambiente.comoAdmin(
    "SELECT id FROM connection_requests WHERE owner_id=$1 AND service='google_drive_seletor'",
    [a.titular],
  );
  expect(pedidos).toEqual([]);
});

it("três contas da mesma pessoa só guardam arquivos acessíveis à conexão escolhida", async () => {
  const pessoa = await bancada.pessoa();
  for (const identidade of ["a", "b", "c"]) {
    const conexao = await conectarDrive(pessoa, identidade);
    const { volta } = await abrir(pessoa, conexao);
    const retorno = new URL(volta);
    retorno.searchParams.set("picked_file_ids", "arquivo-a,arquivo-b,arquivo-c");
    await bancada.voltarSeletorNaApi(pessoa, retorno.href);
  }
  expect(await linhas(pessoa)).toEqual([
    { external_id: "arquivo-a" },
    { external_id: "arquivo-b" },
    { external_id: "arquivo-c" },
  ]);
  const origens = await bancada.ambiente.comoAdmin<{ external_id: string; origem: string }>(
    `SELECT d.external_id, c.external_id AS origem FROM google_drive_items d
     JOIN connections c ON c.owner_id = d.owner_id AND c.id = d.connection_id
     WHERE d.owner_id = $1 ORDER BY d.external_id`,
    [pessoa.titular],
  );
  expect(origens).toEqual([
    { external_id: "arquivo-a", origem: "a" },
    { external_id: "arquivo-b", origem: "b" },
    { external_id: "arquivo-c", origem: "c" },
  ]);
});

it("exportação e exclusão incluem só as referências do titular", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const conexaoA = await conectarDrive(a);
  const conexaoB = await conectarDrive(b);
  await bancada.voltarSeletorNaApi(a, (await abrir(a, conexaoA)).volta);
  await bancada.voltarSeletorNaApi(b, (await abrir(b, conexaoB)).volta);
  const executar = <T>(pessoa: Pessoa, trabalho: (contexto: Contexto) => Promise<T>) =>
    bancada.ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      trabalho({
        banco,
        titular: pessoa.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      }),
    );
  const dados = await executar(a, bancada.conexoes.modulo.dadosDaConta.exportar);
  expect(dados).toMatchObject({
    arquivos_google: [{ external_id: "arquivo-a", connection_id: conexaoA }],
  });
  expect(JSON.stringify(dados)).not.toContain(conexaoB);
  await executar(a, bancada.conexoes.prepararExclusao);
  await bancada.executor.executar();
  await executar(a, async (contexto) => {
    await sql`SET LOCAL ROLE app_eraser`.execute(contexto.banco);
    await bancada.conexoes.modulo.dadosDaConta.excluirDoTitular(contexto);
  });
  expect(await linhas(a)).toEqual([]);
  expect(await linhas(b)).toEqual([{ external_id: "arquivo-a" }]);
});

it("o arquivo selecionado entra em projeto pela porta de tipos vinculáveis", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectarDrive(pessoa);
  await bancada.voltarSeletorNaApi(pessoa, (await abrir(pessoa, conexao)).volta);
  const [arquivo] = await bancada.ambiente.comoAdmin<{ id: string }>(
    "SELECT id FROM google_drive_items WHERE owner_id=$1",
    [pessoa.titular],
  );
  if (!arquivo) throw new Error("Arquivo não selecionado.");
  const modulos: ModuloNoServidor[] = [contaNoServidor, bancada.conexoes.modulo];
  modulos.push(criarProjetosNoServidor({ modulos: () => modulos }));
  const api = criarApi({ ...bancada.ambiente.fontes, aceitesExigidos: exigidos(), modulos });
  async function comando(nome: string, entity_id: string, changes: object) {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: {
          cookie: pessoa.cookie,
          origin: ORIGEM,
          "x-app-account": pessoa.titular,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          contract: "sync/v1",
          command: nome,
          operation_id: bancada.ambiente.novoId(),
          entity_id,
          observed_version: null,
          after: null,
          created_at: bancada.ambiente.relogio.agora(),
          changes,
        }),
      }),
    );
    expect((await resposta.json()).receipt.result).toBe("applied");
  }
  const projeto = bancada.ambiente.novoId();
  await comando("criarProjeto", projeto, { name: { next: "Projeto sintético" } });
  await comando("vincularRegistro", bancada.ambiente.novoId(), {
    project: { next: projeto },
    kind: { next: "arquivo_google" },
    target: { next: arquivo.id },
  });
  const itens = async (fora = "") => {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/itensDoProjeto?id=${projeto}${fora}`, {
        headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular },
      }),
    );
    return (await resposta.json()).data;
  };
  // A leitura da tela não pergunta ao Google: ela marca o grupo que tem nome para buscar.
  expect((await itens()).grupos).toEqual([
    expect.objectContaining({ tipo: "arquivo_google", deFora: true }),
  ]);
  expect((await itens("&fora=sim")).grupos).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        tipo: "arquivo_google",
        itens: [expect.objectContaining({ titulo: "Sintético", indisponivel: null })],
      }),
    ]),
  );
});

it("a navegação ampla exige concessão por conta e só lê o simulador", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectarDrive(pessoa);
  async function navegar() {
    const resposta = await bancada.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/navegarDriveGoogle`, {
        method: "POST",
        headers: {
          cookie: pessoa.cookie,
          origin: ORIGEM,
          "x-app-account": pessoa.titular,
          "content-type": "application/json",
        },
        body: JSON.stringify({ conexao, nome: "Sintético" }),
      }),
    );
    return resposta.json();
  }
  // Sem a concessão, a consulta não existe para esta conta: o serviço não responde `data` nulo.
  expect(await navegar()).toMatchObject({ error: { code: "nao_encontrado" } });
  const resposta = await bancada.iniciarNaApi(pessoa, "google", conexao, undefined, "drive_amplo");
  expect(resposta.status).toBe(200);
  const endereco = ((await resposta.json()) as { data: { endereco: string } }).data.endereco;
  expect(new URL(endereco).searchParams.get("scope")).toContain(
    "https://www.googleapis.com/auth/drive.readonly",
  );
  await bancada.concluir(pessoa, "google", google.decidir(endereco, { conta: conta("a") }));
  expect((await navegar()).data.arquivos).toEqual([
    expect.objectContaining({ id: "arquivo-a", nome: "Sintético" }),
  ]);
  async function registrar(externo: string, quem = pessoa) {
    const entity_id = bancada.ambiente.novoId();
    const resposta = await bancada.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: {
          cookie: quem.cookie,
          origin: ORIGEM,
          "x-app-account": quem.titular,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          contract: "sync/v1",
          command: "registrarArquivoGoogle",
          operation_id: bancada.ambiente.novoId(),
          entity_id,
          observed_version: null,
          after: null,
          created_at: bancada.ambiente.relogio.agora(),
          changes: { connection_id: { next: conexao }, external_id: { next: externo } },
        }),
      }),
    );
    return { entity_id, recibo: (await resposta.json()).receipt };
  }
  const valido = await registrar("arquivo-a");
  expect(valido.recibo.result).toBe("applied");
  expect((await navegar()).data.arquivos[0].local).toBe(valido.entity_id);
  expect((await registrar("arquivo-b")).recibo.result).toBe("rejected");
  const outra = await bancada.pessoa();
  const alheia = await bancada.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/navegarDriveGoogle`, {
      method: "POST",
      headers: {
        cookie: outra.cookie,
        origin: ORIGEM,
        "x-app-account": outra.titular,
        "content-type": "application/json",
      },
      body: JSON.stringify({ conexao, nome: "Sintético" }),
    }),
  );
  expect(alheia.status).toBe(404);
  // Nem registra pela conta da dona um arquivo que só ela alcança.
  expect((await registrar("arquivo-a", outra)).recibo).toMatchObject({
    result: "rejected",
    code: "sem_permissao",
  });
  expect(await linhas(outra)).toEqual([]);
  expect(drive.pedidos().every(({ metodo }) => metodo === "GET")).toBe(true);
});

it("recusar acesso amplo conserva a Agenda e os arquivos escolhidos", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectarDrive(pessoa);
  const antes = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  const pedido = await bancada.iniciarNaApi(pessoa, "google", conexao, undefined, "drive_amplo");
  const endereco = ((await pedido.json()) as { data: { endereco: string } }).data.endereco;
  const resultado = await bancada.concluir(pessoa, "google", google.decidir(endereco, "recusar"));
  expect(resultado.resultado).toBe("recusado");
  const depois = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  expect(depois?.permissoes).toEqual(antes?.permissoes);
  expect(depois?.permissoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "consultar_calendarios", concedida: true }),
      expect.objectContaining({ id: "consultar_drive", concedida: true }),
      expect.objectContaining({ id: "consultar_drive_amplo", concedida: false }),
    ]),
  );
});

it("a busca não apresenta os vínculos enquanto o nome exige consulta externa", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const conexao = await conectarDrive(a);
  await bancada.voltarSeletorNaApi(a, (await abrir(a, conexao)).volta);
  const modulos = [contaNoServidor, bancada.conexoes.modulo];
  const busca = criarBuscaNoServidor({ modulos, ids: bancada.ambiente.fontes.ids });
  const api = criarApi({
    ...bancada.ambiente.fontes,
    aceitesExigidos: exigidos(),
    modulos: [...modulos, busca],
  });
  async function procurar(pessoa: Pessoa, termo = "sintetico") {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/buscar`, {
        method: "POST",
        headers: {
          cookie: pessoa.cookie,
          "x-app-account": pessoa.titular,
          origin: ORIGEM,
          "content-type": "application/json",
        },
        body: JSON.stringify({ termo }),
      }),
    );
    expect(resposta.status).toBe(200);
    return respostaDaBusca.parse((await resposta.json()).data);
  }
  expect((await procurar(a)).grupos).toEqual([]);
  expect((await procurar(a, "google")).grupos).toEqual([]);
  expect((await procurar(b)).grupos).toEqual([]);
  const lida = (await bancada.contas(a)).conexoes.find((item) => item.id === conexao);
  if (!lida) throw new Error("Conexão ausente.");
  const desligar = await bancada.api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: {
        cookie: a.cookie,
        origin: ORIGEM,
        "x-app-account": a.titular,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        contract: "sync/v1",
        command: "desligarDriveDoGoogle",
        operation_id: bancada.ambiente.novoId(),
        entity_id: conexao,
        observed_version: lida.version,
        after: null,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { drive_enabled: { seen: true, next: false } },
      }),
    }),
  );
  expect((await desligar.json()).receipt.result).toBe("applied");
  expect((await procurar(a)).grupos).toEqual([]);
});

it("desconectar a conta solta a referência e a anota no diário", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectarDrive(pessoa);
  await bancada.voltarSeletorNaApi(pessoa, (await abrir(pessoa, conexao)).volta);
  const [atual] = await bancada.ambiente.comoAdmin<{ version: number }>(
    "SELECT version FROM connections WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, conexao],
  );
  const resposta = await bancada.api.tratar(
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
        operation_id: bancada.ambiente.novoId(),
        entity_id: conexao,
        command: "desconectarServico",
        after: null,
        observed_version: atual?.version,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { connected: { seen: true, next: false } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
  await bancada.executor.executar();
  bancada.ambiente.relogio.avancar(60_000);
  await bancada.executor.executar();

  expect(
    await bancada.ambiente.comoAdmin(
      `SELECT d.connection_id, d.version, l.entity_version
         FROM google_drive_items d JOIN change_log l
           ON l.owner_id = d.owner_id AND l.entity_id = d.id AND l.entity_type = 'arquivoGoogle'
        WHERE d.owner_id = $1 ORDER BY l.change_number DESC LIMIT 1`,
      [pessoa.titular],
    ),
  ).toEqual([{ connection_id: null, version: 2, entity_version: 2 }]);
});
