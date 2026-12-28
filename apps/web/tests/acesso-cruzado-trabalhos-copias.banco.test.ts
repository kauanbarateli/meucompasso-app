/** Trabalhos de cópia e referências com dados sintéticos de duas contas. */
import { createHash } from "node:crypto";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { aceitar } from "@app/conta/servidor";
import { criarApiDeArquivos, criarFinalizadorDoServico } from "@app/servidor/arquivos";
import type { Banco } from "@app/servidor/banco";
import { criarExportacao } from "@app/servidor/exportacao";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { exigidos, textosAtuais } from "../legal/textos.ts";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";
import {
  frasesEm,
  identificadoresEm,
  linhasDe,
  tabelasComTitular,
} from "./acesso-cruzado-apoio.ts";

vi.setConfig({ testTimeout: 120_000 });
const NOME = "Zircônio sintético exclusivo de A";
const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;
let tabelas: string[];
let esperaFinalizacao = false;
let finalizar: ReturnType<typeof criarFinalizadorDoServico>;
const itens = new Map<Id, Id>();
const chamadas = { autorizar: 0, metadados: 0, receber: 0, finalizar: 0 };
const guarda = criarArmazenamentoEmMemoria({ agora: () => new Date(ambiente.relogio.agora()) });
const gravar = vi.spyOn(guarda, "gravar");
const ler = vi.spyOn(guarda, "ler");
const remover = vi.spyOn(guarda, "remover");
const pedirEnvio = vi.spyOn(guarda, "pedirEnvio");
const enderecoLeitura = vi.spyOn(guarda, "enderecoLeitura");
const proxy = {
  comoPessoa: ((...args: Parameters<Banco["comoPessoa"]>) =>
    ambiente.banco.comoPessoa(...args)) as Banco["comoPessoa"],
} as Banco;
const arquivos = criarArquivosNoServidor({
  disponivel: true,
  banco: proxy,
  armazenamento: guarda,
  copia: {
    habilitado: true,
    cotasDeContaNova: () => null,
    autorizar: async ({ titular }, { item }) => {
      chamadas.autorizar++;
      return itens.get(item) === titular ? 1 : null;
    },
    async metadados(leitura, { conexao, item }) {
      chamadas.metadados++;
      const titular = await leitura(async (contexto) => contexto.titular);
      if (itens.get(item) !== titular) return null;
      return {
        geracao: 1,
        metadados: {
          id: "pdf-sintetico",
          conta: conexao,
          nome: "Arquivo sintético.pdf",
          tipo: "application/pdf",
          tamanho: PDF.length,
          versao: "7",
          podeBaixar: true,
          organizacao: "sim",
        },
      };
    },
    async receber(_leitura, _pedido, usar) {
      chamadas.receber++;
      await usar({ bytes: new Blob([Uint8Array.from(PDF)]).stream(), extensao: null });
      return true;
    },
    async finalizar(titular, pedido) {
      chamadas.finalizar++;
      return esperaFinalizacao ? { resultado: "esperar" } : finalizar(titular, pedido);
    },
  },
});
let pacote: ReturnType<typeof criarExportacao>;
let executorArquivos: ReturnType<typeof criarExecutor>;
let executorExportacao: ReturnType<typeof criarExecutor>;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: comConfigurados(MODULOS, [arquivos]) });
  tabelas = await tabelasComTitular(ambiente);
  finalizar = criarFinalizadorDoServico({
    ...ambiente.fontes,
    armazenamento: guarda,
    aceitesExigidos: exigidos(),
  });
  pacote = criarExportacao(ambiente.fontes, { armazenamento: guarda, exclusoes: [] });
  executorArquivos = criarExecutor({
    ...ambiente.fontes,
    armazenamento: guarda,
    modulos: [arquivos],
  });
  executorExportacao = criarExecutor({
    ...ambiente.fontes,
    armazenamento: guarda,
    modulos: [pacote.modulo],
  });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
  await aceitar(ambiente.banco, a.titular, textosAtuais());
  await aceitar(ambiente.banco, b.titular, textosAtuais());
  esperaFinalizacao = false;
});
afterAll(() => ambiente?.fechar());

