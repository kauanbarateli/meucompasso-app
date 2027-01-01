import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { criarArquivosNoServidor } from "@app/arquivos/servidor";
import { fuso, instante } from "@app/base/tempo";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";
import { aceitar } from "@app/conta/servidor";
import { consultarArquivosParaExportacao, criarApiDeArquivos } from "@app/servidor/arquivos";
import { criarEliminacao } from "@app/servidor/eliminacao";
import { criarApiDeExportacao, criarExportacao } from "@app/servidor/exportacao";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, comConfigurados, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

const bytes = readFileSync(new URL("./fixtures/imagem-larga.png", import.meta.url));
const armazenamento = criarArmazenamentoEmMemoria({
  agora: () => new Date(ambiente.relogio.agora()),
});

async function reservar(pessoa: Pessoa) {
  const api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento });
  const requisitar = (caminho: string, corpo: object) =>
    api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
        method: "POST",
        headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(corpo),
      }),
    );
  const pedido = await requisitar("pedir", {
    operation_id: ambiente.novoId(),
    purpose: "capa_livro",
    name: "capa.png",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(pedido.status).toBe(200);
  const reserva = (await pedido.json()).data;
  const chegada = await armazenamento.atender(
    new Request(reserva.upload_url, {
      method: "PUT",
      headers: reserva.upload_headers,
      body: Uint8Array.from(bytes),
    }),
  );
  expect(chegada.ok).toBe(true);
  return {
    api,
    id: reserva.id as string,
    finalizar: () =>
      requisitar("finalizar", {
        operation_id: ambiente.novoId(),
        id: reserva.id,
        version_id: reserva.version_id,
      }),
  };
}

const DIA = 86_400_000;
const biblioteca: ModuloNoServidor = MODULOS.find((m) => m.id === "biblioteca") as ModuloNoServidor;
async function criar(a: Pessoa, cover_id: number | null = null) {
  const id = ambiente.novoId();
  const resposta = await a.comando("criarLivro", {
    entity_id: id,
    changes: {
      title: { next: "Marés de papel" },
      author: { next: null },
      edition: { next: null },
      initial_page: { next: null },
      page_count: { next: 120 },
      cover_id: { next: cover_id },
    },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  return id;
}
async function mudar(
  a: Pessoa,
  id: string,
  version: number,
  changes: object,
  comando = "alterarCapaDoLivro",
) {
  const r = await a.comando(comando, { entity_id: id, observed_version: version, changes });
  return r.corpo.receipt;
}
const reservarEm = (
  a: Pessoa,
  id: string,
  version: number,
  next: string,
  seen: string | null = null,
) => mudar(a, id, version, { pending_photo_id: { seen, next } });
const aplicar = (
  a: Pessoa,
  id: string,
  version: number,
  next: string,
  seen: string | null = null,
) =>
  mudar(a, id, version, { pending_photo_id: { seen: next, next: null }, photo_id: { seen, next } });
const lido = async (a: Pessoa) => (await a.consulta("resumoDaBiblioteca")).corpo.data.livros[0];
const existe = async (id: string) =>
  (await ambiente.comoAdmin("SELECT id FROM stored_objects WHERE id=$1", [id])).length === 1;
async function comFoto(a: Pessoa) {
  const id = await criar(a);
  const foto = await reservar(a);
  expect((await reservarEm(a, id, 1, foto.id)).result).toBe("applied");
  expect((await foto.finalizar()).ok).toBe(true);
  expect((await aplicar(a, id, 2, foto.id)).result).toBe("applied");
  return { id, foto };
}

it("só o titular aplica e abre a foto pronta, sem reutilizar a mesma reserva em outro livro", async () => {
  const a = await ambiente.pessoa(),
    b = await ambiente.pessoa();
  const outro = await criar(a),
    dele = await criar(b);
  ambiente.relogio.avancar(1000);
  const id = await criar(a, 123);
  const foto = await reservar(a);
  expect((await reservarEm(b, dele, 1, foto.id)).result).toBe("rejected");
  expect((await reservarEm(a, id, 1, foto.id)).result).toBe("applied");
  expect((await reservarEm(a, outro, 1, foto.id)).result).toBe("rejected");
  expect((await aplicar(a, id, 2, foto.id)).result).toBe("rejected");
  expect(await lido(a)).toMatchObject({ cover_id: 123, photo_id: null, pending_photo_id: foto.id });
  expect((await foto.finalizar()).ok).toBe(true);
  expect((await aplicar(a, id, 2, foto.id)).result).toBe("applied");
  expect((await a.consulta("leituraAtual")).corpo.data.livro).toMatchObject({
    photo_id: foto.id,
    cover_id: null,
    capa: null,
  });
  const abrir = (p: Pessoa) =>
    foto.api.tratar(new Request(`${ORIGEM}/api/v1/arquivos/${foto.id}`, { headers: p.cabecalhos }));
  expect((await abrir(a)).status).toBe(200);
  expect((await abrir(b)).status).toBe(404);
  await expect(
    ambiente.comoAdmin("UPDATE works SET photo_id=$1 WHERE owner_id=$2 AND id=$3", [
      foto.id,
      b.titular,
      dele,
    ]),
  ).rejects.toMatchObject({ code: "23503" });
});

it("somente a última reserva vale, e mudar de fonte apaga a foto sem perder o livro", async () => {
  const a = await ambiente.pessoa();
  const { id, foto } = await comFoto(a);
  const antiga = await reservar(a),
    nova = await reservar(a);
  expect((await reservarEm(a, id, 3, antiga.id)).result).toBe("applied");
  expect((await reservarEm(a, id, 4, nova.id, antiga.id)).result).toBe("applied");
  expect((await antiga.finalizar()).ok).toBe(false);
  expect(await lido(a)).toMatchObject({ photo_id: foto.id, pending_photo_id: nova.id });
  expect((await nova.finalizar()).ok).toBe(true);
  expect((await aplicar(a, id, 5, nova.id, foto.id)).result).toBe("applied");
  expect(await existe(foto.id)).toBe(false);
  const internet = { cover_id: { seen: null, next: 220 } };
  expect((await mudar(a, id, 3, internet, "alterarObra")).result).toBe("conflict");
  expect((await mudar(a, id, 6, internet, "alterarObra")).result).toBe("applied");
  expect(await existe(nova.id)).toBe(false);
  expect(await lido(a)).toMatchObject({ photo_id: null, cover_id: 220, capa: "/api/v1/capas/220" });
  expect(
    (await mudar(a, id, 7, { cover_id: { seen: 220, next: null } }, "alterarObra")).result,
  ).toBe("applied");
  expect(await lido(a)).toMatchObject({ cover_id: null, photo_id: null, capa: null });
  const segundo = await comFoto(a);
  expect(
    (await mudar(a, segundo.id, 3, { photo_id: { seen: segundo.foto.id, next: null } })).result,
  ).toBe("applied");
  expect(await existe(segundo.foto.id)).toBe(false);
});

async function limpar(a: Pessoa, dias: number) {
  const agora = instante(new Date(Date.parse(ambiente.relogio.agora()) + dias * DIA).toISOString());
  const limite = instante(new Date(Date.parse(agora) - 90 * DIA).toISOString());
  const rotina = biblioteca.excluidos;
  if (!rotina) throw new Error("Sem limpeza da Biblioteca.");
  // O armazenamento registra statement_timestamp(), mas a obra usa o relógio de ensaio.
  // Colocamos os objetos da conta no instante da criação sintética, sem mover a sessão.
  await ambiente.comoAdmin(
    "UPDATE stored_objects SET created_at=$1 WHERE owner_id=$2 AND purpose='capa_livro' AND created_at > $1",
    [ambiente.relogio.agora(), a.titular],
  );
  await ambiente.banco.comoPessoa(a.titular, async (banco) => {
    await rotina.apagarAnteriores(
      { banco, titular: a.titular, fuso: fuso("America/Sao_Paulo"), agora },
      limite,
    );
  });
}

it("descarta reservas órfãs e fotos não aplicadas após 24 horas, preservando a foto anterior", async () => {
  const a = await ambiente.pessoa();
  const { id, foto } = await comFoto(a);
  const pendente = await reservar(a),
    orfa = await reservar(a);
  expect((await reservarEm(a, id, 3, pendente.id)).result).toBe("applied");
  expect((await pendente.finalizar()).ok).toBe(true);
  await limpar(a, 0.99);
  expect(await existe(pendente.id)).toBe(true);
  await limpar(a, 1.01);
  expect(await existe(pendente.id)).toBe(false);
  expect(await existe(orfa.id)).toBe(false);
  expect(await lido(a)).toMatchObject({ photo_id: foto.id, pending_photo_id: null });
});

it("desfazer antes de 30 dias preserva a foto, depois volta à gravura, a obra só sai depois de 90", async () => {
  const a = await ambiente.pessoa();
  const { id, foto } = await comFoto(a);
  const excluir = (v: number) =>
    mudar(a, id, v, { deleted: { seen: false, next: true } }, "excluirObra");
  const restaurar = (v: number) =>
    mudar(a, id, v, { deleted: { seen: true, next: false } }, "desfazerExclusaoDeObra");
  expect((await excluir(3)).result).toBe("applied");
  await limpar(a, 29);
  expect((await restaurar(4)).result).toBe("applied");
  expect((await lido(a)).photo_id).toBe(foto.id);
  expect((await excluir(5)).result).toBe("applied");
  await limpar(a, 31);
  expect(await existe(foto.id)).toBe(false);
  expect((await restaurar(6)).result).toBe("applied");
  expect(await lido(a)).toMatchObject({ photo_id: null, capa: null, cover_id: null });
  expect((await excluir(7)).result).toBe("applied");
  const obras = () =>
    ambiente.comoAdmin("SELECT id FROM works WHERE owner_id=$1 AND id=$2", [a.titular, id]);
  await limpar(a, 89);
  expect(await obras()).toHaveLength(1);
  await limpar(a, 91);
  expect(await obras()).toHaveLength(0);
});

it("inclui o PNG reprocessado na cópia que a pessoa baixa", async () => {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const { foto } = await comFoto(pessoa);
  const fontes = { ...ambiente.fontes, armazenamento };
  const pacote = criarExportacao(fontes, { armazenamento, exclusoes: [], loteDeArquivos: 1 });
  const tratar = criarApiDeExportacao(fontes, { confirmarSenha: async () => true }, pacote);
  const arquivos = criarArquivosNoServidor({ banco: ambiente.banco, armazenamento });
  const executor = criarExecutor({
    ...fontes,
    modulos: comConfigurados(MODULOS, [pacote.modulo, arquivos]),
  });
  function pedido(path: string, corpo?: object) {
    return new Request(new URL(path, ORIGEM), {
      method: corpo ? "POST" : "GET",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      ...(corpo && { body: JSON.stringify(corpo) }),
    });
  }
  const [entrada] = await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    consultarArquivosParaExportacao(banco, pessoa.titular),
  );
  if (!entrada) throw new Error("Falta a capa.");
  expect(entrada.id).toBe(foto.id);
  expect((await tratar(pedido("/api/v1/exportacao", { password: "prova sintética" }))).status).toBe(
    200,
  );
  await executor.executar();
  const { data } = await (await tratar(pedido("/api/v1/exportacao"))).json();
  expect(data.status).toBe("ready");
  const original = Buffer.from(
    await new Response(await armazenamento.ler(entrada.storage_key)).arrayBuffer(),
  );
  expect(original.length).toBeGreaterThan(0);
  expect(createHash("sha256").update(original).digest()).toEqual(entrada.stored_sha256);
  let encontrado = false;
  for (const { url } of data.parts) {
    const tar = await tratar(pedido(url));
    expect(tar.status).toBe(200);
    if (Buffer.from(await tar.arrayBuffer()).includes(original)) encontrado = true;
  }
  expect(encontrado).toBe(true);
});

it("exporta o vínculo de A, exclui toda a conta de A e preserva B", async () => {
  const a = await ambiente.pessoa(),
    b = await ambiente.pessoa();
  const primeira = await comFoto(a),
    segunda = await comFoto(b);
  const pendente = await reservar(a);
  expect((await reservarEm(a, primeira.id, 3, pendente.id)).result).toBe("applied");
  const exportar = biblioteca.dadosDaConta.exportar;
  if (!exportar) throw new Error("A Biblioteca precisa de exportação.");
  const dados = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    exportar({
      banco,
      titular: a.titular,
      fuso: fuso("America/Sao_Paulo"),
      agora: ambiente.relogio.agora(),
    }),
  );
  expect(dados).toMatchObject({
    obras: [{ photo_id: primeira.foto.id, pending_photo_id: pendente.id }],
  });
  expect(JSON.stringify(dados)).not.toContain(segunda.foto.id);
  const arquivos = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    consultarArquivosParaExportacao(banco, a.titular),
  );
  expect(arquivos).toEqual([expect.objectContaining({ id: primeira.foto.id })]);
  await ambiente.comoAdmin(
    "UPDATE accounts SET deletion_requested_at=$2, deletion_due_at=$2::timestamptz + interval '7 days' WHERE owner_id=$1",
    [a.titular, ambiente.relogio.agora()],
  );
  const eliminacao = criarEliminacao({
    ...ambiente.fontes,
    registrar: () => {},
    registroDeExclusoes: simularRegistroDeExclusoes(),
  });
  ambiente.relogio.avancar(7 * DIA + 60_000);
  await eliminacao.executar();
  expect(
    await ambiente.comoAdmin("SELECT owner_id FROM accounts WHERE owner_id=$1", [a.titular]),
  ).toEqual([]);
  expect(await existe(primeira.foto.id)).toBe(false);
  expect(await existe(pendente.id)).toBe(false);
  expect(await existe(segunda.foto.id)).toBe(true);
  expect((await lido(b)).photo_id).toBe(segunda.foto.id);
});

