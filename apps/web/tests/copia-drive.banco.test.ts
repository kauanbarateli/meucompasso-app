import { randomUUID } from "node:crypto";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import type { Id } from "@app/base/identificadores";
import { criarBuscaNoServidor } from "@app/busca/servidor";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import {
  baixarCopiaDoGoogle,
  exportarCopiaDoGoogle,
  metadadosParaCopia,
} from "@app/conectores/google/copia-drive";
import { criarSimuladorDeCopia } from "@app/conectores/google/simulador-copia-drive";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarFinalizadorDoServico } from "@app/servidor/arquivos";
import type { Banco } from "@app/servidor/banco";
import { agendar } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { exigidos, textosAtuais } from "../legal/textos.ts";

const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(60, 1)]);
const DOCUMENTO = "application/vnd.google-apps.document";
const NOME = "Relatório sintético.pdf";

const simulador = criarSimuladorDeCopia([
  {
    acesso: "acesso-sintetico",
    sub: "sub-sintetico",
    hd: "exemplo.invalid",
    arquivos: [
      {
        id: "binario",
        nome: NOME,
        tipo: "application/pdf",
        versao: "7",
        podeBaixar: true,
        bytes: PDF,
      },
      {
        id: "documento",
        nome: "Plano/de aula",
        tipo: DOCUMENTO,
        versao: "3",
        podeBaixar: true,
        bytes: Buffer.alloc(1),
        exportacoes: {
          "application/pdf": PDF,
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document": DOCX,
        },
      },
      {
        id: "enorme",
        nome: "Enorme",
        tipo: DOCUMENTO,
        versao: "1",
        podeBaixar: true,
        bytes: Buffer.alloc(1),
        exportacoes: { "application/pdf": Buffer.alloc(10_000_001) },
      },
      {
        id: "proibido",
        nome: "Proibido.pdf",
        tipo: "application/pdf",
        versao: "1",
        podeBaixar: false,
        bytes: PDF,
      },
    ],
  },
]);

/** O item escolhido no seletor, como o módulo das conexões o guardaria: de um titular só. */
const itens = new Map<string, { titular: Id; externo: string }>();
let geracao: number | null = 1;
/** Cada passagem pode ser interrompida uma vez: o processo "cai" ali. */
const cair = new Set<
  "antes_da_chave" | "depois_da_chave" | "depois_de_baixar" | "antes_de_finalizar"
>();
let depoisDePublicar: "segue" | "cai_uma_vez" | "cai_sempre" = "segue";
let depoisDeBaixar: (() => void) | undefined;
let chamadasDeMetadados = 0;
/** O Google devolvendo 401: quantas vezes mais, e quantas renovações foram pedidas. */
let recusas = 0;
let renovacoes = 0;
/** Só a prova do índice roda a busca; nas outras o aviso não teria quem o atenda. */
let comBusca = false;
/** O Drive que não responde a uma pessoa até ser solto, e quantas cópias dela esperam. */
let mudo: { titular: Id; solto: Promise<void>; presas: number; comOutra: number } | null = null;

function cairEm(passagem: Parameters<typeof cair.add>[0]) {
  if (cair.delete(passagem)) throw new Error("Processo interrompido.");
}

let ambiente: Ambiente;
/** Toda chave que recebeu bytes, para conferir que nenhuma ficou sem registro. */
const gravadas: string[] = [];
let executor: ReturnType<typeof criarExecutor>;
let finalizador: ReturnType<typeof criarFinalizadorDoServico>;
let modulo: ReturnType<typeof criarArquivosNoServidor>;

