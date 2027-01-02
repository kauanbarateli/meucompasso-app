import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import pg from "pg";
import { criarArmazem } from "../../../infra/recuperacao/armazem.ts";
import { levarArquivos, reporArquivos } from "../../../infra/recuperacao/arquivos.ts";
import { prepararExclusoes } from "../../../infra/recuperacao/exclusoes.ts";
import { guardarPonto } from "../../../infra/recuperacao/ponto.ts";
import { criarArmazenamentoSimulado } from "../../../infra/recuperacao/simulado.ts";
import { abrirCopia, publicarCopia } from "./copia-simulada.ts";

test("retoma a cópia independente e repõe o arquivo apagado a partir dela", async (t) => {
  const pasta = await mkdtemp(join(tmpdir(), "op-06-"));
  t.after(() => rm(pasta, { recursive: true, force: true }));
  const preparo = join(pasta, "preparo");
  const oficina = join(pasta, "oficina");
  const origem = randomUUID();
  const cifra = randomBytes(32);
  const armazem = criarArmazem({ pasta: preparo, origem, chave: cifra });
  const drive = criarArmazenamentoSimulado();
  const acervo = criarArmazenamentoSimulado();
  const titular = randomUUID();
  const entradas = ["Fatura sintética", "Documento sintético"].map((texto) => {
    const bytes = new TextEncoder().encode(texto);
    const linha = {
      key: randomUUID(),
      owner_id: titular,
      object_id: randomUUID(),
      object_version: "1",
      version_id: randomUUID(),
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      current: true,
      object: null,
    };
    return { bytes, linha };
  });
  for (const { bytes, linha } of entradas) {
    await drive.gravar({
      chave: linha.key,
      titular,
      tamanho: bytes.length,
      bytes: new Blob([bytes]).stream(),
    });
  }

  const versoes = entradas.map(({ linha }) => linha);
  const { files } = await levarArquivos({
    armazem,
    armazenamento: drive,
    versoes,
    anterior: [],
    reler: true,
    numero: 1,
  });
  await prepararExclusoes(armazem, true);
  const full = "completas/ensaio";
  armazem.guardar(full, Buffer.from("Representação sintética de uma completa"));
  await guardarPonto(
    armazem,
    {
      number: 1,
      origin: origem,
      covered_until: "2026-12-26T12:00:00.000Z",
      marker: "ensaio",
      schema: "ensaio",
      capture: "ensaio",
      full,
      segments: [],
      roles: [],
      exclusions: [],
      exclusion_anchor: { number: 0, identity: null },
      files,
    },
    null,
  );

  const gravarNoAcervo = acervo.gravar;
  const enviar = t.mock.method(acervo, "gravar", async (entrada) => {
    await gravarNoAcervo(entrada);
    if (/-i-\d{12}$/.test(entrada.chave)) {
      throw new Error("Resposta da publicação perdida");
    }
  });
  enviar.mock.mockImplementationOnce(async () => {
    throw new Error("Falha simulada de envio");
  }, 1);
  const publicar = () => publicarCopia({ pasta: preparo, origem, cifra, numero: 1, acervo });
  const abrir = () => abrirCopia({ pasta: oficina, origem, cifra, numero: 1, acervo });
  await assert.rejects(publicar, /Falha simulada de envio/);
  const [primeiraChave] = await acervo.listar();
  assert.ok(primeiraChave);
  assert.equal((await acervo.listar()).length, 1);
  await assert.rejects(abrir, /Ausente no acervo/);

  await assert.rejects(publicar, /Resposta da publicação perdida/);
  const tentativasDaPrimeira = enviar.mock.calls.filter(
    ({ arguments: [entrada] }) => entrada.chave === primeiraChave,
  );
  assert.equal(tentativasDaPrimeira.length, 1);
  assert.ok((await acervo.listar()).length > 4);
  const envios = enviar.mock.callCount();
  assert.ok((await publicar()).completo);
  const testemunhaDoIndice = "-w-000000000001";
  const confirmacaoDoPonto = "-v-000000000001";
  assert.deepEqual(
    enviar.mock.calls.slice(envios).map(({ arguments: [entrada] }) => entrada.chave.slice(-15)),
    [testemunhaDoIndice, confirmacaoDoPonto],
  );
  const confirmados = enviar.mock.callCount();
  await publicar();
  assert.equal(enviar.mock.callCount(), confirmados);

  await rm(preparo, { recursive: true });
  const [apagado, presente] = entradas;
  drive.perder(apagado.linha.key);
  assert.equal(await drive.ler(apagado.linha.key), null);
  const { armazem: daCopia, ponto } = await abrir();
  assert.deepEqual(
    ponto.files.map(({ key, sha256 }) => ({ key, sha256 })),
    versoes.map(({ key, sha256 }) => ({ key, sha256 })),
  );

  const retrato = new pg.Client();
  t.mock.method(retrato, "query", async (sql: string) => {
    if (sql.includes("FROM stored_versions v")) return { rows: versoes };
    if (sql === "SELECT storage_key FROM stored_keys") {
      return { rows: versoes.map(({ key }) => ({ storage_key: key })) };
    }
    throw new Error("Consulta inesperada ao retrato sintético");
  });
  const gravar = t.mock.method(drive, "gravar");
  assert.deepEqual(await reporArquivos(retrato, daCopia, drive, ponto), {
    restaurados: 2,
    linhasSemArquivo: 0,
    versoesAntigasSemArquivo: 0,
    arquivosSemLinha: 0,
    porConta: [],
  });
  assert.deepEqual(
    gravar.mock.calls.map(({ arguments: [entrada] }) => entrada.chave),
    [apagado.linha.key],
  );
  for (const { bytes, linha } of [apagado, presente]) {
    const corpo = await drive.ler(linha.key);
    assert.ok(corpo);
    assert.deepEqual(new Uint8Array(await new Response(corpo).arrayBuffer()), bytes);
  }
});

