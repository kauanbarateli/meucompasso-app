/**
 * Banco e arquivos no mesmo ponto: os arquivos sobem pelo caminho do produto, a cópia leva os
 * confirmados e a restauração devolve cada linha com o arquivo dela. O que não casar é contado.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { textosAtuais } from "../../../apps/web/legal/textos.ts";
import { aceitar } from "../../../modules/conta/servidor.ts";
import type { Id } from "../../../packages/base/identificadores.ts";
import { criarBanco } from "../../../packages/servidor/banco.ts";
import { type Armazem, criarArmazem } from "../armazem.ts";
import { copiar } from "../copia.ts";
import { registrarExclusao } from "../exclusoes.ts";
import { restaurar } from "../restauracao.ts";
import { criarArmazenamentoSimulado } from "../simulado.ts";
import {
  entrar,
  enviarArquivo,
  excluirConta,
  pdf,
  reconhece,
  semearDriveELivro,
  titulares,
} from "../sinteticos.ts";
import { type Cenario, criarCenario } from "./apoio.ts";

const AGORA = new Date("2026-03-16T13:00:00Z");
const DEPOIS = (minutos: number) => new Date(AGORA.getTime() + minutos * 60_000);
const A = "a@exemplo.invalid";
const B = "b@exemplo.invalid";

let cenario: Cenario;
const pastas: string[] = [];

beforeAll(async () => {
  cenario = await criarCenario(inject("banco"));
});

afterAll(async () => {
  await cenario.fechar();
  for (const pasta of pastas) rmSync(pasta, { recursive: true, force: true });
});

/** Uma origem com armazenamento e destino próprios, e os atalhos para copiar e restaurar. */
async function montagem() {
  const origem = await cenario.origem();
  const arquivos = criarArmazenamentoSimulado();
  const pasta = mkdtempSync(join(tmpdir(), "recuperacao-"));
  pastas.push(pasta);
  const armazem = criarArmazem({ pasta, chave: randomBytes(32) });
  return {
    origem,
    arquivos,
    pasta,
    armazem,
    enviar: (
      conteudo: Buffer,
      mais: { email?: string; objeto?: string; confirmar?: boolean } = {},
    ) => enviarArquivo(cenario.servico(origem.base), arquivos, { email: A, conteudo, ...mais }),
    chaveAtual: async (objeto: string) => {
      const [linha] = await cenario.sql<{ current_key: string }>(
        origem.base,
        "SELECT current_key FROM stored_objects WHERE id = $1",
        [objeto],
      );
      return linha?.current_key as string;
    },
    copiar: (minutos = 0, mais: { completa?: boolean; armazem?: Armazem } = {}) =>
      copiar({
        origem: origem.servidor,
        oficina: cenario.servidor(cenario.baseNova()),
        armazem,
        armazenamento: arquivos,
        agora: () => DEPOIS(minutos),
        ...mais,
      }),
    async voltar(
      mais: { aceitarFaltas?: boolean; armazenamento?: typeof arquivos; base?: string } = {},
    ) {
      const base = mais.base ?? cenario.baseNova();
      const armazenamento = mais.armazenamento ?? criarArmazenamentoSimulado();
      const volta = await restaurar({
        armazem,
        destino: cenario.servidor(base),
        agora: () => DEPOIS(10),
        aceitarFaltas: mais.aceitarFaltas ?? false,
        armazenamento,
      });
      return { base, armazenamento, volta };
    },
  };
}

