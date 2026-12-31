import { createHash } from "node:crypto";
import { criarAgendaNoServidor } from "@app/agenda/servidor";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import type { Id } from "@app/base/identificadores";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { criarConectorDeEnvioGmail } from "@app/conectores/google/envio-gmail";
import { ESCOPO_FOTOS_SIMULADO } from "@app/conectores/google/fotos";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { criarEnvioGmailSimulado } from "@app/conectores/google/simulador-envio-gmail";
import type { Conexoes } from "@app/conexoes/servidor";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import { aceitar } from "@app/conta/servidor";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { criarOperacoes } from "@app/servidor/operacoes";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exigidos, textosAtuais } from "../legal/textos.ts";
import {
  leituraDaAgendaGoogle,
  resumoDaDescricaoDaAgenda,
  verificarLeituraDaAgenda,
} from "../servidor/alteracao-agenda.ts";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";
import { linhasDe, tabelasComTitular } from "./acesso-cruzado-apoio.ts";
import {
  type Bancada,
  conta,
  montarBancada,
  type Pessoa as PessoaConexao,
} from "./conexoes/apoio.ts";
import { camposParaCriarEvento, definicaoAgendaSintetica } from "./fixtures/agenda.ts";

let ambiente: Ambiente;
let tabelas: string[];
const segredo = "SEGREDO_SINTETICO_DA_CONTA_A";

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  tabelas = await tabelasComTitular(ambiente);
});
afterAll(() => ambiente?.fechar());

async function pessoas() {
  const a = await ambiente.pessoa({ fuso: "America/New_York" });
  const b = await ambiente.pessoa({ fuso: "America/New_York" });
  await aceitar(ambiente.banco, a.titular, textosAtuais());
  await aceitar(ambiente.banco, b.titular, textosAtuais());
  return { a, b };
}

async function provarComando(
  a: Pessoa,
  b: Pessoa,
  nome: string,
  id: string,
  dados: Record<string, unknown>,
) {
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  const alheia = await b.comando(nome, { ...dados, entity_id: id });
  const ausente = await b.comando(nome, { ...dados, entity_id: ambiente.novoId() });
  expect(alheia.status).toBe(ausente.status);
  expect(alheia.corpo.receipt).toMatchObject({
    result: "rejected",
    code: ausente.corpo.receipt.code,
  });
  expect(ausente.corpo.receipt.result).toBe("rejected");
  expect(JSON.stringify(alheia.corpo)).not.toContain(segredo);
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  expect((await a.comando(nome, { ...dados, entity_id: id })).corpo.receipt.result).toBe("applied");
}

