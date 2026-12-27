/**
 * A nota ligada a um livro, série ou filme, no serviço montado: a nota é a mesma pela obra e por
 * Notas, e excluir a obra a preserva (MC17-01, critérios 4 e 5; ADR 0102).
 */
import { documentoDoTexto } from "@app/notas/dominio";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

const comandar = async (
  comando: string,
  id: string,
  versao: number | null,
  changes: Record<string, unknown>,
) => (await a.comando(comando, { entity_id: id, observed_version: versao, changes })).corpo.receipt;

async function criar(comando: string, campos: Record<string, unknown>) {
  const id = ambiente.novoId();
  expect(await comandar(comando, id, null, novos(campos))).toMatchObject({ result: "applied" });
  return id;
}

const nota = (title: string) =>
  criar("criarNota", { title, content: documentoDoTexto("Texto sintético"), notebook_id: null });
const livro = () =>
  criar("criarLivro", {
    title: "Livro sintético",
    author: null,
    edition: null,
    page_count: 200,
    initial_page: null,
  });
const serie = () =>
  criar("criarSerie", {
    title: "Série sintética",
    release_year: null,
    season_episodes: [8],
    season: 1,
    episode: 0,
  });

type Posicao = Record<"chapter" | "page" | "season" | "episode", number | null>;
const posicao: Posicao = { chapter: null, page: null, season: null, episode: null };
const ligar = (obra: string, ligada: string, onde: Partial<Posicao> = {}) =>
  criar("ligarNotaAObra", { work_id: obra, note_id: ligada, ...posicao, ...onde });

const consultar = async (nome: string, parametros?: Record<string, string>) =>
  (await a.consulta(nome, parametros)).corpo.data;
const ligacoes = async () => (await consultar("notasDasObras")).ligacoes;
const excluirObra = (id: string) =>
  comandar("excluirObra", id, 1, { deleted: { seen: false, next: true } });
const noDiario = async (id: string) =>
  ambiente.comoAdmin(
    "SELECT entity_version FROM change_log WHERE owner_id = $1 AND entity_id = $2 ORDER BY change_number",
    [a.titular, id],
  );

describe("nota ligada à obra", () => {
  it("a nota aberta pela obra e por Notas é a mesma", async () => {
    const obra = await livro();
    const anotada = await nota("Capítulo quatro");
    await ligar(obra, anotada, { chapter: 4, page: 84 });

    expect(await ligacoes()).toMatchObject([
      {
        obra: { id: obra, tipo: "book", titulo: "Livro sintético" },
        nota: { id: anotada, titulo: "Capítulo quatro", destino: `/notas?nota=${anotada}` },
        chapter: 4,
        page: 84,
      },
    ]);

    const salva = await comandar("salvarNota", anotada, 1, {
      title: { seen: "Capítulo quatro", next: "Título novo" },
    });
    expect(salva.result).toBe("applied");
    expect((await ligacoes())[0].nota).toMatchObject({ id: anotada, titulo: "Título novo" });
    expect(await consultar("nota", { id: anotada })).toMatchObject({ title: "Título novo" });
  });

  it("vale em duas obras, some com a nota excluída e volta com ela", async () => {
    const anotada = await nota("Comparação");
    const primeira = await livro();
    const segunda = await serie();
    await ligar(primeira, anotada);
    await ligar(segunda, anotada, { season: 1, episode: 4 });
    expect(await ligacoes()).toHaveLength(2);

    expect(await comandar("excluirNota", anotada, 1, {})).toMatchObject({ result: "applied" });
    expect(await ligacoes()).toEqual([]);
    const restaurada = await comandar("restaurarNota", anotada, 2, {
      deleted: { seen: true, next: false },
    });
    expect(restaurada.result).toBe("applied");
    expect(await ligacoes()).toHaveLength(2);
  });

  it("excluir a obra preserva a nota e acaba o vínculo; desfazer o devolve", async () => {
    const obra = await livro();
    const anotada = await nota("Fica");
    const vinculo = await ligar(obra, anotada);

    expect(await excluirObra(obra)).toMatchObject({ result: "applied", version: 2 });
    expect(await ligacoes()).toEqual([]);
    expect(await consultar("nota", { id: anotada })).toMatchObject({ title: "Fica" });
    // A saída do vínculo está no diário, na versão em que ele ficou.
    expect((await noDiario(vinculo)).at(-1)).toMatchObject({ entity_version: 2 });

    const volta = await comandar("desfazerExclusaoDeObra", obra, 2, {
      deleted: { seen: true, next: false },
    });
    expect(volta.result).toBe("applied");
    expect(await ligacoes()).toMatchObject([{ id: vinculo, version: 3 }]);
  });

  it("a limpeza apaga o vínculo da obra vencida, anota a saída e deixa a nota", async () => {
    const obra = await livro();
    const anotada = await nota("Sobrevive");
    const vinculo = await ligar(obra, anotada);
    await excluirObra(obra);
    await ambiente.comoAdmin(
      "UPDATE works SET deleted_at = $2::timestamptz - interval '92 days' WHERE owner_id = $1",
      [a.titular, ambiente.relogio.agora()],
    );

    await criarExecutor(ambiente.fontes).limpar();

    expect(
      await ambiente.comoAdmin("SELECT id FROM work_notes WHERE owner_id = $1", [a.titular]),
    ).toEqual([]);
    expect(await noDiario(vinculo)).toHaveLength(3);
    expect(await consultar("nota", { id: anotada })).toMatchObject({ title: "Sobrevive" });
  });

  it("desliga sem tocar na nota nem na obra, e religa", async () => {
    const obra = await livro();
    const anotada = await nota("Solta");
    const vinculo = await ligar(obra, anotada);

    const solta = await comandar("desligarNotaDaObra", vinculo, 1, {});
    expect(solta).toMatchObject({ result: "applied" });
    expect(await ligacoes()).toEqual([]);
    const religada = await comandar("religarNotaAObra", vinculo, solta.version, {
      removed: { seen: true, next: false },
    });
    expect(religada.result).toBe("applied");
    expect(await ligacoes()).toMatchObject([{ id: vinculo }]);
  });

  it("recusa nota repetida, nota que não há e posição que não cabe na obra", async () => {
    const obra = await livro();
    const anotada = await nota("Uma vez");
    await ligar(obra, anotada);
    const tentar = (note: string, onde: Partial<Posicao> = {}) =>
      comandar(
        "ligarNotaAObra",
        ambiente.novoId(),
        null,
        novos({ work_id: obra, note_id: note, ...posicao, ...onde }),
      );

    expect(await tentar(anotada)).toMatchObject({ code: "nota_ja_ligada" });
    expect(await tentar(ambiente.novoId())).toMatchObject({ code: "nota_indisponivel" });
    const outra = await nota("Outra");
    for (const onde of [{ page: 201 }, { season: 1 }]) {
      expect(await tentar(outra, onde), JSON.stringify(onde)).toMatchObject({
        code: "referencia_fora_da_obra",
      });
    }
    expect(await ligacoes()).toHaveLength(1);
  });
});