it("a conta restaurada só volta a gravar depois de aceitar a nova política", async () => {
  const m = await montagem();
  const [titular] = await titulares(m.origem.servidor);
  if (!titular) throw new Error("Faltou a conta sintética.");
  // O ponto é anterior à versão 3, independentemente da política usada no ensaio de hoje.
  await cenario.sql(
    m.origem.base,
    "UPDATE policy_acceptances SET text_version = 2 WHERE owner_id = $1 AND document = 'privacidade'",
    [titular],
  );
  await m.copiar();
  const { base } = await m.voltar();
  const acesso = cenario.servico(base);
  const gravar = () => semearDriveELivro(acesso, { email: A, titular });
  const livros = () => cenario.sql(base, "SELECT title FROM works WHERE owner_id = $1", [titular]);

  await expect(gravar()).rejects.toThrow("criarPasta (403)");
  expect(await livros()).toEqual([]);
  const banco = criarBanco({
    host: acesso.host,
    port: acesso.porta,
    user: acesso.usuario,
    password: acesso.senha,
    database: base,
  });
  try {
    await aceitar(banco, titular as Id, textosAtuais());
  } finally {
    await banco.fechar();
  }
  await gravar();
  expect(await livros()).toEqual([{ title: "Livro sintético" }]);
});

async function conteudoDe(
  armazenamento: ReturnType<typeof criarArmazenamentoSimulado>,
  chave: string,
) {
  const corpo = await armazenamento.ler(chave);
  return corpo ? Buffer.from(await new Response(corpo).arrayBuffer()).toString() : null;
}

const chavesDasLinhas = async (base: string) =>
  (
    await cenario.sql<{ final_key: string }>(
      base,
      "SELECT final_key FROM stored_versions WHERE status = 'ready' ORDER BY 1",
    )
  ).map((linha) => linha.final_key);

