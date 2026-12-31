/** Cadernos e notas no serviço montado, com a captura registrada como destino. */
import { documentoDoTexto, escreverDocumento, LIMITES_DO_DOCUMENTO } from "@app/notas/dominio";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
const troca = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { seen: null, next }]));

async function criarCaderno(pessoa: Pessoa, name: string) {
  const id = ambiente.novoId();
  const { corpo } = await pessoa.comando("criarCaderno", {
    entity_id: id,
    changes: novos({ name }),
  });
  expect(corpo.receipt.result).toBe("applied");
  return id;
}

async function criarNota(
  pessoa: Pessoa,
  texto = "Texto sintético",
  { notebook_id = null as string | null, title = "" } = {},
) {
  const id = ambiente.novoId();
  const { corpo } = await pessoa.comando("criarNota", {
    entity_id: id,
    changes: novos({ title, content: documentoDoTexto(texto), notebook_id }),
  });
  expect(corpo.receipt).toMatchObject({ result: "applied", version: 1 });
  return id;
}

const comandar = async (
  pessoa: Pessoa,
  comando: string,
  id: string,
  versao: number,
  campos: Record<string, unknown> = {},
) =>
  (
    await pessoa.comando(comando, {
      entity_id: id,
      observed_version: versao,
      changes: troca(campos),
    })
  ).corpo.receipt;

const restaurar = async (pessoa: Pessoa, id: string, versao: number) =>
  (
    await pessoa.comando("restaurarNota", {
      entity_id: id,
      observed_version: versao,
      changes: { deleted: { seen: true, next: false } },
    })
  ).corpo.receipt;
const salvar = (pessoa: Pessoa, id: string, versao: number, campos: Record<string, unknown>) =>
  comandar(pessoa, "salvarNota", id, versao, campos);
const nota = async (pessoa: Pessoa, id: string) =>
  (await pessoa.consulta("nota", { id })).corpo.data;
const cadernos = async (pessoa: Pessoa) => (await pessoa.consulta("cadernos")).corpo.data;
const excluirCaderno = (pessoa: Pessoa, id: string, notes_to: string) =>
  pessoa.comando("excluirCaderno", {
    entity_id: id,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true }, notes_to: { seen: null, next: notes_to } },
  });
const excluidas = async (pessoa: Pessoa) =>
  (await pessoa.consulta("notasExcluidas")).corpo.data.items;

describe("escrever e organizar", () => {
  it("o que foi escrito volta igual, e o caderno conta a nota", async () => {
    const trabalho = await criarCaderno(a, "Trabalho");
    const content = escreverDocumento([
      { type: "heading", level: 1, content: [{ text: "Roteiro" }] },
      { type: "bullet_list", items: [[{ text: "capa", bold: true }]] },
    ]);
    const id = ambiente.novoId();
    await a.comando("criarNota", {
      entity_id: id,
      changes: novos({ title: "Apresentação", content, notebook_id: trabalho }),
    });
    await criarNota(a, "Solta");

    expect(await nota(a, id)).toMatchObject({
      title: "Apresentação",
      content,
      notebook_name: "Trabalho",
      version: 1,
    });
    expect(await cadernos(a)).toMatchObject({
      items: [{ name: "Trabalho", total: 1 }],
      quick_total: 1,
      total: 2,
    });
    const lista = (await a.consulta("notas", { notebook: "quick" })).corpo.data.items;
    expect(lista).toMatchObject([{ title: "", first_line: "Solta" }]);
  });

  it("nota vazia não é guardada", async () => {
    const { corpo } = await a.comando("criarNota", {
      entity_id: ambiente.novoId(),
      changes: novos({ title: " ", content: documentoDoTexto(""), notebook_id: null }),
    });

    expect(corpo.receipt).toMatchObject({ result: "rejected", code: "nota_vazia" });
  });

  it("guarda só o que está na lista do que pode, sem chave repetida nem link executável", async () => {
    const id = await criarNota(a, "Antes");
    const comLink = JSON.stringify({
      version: 1,
      blocks: [{ type: "paragraph", content: [{ text: "x", link: "javascript:alert(1)" }] }],
    });

    for (const content of [comLink, "<img src=x onerror=alert(1)>", '{"version":1}']) {
      expect(await salvar(a, id, 1, { content })).toMatchObject({
        result: "rejected",
        code: "documento_invalido",
      });
    }
    // A primeira chave repetida some: vale, e fica guardado, só o que foi conferido.
    const repetida = '{"version":1,"blocks":"<script>","blocks":[]}';
    expect((await salvar(a, id, 1, { content: repetida })).result).toBe("applied");
    expect((await nota(a, id)).content).toBe('{"version":1,"blocks":[]}');
  });

  it("versão antiga não grava por cima, mesmo mudando outro campo", async () => {
    const id = await criarNota(a, "Primeira");
    expect((await salvar(a, id, 1, { content: documentoDoTexto("Do Mac") })).version).toBe(2);

    const atrasada = await salvar(a, id, 1, { title: "Da web" });

    expect(atrasada).toMatchObject({ result: "conflict", code: "versao_antiga", version: 2 });
    expect(atrasada.conflicts).toEqual([]);
    expect(await nota(a, id)).toMatchObject({ title: "", content: documentoDoTexto("Do Mac") });
    // O mesmo texto que já está lá é aplicado sem gravar.
    expect(await salvar(a, id, 1, { content: documentoDoTexto("Do Mac") })).toMatchObject({
      result: "applied",
      version: 2,
      change_number: null,
    });
  });

  it("o texto não entra no recibo nem no diário", async () => {
    const id = await criarNota(a, "SEGREDO-UM", { title: "SEGREDO-TITULO" });
    await salvar(a, id, 1, { content: documentoDoTexto("SEGREDO-DOIS") });
    await salvar(a, id, 1, { content: documentoDoTexto("SEGREDO-TRES") });

    const guardado = await ambiente.comoAdmin(
      `SELECT receipt::text AS texto FROM operation_receipts WHERE owner_id = $1
       UNION ALL SELECT row_to_json(d)::text FROM change_log d WHERE owner_id = $1`,
      [a.titular],
    );

    expect(guardado.length).toBeGreaterThan(3);
    expect(JSON.stringify(guardado)).not.toContain("SEGREDO");
  });
});