it("a estante e a autorização usam o mesmo número de consultas com uma e com várias fotos", async () => {
  const a = await ambiente.pessoa(),
    b = await ambiente.pessoa();
  const { foto } = await comFoto(a),
    alheia = await comFoto(b);
  async function ler(ids: string[], purpose = "capa_livro") {
    return foto.api.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/leituras`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ ids, purpose }),
      }),
    );
  }
  const idas = vi.spyOn(pg.Client.prototype, "query");
  async function medir(ids: string[]) {
    idas.mockClear();
    const estante = (await a.consulta("resumoDaBiblioteca")).corpo.data.livros;
    expect(estante).toHaveLength(ids.length);
    const resumo = idas.mock.calls.length;
    idas.mockClear();
    const pedido = await ler(ids);
    expect(pedido.status).toBe(200);
    const { data } = await pedido.json();
    expect(data.map((item: { id: string }) => item.id).sort()).toEqual([...ids].sort());
    return { resumo, leituras: idas.mock.calls.length };
  }
  try {
    const uma = await medir([foto.id]);
    expect(uma.leituras).toBeGreaterThan(0);
    const segunda = await comFoto(a),
      terceira = await comFoto(a);
    expect(await medir([foto.id, segunda.foto.id, terceira.foto.id])).toEqual(uma);
    const { data } = await (await ler([foto.id, alheia.foto.id])).json();
    expect(data).toMatchObject([{ id: foto.id }]);
    expect((await ler([foto.id], "capa_projeto")).status).toBe(400);
    expect((await ler([foto.id], "__proto__")).status).toBe(400);
    expect((await ler(Array(129).fill(foto.id))).status).toBe(400);
  } finally {
    idas.mockRestore();
  }
});
