/**
 * Duas versões da mesma nota no serviço montado: a nota muda num aparelho, o outro tenta salvar
 * sobre a versão antiga e guarda o texto recusado num segundo comando (ADR 0093). A queda entre
 * os dois comandos está em `modules/notas/tests/salvamento.test.ts`, e a fila do Mac em
 * `apps/mac/tests/notas-fila.test.ts`.
 */
import { fuso } from "@app/base/tempo";
import { documentoDoTexto } from "@app/notas/dominio";
import { criarApi } from "@app/servidor/api";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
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

const NO_NAVEGADOR = documentoDoTexto("Reunião na quinta");
const NO_MAC = documentoDoTexto("Reunião na terça");

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
const troca = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { seen: null, next }]));

const comandar = async (
  pessoa: Pessoa,
  comando: string,
  id: string,
  versao: number | null,
  changes: Record<string, unknown>,
) =>
  (await pessoa.comando(comando, { entity_id: id, observed_version: versao, changes })).corpo
    .receipt;

const salvar = (pessoa: Pessoa, id: string, versao: number, content: string) =>
  comandar(pessoa, "salvarNota", id, versao, troca({ content }));

const guardar = (pessoa: Pessoa, versao: string, nota: string, content = NO_MAC) =>
  comandar(
    pessoa,
    "guardarVersaoDaNota",
    versao,
    null,
    novos({ note_id: nota, title: "", content }),
  );

const escolher = (
  pessoa: Pessoa,
  versao: string,
  escolha: string,
  notaVista: number | null,
  novaNota: string | null = null,
  versaoVista = 1,
) =>
  comandar(
    pessoa,
    "escolherVersaoDaNota",
    versao,
    versaoVista,
    troca({ escolha, nota_vista: notaVista, nova_nota_id: novaNota }),
  );

const consultar = async (pessoa: Pessoa, nome: string, parametros?: Record<string, string>) =>
  (await pessoa.consulta(nome, parametros)).corpo.data;
const versoes = (pessoa: Pessoa, id: string) => consultar(pessoa, "versoesDaNota", { id });
const nota = (pessoa: Pessoa, id: string) => consultar(pessoa, "nota", { id });
const naLista = async (pessoa: Pessoa) => (await consultar(pessoa, "notas")).items;
const sobras = async (pessoa: Pessoa) => (await consultar(pessoa, "sobrasDeVersoes")).items;

async function criarNota(pessoa: Pessoa) {
  const id = ambiente.novoId();
  const recibo = await comandar(
    pessoa,
    "criarNota",
    id,
    null,
    novos({ title: "", content: documentoDoTexto("Reunião"), notebook_id: null }),
  );
  expect(recibo).toMatchObject({ result: "applied", version: 1 });
  return id;
}

const guardadasNoBanco = (pessoa: Pessoa) =>
  ambiente.comoAdmin("SELECT id FROM note_versions WHERE owner_id = $1", [pessoa.titular]);
/** As últimas mudanças do diário, na ordem em que saíram. */
const ultimasNoDiario = async (pessoa: Pessoa, quantas: number) =>
  (
    await ambiente.comoAdmin(
      `SELECT entity_type, entity_id FROM change_log
        WHERE owner_id = $1 ORDER BY change_number DESC LIMIT $2`,
      [pessoa.titular, quantas],
    )
  ).reverse();

/** O navegador salva primeiro; o Mac, sobre a versão antiga, é recusado e guarda à parte. */
async function conflito() {
  const id = await criarNota(a);
  expect(await salvar(a, id, 1, NO_NAVEGADOR)).toMatchObject({ result: "applied", version: 2 });
  expect(await salvar(a, id, 1, NO_MAC)).toMatchObject({
    result: "conflict",
    code: "versao_antiga",
  });
  const versao = ambiente.novoId();
  expect(await guardar(a, versao, id)).toMatchObject({ result: "applied", version: 1 });
  return { id, versao };
}