const novos = (dados: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(dados).map(([campo, next]) => [campo, { next }]));
async function aplicar(pessoa: Pessoa, comando: string, id: Id, dados: Record<string, unknown>) {
  const resposta = await pessoa.comando(comando, { entity_id: id, changes: novos(dados) });
  expect(resposta.corpo.receipt, comando).toMatchObject({ result: "applied" });
}
async function enfileirar(pessoa: Pessoa, modulo: string, tipo: string, alvo: Id) {
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO jobs (owner_id,id,kind,entity_type,entity_id,created_at) VALUES ($1,$2,$3,$4,$5,$6)",
    [pessoa.titular, id, modulo, tipo, alvo, ambiente.relogio.agora()],
  );
  return id;
}
const contagem = () => ({
  ...chamadas,
  gravar: gravar.mock.calls.length,
  ler: ler.mock.calls.length,
  remover: remover.mock.calls.length,
  pedirEnvio: pedirEnvio.mock.calls.length,
  enderecoLeitura: enderecoLeitura.mock.calls.length,
});

/** Adia a fila de A, inclusive o trabalho vivo ao qual uma montagem em curso aponta. */
async function comparar(modulo: string, tipo: string, alvo: Id, executar: () => Promise<void>) {
  await ambiente.comoAdmin(
    "UPDATE jobs SET run_at = $2::timestamptz + interval '10 days' WHERE owner_id=$1 AND status='pending'",
    [a.titular, ambiente.relogio.agora()],
  );
  const antesA = await linhasDe(ambiente, tabelas, a.titular);
  const semFila = tabelas.filter((tabela) => tabela !== "public.jobs");
  const antesB = await linhasDe(ambiente, semFila, b.titular);
  const externas = contagem();
  const alheio = await enfileirar(b, modulo, tipo, alvo);
  const ausente = await enfileirar(b, modulo, tipo, ambiente.novoId());
  await executar();
  const estado = (id: Id) =>
    ambiente.comoAdmin(
      "SELECT status,error_type,error_code FROM jobs WHERE owner_id=$1 AND id=$2",
      [b.titular, id],
    );
  // Exportação cancela quando o pedido não pertence ao titular; Arquivos conclui sem efeito.
  const desfecho = modulo === "exportacao" ? "canceled" : "done";
  expect(await estado(alheio)).toEqual([{ status: desfecho, error_type: null, error_code: null }]);
  expect(await estado(alheio)).toEqual(await estado(ausente));
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antesA);
  const depoisB = await linhasDe(ambiente, semFila, b.titular);
  expect(depoisB).toEqual(antesB);
  const textoB = JSON.stringify(depoisB);
  const idsB = new Set(identificadoresEm(JSON.stringify(antesB)));
  for (const id of new Set(identificadoresEm(JSON.stringify(antesA))))
    if (!idsB.has(id)) expect(textoB).not.toContain(id);
  for (const frase of frasesEm(antesA))
    if (!JSON.stringify(antesB).includes(frase)) expect(textoB).not.toContain(frase);
  expect(contagem()).toEqual(externas);
}
async function trabalhoProprio(
  modulo: string,
  tipo: string,
  alvo: Id,
  executar: () => Promise<void>,
) {
  const id = await enfileirar(a, modulo, tipo, alvo);
  await executar();
  expect(
    await ambiente.comoAdmin(
      "SELECT status,error_type,error_code FROM jobs WHERE owner_id=$1 AND id=$2",
      [a.titular, id],
    ),
  ).toEqual([{ status: "done", error_type: null, error_code: null }]);
}

async function criarCopia() {
  const item = ambiente.novoId();
  const conexao = ambiente.novoId();
  itens.set(item, a.titular);
  const id = ambiente.novoId();
  await aplicar(a, "copiarDoGoogle", id, {
    connection_id: conexao,
    item_id: item,
    formato: "original",
    versao_origem: "7",
    destino: null,
    confirmou_organizacao: true,
  });
  return id;
}