describe("arquivos no ponto", () => {
  it("volta o arquivo confirmado junto da linha, e a chegada fica de fora", async () => {
    const m = await montagem();
    const nota = await m.enviar(pdf("nota"));
    await m.enviar(pdf("rascunho"), { confirmar: false });

    const copia = await m.copiar();
    const { base, armazenamento, volta } = await m.voltar();

    expect(copia.linhasSemArquivo).toBe(0);
    expect(m.armazem.listar("arquivos/")).toHaveLength(1);
    expect(volta.arquivos).toEqual({
      restaurados: 1,
      linhasSemArquivo: 0,
      versoesAntigasSemArquivo: 0,
      arquivosSemLinha: 0,
      porConta: [],
    });
    const chave = await m.chaveAtual(nota.objeto);
    expect(await armazenamento.listar()).toEqual([chave]);
    expect(await chavesDasLinhas(base)).toEqual([chave]);
    expect(await conteudoDe(armazenamento, chave)).toBe(pdf("nota").toString());
  });

  it("informa os arquivos sem linha por conta quando o armazenamento sobreviveu", async () => {
    const m = await montagem();
    const [a, b] = (await titulares(m.origem.servidor)) as [string, string];
    await m.enviar(pdf("antes"));
    await m.copiar();
    await m.enviar(pdf("depois"));
    await m.enviar(pdf("envio de B"), { email: B, confirmar: false });
    await m.arquivos.gravar({
      chave: "sem-titular-conhecido",
      tamanho: 1,
      bytes: new Blob(["x"]).stream(),
    });

    const { base, volta } = await m.voltar({ armazenamento: m.arquivos });

    expect(await chavesDasLinhas(base)).toHaveLength(1);
    expect(volta.arquivos.arquivosSemLinha).toBe(4);
    expect(volta.arquivos.linhasSemArquivo).toBe(0);
    expect(volta.arquivos).toMatchObject({
      porConta: expect.arrayContaining([
        { owner_id: a, linhasSemArquivo: 0, versoesAntigasSemArquivo: 0, arquivosSemLinha: 2 },
        { owner_id: b, linhasSemArquivo: 0, versoesAntigasSemArquivo: 0, arquivosSemLinha: 1 },
        { owner_id: null, linhasSemArquivo: 0, versoesAntigasSemArquivo: 0, arquivosSemLinha: 1 },
      ]),
    });
  });

  it("linha sem arquivo é contada na cópia e não é restaurada em silêncio", async () => {
    const m = await montagem();
    const [a, b] = (await titulares(m.origem.servidor)) as [string, string];
    const nota = await m.enviar(pdf("perdida"));
    const recibo = await m.enviar(pdf("recibo"), { email: B });
    m.arquivos.perder(await m.chaveAtual(nota.objeto));
    m.arquivos.perder(await m.chaveAtual(recibo.objeto));

    const copia = await m.copiar();
    expect(copia.linhasSemArquivo).toBe(2);
    const porConta = [a, b].map((owner_id) => ({
      owner_id,
      linhasSemArquivo: 1,
      versoesAntigasSemArquivo: 0,
      arquivosSemLinha: 0,
    }));
    const recusa = await m.voltar().catch((erro: unknown) => erro);
    expect(recusa).toBeInstanceOf(Error);
    expect((recusa as Error).message).toMatch(/2 linha\(s\) sem arquivo/);
    expect((recusa as Error).message).toContain(a);
    expect((recusa as Error).message).toContain(b);

    const { base, volta } = await m.voltar({ aceitarFaltas: true });
    expect(volta.arquivos).toMatchObject({
      restaurados: 0,
      linhasSemArquivo: 2,
      porConta: expect.arrayContaining(porConta),
    });
    expect(await chavesDasLinhas(base)).toHaveLength(2);
  });

  it("versão antiga já removida do armazenamento é contada, mas não segura a volta", async () => {
    const m = await montagem();
    const primeira = await m.enviar(pdf("versão um"));
    const antiga = await m.chaveAtual(primeira.objeto);
    await m.enviar(pdf("versão dois"), { objeto: primeira.objeto });
    m.arquivos.perder(antiga);

    await m.copiar();
    const { volta } = await m.voltar();

    expect(volta.arquivos).toMatchObject({
      restaurados: 1,
      linhasSemArquivo: 0,
      versoesAntigasSemArquivo: 1,
    });
  });

  it("não repõe a versão substituída depois de confirmar a remoção da chave", async () => {
    const m = await montagem();
    const { objeto } = await m.enviar(pdf("original"));
    const antiga = await m.chaveAtual(objeto);
    await m.copiar();
    await m.enviar(pdf("versão atual"), { objeto });
    const atual = await m.chaveAtual(objeto);
    m.arquivos.perder(antiga);
    await cenario.sql(
      m.origem.base,
      "DELETE FROM storage_private.removal_queue WHERE storage_key = $1",
      [antiga],
    );
    await cenario.sql(
      m.origem.base,
      "UPDATE stored_keys SET removed_at = now() WHERE storage_key = $1",
      [antiga],
    );

    await m.copiar(30);
    const { armazenamento, volta } = await m.voltar();

    expect(await armazenamento.listar()).toEqual([atual]);
    expect(await conteudoDe(armazenamento, atual)).toBe(pdf("versão atual").toString());
    expect(volta.arquivos).toMatchObject({ restaurados: 1, versoesAntigasSemArquivo: 0 });
  });

  it("reaplica a exclusão do arquivo e da entrada que o referencia no Drive", async () => {
    const m = await montagem();
    const [titular] = await titulares(m.origem.servidor);
    const { objeto } = await m.enviar(pdf("a excluir"));
    const { objeto: outro } = await m.enviar(pdf("a preservar"), { email: B });
    const chavePreservada = await m.chaveAtual(outro);
    await cenario.sql(
      m.origem.base,
      `INSERT INTO drive_entries (owner_id, id, object_id, name, origin, modified_at, channel)
        VALUES ($1, $2, $2, 'sintetico.pdf', 'envio', now(), 'web')`,
      [titular, objeto],
    );
    await m.copiar();
    const [linha] = await cenario.sql<{ version: string }>(
      m.origem.base,
      "SELECT version::text FROM stored_objects WHERE owner_id = $1 AND id = $2",
      [titular, objeto],
    );
    await registrarExclusao(
      m.armazem,
      {
        kind: "record",
        table: "stored_objects",
        owner_id: titular as string,
        id: objeto,
        version: linha?.version as string,
      },
      DEPOIS(5),
    );

    const { base, armazenamento, volta } = await m.voltar();

    expect(volta.exclusoesReaplicadas).toBe(1);
    expect(await armazenamento.listar()).toEqual([chavePreservada]);
    expect(await cenario.sql(base, "SELECT id FROM drive_entries WHERE id = $1", [objeto])).toEqual(
      [],
    );
    expect(
      await cenario.sql(base, "SELECT id FROM stored_objects WHERE id = $1", [objeto]),
    ).toEqual([]);
  });

  it("recusa o arquivo alterado no destino, e a cópia completa seguinte o repõe", async () => {
    const m = await montagem();
    const nota = await m.enviar(pdf("íntegra"));
    await m.copiar();
    const arquivo = join(m.pasta, m.armazem.listar("arquivos/")[0] as string);
    const bytes = readFileSync(arquivo);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] as number) ^ 1;
    writeFileSync(arquivo, bytes);

    await expect(m.voltar()).rejects.toThrow(/1 linha\(s\) sem arquivo/);
    await m.copiar(30, { completa: true });
    const { armazenamento } = await m.voltar();

    expect(await conteudoDe(armazenamento, await m.chaveAtual(nota.objeto))).toBe(
      pdf("íntegra").toString(),
    );
  });
});

