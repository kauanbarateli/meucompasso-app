/** Leituras e ação com dados da dona, outra conta e alvo inexistente. */
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarGoogleSimulado } from "@app/conectores/google/simulador";
import { provedorDoGoogle } from "@app/conexoes/servidor";
import type { Contexto, ModuloNoServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";
import { linhasDe, tabelasComTitular } from "./acesso-cruzado-apoio.ts";
import { conta, montarBancada } from "./conexoes/apoio.ts";

const NOME = "Zircônio privado sintético";
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let tabelas: string[];
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  tabelas = await tabelasComTitular(ambiente);
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const modulo = (nome: string) => {
  const achado: ModuloNoServidor | undefined = MODULOS.find(({ id }) => id === nome);
  if (!achado) throw new Error(`Módulo ${nome} ausente.`);
  return achado;
};
const fonteDeBusca = (nome: string, tipo: string) => {
  const fonte = modulo(nome).busca?.fontes?.find((item) => item.tipo === tipo);
  if (!fonte) throw new Error(`Fonte ${nome}.${tipo} ausente.`);
  return fonte;
};
const vinculavel = (nome: string, tipo: string) => {
  const fonte = modulo(nome).vinculaveis?.find((item) => item.tipo === tipo);
  if (!fonte) throw new Error(`Vinculável ${nome}.${tipo} ausente.`);
  return fonte;
};
const pergunta = (nome: string, tipo: string) => {
  const fonte = modulo(nome).perguntas?.find((item) => item.tipo === tipo);
  if (!fonte) throw new Error(`Pergunta ${nome}.${tipo} ausente.`);
  return fonte;
};
function como<T>(pessoa: Pessoa, acao: (contexto: Contexto) => Promise<T>) {
  return ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    acao({
      banco,
      titular: pessoa.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: ambiente.relogio.agora(),
      cadastro: ambiente.relogio.agora(),
      doAplicativo: true,
      temCapacidade: () => true,
      alcanca: () => true,
    }),
  );
}
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
async function criar(comando: string, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  const resposta = await a.comando(comando, { entity_id: id, changes: novos(campos) });
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
  return id;
}
async function intacta<T>(acao: () => Promise<T>) {
  const antes = await linhasDe(ambiente, tabelas, a.titular);
  const resultado = await acao();
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antes);
  return resultado;
}

async function provarBusca(nome: string, tipo: string, id: Id) {
  const fonte = fonteDeBusca(nome, tipo);
  const sem = await como(b, (c) => fonte.ler(c, [ambiente.novoId()]));
  const alheio = await intacta(() => como(b, (c) => fonte.ler(c, [id])));
  expect(alheio).toEqual(sem);
  expect(JSON.stringify(alheio)).not.toContain(NOME);
  const proprio = await como(a, (c) => fonte.ler(c, [id]));
  expect(proprio).toEqual(expect.arrayContaining([expect.objectContaining({ id })]));
  expect(JSON.stringify(proprio)).toContain(NOME);
}
async function provarListaDeBusca(nome: string, tipo: string, id: Id) {
  const fonte = fonteDeBusca(nome, tipo);
  const alheio = await intacta(() => como(b, (c) => fonte.listar(c, null, 500)));
  expect(alheio).not.toContain(id);
  const propria = await como(a, (c) => fonte.listar(c, null, 500));
  expect(propria).toContain(id);
}
async function provarVinculavel(nome: string, tipo: string, id: Id) {
  const fonte = vinculavel(nome, tipo);
  const sem = await como(b, async (c) => [...(await fonte.ler(c, [ambiente.novoId()])).entries()]);
  const alheio = await intacta(() =>
    como(b, async (c) => [...(await fonte.ler(c, [id])).entries()]),
  );
  expect(alheio).toEqual(sem);
  const proprio = await como(a, (c) => fonte.ler(c, [id]));
  expect(proprio.get(id)).toMatchObject({ titulo: NOME });
}
async function provarListaVinculavel(nome: string, tipo: string, id: Id) {
  const fonte = vinculavel(nome, tipo);
  const alheio = await intacta(() => como(b, (c) => fonte.listar(c, 100)));
  expect(alheio).not.toEqual(expect.arrayContaining([expect.objectContaining({ id })]));
  expect(JSON.stringify(alheio)).not.toContain(NOME);
  const proprio = await como(a, (c) => fonte.listar(c, 100));
  expect(proprio).toEqual(expect.arrayContaining([expect.objectContaining({ id, titulo: NOME })]));
}
async function arquivo() {
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO stored_objects (owner_id,id,purpose,original_name,created_at) VALUES ($1,$2,'drive_pdf',$3,now())",
    [a.titular, id, NOME],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,object_id,name,origin,modified_at,channel) VALUES ($1,$2,$2,$3,'envio',now(),'web')",
    [a.titular, id, NOME],
  );
  return id;
}
async function video(tipo: "serie" | "filme") {
  return tipo === "serie"
    ? criar("criarSerie", {
        title: NOME,
        release_year: null,
        season_episodes: [8],
        season: 1,
        episode: 0,
      })
    : criar("criarFilme", {
        title: NOME,
        release_year: null,
        duration_minutes: 108,
        initial_minute: null,
      });
}

