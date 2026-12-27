/**
 * A cópia do Drive sob a cota de conta nova, o teto de cópias e as corridas com cancelamento,
 * desistência e exclusão da conta. Veio da revisão do MC22-02.
 */
import { randomUUID } from "node:crypto";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import type { Id } from "@app/base/identificadores";
import { fuso } from "@app/base/tempo";
import { criarArmazenamentoEmMemoria, LIMITES_DE_ARQUIVOS } from "@app/conectores/armazenamento";
import { baixarCopiaDoGoogle, metadadosParaCopia } from "@app/conectores/google/copia-drive";
import { criarSimuladorDeCopia } from "@app/conectores/google/simulador-copia-drive";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { exigirCotaDeArquivo } from "@app/servidor/api";
import { criarFinalizadorDoServico } from "@app/servidor/arquivos";
import type { Banco } from "@app/servidor/banco";
import { criarExecutor } from "@app/servidor/trabalhos";
import {
  type Ambiente,
  abrirAmbiente,
  apagarLinhaDaConta,
  type Pessoa,
} from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { exigidos, textosAtuais } from "../legal/textos.ts";

const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
/** Quatro por quatro pontos, sintética. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGNQcGiAIwbiOABmQw4BvCqhbgAAAABJRU5ErkJggg==",
  "base64",
);
const ACESSO = "acesso-sintetico";
const SUB = "sub-sintetico";

const simulador = criarSimuladorDeCopia([
  {
    acesso: ACESSO,
    sub: SUB,
    arquivos: [
      {
        id: "documento",
        nome: "Sintetico.pdf",
        tipo: "application/pdf",
        versao: "7",
        podeBaixar: true,
        bytes: PDF,
      },
      {
        id: "imagem",
        nome: "Sintetica.png",
        tipo: "image/png",
        versao: "7",
        podeBaixar: true,
        bytes: PNG,
      },
    ],
  },
]);

/** Menor que qualquer arquivo daqui: na conta nova, o envio comum recusaria todos. */
const COTAS = { dias: 7, gravacoesPorDia: 1000, arquivosBytes: 10 };
let cotas: typeof COTAS | null = null;
const portaDaCota = { cotasDeContaNova: () => cotas };

const itens = new Map<string, { titular: Id; externo: string }>();
const objetos = new Map<string, Uint8Array>();
let gravadas: string[] = [];
/** O que o Google declara a mais, ou a menos, que os bytes que manda. */
let mentira = 0;
let finalizarCai = false;
let depoisDeBaixar: (() => Promise<void>) | undefined;
/** Roda com a versão em conferência, antes de gravar os bytes finais. */
let duranteAPublicacao: (() => Promise<void>) | undefined;
let publicando = false;

let ambiente: Ambiente;
let modulo: ReturnType<typeof criarArquivosNoServidor>;
let finalizador: ReturnType<typeof criarFinalizadorDoServico>;
let executor: ReturnType<typeof criarExecutor>;