beforeAll(async () => {
  const banco = {
    comoPessoa: ((...pedido: Parameters<Banco["comoPessoa"]>) =>
      ambiente.banco.comoPessoa(...pedido)) as Banco["comoPessoa"],
  } as Banco;
  const emMemoria = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const memoria = {
    ...emMemoria,
    async gravar(entrada: Parameters<typeof emMemoria.gravar>[0]) {
      gravadas.push(entrada.chave);
      await emMemoria.gravar(entrada);
    },
  };
  const dono = async (titular: Id, item: Id) => itens.get(item)?.titular === titular;
  modulo = criarArquivosNoServidor({
    disponivel: true,
    banco,
    armazenamento: memoria,
    copia: {
      habilitado: true,
      cotasDeContaNova: () => null,
      async avisarRetirada(contexto, arquivo) {
        if (!comBusca) return;
        await agendar(contexto, {
          id: ambiente.fontes.ids.novo(),
          modulo: "busca",
          tipo: "itemDoDrive",
          entidade: arquivo,
        });
      },
      autorizar: async ({ titular }, { item }) => ((await dono(titular, item)) ? geracao : null),
      async metadados(ler, { conexao, item, sinal }) {
        const titular = await ler(async (contexto) => contexto.titular);
        const escolhido = itens.get(item);
        if (mudo?.titular === titular) {
          mudo.presas++;
          await mudo.solto;
          mudo.presas--;
        } else if (mudo) mudo.comOutra = Math.max(mudo.comOutra, mudo.presas);
        chamadasDeMetadados++;
        // A primeira leitura vem antes da chave; a segunda, depois dos bytes.
        if (chamadasDeMetadados === 1) cairEm("antes_da_chave");
        else cairEm("depois_de_baixar");
        if (escolhido?.titular !== titular || geracao === null) return null;
        if (recusas > 0) {
          recusas--;
          return {
            renovar: async () => {
              renovacoes++;
            },
          };
        }
        const metadados = await metadadosParaCopia({
          acesso: "acesso-sintetico",
          id: escolhido.externo,
          conta: conexao,
          identidadeGoogle: "sub-sintetico",
          sinal,
          transportar: simulador.transportar,
        });
        return { metadados, geracao };
      },
      async receber(_ler, { metadados, formato, sinal }, usar) {
        cairEm("depois_da_chave");
        const chamada = {
          acesso: "acesso-sintetico",
          sinal,
          transportar: simulador.transportar,
          arquivo: metadados,
        };
        if (formato === "original") {
          const { bytes } = await baixarCopiaDoGoogle({ ...chamada, limite: 50_000_000 });
          await usar({ bytes, extensao: null });
        } else await usar(await exportarCopiaDoGoogle({ ...chamada, formato }));
        depoisDeBaixar?.();
        return true;
      },
      async finalizar(titular, pedido) {
        cairEm("antes_de_finalizar");
        const fim = await finalizador(titular, pedido);
        if (depoisDePublicar !== "segue") {
          if (depoisDePublicar === "cai_uma_vez") depoisDePublicar = "segue";
          throw new Error("Processo interrompido depois de publicar.");
        }
        return fim;
      },
    },
  });
  ambiente = await abrirAmbiente({ conta: contaNoServidor, modulos: [contaNoServidor, modulo] });
  finalizador = criarFinalizadorDoServico({
    ...ambiente.fontes,
    armazenamento: memoria,
    aceitesExigidos: exigidos(),
  });
  executor = criarExecutor({
    ...ambiente.fontes,
    modulos: [modulo],
    armazenamento: memoria,
  });
});

afterAll(() => ambiente?.fechar());

beforeEach(() => {
  geracao = 1;
  cair.clear();
  depoisDePublicar = "segue";
  depoisDeBaixar = undefined;
  chamadasDeMetadados = 0;
  recusas = 0;
  renovacoes = 0;
  comBusca = false;
  mudo = null;
});

async function pessoa() {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, textosAtuais());
  return p;
}

function escolher(p: Pessoa, externo: string) {
  const item = randomUUID() as Id;
  itens.set(item, { titular: p.titular, externo });
  return item;
}

const conexao = randomUUID();

function pedir(p: Pessoa, item: Id, outros: Record<string, unknown> = {}) {
  const valores = {
    connection_id: conexao,
    item_id: item,
    formato: "original",
    versao_origem: "7",
    destino: null,
    confirmou_organizacao: true,
    ...outros,
  };
  return p.envelope("copiarDoGoogle", {
    changes: Object.fromEntries(Object.entries(valores).map(([nome, next]) => [nome, { next }])),
  });
}

async function copiar(p: Pessoa, externo: string, outros: Record<string, unknown> = {}) {
  const envelope = pedir(p, escolher(p, externo), outros);
  const resposta = await p.enviar(envelope);
  expect(resposta.corpo.receipt.result).toBe("applied");
  return { id: envelope.entity_id as string, envelope };
}

/** Roda a fila como o agendador, avançando o relógio para as novas tentativas vencerem. */
async function rodar(vezes = 3) {
  for (let i = 0; i < vezes; i++) {
    await executor.executar();
    ambiente.relogio.avancar(7 * 3_600_000);
  }
}

async function copiaDe(p: Pessoa, id: string) {
  const { corpo } = await p.consulta("copiasDoGoogle");
  return corpo.data.copias.find((copia: { id: string }) => copia.id === id);
}

