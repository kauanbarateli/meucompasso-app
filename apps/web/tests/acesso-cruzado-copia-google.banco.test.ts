import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import type { Id } from "@app/base/identificadores";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { criarSimuladorDeCopia } from "@app/conectores/google/simulador-copia-drive";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { criarFinalizadorDoServico } from "@app/servidor/arquivos";
import { ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { exigidos } from "../legal/textos.ts";
import { linhasDe, tabelasComTitular } from "./acesso-cruzado-apoio.ts";
import { type Bancada, conta, montarBancada, type Pessoa } from "./conexoes/apoio.ts";

const NOME = "ARQUIVO_PRIVADO_SINTETICO_A.pdf";
const EXTERNO = "arquivo_sintetico_a";
const IDENTIDADE = "conta_sintetica_a";
const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
const google = criarGoogleSimulado({
  endereco: "https://google.exemplo.invalid/consentimento",
  calendarios: () => [],
});
const simuladores = new Map<string, ReturnType<typeof criarSimuladorDeCopia>>();
const autorizador = {
  ...google,
  async trocar(...args: Parameters<typeof google.trocar>) {
    const troca = await google.trocar(...args);
    if (troca.situacao === "concedido") {
      simuladores.set(
        troca.acesso,
        criarSimuladorDeCopia([
          {
            acesso: troca.acesso,
            sub: IDENTIDADE,
            hd: "exemplo.invalid",
            arquivos: [
              {
                id: EXTERNO,
                nome: NOME,
                tipo: "application/pdf",
                versao: "7",
                podeBaixar: true,
                bytes: PDF,
              },
            ],
          },
        ]),
      );
    }
    return troca;
  },
};
let chamadas = 0;
async function transportar(pedido: Request) {
  chamadas++;
  const acesso = pedido.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  return simuladores.get(acesso)?.transportar(pedido) ?? new Response(null, { status: 401 });
}
let bancada: Bancada;
let api: ReturnType<typeof criarApi>;
let tabelas: string[];

beforeAll(async () => {
  bancada = await montarBancada(undefined, [provedorDoGoogle(autorizador, google.transportar)]);
  const { ambiente, conexoes } = bancada;
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const finalizar = criarFinalizadorDoServico({
    ...ambiente.fontes,
    armazenamento,
    aceitesExigidos: exigidos(),
  });
  const arquivos = criarArquivosNoServidor({
    disponivel: true,
    banco: ambiente.banco,
    armazenamento,
    copia: {
      habilitado: true,
      cotasDeContaNova: () => null,
      autorizar: (contexto, { conexao, item }) =>
        conexoes.autorizacaoDaCopiaGoogle(contexto, { conexao, arquivo: item }),
      metadados: (ler, { conexao, item, sinal }) =>
        conexoes.metadadosDaCopiaGoogle(ler, { conexao, arquivo: item, sinal, transportar }),
      receber: (ler, { conexao, item, ...pedido }, usar) =>
        conexoes.receberCopiaGoogle(ler, { ...pedido, conexao, arquivo: item, transportar }, usar),
      finalizar,
    },
  });
  api = criarApi({
    ...ambiente.fontes,
    aceitesExigidos: exigidos(),
    modulos: [contaNoServidor, conexoes.modulo, arquivos],
  });
  tabelas = await tabelasComTitular(ambiente);
});
afterAll(() => bancada?.fechar());

async function preparar() {
  const a = await bancada.pessoa();
  const b = await bancada.pessoa();
  const inicio = await bancada.abrir(a, "google");
  const ligada = await bancada.concluir(
    a,
    "google",
    google.decidir(inicio, { conta: conta(IDENTIDADE) }),
  );
  if (!ligada.conexao) throw new Error("Conexão sintética ausente");
  const conexao = ligada.conexao;
  const drive = await bancada.abrir(a, "google", conexao, "drive");
  expect(
    (await bancada.concluir(a, "google", google.decidir(drive, { conta: conta(IDENTIDADE) })))
      .resultado,
  ).toBe("conectado");
  const item = bancada.ambiente.novoId();
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_drive_items (owner_id,id,connection_id,external_id,created_at,changed_at,changed_channel)
     VALUES ($1,$2,$3,$4,now(),now(),'web')`,
    [a.titular, item, conexao, EXTERNO],
  );
  const inicioB = await bancada.abrir(b, "google");
  const ligadaB = await bancada.concluir(
    b,
    "google",
    google.decidir(inicioB, { conta: conta(IDENTIDADE) }),
  );
  if (!ligadaB.conexao) throw new Error("Conexão sintética de B ausente");
  const conexaoB = ligadaB.conexao;
  const driveB = await bancada.abrir(b, "google", conexaoB, "drive");
  expect(
    (await bancada.concluir(b, "google", google.decidir(driveB, { conta: conta(IDENTIDADE) })))
      .resultado,
  ).toBe("conectado");
  const itemB = bancada.ambiente.novoId();
  await bancada.ambiente.comoAdmin(
    `INSERT INTO google_drive_items (owner_id,id,connection_id,external_id,created_at,changed_at,changed_channel)
     VALUES ($1,$2,$3,$4,now(),now(),'web')`,
    [b.titular, itemB, conexaoB, EXTERNO],
  );
  return { a, b, conexao, item, conexaoB, itemB };
}
function cabecalhos(pessoa: Pessoa) {
  return {
    cookie: pessoa.cookie,
    "x-app-account": pessoa.titular,
    origin: ORIGEM,
    "content-type": "application/json",
  };
}
async function copiar(pessoa: Pessoa, conexao: Id, item: Id) {
  const dados = {
    connection_id: conexao,
    item_id: item,
    formato: "original",
    versao_origem: "7",
    destino: null,
    confirmou_organizacao: true,
  };
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/comandos`, {
      method: "POST",
      headers: cabecalhos(pessoa),
      body: JSON.stringify({
        contract: "sync/v1",
        operation_id: bancada.ambiente.novoId(),
        entity_id: bancada.ambiente.novoId(),
        command: "copiarDoGoogle",
        after: null,
        observed_version: null,
        created_at: bancada.ambiente.relogio.agora(),
        changes: Object.fromEntries(
          Object.entries(dados).map(([campo, next]) => [campo, { next }]),
        ),
      }),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}
async function metadados(pessoa: Pessoa, conexao: Id, item: Id) {
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/metadadosDaCopiaDoGoogle`, {
      method: "POST",
      headers: cabecalhos(pessoa),
      body: JSON.stringify({ conexao, item }),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
}

it("copiarDoGoogle usa a autorização real por titular e por cada referência", async () => {
  const { a, b, conexao, item, conexaoB, itemB } = await preparar();
  const ausente = bancada.ambiente.novoId();
  const antes = await linhasDe(bancada.ambiente, tabelas, a.titular);
  const anteriores = chamadas;
  const inexistente = await copiar(b, ausente, ausente);
  expect(inexistente.corpo.receipt).toMatchObject({ result: "rejected", code: "sem_permissao" });
  for (const [contaId, itemId] of [
    [conexao, item],
    [conexao, ausente],
    [ausente, item],
    [conexaoB, item],
    [conexao, itemB],
  ] as const) {
    const alheia = await copiar(b, contaId, itemId);
    expect(alheia.status).toBe(inexistente.status);
    expect(alheia.corpo.receipt).toMatchObject({
      result: "rejected",
      code: inexistente.corpo.receipt.code,
    });
    expect(JSON.stringify(alheia.corpo)).not.toContain(NOME);
  }
  const propriaComItemAusente = await copiar(b, conexaoB, ausente);
  expect(propriaComItemAusente.corpo.receipt).toMatchObject({
    result: "rejected",
    code: inexistente.corpo.receipt.code,
  });
  expect(chamadas).toBe(anteriores);
  expect(await linhasDe(bancada.ambiente, tabelas, a.titular)).toEqual(antes);
  expect((await copiar(a, conexao, item)).corpo.receipt.result).toBe("applied");
});

it("metadadosDaCopiaDoGoogle usa a seleção e a credencial reais do titular", async () => {
  const { a, b, conexao, item, conexaoB, itemB } = await preparar();
  const ausente = bancada.ambiente.novoId();
  const antes = await linhasDe(bancada.ambiente, tabelas, a.titular);
  const anteriores = chamadas;
  const inexistente = await metadados(b, ausente, ausente);
  expect(inexistente.status).toBe(200);
  expect(inexistente.corpo.data).toEqual({ disponivel: false, motivo: "acesso_revogado" });
  for (const [contaId, itemId] of [
    [conexao, item],
    [conexao, ausente],
    [ausente, item],
    [conexaoB, item],
    [conexao, itemB],
  ] as const) {
    const alheia = await metadados(b, contaId, itemId);
    expect(alheia.status).toBe(inexistente.status);
    expect(alheia.corpo.data).toEqual(inexistente.corpo.data);
    expect(JSON.stringify(alheia.corpo)).not.toContain(NOME);
  }
  expect((await metadados(b, conexaoB, ausente)).corpo.data).toEqual(inexistente.corpo.data);
  expect(chamadas).toBe(anteriores);
  expect(await linhasDe(bancada.ambiente, tabelas, a.titular)).toEqual(antes);
  const propria = await metadados(a, conexao, item);
  expect(propria.status).toBe(200);
  expect(propria.corpo.data).toMatchObject({
    disponivel: true,
    nome: NOME,
    versao: "7",
    pode_baixar: true,
    organizacao: "sim",
  });
  expect(chamadas).toBeGreaterThan(anteriores);
});