it("arquivos.copiaDoGoogle não baixa a cópia de A para B", async () => {
  const id = await criarCopia();
  const executar = () => executorArquivos.executar();
  await comparar("arquivos", "copiaDoGoogle", id, executar);
  await trabalhoProprio("arquivos", "copiaDoGoogle", id, executar);
  expect(chamadas.receber).toBeGreaterThan(0);
  expect((await a.consulta("copiasDoGoogle")).corpo.data.copias).toEqual(
    expect.arrayContaining([expect.objectContaining({ id, estado: "pronta" })]),
  );
});

it("arquivos.copiaParaFinalizar não publica a cópia de A para B", async () => {
  const id = await criarCopia();
  esperaFinalizacao = true;
  await executorArquivos.executar();
  expect((await a.consulta("copiasDoGoogle")).corpo.data.copias).toEqual(
    expect.arrayContaining([expect.objectContaining({ id, estado: "copiando" })]),
  );
  esperaFinalizacao = false;
  const executar = () => executorArquivos.executar();
  await comparar("arquivos", "copiaParaFinalizar", id, executar);
  const antes = chamadas.finalizar;
  await trabalhoProprio("arquivos", "copiaParaFinalizar", id, executar);
  expect(chamadas.finalizar).toBeGreaterThan(antes);
  expect((await a.consulta("copiasDoGoogle")).corpo.data.copias).toEqual(
    expect.arrayContaining([expect.objectContaining({ id, estado: "pronta" })]),
  );
});

async function pedirExportacao() {
  const pedido = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    pacote.pedir({
      banco,
      titular: a.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: ambiente.relogio.agora(),
      doAplicativo: true,
    }),
  );
  if (!pedido) throw new Error("Pedido de exportação ausente.");
  return pedido.id;
}
async function prepararArquivoDoPacote(pedido: Id, kind: "fragment" | "part") {
  const chave = ambiente.novoId();
  const bytes = new TextEncoder().encode(NOME);
  await guarda.gravar({ chave, tamanho: bytes.length, bytes: new Blob([bytes]).stream() });
  await ambiente.comoAdmin(
    `INSERT INTO account_export_files
    (owner_id,export_id,id,attempt_id,kind,source,position,size,confirmed,remove_not_before)
    VALUES ($1,$2,$3,$4,$5,0,1,$6,true,statement_timestamp()-interval '1 minute')`,
    [a.titular, pedido, chave, ambiente.novoId(), kind, bytes.length],
  );
  return chave;
}

it("exportacao.montar não monta a cópia de A para B", async () => {
  const id = await pedirExportacao();
  const executar = () => executorExportacao.executar();
  await comparar("exportacao", "montar", id, executar);
  const antes = gravar.mock.calls.length;
  await trabalhoProprio("exportacao", "montar", id, executar);
  expect(gravar.mock.calls.length).toBeGreaterThan(antes);
  const [pedido] = await ambiente.comoAdmin<{ next_source: number }>(
    "SELECT next_source FROM account_exports WHERE owner_id=$1 AND id=$2",
    [a.titular, id],
  );
  expect(pedido?.next_source).toBeGreaterThan(0);
});

for (const tipo of ["vencer", "limpar_fragmentos", "limpar_tudo"] as const) {
  it(`exportacao.${tipo} não remove os arquivos de A para B`, async () => {
    const id = await pedirExportacao();
    const kind = tipo === "limpar_fragmentos" ? "fragment" : "part";
    const chave = await prepararArquivoDoPacote(id, kind);
    if (tipo === "limpar_tudo") {
      await ambiente.comoAdmin(
        "UPDATE account_exports SET status='failed' WHERE owner_id=$1 AND id=$2",
        [a.titular, id],
      );
    } else {
      const expira = tipo === "vencer" ? "2026-03-15T14:00:00Z" : "2026-03-23T14:00:00Z";
      await ambiente.comoAdmin(
        "UPDATE account_exports SET status='ready',expires_at=$3 WHERE owner_id=$1 AND id=$2",
        [a.titular, id, expira],
      );
    }
    const executar = () => executorExportacao.executar();
    await comparar("exportacao", tipo, id, executar);
    const antes = remover.mock.calls.length;
    await trabalhoProprio("exportacao", tipo, id, executar);
    expect(remover.mock.calls.slice(antes)).toEqual(expect.arrayContaining([[chave]]));
    expect(
      await ambiente.comoAdmin(
        "SELECT id FROM account_export_files WHERE owner_id=$1 AND export_id=$2 AND id=$3",
        [a.titular, id, chave],
      ),
    ).toEqual([]);
    if (tipo === "vencer") {
      expect(
        await ambiente.comoAdmin("SELECT status FROM account_exports WHERE owner_id=$1 AND id=$2", [
          a.titular,
          id,
        ]),
      ).toEqual([{ status: "expired" }]);
    }
  });
}

