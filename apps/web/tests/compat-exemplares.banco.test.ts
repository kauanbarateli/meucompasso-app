import { fuso } from "@app/base/tempo";
import { simularRegistroDeExclusoes } from "@app/conectores/simulador-exclusoes";
import { consultarArquivosParaExportacao } from "@app/servidor/arquivos";
import { criarEliminacao } from "@app/servidor/eliminacao";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: CONTA, modulos: MODULOS });
});
afterAll(() => ambiente?.fechar());

async function objeto(a: Pessoa) {
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO stored_objects (owner_id,id,purpose,original_name,created_at) VALUES ($1,$2,'capa_livro','capa.png',$3)",
    [a.titular, id, ambiente.relogio.agora()],
  );
  return id;
}
async function livroComFoto(a: Pessoa) {
  const id = ambiente.novoId();
  const criado = await a.comando("criarLivro", {
    entity_id: id,
    changes: {
      title: { next: "Marés de papel" }, author: { next: null }, edition: { next: null },
      initial_page: { next: null }, page_count: { next: 120 }, cover_id: { next: null },
    },
  });
  expect(criado.corpo.receipt.result).toBe("applied");
  const foto = await objeto(a), reserva = await objeto(a);
  await ambiente.comoAdmin(
    "UPDATE works SET photo_id=$3, pending_photo_id=$4 WHERE owner_id=$1 AND id=$2",
    [a.titular, id, foto, reserva],
  );
  return { id, foto, reserva };
}
const colunas = (a: Pessoa, id: string) =>
  ambiente.comoAdmin("SELECT title, photo_id, pending_photo_id FROM works WHERE owner_id=$1 AND id=$2", [a.titular, id]);

it("a versão anterior lê, edita, exclui e desfaz um livro que já tem foto", async () => {
  const a = await ambiente.pessoa();
  const { id, foto, reserva } = await livroComFoto(a);
  for (const consulta of ["resumoDaBiblioteca", "leituraAtual", "estanteDaBiblioteca"]) {
    const r = await a.consulta(consulta);
    expect(r.status, consulta).toBe(200);
    expect(JSON.stringify(r.corpo), consulta).toContain("Marés de papel");
  }
  const mandar = async (comando: string, observed_version: number, changes: object) =>
    (await a.comando(comando, { entity_id: id, observed_version, changes })).corpo.receipt;
  expect((await mandar("alterarObra", 1, { title: { seen: "Marés de papel", next: "Marés" } })).result).toBe("applied");
  expect((await mandar("excluirObra", 2, { deleted: { seen: false, next: true } })).result).toBe("applied");
  expect((await mandar("desfazerExclusaoDeObra", 3, { deleted: { seen: true, next: false } })).result).toBe("applied");
  expect(await colunas(a, id)).toEqual([{ title: "Marés", photo_id: foto, pending_photo_id: reserva }]);
});

it("a versão anterior recusa uma capa da internet por cima da foto, sem estragar o livro", async () => {
  const a = await ambiente.pessoa();
  const { id, foto } = await livroComFoto(a);
  const r = await a.comando("alterarObra", {
    entity_id: id, observed_version: 1, changes: { cover_id: { seen: null, next: 220 } },
  });
  expect(r.corpo.receipt?.result).not.toBe("applied");
  expect((await colunas(a, id))[0]).toMatchObject({ title: "Marés de papel", photo_id: foto });
});

it("a versão anterior exporta e elimina a conta com foto, sem tocar na outra", async () => {
  const a = await ambiente.pessoa(), b = await ambiente.pessoa();
  await livroComFoto(a);
  const deB = await livroComFoto(b);
  const exportar = MODULOS.find((m) => m.id === "biblioteca")?.dadosDaConta.exportar;
  if (!exportar) throw new Error("Sem exportação.");
  const dados = await ambiente.banco.comoPessoa(a.titular, (banco) =>
    exportar({ banco, titular: a.titular, fuso: fuso("America/Sao_Paulo"), agora: ambiente.relogio.agora() }),
  );
  expect(JSON.stringify(dados)).toContain("Marés de papel");
  await ambiente.banco.comoPessoa(a.titular, (banco) => consultarArquivosParaExportacao(banco, a.titular));
  await ambiente.comoAdmin(
    "UPDATE accounts SET deletion_requested_at=$2, deletion_due_at=$2::timestamptz + interval '7 days' WHERE owner_id=$1",
    [a.titular, ambiente.relogio.agora()],
  );
  ambiente.relogio.avancar(7 * 86_400_000 + 60_000);
  await criarEliminacao({
    ...ambiente.fontes, registrar: () => {}, registroDeExclusoes: simularRegistroDeExclusoes(),
  }).executar();
  for (const tabela of ["accounts", "works", "stored_objects"])
    expect(await ambiente.comoAdmin(`SELECT owner_id FROM ${tabela} WHERE owner_id=$1`, [a.titular]), tabela).toEqual([]);
  expect((await colunas(b, deB.id))[0]).toMatchObject({ photo_id: deB.foto });
});