async function guardados(p: Pessoa) {
  const [linha] = await ambiente.comoAdmin<{
    entradas: string;
    objetos: string;
    versoes: string;
  }>(
    `SELECT (SELECT count(*) FROM drive_entries WHERE owner_id = $1) AS entradas,
            (SELECT count(*) FROM stored_objects WHERE owner_id = $1) AS objetos,
            (SELECT count(*) FROM stored_versions WHERE owner_id = $1) AS versoes`,
    [p.titular],
  );
  return {
    entradas: Number(linha?.entradas),
    objetos: Number(linha?.objetos),
    versoes: Number(linha?.versoes),
  };
}

const UMA = { entradas: 1, objetos: 1, versoes: 1 };
const NADA = { entradas: 0, objetos: 0, versoes: 0 };

test("copia pelo caminho do envio, e repetir o pedido depois da resposta perdida não duplica", async () => {
  const a = await pessoa();
  const { id, envelope } = await copiar(a, "binario");
  expect((await a.enviar(envelope)).corpo.receipt.result).toBe("applied");
  await rodar();
  const copia = await copiaDe(a, id);
  expect(copia).toMatchObject({ estado: "pronta", motivo: null, nome: NOME });
  expect(await guardados(a)).toEqual(UMA);
  const drive = (await a.consulta("drive")).corpo.data;
  expect(drive.items).toContainEqual(
    expect.objectContaining({ id: copia.arquivo, name: NOME, status: "ready" }),
  );
  expect(drive.total_bytes).toBe(PDF.length);
  // A cópia pronta é do Drive da pessoa: retirar a permissão da conta não a alcança.
  geracao = null;
  await rodar();
  expect(await copiaDe(a, id)).toMatchObject({ estado: "pronta", arquivo: copia.arquivo });
  expect(await guardados(a)).toEqual(UMA);
  expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("sintético");
});

test("documento do Google é exportado, com nome seguro, e o segundo não substitui o primeiro", async () => {
  const a = await pessoa();
  const primeiro = await copiar(a, "documento", { formato: "pdf", versao_origem: "3" });
  const segundo = await copiar(a, "documento", { formato: "pdf", versao_origem: "3" });
  const editavel = await copiar(a, "documento", { formato: "editavel", versao_origem: "3" });
  await rodar();
  const nomes = (await a.consulta("drive")).corpo.data.items.map(
    (item: { name: string }) => item.name,
  );
  expect(nomes.sort()).toEqual([
    "Plano-de aula (2).pdf",
    "Plano-de aula.docx",
    "Plano-de aula.pdf",
  ]);
  for (const { id } of [primeiro, segundo, editavel])
    expect((await copiaDe(a, id)).estado).toBe("pronta");
});

test.each([
  ["proibido", { versao_origem: "1" }, "download_proibido"],
  ["enorme", { versao_origem: "1", formato: "pdf" }, "exportacao_grande"],
  ["binario", { versao_origem: "6" }, "origem_mudou"],
  ["binario", { formato: "pdf" }, "formato_indisponivel"],
  ["documento", { versao_origem: "3" }, "formato_indisponivel"],
])("%s %o falha com motivo, sem entrada nem espaço preso", async (externo, outros, motivo) => {
  const a = await pessoa();
  const { id } = await copiar(a, externo, outros);
  await rodar();
  expect(await copiaDe(a, id)).toMatchObject({ estado: "falhou", motivo, arquivo: null });
  expect(await guardados(a)).toEqual(NADA);
});

test("sem confirmação, sem permissão ou com destino inexistente o pedido é recusado", async () => {
  const a = await pessoa();
  const b = await pessoa();
  const item = escolher(a, "binario");
  for (const [quem, outros, codigo] of [
    [a, { confirmou_organizacao: false }, "confirmacao_necessaria"],
    [a, { destino: randomUUID() }, "destino_invalido"],
    [b, {}, "sem_permissao"],
  ] as const) {
    const { corpo } = await quem.enviar(pedir(quem, item, outros));
    expect(corpo.receipt).toMatchObject({ result: "rejected", code: codigo });
  }
  expect((await a.consulta("copiasDoGoogle")).corpo.data.copias).toEqual([]);
});

test.each(["antes_da_chave", "depois_da_chave", "depois_de_baixar", "antes_de_finalizar"] as const)(
  "cair %s e tentar de novo guarda um arquivo só",
  async (passagem) => {
    const a = await pessoa();
    const { id } = await copiar(a, "binario");
    cair.add(passagem);
    await executor.executar();
    expect((await copiaDe(a, id)).estado).toBe("copiando");
    await rodar();
    expect((await copiaDe(a, id)).estado).toBe("pronta");
    expect(await guardados(a)).toEqual(UMA);
    // O que ficou pelo caminho tem registro ou está na fila de remoção: nenhum byte solto.
    const soltas = await ambiente.comoAdmin(
      `SELECT chave FROM unnest($1::uuid[]) AS chave
        WHERE NOT EXISTS (SELECT 1 FROM stored_keys k WHERE k.storage_key = chave)
          AND NOT EXISTS (SELECT 1 FROM storage_private.removal_queue f WHERE f.storage_key = chave)`,
      [gravadas],
    );
    expect(soltas).toEqual([]);
  },
);