describe("o que a restauração confere e prepara antes de abrir", () => {
  const naPastaDoDrive = (base: string, titular: string, objeto: string, nome: string) =>
    cenario.sql(
      base,
      `INSERT INTO drive_entries (owner_id, id, object_id, name, origin, modified_at, channel)
        VALUES ($1, $2, $2, $3, 'envio', now(), 'web')`,
      [titular, objeto, nome],
    );

  it("confere cada referência pelo resumo e não mostra nome nem conteúdo", async () => {
    const m = await montagem();
    const [titular] = (await titulares(m.origem.servidor)) as [string];
    const pronto = await m.enviar(pdf("conteúdo reservado"));
    const chegando = await m.enviar(pdf("ainda chegando"), { confirmar: false });
    await naPastaDoDrive(m.origem.base, titular, pronto.objeto, "nome-reservado.pdf");
    await naPastaDoDrive(m.origem.base, titular, chegando.objeto, "outro-reservado.pdf");
    await m.copiar();

    const { volta } = await m.voltar();

    expect(volta.referencias).toEqual({
      conferidas: 1,
      semConteudo: 0,
      semVersaoPronta: 1,
      porTabela: [
        { tabela: "public.drive_entries", conferidas: 1, semConteudo: 0, semVersaoPronta: 1 },
      ],
      porConta: [{ owner_id: titular, semConteudo: 0, semVersaoPronta: 1 }],
    });
    expect(JSON.stringify(volta)).not.toMatch(/reservado|chegando/);
  });

  it("com a falta aceita, conta a referência que ficou sem conteúdo", async () => {
    const m = await montagem();
    const [titular] = (await titulares(m.origem.servidor)) as [string];
    const enviado = await m.enviar(pdf("a estragar"));
    await naPastaDoDrive(m.origem.base, titular, enviado.objeto, "sintetico.pdf");
    await m.copiar();
    const arquivo = join(m.pasta, m.armazem.listar("arquivos/")[0] as string);
    const bytes = readFileSync(arquivo);
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] as number) ^ 1;
    writeFileSync(arquivo, bytes);

    const { volta } = await m.voltar({ aceitarFaltas: true });

    expect(volta.referencias).toMatchObject({ conferidas: 0, semConteudo: 1 });
    expect(volta.arquivos).toMatchObject({ linhasSemArquivo: 1 });
  });

  it("troca a época do diário e não deixa o aviso vencido sair por e-mail de novo", async () => {
    const m = await montagem();
    const [titular] = (await titulares(m.origem.servidor)) as [string];
    await cenario.sql(
      m.origem.base,
      `INSERT INTO notice_types (owner_id, id, item_type, enabled, email_enabled, changed_at, changed_channel)
        VALUES ($1, gen_random_uuid(), 'contaapagar', true, true, $2, 'web')`,
      [titular, DEPOIS(-60)],
    );
    // Um esperando o correio, um vencido ainda por tocar e um que só vence amanhã.
    for (const [mark, vence, pendente] of [
      ["pendente", DEPOIS(-30), true],
      ["vencido", DEPOIS(-5), false],
      ["futuro", DEPOIS(24 * 60), false],
    ] as const) {
      await cenario.sql(
        m.origem.base,
        `INSERT INTO notices (owner_id, id, item_type, item_id, mark, due_at, created_at,
           changed_at, changed_channel, email_pending, email_requested)
         VALUES ($1, gen_random_uuid(), 'contaapagar', gen_random_uuid(), $2, $3, $4, $4, 'web', $5, $5)`,
        [titular, mark, vence, DEPOIS(-60), pendente],
      );
    }
    const epoca = async (base: string) =>
      (await cenario.sql<{ epoch: string }>(base, "SELECT epoch FROM sync_meta.journal_epoch"))[0]
        ?.epoch;
    const antes = await epoca(m.origem.base);
    await m.copiar();

    const { base, volta } = await m.voltar();

    expect(await epoca(base)).not.toBe(antes);
    expect(volta.correiosCalados).toBe(2);
    expect(
      await cenario.sql(
        base,
        "SELECT mark, email_pending, email_requested FROM notices ORDER BY mark",
      ),
    ).toEqual([
      { mark: "futuro", email_pending: false, email_requested: false },
      { mark: "pendente", email_pending: false, email_requested: true },
      { mark: "vencido", email_pending: false, email_requested: true },
    ]);
  });
});