it("tarefas.pergunta.hoje.ler separa as tarefas", async () => {
  const id = await criar("criarTarefa", { title: NOME, description: "", due_on: "2026-03-16" });
  const fonte = pergunta("tarefas", "hoje");
  const respostaB = await intacta(() => como(b, (c) => fonte.ler(c)));
  expect(respostaB).toMatchObject({ total: 0, registros: [] });
  const propria = await como(a, (c) => fonte.ler(c));
  expect(propria.registros).toEqual(
    expect.arrayContaining([expect.objectContaining({ id, titulo: NOME })]),
  );
});

it("avisos.pergunta.avisos.ler separa os avisos", async () => {
  const id = await criar("criarTarefa", {
    title: NOME,
    description: "",
    due_on: "2026-03-16",
    due_time: "17:00",
  });
  const marcado = await a.comando("marcarAviso", {
    entity_id: id,
    changes: novos({ item_type: "tarefa", lead: "na_hora", hour: null }),
  });
  expect(marcado.corpo.receipt.result).toBe("applied");
  const fonte = pergunta("avisos", "avisos");
  const respostaB = await intacta(() => como(b, (c) => fonte.ler(c)));
  expect(respostaB).toMatchObject({ total: 0, registros: [] });
  const propria = await como(a, (c) => fonte.ler(c));
  expect(propria.registros).toEqual(
    expect.arrayContaining([expect.objectContaining({ titulo: NOME })]),
  );
});

it("financas.busca.lancamento.ler separa os lançamentos", async () => {
  const id = await criar("criarLancamento", {
    kind: "saida",
    amount_cents: 500,
    occurred_on: "2026-03-16",
    description: NOME,
    category: null,
    account_id: null,
    destination_id: null,
  });
  await provarBusca("financas", "lancamento", id);
});

for (const tipo of ["serie", "filme"] as const) {
  it(`biblioteca.vinculavel.${tipo}.ler separa as obras`, async () =>
    provarVinculavel("biblioteca", tipo, await video(tipo)));
  it(`biblioteca.vinculavel.${tipo}.listar separa as obras`, async () =>
    provarListaVinculavel("biblioteca", tipo, await video(tipo)));
}

it("arquivos.busca.arquivo.ler separa os arquivos", async () =>
  provarBusca("arquivos", "arquivo", await arquivo()));
it("arquivos.busca.arquivo.listar separa os arquivos", async () =>
  provarListaDeBusca("arquivos", "arquivo", await arquivo()));
it("arquivos.vinculavel.arquivo.ler separa os arquivos", async () =>
  provarVinculavel("arquivos", "arquivo", await arquivo()));
it("arquivos.vinculavel.arquivo.listar separa os arquivos", async () =>
  provarListaVinculavel("arquivos", "arquivo", await arquivo()));

async function criarFala() {
  const documento = ambiente.novoId();
  const fala = ambiente.novoId();
  const conteudo = {
    title: NOME,
    revision: 1,
    speakers: [{ id: "s1", label: "Pessoa sintética", labelStatus: "confirmed" }],
    utterances: [{ id: fala, speakerId: "s1", startMs: 1000, endMs: 2000, text: NOME, flags: [] }],
    gaps: [],
  };
  await ambiente.comoAdmin(
    "INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,$3,now(),'timbro')",
    [a.titular, documento, NOME],
  );
  await ambiente.comoAdmin(
    "INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,100)",
    [a.titular, documento, JSON.stringify(conteudo)],
  );
  await ambiente.comoAdmin(
    "INSERT INTO jobs (owner_id,id,kind,entity_type,entity_id,created_at) VALUES ($1,$2,'reunioes','transcricao',$3,$4)",
    [a.titular, ambiente.novoId(), documento, ambiente.relogio.agora()],
  );
  await criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "reunioes"),
  }).executar();
  return fala;
}
it("reunioes.busca.fala_reuniao.ler separa as falas", async () => {
  await provarBusca("reunioes", "fala_reuniao", await criarFala());
});