beforeAll(async () => {
  const banco = {
    comoPessoa: ((...pedido: Parameters<Banco["comoPessoa"]>) =>
      ambiente.banco.comoPessoa(...pedido)) as Banco["comoPessoa"],
  } as Banco;
  const emMemoria = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
    objetos,
  });
  const memoria = {
    ...emMemoria,
    async gravar(entrada: Parameters<typeof emMemoria.gravar>[0]) {
      gravadas.push(entrada.chave);
      if (publicando && duranteAPublicacao) {
        const interromper = duranteAPublicacao;
        duranteAPublicacao = undefined;
        await interromper();
      }
      await emMemoria.gravar(entrada);
    },
  };
  modulo = criarArquivosNoServidor({
    disponivel: true,
    banco,
    armazenamento: memoria,
    copia: {
      ...portaDaCota,
      habilitado: true,
      autorizar: async ({ titular }, { item }) => (itens.get(item)?.titular === titular ? 1 : null),
      async metadados(ler, { conexao, item, sinal }) {
        const titular = await ler(async (contexto) => contexto.titular);
        const escolhido = itens.get(item);
        if (escolhido?.titular !== titular) return null;
        const metadados = await metadadosParaCopia({
          acesso: ACESSO,
          id: escolhido.externo,
          conta: conexao,
          identidadeGoogle: SUB,
          sinal,
          transportar: simulador.transportar,
        });
        return {
          metadados: { ...metadados, tamanho: (metadados.tamanho ?? 0) + mentira },
          geracao: 1,
        };
      },
      async receber(_ler, { metadados, sinal }, usar) {
        const { bytes } = await baixarCopiaDoGoogle({
          acesso: ACESSO,
          sinal,
          transportar: simulador.transportar,
          arquivo: metadados,
          limite: LIMITES_DE_ARQUIVOS.arquivoBytes,
        });
        await usar({ bytes, extensao: null });
        await depoisDeBaixar?.();
        return true;
      },
      async finalizar(titular, pedido) {
        if (finalizarCai) throw new Error("Processo interrompido.");
        publicando = true;
        try {
          return await finalizador(titular, pedido);
        } finally {
          publicando = false;
        }
      },
    },
  });
  ambiente = await abrirAmbiente({ conta: contaNoServidor, modulos: [contaNoServidor, modulo] });
  finalizador = criarFinalizadorDoServico({
    ...ambiente.fontes,
    ...portaDaCota,
    armazenamento: memoria,
    aceitesExigidos: exigidos(),
  });
  executor = criarExecutor({ ...ambiente.fontes, modulos: [modulo], armazenamento: memoria });
});

afterAll(() => ambiente?.fechar());

beforeEach(() => {
  cotas = null;
  gravadas = [];
  mentira = 0;
  finalizarCai = false;
  depoisDeBaixar = undefined;
  duranteAPublicacao = undefined;
  publicando = false;
});

async function pessoa({ nova = false } = {}) {
  const p = await ambiente.pessoa();
  await aceitar(ambiente.banco, p.titular, textosAtuais());
  // A cota compara com o relógio do banco, não com o do ambiente.
  await ambiente.comoAdmin(
    `UPDATE accounts SET created_at = clock_timestamp() - make_interval(days => $2::int)
      WHERE owner_id = $1`,
    [p.titular, nova ? 0 : 8],
  );
  return p;
}

const conexao = randomUUID();

async function pedir(p: Pessoa, externo: string) {
  const item = randomUUID() as Id;
  itens.set(item, { titular: p.titular, externo });
  const valores = {
    connection_id: conexao,
    item_id: item,
    formato: "original",
    versao_origem: "7",
    destino: null,
    confirmou_organizacao: true,
  };
  const envelope = p.envelope("copiarDoGoogle", {
    changes: Object.fromEntries(Object.entries(valores).map(([nome, next]) => [nome, { next }])),
  });
  const { corpo } = await p.enviar(envelope);
  return { id: envelope.entity_id as string, recibo: corpo.receipt };
}

async function copiar(p: Pessoa, externo: string) {
  const { id, recibo } = await pedir(p, externo);
  expect(recibo.result).toBe("applied");
  return id;
}

/** Avança o relógio para as novas tentativas vencerem. */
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
  const [linha] = await ambiente.comoAdmin<Record<"entradas" | "objetos" | "versoes", number>>(
    `SELECT (SELECT count(*)::int FROM drive_entries WHERE owner_id = $1) AS entradas,
            (SELECT count(*)::int FROM stored_objects WHERE owner_id = $1) AS objetos,
            (SELECT count(*)::int FROM stored_versions WHERE owner_id = $1) AS versoes`,
    [p.titular],
  );
  return linha;
}
const UMA = { entradas: 1, objetos: 1, versoes: 1 };
const NADA = { entradas: 0, objetos: 0, versoes: 0 };

/** Bytes que continuam guardados sem registro e sem lugar na fila de remoção. */
async function soltas() {
  return ambiente.comoAdmin(
    `SELECT chave FROM unnest($1::uuid[]) AS chave
      WHERE NOT EXISTS (SELECT 1 FROM stored_keys k WHERE k.storage_key = chave)
        AND NOT EXISTS (SELECT 1 FROM storage_private.removal_queue f WHERE f.storage_key = chave)`,
    [gravadas.filter((chave) => objetos.has(chave))],
  );
}