describe("limite", () => {
  /** Só aspas: cada uma ocupa 2 bytes no documento e 4 no corpo do pedido. */
  const deAspas = (sobra: number) => {
    const vazio = escreverDocumento([{ type: "code", text: "" }]).length;
    const aspas = Math.floor((LIMITES_DO_DOCUMENTO.bytes - vazio) / 2);
    return escreverDocumento([{ type: "code", text: '"'.repeat(aspas + sobra) }]);
  };

  it("a nota no limite cabe no pedido, no pior caso, e acima dele é recusada com explicação", async () => {
    const id = await criarNota(a);

    expect((await salvar(a, id, 1, { content: deAspas(0) })).result).toBe("applied");
    expect(await salvar(a, id, 2, { content: deAspas(1) })).toMatchObject({
      result: "rejected",
      code: "nota_grande",
    });
    expect((await nota(a, id)).content).toBe(deAspas(0));
  });

  it("o limite dos outros comandos não muda", async () => {
    const resposta = await a.comando("criarCaptura", {
      entity_id: ambiente.novoId(),
      changes: novos({ text: "x".repeat(300 * 1024) }),
    });

    expect(resposta.status).toBe(400);
    expect(resposta.corpo.error.code).toBe("invalido");
  });

  it("corpo acima do limite da nota é recusado sem recibo", async () => {
    const resposta = await a.comando("criarNota", {
      entity_id: ambiente.novoId(),
      changes: novos({ title: "", content: "x".repeat(2 * 1024 * 1024), notebook_id: null }),
    });

    expect(resposta.status).toBe(400);
    expect(resposta.corpo.receipt).toBeUndefined();
  });
});

describe("cadernos", () => {
  it.each([
    ["quick", null],
    ["outro", "Arquivo"],
  ])("excluir levando as notas para %s não muda a versão delas", async (destino, nome) => {
    const caderno = await criarCaderno(a, "Sai");
    const outro = await criarCaderno(a, "Arquivo");
    const id = await criarNota(a, "Fica", { notebook_id: caderno });

    const { corpo } = await excluirCaderno(a, caderno, destino === "outro" ? outro : destino);

    expect(corpo.receipt.result).toBe("applied");
    expect(await nota(a, id)).toMatchObject({ version: 1, notebook_name: nome });
    // Quem estava escrevendo continua salvando.
    expect((await salvar(a, id, 1, { title: "Continua" })).result).toBe("applied");
  });

  it("excluir levando para Excluídas, e restaurar volta para Notas rápidas", async () => {
    const caderno = await criarCaderno(a, "Sai");
    const id = await criarNota(a, "Vai junto", { notebook_id: caderno });

    await excluirCaderno(a, caderno, "trash");

    expect((await a.consulta("nota", { id })).status).toBe(404);
    expect(await excluidas(a)).toMatchObject([{ id, notebook_name: null, notebook_deleted: true }]);
    expect((await restaurar(a, id, 2)).result).toBe("applied");
    expect(await nota(a, id)).toMatchObject({ notebook_id: null, version: 3 });
  });

  it("nota que chega a um caderno excluído vai para Notas rápidas, e nenhuma fica órfã", async () => {
    const caderno = await criarCaderno(a, "Sai");
    const solta = await criarNota(a, "Solta");
    await excluirCaderno(a, caderno, "quick");

    // Criada em outro aparelho, que ainda via o caderno.
    const nova = await criarNota(a, "Escrita sem rede", { notebook_id: caderno });
    const movida = await comandar(a, "organizarNota", solta, 1, { notebook_id: caderno });

    expect(await nota(a, nova)).toMatchObject({ notebook_id: null });
    expect(movida).toMatchObject({ result: "rejected", code: "caderno_indisponivel" });
    expect(await cadernos(a)).toMatchObject({ items: [], quick_total: 2 });
  });

  it("o caderno de A não recebe nada de B", async () => {
    const deA = await criarCaderno(a, "De A");
    const deB = await criarNota(b, "De B", { notebook_id: deA });
    const origem = await criarCaderno(b, "De B");

    expect(await nota(b, deB)).toMatchObject({ notebook_id: null, notebook_name: null });
    expect(await comandar(b, "organizarNota", deB, 1, { notebook_id: deA })).toMatchObject({
      result: "rejected",
      code: "caderno_indisponivel",
    });
    expect((await excluirCaderno(b, origem, deA)).corpo.receipt.code).toBe("caderno_indisponivel");
    expect(await cadernos(a)).toMatchObject({ items: [{ id: deA, total: 0 }], total: 0 });
  });
});