test("cair depois de publicar e antes de marcar reencontra o recibo", async () => {
  const a = await pessoa();
  const { id } = await copiar(a, "binario");
  depoisDePublicar = "cai_uma_vez";
  await executor.executar();
  await rodar();
  expect((await copiaDe(a, id)).estado).toBe("pronta");
  expect(await guardados(a)).toEqual(UMA);
});

test("a fila desistir de uma cópia já publicada a deixa pronta, nunca falha", async () => {
  const a = await pessoa();
  const { id } = await copiar(a, "binario");
  depoisDePublicar = "cai_sempre";
  await rodar(10);
  expect(await copiaDe(a, id)).toMatchObject({ estado: "pronta", motivo: null });
  expect(await guardados(a)).toEqual(UMA);
});

test("revogar durante o download ou antes de finalizar não publica nem deixa sobra", async () => {
  for (const quando of ["durante", "antes_de_finalizar"] as const) {
    geracao = 1;
    cair.clear();
    chamadasDeMetadados = 0;
    const a = await pessoa();
    const { id } = await copiar(a, "binario");
    if (quando === "durante") {
      depoisDeBaixar = () => {
        geracao = null;
      };
      await rodar();
    } else {
      depoisDeBaixar = undefined;
      cair.add("antes_de_finalizar");
      await executor.executar();
      geracao = 2;
      await rodar();
    }
    expect(await copiaDe(a, id)).toMatchObject({ estado: "falhou", motivo: "acesso_revogado" });
    expect(await guardados(a)).toEqual(NADA);
  }
});

function cancelar(p: Pessoa, id: string, versao: number) {
  return p.comando("cancelarCopiaDoGoogle", {
    entity_id: id,
    observed_version: versao,
    changes: { estado: { seen: "copiando", next: "falhou" } },
  });
}

test("cancelar tira a cópia antes e depois de existir a entrada", async () => {
  const a = await pessoa();
  const semArquivo = await copiar(a, "binario");
  expect((await cancelar(a, semArquivo.id, 1)).corpo.receipt.result).toBe("applied");
  await rodar();
  expect(await copiaDe(a, semArquivo.id)).toMatchObject({ estado: "falhou", motivo: "cancelada" });
  expect(await guardados(a)).toEqual(NADA);

  const comArquivo = await copiar(a, "binario");
  cair.add("antes_de_finalizar");
  await executor.executar();
  const antes = await copiaDe(a, comArquivo.id);
  expect(antes.arquivo).not.toBeNull();
  expect((await cancelar(a, comArquivo.id, antes.versao)).corpo.receipt.result).toBe("applied");
  await rodar();
  expect(await copiaDe(a, comArquivo.id)).toMatchObject({ estado: "falhou", arquivo: null });
  expect(await guardados(a)).toEqual(NADA);
});

test("cancelar depois de publicada não apaga, mesmo antes de a cópia ser marcada", async () => {
  const a = await pessoa();
  const { id } = await copiar(a, "binario");
  depoisDePublicar = "cai_uma_vez";
  await executor.executar();
  const antes = await copiaDe(a, id);
  expect(antes.estado).toBe("copiando");
  const recusado = (await cancelar(a, id, antes.versao)).corpo.receipt;
  expect(recusado).toMatchObject({ result: "rejected", code: "copia_pronta" });
  await rodar();
  expect((await copiaDe(a, id)).estado).toBe("pronta");
  expect((await cancelar(a, id, antes.versao)).corpo.receipt.result).toBe("conflict");
  expect(await guardados(a)).toEqual(UMA);
});

test("B não vê, não cancela e não leva a cópia de A; a exportação leva e a exclusão apaga", async () => {
  const a = await pessoa();
  const b = await pessoa();
  const { id } = await copiar(a, "binario");
  await rodar();
  expect((await b.consulta("copiasDoGoogle")).corpo.data.copias).toEqual([]);
  expect((await cancelar(b, id, 1)).corpo.receipt.code).toBe("nao_encontrado");

  const contexto = (banco: Parameters<Parameters<Banco["comoPessoa"]>[1]>[0], p: Pessoa) => ({
    banco,
    titular: p.titular,
    fuso: "America/Sao_Paulo" as never,
    agora: ambiente.relogio.agora(),
  });
  const exportado = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    modulo.dadosDaConta?.exportar(contexto(banco, a)),
  );
  expect(JSON.stringify(exportado)).toContain(id);
  await ambiente.banco.comoPessoa(a.titular, async (banco) => {
    await modulo.dadosDaConta?.excluirDoTitular(contexto(banco, a));
  });
  const restantes = await ambiente.comoAdmin("SELECT 1 FROM drive_copies WHERE owner_id = $1", [
    a.titular,
  ]);
  expect(restantes).toEqual([]);
  expect(await guardados(a)).toEqual(NADA);
});