function cancelar(p: Pessoa, id: string, versao: number) {
  return p.comando("cancelarCopiaDoGoogle", {
    entity_id: id,
    observed_version: versao,
    changes: { estado: { seen: "copiando", next: "falhou" } },
  });
}

/** A mesma prova que o pedido de envio comum faz antes de reservar espaço. */
const envioComum = (p: Pessoa, tamanho: number) =>
  ambiente.banco.comoPessoa(p.titular, (banco) =>
    exigirCotaDeArquivo(banco, p.titular, COTAS, tamanho),
  );

test("a cópia de uma conta nova respeita a mesma cota de arquivos do envio comum", async () => {
  cotas = COTAS;
  const a = await pessoa({ nova: true });
  await expect(envioComum(a, PDF.length)).rejects.toMatchObject({
    codigo: "limite_arquivos_conta_nova",
  });
  // Recusar já no pedido ou falhar depois de saber o tamanho: os dois servem.
  const { id } = await pedir(a, "documento");
  await rodar();
  expect((await copiaDe(a, id))?.estado).not.toBe("pronta");
  expect(await guardados(a)).toEqual(NADA);
  expect(await soltas()).toEqual([]);
});

test("a imagem recusada pela cota não diz que o Google deixou de responder", async () => {
  cotas = COTAS;
  const a = await pessoa({ nova: true });
  const { id } = await pedir(a, "imagem");
  await rodar();
  const copia = await copiaDe(a, id);
  expect(copia?.estado).not.toBe("pronta");
  expect(await guardados(a)).toEqual(NADA);
  expect(copia?.motivo).not.toBe("origem_indisponivel");
});

test("a conta que passou do prazo copia acima da cota", async () => {
  cotas = COTAS;
  const a = await pessoa();
  const ids = [await copiar(a, "documento"), await copiar(a, "imagem")];
  await rodar();
  for (const id of ids) expect(await copiaDe(a, id)).toMatchObject({ estado: "pronta" });
  expect(await guardados(a)).toEqual({ entradas: 2, objetos: 2, versoes: 2 });
});

test("cancelar com a publicação em curso não publica nem deixa bytes soltos", async () => {
  const a = await pessoa();
  const id = await copiar(a, "documento");
  let recibo: { result: string } | undefined;
  duranteAPublicacao = async () => {
    const { versao } = await copiaDe(a, id);
    recibo = (await cancelar(a, id, versao)).corpo.receipt;
    // Outra instância já passa pela fila: ela não pode remover a chave antes de os bytes chegarem.
    await executor.executar();
  };
  await rodar();
  expect(recibo?.result).toBe("applied");
  expect(await copiaDe(a, id)).toMatchObject({
    estado: "falhou",
    motivo: "cancelada",
    arquivo: null,
  });
  expect(await guardados(a)).toEqual(NADA);
  expect(gravadas).toHaveLength(2);
  expect(await soltas()).toEqual([]);
});

test("a fila desistir antes de publicar devolve o espaço e não deixa entrada", async () => {
  const a = await pessoa();
  const id = await copiar(a, "documento");
  finalizarCai = true;
  await executor.executar();
  expect(await guardados(a)).toEqual(UMA);
  await rodar(10);
  expect(await copiaDe(a, id)).toMatchObject({ estado: "falhou", arquivo: null });
  expect(await guardados(a)).toEqual(NADA);
  expect(await soltas()).toEqual([]);
});

test.each([-1, 1])(
  "tamanho declarado com diferença de %i byte nunca vira cópia pronta",
  async (diferenca) => {
    const a = await pessoa();
    mentira = diferenca;
    const id = await copiar(a, "documento");
    await rodar(10);
    expect(await copiaDe(a, id)).toMatchObject({ estado: "falhou", arquivo: null });
    expect(await guardados(a)).toEqual(NADA);
    expect(await soltas()).toEqual([]);
  },
);