describe("interrupção e integridade da restauração", () => {
  it("retoma em outra base sem regravar o que voltou antes da interrupção", async () => {
    const m = await montagem();
    const primeira = await m.enviar(pdf("primeira"));
    const segunda = await m.enviar(pdf("segunda"));
    await m.copiar();

    const armazenamento = criarArmazenamentoSimulado();
    const gravar = armazenamento.gravar;
    const baseInterrompida = cenario.baseNova();
    const tentativas: string[] = [];
    await expect(
      m.voltar({
        base: baseInterrompida,
        armazenamento: {
          ...armazenamento,
          async gravar(entrada) {
            tentativas.push(entrada.chave);
            if (tentativas.length === 2) throw new Error("interrupção simulada");
            await gravar(entrada);
          },
        },
      }),
    ).rejects.toThrow("interrupção simulada");
    await expect(cenario.conectarComoServico(baseInterrompida)).rejects.toMatchObject({
      code: "42501",
    });
    expect(await armazenamento.listar()).toEqual([tentativas[0]]);

    const { base, volta } = await m.voltar({ armazenamento });
    const chaves = await Promise.all([m.chaveAtual(primeira.objeto), m.chaveAtual(segunda.objeto)]);
    expect(await chavesDasLinhas(base)).toEqual(chaves.toSorted());
    expect(await armazenamento.listar()).toEqual(chaves.toSorted());
    expect(await conteudoDe(armazenamento, chaves[0] as string)).toBe(pdf("primeira").toString());
    expect(await conteudoDe(armazenamento, chaves[1] as string)).toBe(pdf("segunda").toString());
    expect(volta.arquivos).toMatchObject({
      restaurados: 2,
      linhasSemArquivo: 0,
      arquivosSemLinha: 0,
    });
  });

  it("mantém a base fechada se o objeto sobrevivente tem bytes trocados", async () => {
    const m = await montagem();
    const nota = await m.enviar(pdf("integra"));
    const chave = await m.chaveAtual(nota.objeto);
    await m.copiar();
    m.arquivos.perder(chave);
    const outro = pdf("trocada");
    await m.arquivos.gravar({
      chave,
      tamanho: outro.length,
      bytes: new Blob([new Uint8Array(outro)]).stream(),
    });

    const base = cenario.baseNova();
    await expect(m.voltar({ base, armazenamento: m.arquivos })).rejects.toThrow(
      /1 linha\(s\) sem arquivo/,
    );
    await expect(cenario.conectarComoServico(base)).rejects.toMatchObject({ code: "42501" });
    expect(await conteudoDe(m.arquivos, chave)).toBe(outro.toString());
  });

  it("mantém a base fechada se a gravação devolver sucesso com um objeto truncado", async () => {
    const m = await montagem();
    const nota = await m.enviar(pdf("íntegra"));
    await m.copiar();

    const base = cenario.baseNova();
    const armazenamento = criarArmazenamentoSimulado();
    const truncado = pdf("íntegra").subarray(0, 12);
    await expect(
      m.voltar({
        base,
        armazenamento: {
          ...armazenamento,
          gravar: (entrada) =>
            armazenamento.gravar({
              ...entrada,
              tamanho: truncado.length,
              bytes: new Blob([new Uint8Array(truncado)]).stream(),
            }),
        },
      }),
    ).rejects.toThrow(/1 linha\(s\) sem arquivo/);
    await expect(cenario.conectarComoServico(base)).rejects.toMatchObject({ code: "42501" });
    expect(await conteudoDe(armazenamento, await m.chaveAtual(nota.objeto))).toBe(
      truncado.toString(),
    );
  });

  it("recusa a cópia cujo objeto cifrado foi truncado", async () => {
    const m = await montagem();
    await m.enviar(pdf("íntegra"));
    await m.copiar();
    const arquivo = join(m.pasta, m.armazem.listar("arquivos/")[0] as string);
    writeFileSync(arquivo, readFileSync(arquivo).subarray(0, 20));

    await expect(m.voltar()).rejects.toThrow(/1 linha\(s\) sem arquivo/);
  });
});

