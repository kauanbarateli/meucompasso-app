import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { identidadeDoEvento, lerExclusoes } from "../../../infra/recuperacao/exclusoes.ts";
import { guardarPonto, lerPonto } from "../../../infra/recuperacao/ponto.ts";
import { criarArmazenamentoS3, ErroDeLeitura } from "../../../packages/conectores/armazenamento.ts";
import { abrirAcervo } from "./acervo-simulado.ts";
import { amostraDoAcervo } from "./apoio-acervo.ts";
import { publicarCopia } from "./copia-simulada.ts";

test("OP-11 recusa acervo com índices presentes mas todos ilegíveis", async (t) => {
  const a = await amostraDoAcervo(t);
  await a.ponto([]);
  await publicarCopia(a.op);
  const indices = (await a.acervo.listar()).filter((chave) => /-i-\d{12}$/.test(chave));
  assert.ok(indices.length);
  for (const chave of indices) {
    a.acervo.perder(chave);
    await a.acervo.gravar({ chave, tamanho: 1, bytes: new Blob(["x"]).stream() });
  }
  const antes = await a.acervo.listar();
  await assert.rejects(abrirAcervo({ ...a.op, escritor: true }), /índices.*ilegíveis/i);
  await assert.rejects(publicarCopia(a.op), /índices.*ilegíveis/i);
  assert.deepEqual(await a.acervo.listar(), antes);
});

test("OP-11 limita o tempo da leitura do adaptador", async (t) => {
  const prazo = t.mock.method(AbortSignal, "timeout", () =>
    AbortSignal.abort(new DOMException("prazo", "TimeoutError")),
  );
  const acervo = criarArmazenamentoS3({
    acesso: { accessKeyId: "sintetica", secretAccessKey: "sintetica" },
    origem: "https://s3.exemplo.invalid",
    regiao: "local",
    bucket: "teste",
    agora: () => new Date(0),
    async enviar(pedido) {
      throw pedido.signal.reason;
    },
  });
  await assert.rejects(
    acervo.ler("chave"),
    (erro) => erro instanceof ErroDeLeitura && erro.transitoria,
  );
  assert.equal(prazo.mock.calls[0]?.arguments[0], 15_000);
});

test("OP-11 leitura remota suspensa não impede anotar exclusão", async (t) => {
  const a = await amostraDoAcervo(t);
  const arquivo = a.arquivo("excluido");
  await a.ponto([arquivo]);
  await publicarCopia(a.op);
  let chegou!: () => void;
  let soltar!: () => void;
  const iniciada = new Promise<void>((resolve) => {
    chegou = resolve;
  });
  const espera = new Promise<void>((resolve) => {
    soltar = resolve;
  });
  const acervo = {
    ...a.acervo,
    async ler(chave: string) {
      if (chave.includes("-x-")) {
        chegou();
        await espera;
      }
      return a.acervo.ler(chave);
    },
  };
  const rodada = publicarCopia({ ...a.op, acervo, somenteExclusoes: true });
  await iniciada;
  try {
    const resultado = await Promise.race([
      a.excluir(arquivo).then(() => "anotada"),
      new Promise<string>((resolve) => setTimeout(() => resolve("bloqueada"), 500)),
    ]);
    assert.equal(resultado, "anotada");
  } finally {
    soltar();
    await rodada;
  }
});

test("OP-11 preserva exclusão anotada durante publicação da reconciliação", async (t) => {
  const a = await amostraDoAcervo(t);
  const x = a.arquivo("x"),
    y = a.arquivo("y"),
    z = a.arquivo("z");
  await a.ponto([x, y, z]);
  await publicarCopia(a.op);
  const antigo = join(a.raiz, "antigo");
  await cp(a.op.pasta, antigo, { recursive: true });
  await a.excluir(x);
  await publicarCopia({ ...a.op, somenteExclusoes: true });
  await rm(a.op.pasta, { recursive: true });
  await cp(antigo, a.op.pasta, { recursive: true });
  await a.excluir(y);
  let chegou!: () => void;
  let soltar!: () => void;
  const iniciada = new Promise<void>((resolve) => {
    chegou = resolve;
  });
  const espera = new Promise<void>((resolve) => {
    soltar = resolve;
  });
  let primeira = true;
  const acervo = {
    ...a.acervo,
    async gravar(entrada: Parameters<typeof a.acervo.gravar>[0]) {
      if (primeira && entrada.chave.includes("-x-")) {
        primeira = false;
        chegou();
        await espera;
      }
      return a.acervo.gravar(entrada);
    },
  };
  const rodada = publicarCopia({ ...a.op, acervo, somenteExclusoes: true });
  await iniciada;
  try {
    await a.excluir(z);
  } finally {
    soltar();
  }
  await rodada;
  const lista = await (await abrirAcervo(a.op)).ultimoRegistroDeExclusoes();
  assert.deepEqual(
    new Set(lista?.eventos.map((e) => "id" in e.exclusion && e.exclusion.id)),
    new Set([x.object_id, y.object_id, z.object_id]),
  );
});

test("OP-11 recusa ponto capturado antes de a mesma posição mudar de identidade", async (t) => {
  const a = await amostraDoAcervo(t);
  const x = a.arquivo("x"),
    y = a.arquivo("y");
  await a.ponto([x, y]);
  await publicarCopia(a.op);
  const preparoB = join(a.raiz, "b");
  const preparoA = join(a.raiz, "a");
  await cp(a.op.pasta, preparoB, { recursive: true });
  await a.excluir(x);
  const captura = lerExclusoes(a.armazem);
  const identidade = createHash("sha256")
    .update(identidadeDoEvento(captura.eventos[0]!))
    .digest("hex");
  await cp(a.op.pasta, preparoA, { recursive: true });
  await rm(a.op.pasta, { recursive: true });
  await cp(preparoB, a.op.pasta, { recursive: true });
  await a.excluir(y);
  await publicarCopia({ ...a.op, somenteExclusoes: true });
  await rm(a.op.pasta, { recursive: true });
  await cp(preparoA, a.op.pasta, { recursive: true });
  await publicarCopia({ ...a.op, somenteExclusoes: true });
  const ultimo = lerPonto(a.armazem, 1);
  a.armazem.guardar("completas/captura-antiga", Buffer.from("captura sintética"));
  await guardarPonto(
    a.armazem,
    {
      ...ultimo,
      number: 2,
      full: "completas/captura-antiga",
      exclusions: captura.nomes,
      exclusion_anchor: { number: 1, identity: identidade },
    } as typeof ultimo & { exclusion_anchor: { number: number; identity: string } },
    1,
  );
  await assert.rejects(publicarCopia(a.op), /identidade.*exclus/i);
});

test("OP-11 recusa cabeça local em formato anterior sem identidade", async (t) => {
  const a = await amostraDoAcervo(t);
  a.armazem.publicarCabeca("exclusoes", Buffer.from(JSON.stringify({ number: 0, digest: null })));
  assert.throws(() => lerExclusoes(a.armazem), /formato.*identidade/i);
});
