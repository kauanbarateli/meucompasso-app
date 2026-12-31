import { fuso } from "@app/base/tempo";
import { ESCOPO_DE_ARQUIVOS_SELECIONADOS } from "@app/conectores/google/drive";
import { ESCOPO_FOTOS_SIMULADO } from "@app/conectores/google/fotos";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { pedidoDeAutorizacao } from "@app/conexoes/contrato";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { afterEach, beforeEach, expect, it } from "vitest";
import { z } from "zod";
import { type Bancada, conta, montarBancada, type Pessoa } from "./apoio.ts";

const imagem = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
    "base64",
  ),
);
const imagemB = Uint8Array.from([...imagem, 0]);
const foto = z.object({
  data: z.object({ foto: z.object({ tipo: z.string(), dados: z.string() }).nullable() }),
});
let bancada: Bancada;
let google: ReturnType<typeof criarGoogleSimulado>;
let espera: Promise<void> | null;
let chegou: (() => void) | null;

beforeEach(async () => {
  espera = null;
  chegou = null;
  google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
    contatos: (identidade) =>
      identidade === "origem-a" || identidade === "origem-b"
        ? [
            {
              nome: "Pessoa sintética",
              enderecos: ["pessoa@exemplo.invalid"],
              padrao: false,
              tipo: "image/png",
              imagem: identidade === "origem-a" ? imagem : imagemB,
            },
          ]
        : [],
  });
  const base = provedorDoGoogle(google, google.transportar);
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
      async buscarFoto(...args) {
        if (espera) {
          chegou?.();
          await espera;
        }
        return google.buscarFoto(...args);
      },
    },
  ]);
});
afterEach(() => bancada?.fechar());

async function conectar(pessoa: Pessoa, identidade: string) {
  const endereco = await bancada.abrir(pessoa, "google");
  expect(new URL(endereco).searchParams.get("scope")).not.toContain(ESCOPO_FOTOS_SIMULADO);
  const resultado = await bancada.concluir(
    pessoa,
    "google",
    google.decidir(endereco, { conta: conta(identidade) }),
  );
  if (!resultado.conexao) throw new Error("Conexão não criada.");
  return resultado.conexao;
}

async function autorizarFotos(
  pessoa: Pessoa,
  conexao: Awaited<ReturnType<typeof conectar>>,
  identidade: string,
) {
  const endereco = await bancada.abrir(pessoa, "google", conexao, "fotos");
  expect(new URL(endereco).searchParams.get("scope")).toContain(ESCOPO_FOTOS_SIMULADO);
  return bancada.concluir(pessoa, "google", google.decidir(endereco, { conta: conta(identidade) }));
}

async function criarEvento(pessoa: Pessoa, conexao: Awaited<ReturnType<typeof conectar>>) {
  const calendario = bancada.ambiente.novoId();
  const evento = bancada.ambiente.novoId();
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
  return evento;
}

async function consultar(pessoa: Pessoa, conexao: string, evento: string) {
  const url = new URL("http://localhost:3000/api/v1/consultas/fotoDoParticipante");
  url.search = new URLSearchParams({ conexao, evento, indice: "0" }).toString();
  const resposta = await bancada.api.tratar(
    new Request(url, { headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular } }),
  );
  expect(resposta.status).toBe(200);
  expect(resposta.headers.get("cache-control")).toBe("no-store");
  const corpo = await resposta.json();
  expect(JSON.stringify(corpo)).not.toContain("pessoa@exemplo.invalid");
  return foto.parse(corpo).data.foto;
}

async function comando(
  pessoa: Pessoa,
  conexao: string,
  nome: string,
  versao: number,
  campo: string,
) {
  const resposta = await bancada.api.tratar(
    new Request("http://localhost:3000/api/v1/comandos", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        cookie: pessoa.cookie,
        "x-app-account": pessoa.titular,
      },
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: conexao,
        command: nome,
        after: null,
        observed_version: versao,
        created_at: bancada.ambiente.relogio.agora(),
        changes: { [campo]: { seen: true, next: false } },
      }),
    }),
  );
  return z.object({ receipt: z.object({ result: z.string() }) }).parse(await resposta.json())
    .receipt;
}