it("financas.registrar_pagamento não propõe a conta alheia", async () => {
  const id = await criar("criarContaAPagar", {
    name: NOME,
    amount_cents: 14800,
    due_on: "2026-03-18",
    alert_time: null,
  });
  const acao = modulo("financas").acoes?.find(
    ({ nome }) => nome === "financas.registrar_pagamento",
  );
  if (!acao) throw new Error("Ação de pagamento ausente.");
  const conferir = (pessoa: Pessoa, contaId: Id) =>
    como(pessoa, (c) => acao.conferir(c, { conta: contaId, pago_em: "2026-03-16" }));
  const ausente = await conferir(b, ambiente.novoId());
  const alheia = await intacta(() => conferir(b, id));
  expect(alheia).toEqual(ausente);
  expect(alheia).toMatchObject({ recusa: { code: "nao_encontrado" } });
  expect(JSON.stringify(alheia)).not.toContain(NOME);
  const propria = await conferir(a, id);
  expect(propria.resumo?.titulo).toContain(NOME);
});

it("conexoes.vinculavel.arquivo_google.listar separa as seleções", async () => {
  const google = criarGoogleSimulado({
    endereco: "https://google.exemplo.invalid/consentimento",
    calendarios: () => [],
  });
  const bancada = await montarBancada(undefined, [provedorDoGoogle(google, google.transportar)]);
  try {
    const dona = await bancada.pessoa();
    const outra = await bancada.pessoa();
    const inicio = await bancada.abrir(dona, "google");
    const ligada = await bancada.concluir(
      dona,
      "google",
      google.decidir(inicio, { conta: conta("sintetica") }),
    );
    if (!ligada.conexao) throw new Error("Conexão sintética ausente.");
    const concessao = await bancada.abrir(dona, "google", ligada.conexao, "drive");
    expect(
      (
        await bancada.concluir(
          dona,
          "google",
          google.decidir(concessao, { conta: conta("sintetica") }),
        )
      ).resultado,
    ).toBe("conectado");
    const item = bancada.ambiente.novoId();
    await bancada.ambiente.comoAdmin(
      "INSERT INTO google_drive_items (owner_id,id,connection_id,external_id,created_at,changed_at,changed_channel) VALUES ($1,$2,$3,'arquivo_sintetico',now(),now(),'web')",
      [dona.titular, item, ligada.conexao],
    );
    const fonte = bancada.conexoes.modulo.vinculaveis?.find(
      ({ tipo }) => tipo === "arquivo_google",
    );
    if (!fonte) throw new Error("Vinculável do Google ausente.");
    const ler = (titular: Id) =>
      bancada.ambiente.banco.comoPessoa(titular, (banco) =>
        fonte.listar(
          {
            banco,
            titular,
            fuso: fuso("America/Sao_Paulo"),
            agora: bancada.ambiente.relogio.agora(),
            doAplicativo: true,
            temCapacidade: () => true,
          },
          100,
        ),
      );
    const tabelasDaBancada = await tabelasComTitular(bancada.ambiente);
    const antes = await linhasDe(bancada.ambiente, tabelasDaBancada, dona.titular);
    const deOutra = await ler(outra.titular);
    expect(deOutra).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: item })]));
    expect(await linhasDe(bancada.ambiente, tabelasDaBancada, dona.titular)).toEqual(antes);
    expect(await ler(dona.titular)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: item, titulo: "Arquivo do Google Drive" }),
      ]),
    );
  } finally {
    await bancada.fechar();
  }
});

// Estas fontes usam candidatos próprios e jamais enumeram registros por listar.
for (const [nome, tipo] of [
  ["financas", "lancamento"],
  ["reunioes", "fala_reuniao"],
] as const) {
  it(`${nome}.busca.${tipo}.listar é deliberadamente vazia nas duas contas`, async () => {
    const fonte = fonteDeBusca(nome, tipo);
    const id =
      nome === "reunioes"
        ? await criarFala()
        : await criar("criarLancamento", {
            kind: "saida",
            amount_cents: 500,
            occurred_on: "2026-03-16",
            description: NOME,
            category: null,
            account_id: null,
            destination_id: null,
          });
    expect(await como(a, (c) => fonte.ler(c, [id]))).toEqual(
      expect.arrayContaining([expect.objectContaining({ id })]),
    );
    expect(await intacta(() => como(b, (c) => fonte.listar(c, null, 500)))).toEqual([]);
    expect(await como(a, (c) => fonte.listar(c, null, 500))).toEqual([]);
    const candidatos = fonte.candidatos;
    if (!candidatos) throw new Error("Fonte sem candidatos próprios.");
    expect(await intacta(() => como(b, (c) => candidatos(c, ["zirconio"], 100)))).toEqual([]);
    expect(await como(a, (c) => candidatos(c, ["zirconio"], 100))).toContain(id);
  });
}
