import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, inject, it } from "vitest";
import { resumo } from "../acervo.ts";
import { criarArmazem } from "../armazem.ts";
import { executarCopia } from "../comando.ts";
import { copiar } from "../copia.ts";
import { lerExclusoes, reaplicar, registrarExclusao } from "../exclusoes.ts";
import { lerPonto } from "../ponto.ts";
import { abrirCopia, publicarCopia } from "../publicacao.ts";
import { restaurar } from "../restauracao.ts";
import { copiarParaAcervo } from "../rodada.ts";
import { criarArmazenamentoSimulado } from "../simulado.ts";
import { enviarArquivo, NOVA_TAREFA, pdf, titulares } from "../sinteticos.ts";
import { type Cenario, criarCenario } from "./apoio.ts";

let cenario: Cenario;
beforeAll(async () => {
  cenario = await criarCenario(inject("banco"));
});
afterAll(() => cenario.fechar());

it("volta banco e arquivos só do acervo e reaplica exclusões posteriores ao ponto", async () => {
  const pasta = await mkdtemp(join(tmpdir(), "copia-independente-"));
  try {
    const preparo = join(pasta, "preparo");
    const cifra = randomBytes(32);
    const armazem = criarArmazem({ pasta: preparo, chave: cifra });
    const acervo = criarArmazenamentoSimulado();
    const drive = criarArmazenamentoSimulado();
    const origem = await cenario.origem();
    const servico = cenario.servico(origem.base);
    const fica = await enviarArquivo(servico, drive, {
      email: "a@exemplo.invalid",
      conteudo: pdf("fica"),
    });
    const sai = await enviarArquivo(servico, drive, {
      email: "a@exemplo.invalid",
      conteudo: pdf("sai"),
    });
    await enviarArquivo(servico, drive, {
      email: "b@exemplo.invalid",
      conteudo: pdf("excluído com a conta"),
    });
    const [, contaExcluida] = await titulares(origem.servidor);
    const agora = () => new Date("2026-12-26T12:00:00.000Z");
    await copiar({
      armazem,
      agora,
      origem: origem.servidor,
      armazenamento: drive,
      oficina: cenario.servidor(cenario.baseNova()),
    });
    const origemId = armazem.identidade() as string;
    const op = { acervo, pasta: preparo, cifra, origem: origemId, agora };
    expect(await publicarCopia(op)).toMatchObject({ numero: 1, completo: true });
    const [removido] = await cenario.sql<{ owner_id: string; version: string }>(
      origem.base,
      "SELECT owner_id, version::text FROM stored_objects WHERE id = $1",
      [sai.objeto],
    );
    if (!removido) throw new Error("O arquivo de ensaio não existe no banco.");
    await registrarExclusao(
      armazem,
      {
        ...removido,
        kind: "record",
        table: "stored_objects",
        id: sai.objeto,
      },
      agora(),
    );
    expect(await publicarCopia(op)).toMatchObject({ numero: 1, completo: true });

    const abertaAntes = await abrirCopia({ ...op, pasta: join(pasta, "oficina-anterior") });
    await registrarExclusao(
      armazem,
      { kind: "account", owner_id: contaExcluida as string },
      agora(),
    );
    await publicarCopia(op);
    await rm(preparo, { recursive: true });
    await abertaAntes.armazem.sobTrava("exclusoes", () => {
      expect(lerExclusoes(abertaAntes.armazem).nomes).toHaveLength(2);
    });
    const aberto = await abrirCopia({ ...op, pasta: join(pasta, "oficina") });

    const base = cenario.baseNova();
    const armazenamento = criarArmazenamentoSimulado();
    const volta = await restaurar({
      armazem: aberto.armazem,
      armazenamento,
      destino: cenario.servidor(base),
      agora,
    });
    expect(volta).toMatchObject({
      ponto: 1,
      exclusoesReaplicadas: 2,
      arquivos: { restaurados: 1 },
    });
    const linhas = await cenario.sql<{ id: string; current_key: string }>(
      base,
      "SELECT id, current_key FROM stored_objects",
    );
    expect(linhas.map(({ id }) => id)).toEqual([fica.objeto]);
    expect(
      await cenario.sql(base, "SELECT owner_id FROM accounts WHERE owner_id = $1", [contaExcluida]),
    ).toEqual([]);
    const [linha] = linhas;
    if (!linha) throw new Error("O arquivo de ensaio não voltou ao banco.");
    expect(await armazenamento.listar()).toEqual([linha.current_key]);
    const bytes = await armazenamento.ler(linha.current_key);
    expect(Buffer.from(await new Response(bytes).arrayBuffer())).toEqual(pdf("fica"));
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}, 45_000);

it("abre três pontos feitos depois de exclusões, perdendo o preparo entre as rodadas", async () => {
  const pasta = await mkdtemp(join(tmpdir(), "copia-independente-pontos-"));
  try {
    const preparo = join(pasta, "preparo");
    const cifra = randomBytes(32);
    const acervo = criarArmazenamentoSimulado();
    const drive = criarArmazenamentoSimulado();
    const origem = await cenario.origem();
    const servico = cenario.servico(origem.base);
    let instante = Date.parse("2026-12-26T12:00:00.000Z");
    const agora = () => new Date(instante);
    const objetos: string[] = [];
    for (const texto of ["primeiro", "segundo", "terceiro", "preservado"]) {
      const arquivo = await enviarArquivo(servico, drive, {
        email: "a@exemplo.invalid",
        conteudo: pdf(texto),
      });
      objetos.push(arquivo.objeto);
    }

    const capturar = (armazem: ReturnType<typeof criarArmazem>) =>
      copiar({
        armazem,
        agora,
        origem: origem.servidor,
        armazenamento: drive,
        oficina: cenario.servidor(cenario.baseNova()),
      });
    let armazem = criarArmazem({ pasta: preparo, chave: cifra });
    const inicial = await capturar(armazem);
    const identidade = inicial.origem;
    const op = { acervo, pasta: preparo, cifra, origem: identidade, agora };
    await publicarCopia(op);
    for (let i = 0; i < 3; i += 1) {
      instante += 60_000;
      const id = objetos[i] as string;
      const [arquivo] = await cenario.sql<{
        owner_id: string;
        version: string;
        current_key: string;
      }>(
        origem.base,
        "SELECT owner_id, version::text, current_key FROM stored_objects WHERE id = $1",
        [id],
      );
      if (!arquivo) throw new Error("Arquivo sintético ausente.");
      const exclusao = {
        kind: "record",
        table: "stored_objects",
        id,
        owner_id: arquivo.owner_id,
        version: arquivo.version,
      } as const;
      await registrarExclusao(armazem, exclusao, agora());
      const admin = await origem.servidor.administrar();
      try {
        await reaplicar(admin, [exclusao]);
      } finally {
        await admin.end();
      }
      drive.perder(arquivo.current_key);
      const copia = await capturar(armazem);
      expect(await publicarCopia(op)).toMatchObject({ numero: copia.ponto, completo: true });
      await rm(preparo, { recursive: true });
      const aberto = await abrirCopia(op);
      expect(aberto.ponto.number).toBe(i + 2);
      expect(lerExclusoes(aberto.armazem).nomes).toHaveLength(i + 1);
      const base = cenario.baseNova();
      const armazenamento = criarArmazenamentoSimulado();
      await restaurar({
        armazem: aberto.armazem,
        armazenamento,
        destino: cenario.servidor(base),
        agora,
      });
      expect(await cenario.sql(base, "SELECT id FROM stored_objects ORDER BY id")).toEqual(
        objetos
          .slice(i + 1)
          .sort()
          .map((id) => ({ id })),
      );
      armazem = criarArmazem({ pasta: preparo, chave: cifra, origem: identidade });
    }
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}, 45_000);

it("reabre o preparo vazio, publica na primeira rodada e refaz a completa após dano sem reparo", async () => {
  const pasta = await mkdtemp(join(tmpdir(), "copia-independente-refeita-"));
  try {
    const preparo = join(pasta, "preparo");
    const cifra = randomBytes(32);
    const armazem = criarArmazem({ pasta: preparo, chave: cifra });
    const acervo = criarArmazenamentoSimulado();
    const drive = criarArmazenamentoSimulado();
    const origem = await cenario.origem();
    const entrada = await enviarArquivo(cenario.servico(origem.base), drive, {
      email: "a@exemplo.invalid",
      conteudo: pdf("O arquivo continua disponível"),
    });
    const agora = () => new Date("2026-12-26T12:00:00.000Z");
    const dados = () => ({
      agora,
      origem: origem.servidor,
      armazenamento: drive,
      oficina: cenario.servidor(cenario.baseNova()),
    });
    const primeira = await copiar({ ...dados(), armazem });
    const op = { acervo, pasta: preparo, cifra, origem: primeira.origem, agora };
    await publicarCopia(op);
    await rm(preparo, { recursive: true });

    const segunda = await copiarParaAcervo(op, dados());
    expect(segunda).toMatchObject({
      copia: { ponto: 2 },
      publicado: { numero: 2, completo: true },
    });
    const refeito = criarArmazem({ pasta: preparo, chave: cifra, origem: primeira.origem });
    const nome = lerPonto(refeito, 2).full;
    const caminho = join(preparo, nome);
    const digest = resumo(await readFile(caminho));
    const parte = (await acervo.listar()).find((chave) => chave.endsWith(digest));
    if (!parte) throw new Error("Parte de ensaio ausente.");
    acervo.perder(parte);
    await rm(caminho);

    const terceira = await copiarParaAcervo(op, dados());
    expect(terceira).toMatchObject({
      copia: { ponto: 3, tipo: "completa" },
      publicado: { numero: 3, completo: true },
    });
    await expect(abrirCopia({ ...op, numero: 2, pasta: join(pasta, "dano") })).rejects.toThrow(
      /incompleto/,
    );
    const aberto = await abrirCopia({ ...op, pasta: join(pasta, "oficina") });
    const base = cenario.baseNova();
    await restaurar({
      armazem: aberto.armazem,
      armazenamento: criarArmazenamentoSimulado(),
      agora,
      destino: cenario.servidor(base),
    });
    expect(await cenario.sql(base, "SELECT id FROM stored_objects")).toEqual([
      { id: entrada.objeto },
    ]);
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}, 45_000);

it("conserva a trilha na origem quando a publicação independente falha", async () => {
  const pasta = await mkdtemp(join(tmpdir(), "copia-falha-envio-"));
  try {
    const preparo = join(pasta, "preparo");
    const cifra = randomBytes(32);
    const armazem = criarArmazem({ pasta: preparo, chave: cifra });
    const acervo = criarArmazenamentoSimulado();
    const drive = criarArmazenamentoSimulado();
    const origem = await cenario.origem();
    const agora = () => new Date("2026-12-26T12:00:00.000Z");
    const dados = () => ({
      agora,
      origem: origem.servidor,
      armazenamento: drive,
      oficina: cenario.servidor(cenario.baseNova()),
    });
    const inicial = await copiar({ ...dados(), armazem });
    const op = { acervo, pasta: preparo, cifra, origem: inicial.origem, agora };
    await publicarCopia(op);
    await cenario.sql(origem.base, NOVA_TAREFA, ["Mudança sintética"]);
    const falho = {
      ...acervo,
      async gravar(entrada: Parameters<typeof acervo.gravar>[0]) {
        if (entrada.chave.includes("-p-")) throw new Error("Falha sintética no acervo.");
        return acervo.gravar(entrada);
      },
    };
    await expect(copiarParaAcervo({ ...op, acervo: falho }, dados())).rejects.toThrow(
      /Falha sintética/,
    );
    const antes = await cenario.sql<{ quantidade: string }>(
      origem.base,
      "SELECT count(*) AS quantidade FROM recovery.changes",
    );
    expect(Number(antes[0]?.quantidade)).toBeGreaterThan(0);
    expect(await executarCopia({ operacao: op, captura: dados() })).toBe("executada");
    const retomada = await abrirCopia({ ...op, pasta: join(pasta, "retomada") });
    expect(retomada.ponto.number).toBeGreaterThan(0);
    const depois = await cenario.sql<{ quantidade: string }>(
      origem.base,
      "SELECT count(*) AS quantidade FROM recovery.changes",
    );
    expect(Number(depois[0]?.quantidade)).toBe(0);
  } finally {
    await rm(pasta, { recursive: true, force: true });
  }
}, 45_000);