it("reutiliza o arquivo reposto se a cópia completa parou antes de publicar o ponto", async () => {
  const m = await montagem();
  const nota = await m.enviar(pdf("íntegra"));
  await m.copiar();
  const primeiro = m.armazem.listar("arquivos/")[0] as string;
  const arquivo = join(m.pasta, primeiro);
  writeFileSync(arquivo, readFileSync(arquivo).subarray(0, 20));

  await expect(
    m.copiar(5, {
      completa: true,
      armazem: {
        ...m.armazem,
        guardar(nome, bytes) {
          m.armazem.guardar(nome, bytes);
          if (nome.startsWith("arquivos/")) throw new Error("interrupção simulada");
        },
      },
    }),
  ).rejects.toThrow("interrupção simulada");
  expect(m.armazem.listar("pontos/")).toHaveLength(1);
  const objetos = m.armazem.listar("arquivos/");
  expect(objetos).toHaveLength(2);

  const copia = await m.copiar(5, { completa: true });
  expect(copia.bytesDeArquivos).toBe(0);
  expect(m.armazem.listar("arquivos/")).toEqual(objetos);
  const { armazenamento } = await m.voltar();
  expect(await conteudoDe(armazenamento, await m.chaveAtual(nota.objeto))).toBe(
    pdf("íntegra").toString(),
  );
});