const horario = {
  date: "2026-03-16",
  time: "14:00",
  time_zone: "America/Sao_Paulo",
  duration_minutes: 30,
};
async function reserva(a: Pessoa) {
  const tarefa = ambiente.novoId();
  expect(
    (
      await a.comando("criarTarefa", {
        entity_id: tarefa,
        changes: {
          title: { next: segredo },
          description: { next: "" },
          due_on: { next: "2026-03-20" },
          due_time: { next: "18:00" },
        },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const id = ambiente.novoId();
  expect(
    (
      await a.comando("criarReserva", {
        entity_id: id,
        changes: { task_id: { next: tarefa }, quando: { next: horario } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  return id;
}

it("excluirReserva não alcança a reserva da outra conta", async () => {
  const { a, b } = await pessoas();
  const id = await reserva(a);
  await provarComando(a, b, "excluirReserva", id, {
    observed_version: 1,
    changes: { delete_version: { seen: 1, next: null } },
  });
});

it("restaurarReserva não alcança a reserva excluída da outra conta", async () => {
  const { a, b } = await pessoas();
  const id = await reserva(a);
  expect(
    (
      await a.comando("excluirReserva", {
        entity_id: id,
        observed_version: 1,
        changes: { delete_version: { seen: 1, next: null } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  await provarComando(a, b, "restaurarReserva", id, {
    observed_version: 2,
    changes: { deleted_version: { seen: 2, next: null } },
  });
});

async function evento(a: Pessoa) {
  const id = ambiente.novoId();
  expect(
    (
      await a.comando("criarEvento", {
        entity_id: id,
        changes: camposParaCriarEvento({ ...definicaoAgendaSintetica, title: segredo }),
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  return id;
}

it("excluirEvento não alcança o evento da outra conta", async () => {
  const { a, b } = await pessoas();
  const id = await evento(a);
  await provarComando(a, b, "excluirEvento", id, {
    observed_version: 1,
    changes: { delete_version: { seen: 1, next: null } },
  });
});

it("editarOcorrencia não alcança a série da outra conta", async () => {
  const { a, b } = await pessoas();
  const id = await evento(a);
  const quando = {
    schedule: definicaoAgendaSintetica.schedule,
    recurrence: definicaoAgendaSintetica.recurrence,
  };
  await provarComando(a, b, "editarOcorrencia", id, {
    observed_version: 1,
    changes: {
      quando: { seen: quando, next: quando },
      exception_2027_03_14: {
        seen: null,
        next: {
          replacement: {
            title: "Evento alterado sintético",
            category: "personal",
            schedule: { ...definicaoAgendaSintetica.schedule, date: "2027-03-15", time: "12:00" },
          },
        },
      },
    },
  });
});

it("registrarEnvioDoDrive não reclama o envio reservado pela outra conta", async () => {
  const { a, b } = await pessoas();
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const api = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento,
    aceitesExigidos: exigidos(),
  });
  const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
      method: "POST",
      headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({
        operation_id: ambiente.novoId(),
        purpose: "drive_pdf",
        name: "sintetico.pdf",
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }),
    }),
  );
  expect(resposta.status).toBe(200);
  const { data } = await resposta.json();
  await provarComando(a, b, "registrarEnvioDoDrive", data.id, {
    changes: { name: { next: "sintetico.pdf" }, parent_id: { next: null } },
  });
});

describe("conexões Google simuladas", () => {
  let bancada: Bancada;
  let google: ReturnType<typeof criarGoogleSimulado>;
  let tabelasDaBancada: string[];

  beforeAll(async () => {
    google = criarGoogleSimulado({
      endereco: "https://google.exemplo.invalid/consentimento",
      calendarios: () => [],
    });
    const base = provedorDoGoogle(
      google,
      async (pedido) => {
        const caminho = new URL(pedido.url).pathname;
        if (!caminho.startsWith("/drive/v3/files/")) return google.transportar(pedido);
        return Response.json({
          id: caminho.split("/").at(-1),
          name: segredo,
          mimeType: "text/plain",
          trashed: false,
        });
      },
      undefined,
      false,
      true,
    );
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
          return null;
        },
      },
    ]);
    tabelasDaBancada = await tabelasComTitular(bancada.ambiente);
  });
  afterAll(() => bancada?.fechar());

  async function autorizar(
    a: PessoaConexao,
    finalidade?: "drive" | "gmail" | "gmail_envio" | "fotos",
  ) {
    const inicial = await bancada.abrir(a, "google");
    const fim = await bancada.concluir(
      a,
      "google",
      google.decidir(inicial, { conta: conta("origem-sintetica") }),
    );
    if (!fim.conexao) throw new Error("Conexão ausente");
    if (finalidade) {
      const pedido = await bancada.abrir(a, "google", fim.conexao, finalidade);
      await bancada.concluir(
        a,
        "google",
        google.decidir(pedido, { conta: conta("origem-sintetica") }),
      );
    }
    return fim.conexao;
  }

  async function comando(
    pessoa: PessoaConexao,
    id: string,
    nome: string,
    campo: string,
    versao: number,
  ) {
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
          entity_id: id,
          command: nome,
          after: null,
          observed_version: versao,
          created_at: bancada.ambiente.relogio.agora(),
          changes: { [campo]: { seen: true, next: false } },
        }),
      }),
    );
    return { status: resposta.status, corpo: await resposta.json() };
  }

  for (const [nome, campo, finalidade] of [
    ["desligarAgendaDoGoogle", "agenda_enabled", undefined],
    ["desligarGmailDoGoogle", "gmail_enabled", "gmail"],
    ["desligarEnvioDoGmailDoGoogle", "gmail_send_enabled", "gmail_envio"],
    ["desligarFotosDoGoogle", "photos_enabled", "fotos"],
  ] as const) {
    it(`${nome} não desliga a conexão da outra conta`, async () => {
      const a = await bancada.pessoa();
      const b = await bancada.pessoa();
      const id = await autorizar(a, finalidade);
      const contaLida = (await bancada.contas(a)).conexoes.find((item) => item.id === id);
      if (!contaLida) throw new Error("Conexão ausente");
      const antes = await linhasDe(bancada.ambiente, tabelasDaBancada, a.titular);
      const alheia = await comando(b, id, nome, campo, contaLida.version);
      const ausente = await comando(b, bancada.ambiente.novoId(), nome, campo, contaLida.version);
      expect(alheia.status).toBe(ausente.status);
      expect(alheia.corpo.receipt).toMatchObject({
        result: "rejected",
        code: ausente.corpo.receipt.code,
      });
      expect(ausente.corpo.receipt.result).toBe("rejected");
      expect(JSON.stringify(alheia.corpo)).not.toContain("origem-sintetica");
      expect(await linhasDe(bancada.ambiente, tabelasDaBancada, a.titular)).toEqual(antes);
      expect((await comando(a, id, nome, campo, contaLida.version)).corpo.receipt.result).toBe(
        "applied",
      );
    });
  }

  it("arquivosGoogle não lista os arquivos da outra conta", async () => {
    const a = await bancada.pessoa();
    const b = await bancada.pessoa();
    const conexao = await autorizar(a, "drive");
    await bancada.ambiente.comoAdmin(
      `INSERT INTO google_drive_items (owner_id,id,connection_id,external_id,created_at,changed_at,changed_channel)
       VALUES ($1,$2,$3,'arquivo-sintetico',now(),now(),'web')`,
      [a.titular, bancada.ambiente.novoId(), conexao],
    );
    async function consultar(pessoa: PessoaConexao, id: string) {
      const url = new URL(`${ORIGEM}/api/v1/consultas/arquivosGoogle`);
      url.searchParams.set("conexao", id);
      const resposta = await bancada.api.tratar(
        new Request(url, { headers: { cookie: pessoa.cookie, "x-app-account": pessoa.titular } }),
      );
      return { status: resposta.status, corpo: await resposta.json() };
    }
    const antes = await linhasDe(bancada.ambiente, tabelasDaBancada, a.titular);
    const alheia = await consultar(b, conexao);
    const ausente = await consultar(b, bancada.ambiente.novoId());
    expect(alheia.status).toBe(ausente.status);
    expect(alheia.corpo.error?.code).toBe(ausente.corpo.error?.code);
    expect(alheia.corpo.data).toEqual(ausente.corpo.data);
    expect(JSON.stringify(alheia.corpo)).not.toContain(segredo);
    expect(await linhasDe(bancada.ambiente, tabelasDaBancada, a.titular)).toEqual(antes);
    const propria = await consultar(a, conexao);
    expect(propria.status).toBe(200);
    expect(JSON.stringify(propria.corpo.data)).toContain(segredo);
  });
});

describe("envio de Gmail simulado", () => {
  let banco: Ambiente;
  let tabelasDoEnvio: string[];
  const fake = criarEnvioGmailSimulado();
  const autorizacoes = new Map<string, { titular: string; acesso: string }>();
  beforeAll(async () => {
    const conector = criarConectorDeEnvioGmail({
      transporte: fake.transporte,
      async comAcesso(titular, conexao, _permissao, usar) {
        const conta = autorizacoes.get(conexao);
        if (!conta || conta.titular !== titular) return false;
        await usar(conta.acesso);
        return true;
      },
    });
    const operacoes = criarOperacoes({
      banco: { comoPessoa: (titular, trabalhar) => banco.banco.comoPessoa(titular, trabalhar) },
      ids: { novo: () => banco.novoId() },
      chave: "chave-sintetica",
      conectores: [conector],
      podeEncerrarSemEfeito: (tipo) => tipo === "gmail.enviar",
      relogio: async () => banco.relogio.agora(),
    });
    const arquivos = criarArquivosNoServidor({
      envioGmail: {
        operacoes,
        anexosDisponiveis: true,
        contaQueEnvia: async (contexto, id) =>
          autorizacoes.get(id)?.titular === contexto.titular ? "Conta sintética" : null,
      },
    });
    banco = await abrirAmbiente({ conta: CONTA, modulos: [CONTA, arquivos, operacoes.modulo] });
    tabelasDoEnvio = await tabelasComTitular(banco);
  });
  afterAll(() => banco?.fechar());
  it("proporEnvioGmail não propõe o rascunho da outra conta", async () => {
    const a = await banco.pessoa();
    const b = await banco.pessoa();
    await aceitar(banco.banco, a.titular, textosAtuais());
    await aceitar(banco.banco, b.titular, textosAtuais());
    const conexao = banco.novoId();
    const acesso = "acesso-sintetico";
    fake.registrar(acesso);
    autorizacoes.set(conexao, { titular: a.titular, acesso });
    const criado = await a.comando("criarRascunhoGmail", {
      changes: {
        draft: {
          next: {
            connection: conexao,
            to: [["destino", "exemplo.invalid"].join("@")],
            cc: [],
            subject: segredo,
            body: segredo,
            attachments: [],
            thread: null,
            message_id: null,
            references: [],
          },
        },
      },
    });
    expect(criado.corpo.receipt.result).toBe("applied");
    const rascunho = criado.corpo.receipt.entity_id;
    const propor = (pessoa: Pessoa, id: string) =>
      pessoa.comando("proporEnvioGmail", {
        entity_id: banco.novoId(),
        changes: { draft_id: { next: id }, draft_version: { next: 1 } },
      });
    const antes = await linhasDe(banco, tabelasDoEnvio, a.titular);
    const alheia = await propor(b, rascunho);
    const ausente = await propor(b, banco.novoId());
    expect(alheia.status).toBe(ausente.status);
    expect(alheia.corpo.receipt).toMatchObject({
      result: "rejected",
      code: ausente.corpo.receipt.code,
    });
    expect(ausente.corpo.receipt.result).toBe("rejected");
    expect(JSON.stringify(alheia.corpo)).not.toContain(segredo);
    expect(await linhasDe(banco, tabelasDoEnvio, a.titular)).toEqual(antes);
    expect((await propor(a, rascunho)).corpo.receipt.result).toBe("applied");
  });
});

describe("conferência da Agenda Google simulada", () => {
  let banco: Ambiente;
  let tabelasDaAgenda: string[];
  const chave = "chave-sintetica-da-agenda";
  const tokens = new Map<string, { acesso: string; titular: Id }>();
  const google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [{ id: "agenda-a", nome: "Agenda sintética", propria: true }],
    eventos: () => [
      {
        id: "evento-a",
        etag: '"v1"',
        summary: segredo,
        description: "Descrição sintética",
        organizer: { self: true },
        start: { dateTime: "2026-03-16T15:00:00.000Z" },
        end: { dateTime: "2026-03-16T16:00:00.000Z" },
        attendees: [],
        attendeesOmitted: false,
      },
    ],
  });
  const conexoes = {
    async comAcessoDoConector(ler, alvo, usar) {
      const contaLida = tokens.get(alvo.conexao);
      if (!contaLida || !(await ler(async (contexto) => contexto.titular === contaLida.titular)))
        return false;
      await usar(contaLida.acesso, 1);
      return true;
    },
    async geracaoDoConteudo() {
      return 1;
    },
    async acessoGoogleEmDia() {},
  } satisfies Pick<Conexoes, "comAcessoDoConector" | "geracaoDoConteudo" | "acessoGoogleEmDia">;
  beforeAll(async () => {
    const operacoes = criarOperacoes({
      banco: { comoPessoa: (titular, trabalho) => banco.banco.comoPessoa(titular, trabalho) },
      conectores: [],
      chave,
      ids: { novo: () => banco.novoId() },
      relogio: async () => banco.relogio.agora(),
    });
    const agenda = criarAgendaNoServidor(() => {}, {
      escritaDisponivel: true,
      operacoes,
      lerEvento: leituraDaAgendaGoogle({
        conexoes,
        transportar: google.transportar,
        chave,
        operacoes,
      }),
      verificarLeitura: (token, esperado) => verificarLeituraDaAgenda(chave, token, esperado),
      resumirDescricao: (titular, conexao, alvo, texto) =>
        resumoDaDescricaoDaAgenda(chave, titular, conexao, alvo, texto),
    });
    banco = await abrirAmbiente({
      modulos: comConfigurados(MODULOS, [agenda, operacoes.modulo]),
      conta: CONTA,
    });
    tabelasDaAgenda = await tabelasComTitular(banco);
  });
  afterAll(() => banco?.fechar());

  async function preparar() {
    const a = await banco.pessoa();
    const b = await banco.pessoa();
    const conexao = banco.novoId(),
      calendario = banco.novoId(),
      evento = banco.novoId();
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
    const volta = new URL(
      google.decidir(endereco, { conta: { id: `conta-${conexao}`, rotulo: "Conta sintética" } }),
    );
    const codigo = volta.searchParams.get("code");
    if (!codigo) throw new Error("Autorização sintética ausente");
    const permissao = await google.trocar(
      { codigo, verificador, retorno },
      new AbortController().signal,
    );
    if (permissao.situacao !== "concedido") throw new Error("Autorização sintética recusada");
    tokens.set(conexao, { acesso: permissao.acesso, titular: a.titular });
    await banco.comoAdmin(
      "INSERT INTO connections (owner_id,id,service,external_id,label,connected_at,changed_at,changed_channel) VALUES ($1,$2,'google',$3,'Conta sintética',now(),now(),'web')",
      [a.titular, conexao, `conta-${conexao}`],
    );
    await banco.comoAdmin(
      "INSERT INTO connection_permissions (owner_id,connection_id,permission,granted) VALUES ($1,$2,'consultar_eventos',true),($1,$2,'alterar_eventos',true)",
      [a.titular, conexao],
    );
    await banco.comoAdmin(
      "INSERT INTO google_calendars (owner_id,id,connection_id,external_id,name,visible,is_owner,changed_at,changed_channel) VALUES ($1,$2,$3,'agenda-a','Agenda sintética',true,true,now(),'web')",
      [a.titular, calendario, conexao],
    );
    await banco.comoAdmin(
      "INSERT INTO google_events (owner_id,id,calendar_id,external_id,title,start_at,end_at,source_etag,organizer_self,changed_at) VALUES ($1,$2,$3,'evento-a',$4,'2026-03-16T15:00:00Z','2026-03-16T16:00:00Z','\"v1\"',true,now())",
      [a.titular, evento, calendario, segredo],
    );
    return { a, b, evento };
  }
  async function ler(pessoa: Pessoa, evento: string) {
    const resposta = await banco.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/leituraAgendaGoogle`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ evento, alcance: "este" }),
      }),
    );
    return { status: resposta.status, corpo: await resposta.json() };
  }
  it("leituraAgendaGoogle não lê o evento da outra conta", async () => {
    const { a, b, evento } = await preparar();
    const antes = await linhasDe(banco, tabelasDaAgenda, a.titular);
    const alheia = await ler(b, evento);
    const ausente = await ler(b, banco.novoId());
    expect(alheia.status).toBe(ausente.status);
    expect(alheia.corpo.error?.code).toBe(ausente.corpo.error?.code);
    expect(alheia.corpo.data).toEqual(ausente.corpo.data);
    expect(JSON.stringify(alheia.corpo)).not.toContain(segredo);
    expect(await linhasDe(banco, tabelasDaAgenda, a.titular)).toEqual(antes);
    const propria = await ler(a, evento);
    expect(propria.status).toBe(200);
    expect(propria.corpo.data.titulo).toBe(segredo);
  });
  it("pendenciaAgendaGoogle não revela a operação da outra conta", async () => {
    const { a, b, evento } = await preparar();
    const leitura = await ler(a, evento);
    expect(leitura.status).toBe(200);
    const { etag, selo, titulo } = leitura.corpo.data;
    const proposta = banco.novoId();
    expect(
      (
        await a.comando("proporAlteracaoAgendaGoogle", {
          entity_id: proposta,
          changes: {
            evento: { next: evento },
            etag: { next: etag },
            selo: { next: selo },
            alcance: { next: "este" },
            avisar: { next: false },
            changes: {
              next: [{ field: "title", before: titulo, after: "Título sintético alterado" }],
            },
          },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
    const antes = await linhasDe(banco, tabelasDaAgenda, a.titular);
    const alheia = await b.consulta("pendenciaAgendaGoogle", { evento, alcance: "este" });
    const ausente = await b.consulta("pendenciaAgendaGoogle", {
      evento: banco.novoId(),
      alcance: "este",
    });
    expect(alheia.status).toBe(ausente.status);
    expect(alheia.corpo.error?.code).toBe(ausente.corpo.error?.code);
    expect(alheia.corpo.data).toEqual(ausente.corpo.data);
    expect(JSON.stringify(alheia.corpo)).not.toContain(segredo);
    expect(await linhasDe(banco, tabelasDaAgenda, a.titular)).toEqual(antes);
    expect(
      (await a.consulta("pendenciaAgendaGoogle", { evento, alcance: "este" })).corpo.data,
    ).toMatchObject({ id: proposta, situacao: "proposed" });
  });
});