test("confere em rodízio, abre partes grandes e marca somente o arquivo sem bytes íntegros", async (t) => {
  const raiz = await mkdtemp(join(tmpdir(), "op-06-partes-"));
  t.after(() => rm(raiz, { recursive: true, force: true }));
  const pasta = join(raiz, "preparo");
  const cifra = randomBytes(32);
  const origem = randomUUID();
  const armazem = criarArmazem({ pasta, origem, chave: cifra });
  await prepararExclusoes(armazem, true);
  const grande = randomBytes(50_000_000);
  const chaves = ["grande", "saudavel", "sem-bytes"];
  const files = [grande, Buffer.from("saudável"), Buffer.from("perdido")].map((bytes, i) => {
    const key = chaves[i];
    return {
      key,
      object: `arquivos/${key}`,
      current: true,
      owner_id: randomUUID(),
      object_id: randomUUID(),
      object_version: "1",
      version_id: randomUUID(),
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  });
  armazem.guardar(files[0].object, grande);
  armazem.guardar(files[1].object, Buffer.from("saudável"));
  armazem.guardar(files[2].object, Buffer.from("perdido"));
  const full = "completas/ensaio";
  armazem.guardar(full, grande);
  await guardarPonto(
    armazem,
    {
      number: 1,
      origin: origem,
      covered_until: "2026-12-26T12:00:00.000Z",
      marker: "m",
      schema: "s",
      capture: "c",
      full,
      segments: [],
      roles: [],
      exclusions: [],
      exclusion_anchor: { number: 0, identity: null },
      files,
    },
    null,
  );

  const acervo = criarArmazenamentoSimulado();
  const listar = acervo.listarObjetos;
  const alvo = join(pasta, files[2].object);
  t.mock.method(
    acervo,
    "listarObjetos",
    async () => {
      const bytes = await readFile(alvo);
      await writeFile(alvo, bytes.subarray(0, -1));
      return listar();
    },
    { times: 1 },
  );
  const put = t.mock.method(acervo, "gravar");
  const get = t.mock.method(acervo, "ler");
  let dia = 0;
  const agora = () => new Date(Date.UTC(2026, 11, 26 + dia));
  const op = { pasta, origem, cifra, acervo, agora };
  const primeira = await publicarCopia(op);
  assert.ok(!primeira.completo);
  assert.deepEqual(primeira.faltas, ["sem-bytes"]);
  assert.match(primeira.avisos[0], /Ponto incompleto/);
  const grandes = put.mock.calls
    .map(({ arguments: [entrada] }) => entrada)
    .filter(({ tamanho }) => tamanho > 1_000_000);
  assert.equal(grandes.length, 6);
  assert.ok(grandes.every(({ tamanho }) => tamanho <= 16 * 1024 * 1024));
  const gravados = put.mock.callCount();
  get.mock.resetCalls();
  await publicarCopia(op);
  assert.equal(put.mock.callCount(), gravados);
  assert.deepEqual(
    get.mock.calls.map(({ arguments: [chave] }) => chave.match(/-([ixp])-/)?.[1]),
    ["i", "x", "x"],
  );
  assert.ok(get.mock.calls.every(({ arguments: [chave] }) => !chave.includes("-p-")));
  get.mock.resetCalls();
  for (dia = 1; dia <= 30; dia += 1) await publicarCopia(op);
  const revisados = get.mock.calls.map(({ arguments: [chave] }) => chave);
  assert.ok(grandes.every(({ chave }) => revisados.includes(chave)));

  const aberto = await abrirCopia({ ...op, pasta: join(raiz, "oficina") });
  assert.equal(aberto.ponto.files[2].object, null);
  assert.deepEqual(aberto.ponto.files_missing, ["sem-bytes"]);
  assert.deepEqual(aberto.armazem.ler(full), grande);
  assert.deepEqual(aberto.armazem.ler(files[0].object), grande);
  assert.equal(aberto.armazem.ler(files[1].object).toString(), "saudável");
});

test("reusa o arquivo confirmado quando o preparo foi refeito com outra cifra", async (t) => {
  const raiz = await mkdtemp(join(tmpdir(), "op-06-refeito-"));
  t.after(() => rm(raiz, { recursive: true, force: true }));
  const acervo = criarArmazenamentoSimulado();
  const origem = randomUUID();
  const cifra = randomBytes(32);
  const bytes = Buffer.from("Mesmo conteúdo no preparo seguinte");
  const versao = {
    owner_id: randomUUID(),
    object_id: randomUUID(),
    object_version: "1",
    version_id: randomUUID(),
    key: "arquivo",
    object: "arquivos/arquivo",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    current: true,
  };
  async function montar(numero: number) {
    const pasta = join(raiz, `preparo-${numero}`);
    const armazem = criarArmazem({ pasta, chave: cifra, origem });
    await prepararExclusoes(armazem, true);
    armazem.guardar(versao.object, bytes);
    const full = `completas/ensaio-${numero}`;
    armazem.guardar(full, Buffer.from(`Completa sintética ${numero}`));
    await guardarPonto(
      armazem,
      {
        number: numero,
        origin: origem,
        covered_until: "2026-12-26T12:00:00.000Z",
        marker: "m",
        schema: "s",
        capture: "c",
        full,
        segments: [],
        roles: [],
        exclusions: [],
        exclusion_anchor: { number: 0, identity: null },
        files: [versao],
      },
      null,
    );
    const cifrado = await readFile(join(pasta, versao.object));
    return { pasta, cifrado };
  }
  const op = { acervo, origem, cifra };
  const primeira = await montar(1);
  await publicarCopia({ ...op, pasta: primeira.pasta });
  await rm(primeira.pasta, { recursive: true });
  const refeita = await montar(2);
  assert.ok(!refeita.cifrado.equals(primeira.cifrado));
  assert.ok((await publicarCopia({ ...op, pasta: refeita.pasta })).completo);
  const novoResumo = createHash("sha256").update(refeita.cifrado).digest("hex");
  assert.ok(!(await acervo.listar()).some((chave) => chave.endsWith(novoResumo)));
  const { armazem } = await abrirCopia({ ...op, pasta: join(raiz, "oficina") });
  assert.deepEqual(armazem.ler(versao.object), bytes);
});