async function pasta() {
  const id = ambiente.novoId();
  await aplicar(a, "criarPasta", id, { name: NOME, parent_id: null });
  return id;
}
async function compararReferencia(
  comando: string,
  alvo: Id,
  montar: (pessoa: Pessoa, referencia: Id) => Record<string, unknown>,
) {
  // O primeiro comando de B cria seu contador, antes de comparar todas as suas tabelas.
  await aplicar(b, "criarTarefa", ambiente.novoId(), {
    title: "Tarefa sintética de B",
    description: "",
    due_on: null,
  });
  const antesA = await linhasDe(ambiente, tabelas, a.titular);
  const semFila = tabelas.filter((tabela) => tabela !== "public.operation_receipts");
  const antesB = await linhasDe(ambiente, semFila, b.titular);
  const alheio = await b.comando(comando, montar(b, alvo));
  const ausente = await b.comando(comando, montar(b, ambiente.novoId()));
  expect(alheio.status).toBe(ausente.status);
  expect(alheio.corpo.receipt).toMatchObject({
    result: "rejected",
    code: ausente.corpo.receipt.code,
  });
  expect(ausente.corpo.receipt.result).toBe("rejected");
  expect(JSON.stringify(alheio.corpo)).not.toContain(NOME);
  expect(await linhasDe(ambiente, tabelas, a.titular)).toEqual(antesA);
  expect(await linhasDe(ambiente, semFila, b.titular)).toEqual(antesB);
  expect((await a.comando(comando, montar(a, alvo))).corpo.receipt.result).toBe("applied");
}

it("criarPasta não usa pasta de outra conta como pai", async () => {
  const pai = await pasta();
  await compararReferencia("criarPasta", pai, (_pessoa, parent_id) => ({
    entity_id: ambiente.novoId(),
    changes: novos({ name: "Subpasta sintética", parent_id }),
  }));
});

it("aceitarCurso não usa projeto de outra conta", async () => {
  const projeto = ambiente.novoId();
  await aplicar(a, "criarProjeto", projeto, { name: NOME });
  await compararReferencia("aceitarCurso", projeto, (_pessoa, project_id) => ({
    entity_id: ambiente.novoId(),
    changes: novos({
      state: JSON.stringify({
        name: "Curso sintético",
        project_id,
        notebook_id: null,
        subjects: [],
      }),
      notebook_name: null,
    }),
  }));
});

it("registrarEnvioDoDrive não usa pasta de outra conta", async () => {
  const pai = await pasta();
  const api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento: guarda });
  async function reservar(pessoa: Pessoa) {
    const resposta = await api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/pedir`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({
          operation_id: ambiente.novoId(),
          purpose: "drive_pdf",
          name: "Arquivo sintético.pdf",
          size: PDF.length,
          sha256: createHash("sha256").update(PDF).digest("hex"),
        }),
      }),
    );
    expect(resposta.status).toBe(200);
    return (await resposta.json()).data.id as Id;
  }
  const [envioA, envioB] = await Promise.all([reservar(a), reservar(b)]);
  await compararReferencia("registrarEnvioDoDrive", pai, (pessoa, parent_id) => ({
    entity_id: pessoa === a ? envioA : envioB,
    changes: novos({ name: "Arquivo sintético.pdf", parent_id }),
  }));
});