it("pede fotos separadamente, isola titulares e origens e não exporta a imagem", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const origemA = await conectar(a, "origem-a");
  const origemB = await conectar(b, "origem-sem");
  const outraDeA = await conectar(a, "origem-b");
  const eventoA = await criarEvento(a, origemA);
  const eventoB = await criarEvento(b, origemB);
  const eventoOutra = await criarEvento(a, outraDeA);
  expect(await consultar(a, origemA, eventoA)).toBeNull();
  await autorizarFotos(a, origemA, "origem-a");
  await autorizarFotos(b, origemB, "origem-sem");
  await autorizarFotos(a, outraDeA, "origem-b");
  expect(await consultar(a, origemA, eventoA)).toEqual({
    tipo: "image/png",
    dados: Buffer.from(imagem).toString("base64"),
  });
  expect(await consultar(a, outraDeA, eventoOutra)).toEqual({
    tipo: "image/png",
    dados: Buffer.from(imagemB).toString("base64"),
  });
  expect(await consultar(b, origemA, eventoA)).toBeNull();
  expect(await consultar(b, origemB, eventoB)).toBeNull();
  expect(JSON.stringify(bancada.registros)).not.toContain("pessoa@exemplo.invalid");
  expect(JSON.stringify(bancada.registros)).not.toContain(Buffer.from(imagem).toString("base64"));
  const dados = bancada.conexoes.modulo.dadosDaConta;
  if (!("partes" in dados) || !dados.partes) throw new Error("Cópia de conexões ausente.");
  const parte = dados.partes.find((item) => item.tipo === "conexoes");
  if (!parte) throw new Error("Cópia de conexões ausente.");
  const copiaA = await bancada.ambiente.banco.comoPessoa(a.titular, (banco) =>
    parte.ler(
      {
        banco,
        titular: a.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      },
      null,
      100,
    ),
  );
  expect(JSON.stringify(copiaA)).not.toContain(Buffer.from(imagem).toString("base64"));
  const copiaB = await bancada.ambiente.banco.comoPessoa(b.titular, (banco) =>
    parte.ler(
      {
        banco,
        titular: b.titular,
        fuso: fuso("America/Sao_Paulo"),
        agora: bancada.ambiente.relogio.agora(),
      },
      null,
      100,
    ),
  );
  expect(JSON.stringify(copiaB)).not.toContain(Buffer.from(imagem).toString("base64"));
  expect(JSON.stringify(copiaB)).not.toContain(origemA);
});

it("descarta resposta em voo ao desligar e remove o acesso ao desconectar", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectar(pessoa, "origem-a");
  await autorizarFotos(pessoa, conexao, "origem-a");
  const evento = await criarEvento(pessoa, conexao);
  let soltar = () => {};
  espera = new Promise<void>((resolve) => {
    soltar = resolve;
  });
  const iniciada = new Promise<void>((resolve) => {
    chegou = resolve;
  });
  const pendente = consultar(pessoa, conexao, evento);
  await iniciada;
  const contaLida = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  if (!contaLida) throw new Error("Conexão ausente.");
  expect(
    (await comando(pessoa, conexao, "desligarFotosDoGoogle", contaLida.version, "photos_enabled"))
      .result,
  ).toBe("applied");
  soltar();
  expect(await pendente).toBeNull();
  espera = null;
  expect(await consultar(pessoa, conexao, evento)).toBeNull();
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1 AND id=$2", [
      pessoa.titular,
      evento,
    ]),
  ).toHaveLength(1);
  const atual = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  if (!atual) throw new Error("Conexão ausente.");
  expect(
    (await comando(pessoa, conexao, "desconectarServico", atual.version, "connected")).result,
  ).toBe("applied");
  expect(await consultar(pessoa, conexao, evento)).toBeNull();
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1 AND id=$2", [
      pessoa.titular,
      evento,
    ]),
  ).toEqual([]);
});

it("não devolve uma foto que deixou de estar na Agenda durante a chamada", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectar(pessoa, "origem-a");
  await autorizarFotos(pessoa, conexao, "origem-a");
  const evento = await criarEvento(pessoa, conexao);
  let soltar = () => {};
  espera = new Promise<void>((resolve) => {
    soltar = resolve;
  });
  const iniciada = new Promise<void>((resolve) => {
    chegou = resolve;
  });
  const pendente = consultar(pessoa, conexao, evento);
  await iniciada;
  await bancada.ambiente.comoAdmin(
    `INSERT INTO agenda_google_preferences (owner_id, version, own_visible, hidden_connections, categories, changed_at, changed_channel)
    VALUES ($1, 2, true, ARRAY[$2]::uuid[], '{}', now(), 'web')`,
    [pessoa.titular, conexao],
  );
  soltar();
  expect(await pendente).toBeNull();
  espera = null;
  expect(await consultar(pessoa, conexao, evento)).toBeNull();
});

it("ao excluir a conta apaga a cópia do evento sem afetar outra origem", async () => {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const origemA = await conectar(a, "origem-a");
  const origemB = await conectar(b, "origem-a");
  await autorizarFotos(a, origemA, "origem-a");
  await autorizarFotos(b, origemB, "origem-a");
  const eventoA = await criarEvento(a, origemA);
  const eventoB = await criarEvento(b, origemB);
  expect(await consultar(a, origemA, eventoA)).not.toBeNull();
  expect(await consultar(b, origemB, eventoB)).not.toBeNull();
  await bancada.ambiente.banco.comoPessoa(a.titular, (banco) =>
    bancada.conexoes.prepararExclusao({
      banco,
      titular: a.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: bancada.ambiente.relogio.agora(),
    }),
  );
  expect(
    await bancada.ambiente.comoAdmin("SELECT id FROM google_events WHERE owner_id=$1 AND id=$2", [
      a.titular,
      eventoA,
    ]),
  ).toEqual([]);
  expect(await consultar(b, origemB, eventoB)).not.toBeNull();
});

