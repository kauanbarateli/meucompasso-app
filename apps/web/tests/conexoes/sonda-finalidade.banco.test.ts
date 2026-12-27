/**
 * Finalidade do pedido e chamadas ao Google: desligar vale para a autorização já aberta, o alcance
 * somado pelo Google não liga o que não foi pedido, e nenhuma chamada corre com transação aberta.
 */
import type { Id } from "@app/base/identificadores";
import { ESCOPO_DE_ARQUIVOS_SELECIONADOS } from "@app/conectores/google/drive";
import { ESCOPO_FOTOS_SIMULADO } from "@app/conectores/google/fotos";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const ORIGEM = "http://localhost:3000";
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
/** O que o Google devolve além do que foi pedido, como faz com `include_granted_scopes`. */
let somados: string[];
/** Transações abertas e paradas, vistas de dentro de cada chamada ao provedor. */
let abertas: number[];

async function observar() {
  const [linha] = await bancada.ambiente.comoAdmin<{ total: number }>(
    `SELECT count(*)::int AS total FROM pg_stat_activity
      WHERE datname = current_database() AND state = 'idle in transaction'`,
  );
  abertas.push(linha?.total ?? -1);
}

beforeEach(async () => {
  somados = [];
  abertas = [];
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  const autorizador = {
    ...google,
    async trocar(...args: Parameters<typeof google.trocar>) {
      const troca = await google.trocar(...args);
      return troca.situacao === "concedido"
        ? { ...troca, escopos: [...new Set([...troca.escopos, ...somados])] }
        : troca;
    },
  };
  const base = provedorDoGoogle(autorizador, async (pedido) => {
    const caminho = new URL(pedido.url).pathname;
    if (!caminho.startsWith("/drive/v3/files/")) return google.transportar(pedido);
    await observar();
    return Response.json({
      id: caminho.split("/").at(-1),
      name: "Sintético",
      mimeType: "text/plain",
      trashed: false,
    });
  });
  bancada = await montarBancada(undefined, [
    {
      ...base,
      permissoes: [
        ...base.permissoes,
        {
          id: "consultar_fotos",
          nome: "Fotos dos participantes",
          escopos: [ESCOPO_FOTOS_SIMULADO],
          acesso: "consultar",
          opcional: true,
        },
      ],
      async buscarFoto() {
        await observar();
        return null;
      },
    },
  ]);
});
afterEach(() => bancada?.fechar());

async function autorizar(pessoa: Pessoa, conexao?: Id, finalidade?: "drive" | "fotos") {
  const endereco = await bancada.abrir(pessoa, "google", conexao, finalidade);
  const fim = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(endereco, { conta: conta("origem-a") }),
  );
  if (!fim.conexao) throw new Error("Conexão ausente.");
  return fim.conexao;
}

async function lida(pessoa: Pessoa, conexao: Id) {
  const item = (await bancada.contas(pessoa)).conexoes.find(({ id }) => id === conexao);
  if (!item) throw new Error("Conexão ausente.");
  return item;
}

async function ligada(pessoa: Pessoa, conexao: Id, permissao: string) {
  const item = (await lida(pessoa, conexao)).permissoes.find(({ id }) => id === permissao);
  return Boolean(item?.concedida && !item.desligada);
}

async function desligar(pessoa: Pessoa, conexao: Id, command: string, campo: string) {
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
        command,
        after: null,
        observed_version: (await lida(pessoa, conexao)).version,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { [campo]: { seen: true, next: false } },
      }),
    }),
  );
  expect((await resposta.json()).receipt.result).toBe("applied");
}

async function consultar(pessoa: Pessoa, nome: string, parametros: Record<string, string>) {
  const url = new URL(`${ORIGEM}/api/v1/consultas/${nome}`);
  url.search = new URLSearchParams(parametros).toString();
  const resposta = await bancada.api.tratar(
    new Request(url, { headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular } }),
  );
  expect(resposta.status).toBe(200);
}

it("desligar durante a primeira autorização de fotos vale: o retorno não as liga", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await autorizar(pessoa);
  const aberta = await bancada.abrir(pessoa, "google", conexao, "fotos");
  await desligar(pessoa, conexao, "desligarFotosDoGoogle", "photos_enabled");
  await bancada.concluir(pessoa, "google", google.decidir(aberta, { conta: conta("origem-a") }));
  expect(await ligada(pessoa, conexao, "consultar_fotos")).toBe(false);
});

it("desligar o Drive com outra autorização aberta vale: o retorno não o liga de novo", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await autorizar(pessoa);
  await autorizar(pessoa, conexao, "drive");
  const aberta = await bancada.abrir(pessoa, "google", conexao, "drive");
  await desligar(pessoa, conexao, "desligarDriveDoGoogle", "drive_enabled");
  await bancada.concluir(pessoa, "google", google.decidir(aberta, { conta: conta("origem-a") }));
  expect(await ligada(pessoa, conexao, "consultar_drive")).toBe(false);
});

it("alcance que o Google soma sem ter sido pedido não liga o Drive", async () => {
  const pessoa = await bancada.pessoa();
  somados = [ESCOPO_DE_ARQUIVOS_SELECIONADOS];
  const conexao = await autorizar(pessoa);
  expect(await ligada(pessoa, conexao, "consultar_drive")).toBe(false);
});

it("a lista do Drive consulta o Google sem transação aberta", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await autorizar(pessoa);
  await autorizar(pessoa, conexao, "drive");
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_drive_items (owner_id,id,connection_id,external_id,created_at,changed_at,changed_channel)
     VALUES ($1,$2,$3,'arquivo-a',now(),now(),'web')`,
    [pessoa.titular, bancada.ambiente.novoId(), conexao],
  );
  await consultar(pessoa, "arquivosGoogle", { conexao });
  expect(abertas).toEqual([0]);
});

it("a foto é buscada sem transação aberta", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await autorizar(pessoa);
  await autorizar(pessoa, conexao, "fotos");
  const [calendario, evento] = [bancada.ambiente.novoId(), bancada.ambiente.novoId()];
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,changed_at,changed_channel)
     VALUES ($1,$2,$3,'calendario','Agenda',true,now(),'web')`,
    [pessoa.titular, calendario, conexao],
  );
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,attendees,attendees_verified,changed_at)
     VALUES ($1,$2,$3,'evento','Encontro','2026-12-27T12:00Z','2026-12-27T13:00Z',
       '[{"name":"Pessoa sintética","email":"pessoa@exemplo.invalid","response":"accepted"}]'::jsonb,true,now())`,
    [pessoa.titular, evento, calendario],
  );
  await consultar(pessoa, "fotoDoParticipante", { conexao, evento, indice: "0" });
  expect(abertas).toEqual([0]);
});