test("os metadados avisam a organização e não saem para quem não escolheu o item", async () => {
  const a = await pessoa();
  const b = await pessoa();
  const item = escolher(a, "documento");
  const pedirMetadados = async (p: Pessoa) => {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/metadadosDaCopiaDoGoogle`, {
        method: "POST",
        headers: { ...p.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ conexao, item }),
      }),
    );
    return (await resposta.json()).data;
  };
  expect(await pedirMetadados(a)).toMatchObject({
    disponivel: true,
    nativo: true,
    tamanho: null,
    versao: "3",
    organizacao: "sim",
  });
  expect(await pedirMetadados(b)).toEqual({ disponivel: false, motivo: "acesso_revogado" });
});

test("a entrada retirada avisa a busca: o nome não fica no índice", async () => {
  comBusca = true;
  const busca = criarBuscaNoServidor({ modulos: [modulo], ids: ambiente.fontes.ids });
  const fila = criarExecutor({
    ...ambiente.fontes,
    modulos: [modulo, busca],
    armazenamento: criarArmazenamentoEmMemoria({
      agora: () => new Date(ambiente.relogio.agora()),
    }),
  });
  const a = await pessoa();
  const { id } = await copiar(a, "binario");
  const indexados = () =>
    ambiente.comoAdmin("SELECT 1 FROM search_entries WHERE owner_id = $1", [a.titular]);
  cair.add("antes_de_finalizar");
  await fila.executar();
  expect(await indexados()).toHaveLength(1);
  const { versao } = await copiaDe(a, id);
  expect((await cancelar(a, id, versao)).corpo.receipt.result).toBe("applied");
  await fila.executar();
  expect(await indexados()).toEqual([]);
});

test("o acesso recusado pede renovação, e a cópia segue com o acesso novo", async () => {
  const a = await pessoa();
  recusas = 1;
  const { id } = await copiar(a, "binario");
  await rodar();
  expect(renovacoes).toBe(1);
  expect(await copiaDe(a, id)).toMatchObject({ estado: "pronta" });
  expect(await guardados(a)).toEqual(UMA);
});

test("o acesso recusado sempre não repete para sempre: passado o prazo, a cópia falha", async () => {
  const a = await pessoa();
  recusas = 100;
  const { id } = await copiar(a, "binario");
  await rodar(5);
  expect(renovacoes).toBe(1);
  expect(await copiaDe(a, id)).toMatchObject({ estado: "falhou", motivo: "acesso_revogado" });
  expect(await guardados(a)).toEqual(NADA);
});

test("o prazo da renovação conta da primeira recusa, não do pedido", async () => {
  const a = await pessoa();
  const { id } = await copiar(a, "binario");
  // A fila só chega à cópia três horas depois do pedido.
  ambiente.relogio.avancar(3 * 3_600_000);
  recusas = 1;
  await rodar();
  expect(renovacoes).toBe(1);
  expect(await copiaDe(a, id)).toMatchObject({ estado: "pronta" });
});

test("com o Drive mudo para uma pessoa, as cinco cópias dela não seguram a cópia de outra", async () => {
  const [muda, outra] = [await pessoa(), await pessoa()];
  let soltar = () => {};
  const solto = new Promise<void>((resolver) => {
    soltar = resolver;
  });
  const calado = { titular: muda.titular, solto, presas: 0, comOutra: 0 };
  mudo = calado;
  const delas = [];
  for (let i = 0; i < 5; i++) delas.push((await copiar(muda, "binario")).id);
  ambiente.relogio.avancar(1_000);
  const { id } = await copiar(outra, "binario");

  const passagem = executor.executar();
  try {
    await expect
      .poll(async () => (await copiaDe(outra, id)).estado, { timeout: 10_000 })
      .toBe("pronta");
    // Enquanto a outra tinha o que fazer, a muda não passou de duas vagas.
    expect(calado.comOutra).toBeLessThanOrEqual(2);
  } finally {
    soltar();
    await passagem;
  }
  await rodar();
  for (const copia of delas) expect((await copiaDe(muda, copia)).estado).toBe("pronta");
});