describe("duas versões", () => {
  it("nenhuma some antes da escolha, e a nota é marcada na lista", async () => {
    const { id, versao } = await conflito();

    expect(await versoes(a, id)).toMatchObject({
      nota: { id, version: 2, content: NO_NAVEGADOR },
      items: [{ id: versao, content: NO_MAC }],
    });
    expect(await naLista(a)).toMatchObject([{ id, versoes: 1 }]);
    expect(await nota(a, id)).toMatchObject({ content: NO_NAVEGADOR, versoes: 1 });
  });

  it("editar num aparelho só, com reenvio, não abre comparação", async () => {
    const id = await criarNota(a);
    const envelope = a.envelope("salvarNota", {
      entity_id: id,
      observed_version: 1,
      changes: troca({ content: NO_NAVEGADOR }),
    });

    await a.enviar(envelope);
    const repetido = (await a.enviar(envelope)).corpo.receipt;

    expect(repetido.result).toBe("applied");
    expect(await versoes(a, id)).toMatchObject({ items: [] });
    expect(await naLista(a)).toMatchObject([{ id, versoes: 0 }]);
  });

  it("o segundo comando reenviado não cria uma segunda versão", async () => {
    const { id, versao } = await conflito();

    await guardar(a, versao, id);

    expect((await versoes(a, id)).items).toHaveLength(1);
  });

  it.each([
    ["nota", NO_NAVEGADOR, NO_MAC],
    ["recusada", NO_MAC, NO_NAVEGADOR],
  ])("ficar com a %s: a outra volta como nota por 30 dias", async (escolha, ficou, sobrou) => {
    const { id, versao } = await conflito();

    expect(await escolher(a, versao, escolha, 2)).toMatchObject({ result: "applied" });

    expect(await nota(a, id)).toMatchObject({ content: ficou, versoes: 0 });
    expect((await versoes(a, id)).items).toEqual([]);
    expect(await sobras(a)).toMatchObject([{ id: versao }]);

    const recuperada = ambiente.novoId();
    const recibo = await escolher(a, versao, "duas", null, recuperada, 2);
    expect(recibo).toMatchObject({ result: "applied" });
    expect(await nota(a, recuperada)).toMatchObject({ content: sobrou });
    expect(await sobras(a)).toEqual([]);
  });

  it("o que se escreve depois grava na mesma versão, e a escolha vê o texto novo", async () => {
    const { id, versao } = await conflito();
    const mais = documentoDoTexto("Reunião na terça, às dez");

    expect(await guardar(a, versao, id, mais)).toMatchObject({ result: "applied", version: 2 });

    expect((await versoes(a, id)).items).toMatchObject([{ id: versao, version: 2, content: mais }]);
    // Quem abriu a comparação antes disso não escolhe sobre o que não viu.
    expect(await escolher(a, versao, "recusada", 2)).toMatchObject({ code: "versao_antiga" });
    expect(await escolher(a, versao, "recusada", 2, null, 2)).toMatchObject({
      result: "applied",
    });
    expect(await nota(a, id)).toMatchObject({ content: mais });
  });

  it("quem é de fora não grava de novo na versão, mesmo com todas as capacidades", async () => {
    const { id, versao } = await conflito();
    const deFora = criarApi({
      ...ambiente.fontes,
      sessoes: {
        sessaoDe: async () => ({
          titular: a.titular,
          canal: "agente",
          cliente: "sintetico",
          doAplicativo: false,
          capacidades: "todas",
        }),
      },
    });

    const resposta = await deFora.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          a.envelope("guardarVersaoDaNota", {
            entity_id: versao,
            observed_version: null,
            changes: novos({ note_id: id, title: "", content: documentoDoTexto("De fora") }),
          }),
        ),
      }),
    );

    expect(await resposta.json()).toMatchObject({ receipt: { result: "rejected" } });
    expect((await versoes(a, id)).items).toMatchObject([{ id: versao, content: NO_MAC }]);
  });

  it("escolhida a versão, gravar nela responde que mudou, e nada se altera", async () => {
    for (const escolha of ["nota", "duas"]) {
      const { id, versao } = await conflito();
      await escolher(a, versao, escolha, 2, escolha === "duas" ? ambiente.novoId() : null);

      expect(await guardar(a, versao, id, documentoDoTexto("Depois"))).toMatchObject({
        code: "versao_antiga",
      });
      expect((await versoes(a, id)).items).toEqual([]);
    }
  });

  it("salvar como duas notas", async () => {
    const { id, versao } = await conflito();
    const outra = ambiente.novoId();

    expect(await escolher(a, versao, "duas", 2, outra)).toMatchObject({ result: "applied" });

    expect(await nota(a, id)).toMatchObject({ content: NO_NAVEGADOR, versoes: 0 });
    expect(await nota(a, outra)).toMatchObject({ content: NO_MAC, versoes: 0 });
    expect(await sobras(a)).toEqual([]);
  });

  it("terceira edição durante a escolha a recusa, e a comparação mostra a mais recente", async () => {
    const { id, versao } = await conflito();
    const terceira = documentoDoTexto("Reunião na sexta");
    await salvar(a, id, 2, terceira);

    expect(await escolher(a, versao, "recusada", 2)).toMatchObject({
      result: "rejected",
      code: "versao_antiga",
    });

    expect(await versoes(a, id)).toMatchObject({
      nota: { version: 3, content: terceira },
      items: [{ content: NO_MAC }],
    });
  });

  it("nota excluída não recebe versão: o texto fica no aparelho", async () => {
    const id = await criarNota(a);
    await comandar(a, "excluirNota", id, 1, {});

    expect(await guardar(a, ambiente.novoId(), id)).toMatchObject({
      result: "rejected",
      code: "nota_excluida",
    });
  });

  it("o que sobrou sai pela limpeza, depois dos 30 dias", async () => {
    const { versao } = await conflito();
    await escolher(a, versao, "nota", 2);
    const envelhecer = (dias: number) =>
      ambiente.comoAdmin(
        `UPDATE note_versions SET resolved_at = $2::timestamptz - $3 * interval '1 day'
         WHERE owner_id = $1`,
        [a.titular, ambiente.relogio.agora(), dias],
      );
    const linhas = async () =>
      (await ambiente.comoAdmin("SELECT id FROM note_versions WHERE owner_id = $1", [a.titular]))
        .length;

    await envelhecer(29);
    await criarExecutor(ambiente.fontes).limpar();
    expect(await linhas()).toBe(1);

    await envelhecer(32);
    await criarExecutor(ambiente.fontes).limpar();
    expect(await linhas()).toBe(0);
    expect(await ultimasNoDiario(a, 1)).toMatchObject([
      { entity_type: "versao_de_nota", entity_id: versao },
    ]);
  });

  it("a nota que sai de vez leva a versão, e o diário conta à cópia", async () => {
    const { id, versao } = await conflito();
    await comandar(a, "excluirNota", id, 2, {});
    await ambiente.comoAdmin(
      `UPDATE notes SET deleted_at = $2::timestamptz - interval '32 days' WHERE owner_id = $1`,
      [a.titular, ambiente.relogio.agora()],
    );

    await criarExecutor(ambiente.fontes).limpar();

    expect(await guardadasNoBanco(a)).toEqual([]);
    expect(await ultimasNoDiario(a, 1)).toMatchObject([
      { entity_type: "versao_de_nota", entity_id: versao },
    ]);
  });

  it("desfazer a criação leva a versão e anota as duas saídas", async () => {
    const id = await criarNota(a);
    const versao = ambiente.novoId();
    expect(await guardar(a, versao, id)).toMatchObject({ result: "applied" });

    expect(await comandar(a, "desfazerCriacaoDeNota", id, 1, {})).toMatchObject({
      result: "applied",
    });

    expect(await guardadasNoBanco(a)).toEqual([]);
    expect(await ultimasNoDiario(a, 2)).toMatchObject([
      { entity_type: "nota", entity_id: id },
      { entity_type: "versao_de_nota", entity_id: versao },
    ]);
  });
});