describe("o que foi excluído depois do ponto", () => {
  it.each(["anterior", "igual", "posterior", "anterior com cópia faltando"])(
    "confere a linha e os bytes quando a versão do ponto é %s à exclusão",
    async (caso) => {
      const m = await montagem();
      const [a] = await titulares(m.origem.servidor);
      const arquivo = await m.enviar(pdf("primeira"));
      const versaoAtual = async () => {
        const [linha] = await cenario.sql<{ version: string }>(
          m.origem.base,
          "SELECT version::text FROM stored_objects WHERE id = $1",
          [arquivo.objeto],
        );
        if (!linha) throw new Error("Arquivo sintético ausente.");
        return linha.version;
      };
      const primeira = await versaoAtual();
      const chaveAntiga = await m.chaveAtual(arquivo.objeto);
      if (caso === "posterior") await m.enviar(pdf("segunda"), { objeto: arquivo.objeto });
      await m.copiar();
      const chaveDoPonto = await m.chaveAtual(arquivo.objeto);
      if (caso.startsWith("anterior")) await m.enviar(pdf("segunda"), { objeto: arquivo.objeto });
      const version = caso.startsWith("anterior") ? await versaoAtual() : primeira;
      await registrarExclusao(
        m.armazem,
        {
          kind: "record",
          table: "stored_objects",
          owner_id: a as string,
          id: arquivo.objeto,
          version,
        },
        DEPOIS(5),
      );
      if (caso === "anterior com cópia faltando") rmSync(join(m.pasta, "arquivos", chaveAntiga));

      const armazenamento = criarArmazenamentoSimulado();
      const gravadas: string[] = [];
      const { base, volta } = await m.voltar({
        armazenamento: {
          ...armazenamento,
          async gravar(entrada) {
            gravadas.push(entrada.chave);
            await armazenamento.gravar(entrada);
          },
        },
      });

      if (caso === "posterior") {
        expect(await chavesDasLinhas(base)).toContain(chaveDoPonto);
        expect(await conteudoDe(armazenamento, chaveDoPonto)).toBe(pdf("segunda").toString());
        expect(volta).toMatchObject({ exclusoesReaplicadas: 0, exclusoesSemEfeito: 1 });
      } else {
        expect(await chavesDasLinhas(base)).toEqual([]);
        expect(gravadas).toEqual([]);
        expect(await armazenamento.listar()).toEqual([]);
        expect(volta).toMatchObject({ exclusoesReaplicadas: 1, exclusoesSemEfeito: 0 });
      }
    },
  );

  it("nem a linha nem o arquivo da conta ou do objeto excluído voltam", async () => {
    const m = await montagem();
    const [a, b] = (await titulares(m.origem.servidor)) as [string, string];
    const fica = await m.enviar(pdf("fica"));
    const sai = await m.enviar(pdf("sai"));
    await m.enviar(pdf("da conta b"), { email: B });
    await m.copiar();
    const chaveQueFica = await m.chaveAtual(fica.objeto);
    const [objeto] = await cenario.sql<{ version: string }>(
      m.origem.base,
      "SELECT version::text FROM stored_objects WHERE id = $1",
      [sai.objeto],
    );
    if (!objeto) throw new Error("Arquivo sintético ausente.");
    await excluirConta(m.origem.servidor, b);
    await registrarExclusao(m.armazem, { kind: "account", owner_id: b }, DEPOIS(5));
    await registrarExclusao(
      m.armazem,
      {
        kind: "record",
        table: "stored_objects",
        owner_id: a,
        id: sai.objeto,
        version: objeto.version,
      },
      DEPOIS(6),
    );

    const { base, armazenamento } = await m.voltar();

    expect(await armazenamento.listar()).toEqual([chaveQueFica]);
    expect(await chavesDasLinhas(base)).toEqual([chaveQueFica]);
    expect(await cenario.sql(base, "SELECT DISTINCT owner_id FROM stored_keys")).toEqual([
      { owner_id: a },
    ]);
  });
});

describe("acesso depois de voltar", () => {
  it("derruba sessões, tokens e códigos, avisa e deixa entrar de novo", async () => {
    const m = await montagem();
    const [a] = (await titulares(m.origem.servidor)) as [string];
    await cenario.aparelho(m.origem.base, a);
    const segredo = randomBytes(32).toString("hex");
    const cookie = await entrar(cenario.servico(m.origem.base), A, segredo);
    expect(await reconhece(cenario.servico(m.origem.base), segredo, cookie)).toBe(true);
    await m.copiar();

    const { base, volta } = await m.voltar();

    expect(await reconhece(cenario.servico(base), segredo, cookie)).toBe(false);
    const [restam] = await cenario.sql<Record<string, number>>(
      base,
      `SELECT (SELECT count(*) FROM identity.session)::int AS sessoes,
              (SELECT count(*) FROM identity."oauthAccessToken")::int AS acessos,
              (SELECT count(*) FROM identity."oauthRefreshToken")::int AS renovacoes,
              (SELECT count(*) FROM identity.authorization_code_grant)::int AS codigos,
              (SELECT count(*) FROM identity.verification)::int AS links`,
    );
    expect(restam).toEqual({ sessoes: 0, acessos: 0, renovacoes: 0, codigos: 0, links: 0 });
    await expect(cenario.entrar(base, A)).resolves.toContain("session_token");
    expect(volta.avisos.join(" ")).toMatch(/entra de novo/);
    expect(volta.avisos.join(" ")).toMatch(/[Ss]enha e e-mail .*voltaram ao valor/);
  });
});