describe("Excluídas", () => {
  it("guarda 30 dias, e a limpeza apaga a nota e depois o caderno", async () => {
    const caderno = await criarCaderno(a, "Sai");
    const id = await criarNota(a, "Vai", { notebook_id: caderno });
    await excluirCaderno(a, caderno, "trash");
    const linhas = async () =>
      (
        await ambiente.comoAdmin(
          `SELECT id FROM notes WHERE owner_id = $1
           UNION ALL SELECT id FROM notebooks WHERE owner_id = $1`,
          [a.titular],
        )
      ).length;
    const envelhecer = (dias: number) =>
      ambiente.comoAdmin(
        `WITH n AS (UPDATE notes SET deleted_at = $2::timestamptz - $3 * interval '1 day'
           WHERE owner_id = $1)
         UPDATE notebooks SET deleted_at = $2::timestamptz - $3 * interval '1 day'
           WHERE owner_id = $1`,
        [a.titular, ambiente.relogio.agora(), dias],
      );

    await envelhecer(29);
    await criarExecutor(ambiente.fontes).limpar();
    expect(await linhas()).toBe(2);
    expect(await excluidas(a)).toMatchObject([{ id }]);

    await envelhecer(32);
    await criarExecutor(ambiente.fontes).limpar();
    expect(await linhas()).toBe(0);
  });
});

describe("da captura para a nota", () => {
  const capturar = async (text: string) => {
    const id = ambiente.novoId();
    await a.comando("criarCaptura", { entity_id: id, changes: novos({ text }) });
    return id;
  };
  const converter = async (captura: string, notebook_id: string | null) => {
    const destino = ambiente.novoId();
    const receipt = await comandar(a, "converterCaptura", captura, 1, {
      destination_type: "nota",
      destination_id: destino,
      destination_fields: JSON.stringify({ notebook_id }),
    });
    expect(receipt.result).toBe("applied");
    return destino;
  };

  it("guarda o texto no caderno escolhido, mostra a origem, e o caderno conta uma a mais", async () => {
    const estudos = await criarCaderno(a, "Pós em Design");
    const captura = await capturar("Tipografia na prática\ncom exemplos");

    const id = await converter(captura, estudos);

    expect(await nota(a, id)).toMatchObject({
      title: "",
      notebook_id: estudos,
      content: documentoDoTexto("Tipografia na prática\ncom exemplos"),
    });
    expect((await a.consulta("capturaDeOrigem", { id })).corpo.data).toMatchObject({
      captura: { id: captura },
    });
    expect(await cadernos(a)).toMatchObject({ items: [{ total: 1 }] });
    expect((await a.consulta("capturas")).corpo.data.convertidas).toMatchObject([
      { destination: { type: "nota", id, title: "Tipografia na prática" } },
    ]);
  });

  it("desfazer apaga a nota de vez, sem passar por Excluídas", async () => {
    const captura = await capturar("Ideia");
    const id = await converter(captura, null);

    const desfeita = await a.comando("desfazerConversao", {
      entity_id: captura,
      observed_version: 2,
      changes: {
        destination_type: { seen: "nota", next: null },
        destination_id: { seen: id, next: null },
      },
    });

    expect(desfeita.corpo.receipt.result).toBe("applied");
    expect((await a.consulta("nota", { id })).status).toBe(404);
    expect(await excluidas(a)).toEqual([]);
  });
});