describe("os dados da conta", () => {
  const notas = () => {
    const dados = MODULOS.find(({ id }) => id === "notas")?.dadosDaConta;
    if (!dados || !("exportar" in dados) || !dados.exportar) {
      throw new Error("Notas sem exportação.");
    }
    return { exportar: dados.exportar, excluirDoTitular: dados.excluirDoTitular };
  };
  const da = <Retorno>(pessoa: Pessoa, fazer: (contexto: never) => Promise<Retorno>) =>
    ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
      fazer({
        banco,
        titular: pessoa.titular,
        agora: ambiente.relogio.agora(),
        fuso: fuso("America/Sao_Paulo"),
      } as never),
    );

  it("a exportação leva o conteúdo da versão que espera escolha", async () => {
    const { id, versao } = await conflito();

    const exportado = await da(a, (contexto) => notas().exportar(contexto));

    expect(exportado).toHaveProperty("versoes_de_notas", [
      expect.objectContaining({ id: versao, note_id: id, document: NO_MAC }),
    ]);
  });

  it("a exclusão da conta leva as versões, e só as de quem saiu", async () => {
    await conflito();
    const deB = await criarNota(b);
    await guardar(b, ambiente.novoId(), deB);

    await da(a, (contexto) => notas().excluirDoTitular(contexto));

    expect(await guardadasNoBanco(a)).toEqual([]);
    expect(await guardadasNoBanco(b)).toHaveLength(1);
  });
});

describe("A não alcança o que é de B", () => {
  it("B não lê, não guarda sobre a nota de A e não escolhe a versão de A", async () => {
    const { id, versao } = await conflito();

    expect(await versoes(b, id)).toEqual({ nota: null, items: [] });
    expect(await naLista(b)).toEqual([]);
    expect(await sobras(b)).toEqual([]);
    expect(await guardar(b, ambiente.novoId(), id)).toMatchObject({ result: "rejected" });
    expect(await escolher(b, versao, "recusada", 2)).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    expect((await versoes(a, id)).items).toHaveLength(1);
    expect(await nota(a, id)).toMatchObject({ content: NO_NAVEGADOR });
  });

  it("o mesmo identificador em B é outro registro", async () => {
    const { id, versao } = await conflito();
    const deB = await criarNota(b);

    expect(await guardar(b, versao, deB, documentoDoTexto("De B"))).toMatchObject({
      result: "applied",
    });

    expect(await versoes(a, id)).toMatchObject({ items: [{ content: NO_MAC }] });
    expect(await versoes(b, deB)).toMatchObject({
      items: [{ content: documentoDoTexto("De B") }],
    });
  });
});