it("não reativa fotos quando a pessoa desliga enquanto outra autorização está aberta", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectar(pessoa, "origem-a");
  await autorizarFotos(pessoa, conexao, "origem-a");
  const evento = await criarEvento(pessoa, conexao);
  const antiga = await bancada.abrir(pessoa, "google", conexao, "fotos");
  const contaLida = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  if (!contaLida) throw new Error("Conexão ausente.");
  expect(
    (await comando(pessoa, conexao, "desligarFotosDoGoogle", contaLida.version, "photos_enabled"))
      .result,
  ).toBe("applied");
  await bancada.concluir(pessoa, "google", google.decidir(antiga, { conta: conta("origem-a") }));
  expect(await consultar(pessoa, conexao, evento)).toBeNull();
  const atual = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  expect(atual?.permissoes.find((item) => item.id === "consultar_fotos")?.desligada).toBe(true);
});

it("uma sessão limitada a ocupado não alcança a consulta de fotos", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectar(pessoa, "origem-a");
  await autorizarFotos(pessoa, conexao, "origem-a");
  const evento = await criarEvento(pessoa, conexao);
  const api = criarApi({
    ...bancada.ambiente.fontes,
    modulos: [contaNoServidor, bancada.conexoes.modulo],
    sessoes: {
      sessaoDe: async () => ({
        titular: pessoa.titular,
        canal: "mac",
        cliente: "sintetico",
        doAplicativo: true,
        capacidades: new Set(["agenda.ler"]),
      }),
    },
  });
  const url = new URL("http://localhost:3000/api/v1/consultas/fotoDoParticipante");
  url.search = new URLSearchParams({ conexao, evento, indice: "0" }).toString();
  const resposta = await api.tratar(new Request(url));
  expect([403, 404]).toContain(resposta.status);
  expect(await resposta.text()).not.toContain(Buffer.from(imagem).toString("base64"));
});

it("conserva participantes antigos sem classificá-los até a releitura", async () => {
  const pessoa = await bancada.pessoa();
  const conexao = await conectar(pessoa, "origem-a");
  await autorizarFotos(pessoa, conexao, "origem-a");
  const evento = await criarEvento(pessoa, conexao);
  await bancada.ambiente.comoAdmin(
    "UPDATE google_events SET attendees_verified=false WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, evento],
  );
  expect(await consultar(pessoa, conexao, evento)).toBeNull();
  const url = new URL("http://localhost:3000/api/v1/consultas/eventosDoGoogle");
  url.searchParams.set("conexao", conexao);
  const resposta = await bancada.api.tratar(
    new Request(url, { headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular } }),
  );
  const corpo = z
    .object({
      data: z.array(
        z.object({
          id: z.string(),
          attendees: z.array(z.unknown()),
          attendees_incomplete: z.boolean(),
        }),
      ),
    })
    .parse(await resposta.json());
  expect(corpo.data.find((item) => item.id === evento)).toMatchObject({
    attendees: [],
    attendees_incomplete: true,
  });
  const armazenado = await bancada.ambiente.comoAdmin(
    "SELECT attendees FROM google_events WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, evento],
  );
  expect(JSON.stringify(armazenado)).toContain("pessoa@exemplo.invalid");
  await bancada.ambiente.comoAdmin(
    "UPDATE google_events SET attendees_verified=true WHERE owner_id=$1 AND id=$2",
    [pessoa.titular, evento],
  );
  expect(await consultar(pessoa, conexao, evento)).not.toBeNull();
});

it("a finalidade de fotos e a do Drive usam o mesmo pedido e preservam permissões anteriores", async () => {
  expect(pedidoDeAutorizacao.safeParse({ fotos: true }).success).toBe(false);
  const pessoa = await bancada.pessoa();
  const conexao = await conectar(pessoa, "origem-a");
  await autorizarFotos(pessoa, conexao, "origem-a");
  const endereco = await bancada.abrir(pessoa, "google", conexao, "drive");
  const escopos = new URL(endereco).searchParams.get("scope") ?? "";
  expect(escopos).toContain(ESCOPO_FOTOS_SIMULADO);
  expect(escopos).toContain(ESCOPO_DE_ARQUIVOS_SELECIONADOS);
  await bancada.concluir(pessoa, "google", google.decidir(endereco, { conta: conta("origem-a") }));
  const atual = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  expect(atual?.permissoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "consultar_fotos", concedida: true }),
      expect.objectContaining({ id: "consultar_drive", concedida: true }),
    ]),
  );
  if (!atual) throw new Error("Conexão ausente.");
  expect(
    (await comando(pessoa, conexao, "desligarFotosDoGoogle", atual.version, "photos_enabled"))
      .result,
  ).toBe("applied");
  const nova = await bancada.abrir(pessoa, "google", conexao, "drive");
  expect(new URL(nova).searchParams.get("scope")).not.toContain(ESCOPO_FOTOS_SIMULADO);
  await bancada.concluir(pessoa, "google", google.decidir(nova, { conta: conta("origem-a") }));
  const depois = (await bancada.contas(pessoa)).conexoes.find((item) => item.id === conexao);
  expect(depois?.permissoes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "consultar_fotos", desligada: true }),
      expect.objectContaining({ id: "consultar_drive", concedida: true }),
    ]),
  );
});