test("a mesma conta e o mesmo arquivo do Google em A e B viram cópias separadas", async () => {
  const [a, b] = [await pessoa(), await pessoa()];
  const [deA, deB] = [await copiar(a, "documento"), await copiar(b, "documento")];
  await rodar();
  const chaves = [];
  for (const [p, id] of [
    [a, deA],
    [b, deB],
  ] as const) {
    expect(await copiaDe(p, id)).toMatchObject({ estado: "pronta" });
    expect(await guardados(p)).toEqual(UMA);
    const linhas = await ambiente.comoAdmin<{ storage_key: string }>(
      "SELECT storage_key FROM stored_keys WHERE owner_id = $1",
      [p.titular],
    );
    chaves.push(...linhas.map(({ storage_key }) => storage_key));
  }
  expect(new Set(chaves).size).toBe(chaves.length);
  expect(await copiaDe(a, deB)).toBeUndefined();
  expect(await copiaDe(b, deA)).toBeUndefined();
});

test("a chave reservada por A não serve a B, nem a A depois de tomada ou vencida", async () => {
  const [a, b] = [await pessoa(), await pessoa()];
  const chave = await ambiente.banco.comoPessoa(a.titular, async (banco) => {
    const { rows } = await sql<{
      chave: string;
    }>`SELECT storage_private.reservar_chegada_da_copia() AS chave`.execute(banco);
    return rows[0]?.chave;
  });
  const assumir = (p: Pessoa) =>
    ambiente.banco.comoPessoa(p.titular, async (banco) => {
      const { rows } = await sql<{ ok: boolean }>`SELECT storage_private.assumir_chegada_da_copia(
        ${chave}::uuid, gen_random_uuid(), gen_random_uuid()) AS ok`.execute(banco);
      return rows[0]?.ok;
    });
  expect(await assumir(b)).toBe(false);
  await ambiente.comoAdmin(
    "UPDATE storage_private.removal_queue SET claimed_at = now() WHERE storage_key = $1",
    [chave],
  );
  expect(await assumir(a)).toBe(false);
  await ambiente.comoAdmin(
    `UPDATE storage_private.removal_queue
      SET claimed_at = NULL, remove_after = now() - interval '1 minute' WHERE storage_key = $1`,
    [chave],
  );
  expect(await assumir(a)).toBe(false);
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM storage_private.removal_queue WHERE storage_key = $1",
      [chave],
    ),
  ).toEqual([{ owner_id: a.titular }]);
});

test("excluir a conta durante o download deixa os bytes na fila sem titular", async () => {
  const a = await pessoa();
  await copiar(a, "documento");
  depoisDeBaixar = async () => {
    depoisDeBaixar = undefined;
    const contexto = (banco: Parameters<Parameters<Banco["comoPessoa"]>[1]>[0]) => ({
      banco,
      titular: a.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: ambiente.relogio.agora(),
    });
    // A mesma ordem de `drive.banco.test.ts`: o comum, o módulo, a conta e a linha dela.
    for (const tabela of ["jobs", "operation_receipts", "change_log", "used_identifiers"])
      await ambiente.comoAdmin(`DELETE FROM ${tabela} WHERE owner_id = $1`, [a.titular]);
    await ambiente.banco.comoPessoa(a.titular, async (banco) => {
      await modulo.dadosDaConta?.excluirDoTitular(contexto(banco));
    });
    await ambiente.comoAdmin("DELETE FROM change_counters WHERE owner_id = $1", [a.titular]);
    await ambiente.banco.comoPessoa(a.titular, async (banco) => {
      await contaNoServidor.dadosDaConta.excluirDoTitular(contexto(banco));
    });
    await apagarLinhaDaConta(ambiente.banco, a.titular);
  };
  await rodar();
  expect(gravadas).toHaveLength(1);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM accounts WHERE owner_id = $1", [a.titular]),
  ).toEqual([]);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM drive_copies WHERE owner_id = $1", [a.titular]),
  ).toEqual([]);
  expect(await guardados(a)).toEqual(NADA);
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM storage_private.removal_queue WHERE storage_key = ANY($1::uuid[])",
      [gravadas],
    ),
  ).toEqual([{ owner_id: null }]);
});

// Fica por último: deixa pedidos na fila de propósito.
test("as cópias em andamento têm o mesmo teto dos envios abertos", async () => {
  const a = await pessoa();
  for (let i = 0; i < LIMITES_DE_ARQUIVOS.enviosAbertos; i++) await copiar(a, "documento");
  expect((await pedir(a, "documento")).recibo.result).toBe("rejected");
});
