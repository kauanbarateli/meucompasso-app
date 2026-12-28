/** A busca pela API e pela fila, com os módulos de verdade (MC23-01). */
import type { Id } from "@app/base/identificadores";
import { respostaDaBusca, respostaDosRecentes } from "@app/busca/contrato";
import { criarBuscaNoServidor, pedirReconstrucaoDaBusca } from "@app/busca/servidor";
import { documentoDoTexto } from "@app/notas/dominio";
import type { ModuloNoServidor } from "@app/servidor/modulo";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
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

const fila = () =>
  criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "busca"),
  }).executar();

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

async function aplicar(comando: string, dados: Record<string, unknown>, quem = a) {
  expect((await quem.comando(comando, dados)).corpo.receipt, comando).toMatchObject({
    result: "applied",
  });
}
async function criar(comando: string, campos: Record<string, unknown>, quem = a) {
  const id = ambiente.novoId();
  await aplicar(comando, { entity_id: id, changes: novos(campos) }, quem);
  return id;
}
const tarefa = (title: string, quem = a, description = "") =>
  criar("criarTarefa", { title, description, due_on: null }, quem);
const nota = (title: string, texto: string, quem = a) =>
  criar("criarNota", { title, content: documentoDoTexto(texto), notebook_id: null }, quem);
const projeto = (name: string, quem = a) => criar("criarProjeto", { name }, quem);

function pedir(termo: string, quem = a, extra: Record<string, string> = {}) {
  return ambiente.api.tratar(
    new Request(`${ORIGEM}/api/v1/consultas/buscar`, {
      method: "POST",
      headers: { ...quem.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      body: JSON.stringify({ termo, ...extra }),
    }),
  );
}
async function buscar(termo: string, quem = a, extra: Record<string, string> = {}) {
  const resposta = await pedir(termo, quem, extra);
  expect(resposta.status).toBe(200);
  return respostaDaBusca.parse((await resposta.json()).data);
}
const achados = async (termo: string, quem = a) =>
  (await buscar(termo, quem)).grupos.flatMap(({ itens }) => itens.map(({ id }) => id));
const recentes = async (quem = a) =>
  respostaDosRecentes.parse((await quem.consulta("buscasRecentes")).corpo.data).itens;
const abrir = (tipo: string, id: string, quem = a) =>
  quem.comando("registrarAbertura", {
    entity_id: ambiente.novoId(),
    changes: novos({ record_type: tipo, record_id: id }),
  });
const excluir = (comando: string, id: string) =>
  aplicar(comando, { entity_id: id, observed_version: 1 });
const desativar = (modulo: string) =>
  criar("criarEscolhaDeModulo", { module: modulo, hidden: false, disabled: true });

it("avisa o que fica fora somente enquanto Conexões está ativo", async () => {
  expect((await buscar("buscasintetica", a)).fora).toContain("Arquivos do Google Drive");
  expect((await buscar("buscasintetica", b)).fora).toContain("Arquivos do Google Drive");
  expect((await buscar("buscasintetica", a, { grupo: "tarefa" })).fora).toContain(
    "Arquivos do Google Drive",
  );
  await desativar("conexoes");
  expect((await buscar("buscasintetica", a)).fora ?? []).not.toContain("Arquivos do Google Drive");
  expect((await buscar("buscasintetica", b)).fora).toContain("Arquivos do Google Drive");
});

describe("achar", () => {
  it("acentos e maiúsculas não impedem, e o começo da palavra basta", async () => {
    const id = await nota("Ensaio", "Estudo de Tipografia e hierarquia.");
    await fila();

    for (const termo of ["tipo", "TIPOGRAFIA", "tipógraf", "hierarq tip"]) {
      expect(await achados(termo), termo).toEqual([id]);
    }
    const [grupo] = (await buscar("tipo")).grupos;
    expect(grupo).toMatchObject({
      tipo: "nota",
      nome: "Notas",
      destino: { tela: "/notas", parametro: "nota" },
      itens: [{ origem: "Notas rápidas" }],
    });
    expect(grupo?.itens[0]?.trecho).toContainEqual({ texto: "Tipo", destaque: true });
    expect(await achados("grafia")).toEqual([]);
  });

  it("separa por tipo, diz o projeto da tarefa e corta em cinco com Ver mais", async () => {
    const alvo = await projeto("Aurora campanha");
    const tarefas: string[] = [];
    for (let i = 0; i < 7; i++) tarefas.push(await tarefa(`Campanha ${i}`));
    await aplicar("vincularTarefa", {
      entity_id: tarefas[6] as string,
      observed_version: 1,
      changes: { project: { seen: null, next: alvo } },
    });
    await nota("Campanha", "Briefing.");
    await fila();

    const { grupos } = await buscar("campanha");
    expect(grupos.map(({ nome, itens, mais }) => [nome, itens.length, mais])).toEqual([
      ["Tarefas", 5, true],
      ["Notas", 1, false],
      ["Projetos", 1, false],
    ]);
    // O vínculo tem data própria e não altera a tarefa. Neste relógio todas têm a mesma data:
    // a ordem se resolve pelo identificador, não pela sequência de criação nem pelo vínculo.
    const ordem = [...tarefas].sort((primeira, segunda) => segunda.localeCompare(primeira));
    expect(grupos[0]?.itens.map(({ id }) => id)).toEqual(ordem.slice(0, 5));
    const ampliado = await buscar("campanha", a, { grupo: "tarefa" });
    expect(ampliado.grupos).toHaveLength(1);
    expect(ampliado.grupos[0]?.itens.map(({ id }) => id)).toEqual(ordem);
    expect(ampliado.grupos[0]?.itens.find(({ id }) => id === tarefas[6])).toMatchObject({
      id: tarefas[6],
      origem: "Aurora campanha",
    });
  });

  it("monta o índice do que já existia, em páginas, a partir do trabalho da migração", async () => {
    const id = await tarefa("Relatório anual");
    await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 AND kind = 'busca'", [
      a.titular,
    ]);
    expect(await achados("relatorio")).toEqual([]);
    await ambiente.comoAdmin(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       VALUES ($1, $2, 'busca', 'indice', $1, $3)`,
      [a.titular, ambiente.novoId(), ambiente.relogio.agora()],
    );
    // Trabalho só pendente prepara; incompleta é só com página que falhou de vez.
    expect(await buscar("relatorio")).toMatchObject({ preparando: true, incompleta: false });
    await fila();
    await fila();
    expect(await achados("relatorio")).toEqual([id]);
    expect((await buscar("nadaassim")).preparando).toBe(false);
  });
});

describe("biblioteca, vínculos e versões", () => {
  it("acha livro pelo autor e filme pelo título, e a obra excluída some", async () => {
    const livro = await criar("criarLivro", {
      title: "O avesso da chuva",
      author: "Marina Sampaio",
      edition: null,
      page_count: 200,
      initial_page: 1,
    });
    const filme = await criar("criarFilme", {
      title: "Chuva de julho",
      release_year: null,
      duration_minutes: 100,
      initial_minute: null,
    });
    await fila();

    expect(await achados("sampaio")).toEqual([livro]);
    const [grupo] = (await buscar("chuva")).grupos;
    expect(grupo).toMatchObject({
      tipo: "obra",
      nome: "Biblioteca",
      destino: { tela: "/biblioteca", parametro: "obra" },
    });
    expect(grupo?.itens.map(({ id, origem }) => [id, origem]).sort()).toEqual(
      [
        [livro, "Livro"],
        [filme, "Filme"],
      ].sort(),
    );
    for (const obra of [livro, filme]) {
      await aplicar("excluirObra", {
        entity_id: obra,
        observed_version: 1,
        changes: { deleted: { seen: false, next: true } },
      });
    }
    expect(await achados("chuva")).toEqual([]);
  });

  it("diz o projeto do registro ligado, depois de onde ele já é", async () => {
    const alvo = await projeto("Aurora");
    const id = await nota("Briefing", "Texto.");
    const vinculo = await criar("vincularRegistro", { project: alvo, kind: "nota", target: id });
    await fila();
    const origem = async () => (await buscar("briefing")).grupos[0]?.itens[0]?.origem;

    expect(await origem()).toBe("Notas rápidas · Aurora");
    await aplicar("desvincularRegistro", { entity_id: vinculo, observed_version: 1, changes: {} });
    expect(await origem()).toBe("Notas rápidas");
  });

  it("acha a nota uma vez só, pela versão atual", async () => {
    const id = await nota("Roteiro", "capítulo publicado");
    const versao = await criar("guardarVersaoDaNota", {
      note_id: id,
      title: "Roteiro",
      content: documentoDoTexto("capítulo recusado"),
    });
    await fila();

    expect(await achados("roteiro")).toEqual([id]);
    expect(await achados("publicado")).toEqual([id]);
    expect(await achados("recusado")).toEqual([]);

    // Escolhida a outra, é ela que a busca passa a achar.
    // A escolha é uma edição: cada campo diz o que se via e o que passa a valer.
    await aplicar("escolherVersaoDaNota", {
      entity_id: versao,
      observed_version: 1,
      changes: {
        escolha: { seen: null, next: "recusada" },
        nota_vista: { seen: null, next: 1 },
        nova_nota_id: { seen: null, next: null },
      },
    });
    await fila();
    expect(await achados("recusado")).toEqual([id]);
    expect(await achados("publicado")).toEqual([]);
  });
});

describe("o que sai da fonte não aparece", () => {
  it("a nota excluída some na hora, antes de a fila andar, e depois sai do índice", async () => {
    const id = await nota("Segredo de estoque", "Texto.");
    await fila();
    expect(await achados("estoque")).toEqual([id]);

    await excluir("excluirNota", id);
    expect(await achados("estoque")).toEqual([]);
    await fila();
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM search_entries WHERE entity_id = $1", [id]),
    ).toEqual([]);
  });

  it("excluir o caderno com as notas também tira as notas do índice", async () => {
    const caderno = await criar("criarCaderno", { name: "Arquivo" });
    const id = await criar("criarNota", {
      title: "Guardada",
      content: documentoDoTexto("conteudo"),
      notebook_id: caderno,
    });
    await fila();
    await aplicar("excluirCaderno", {
      entity_id: caderno,
      observed_version: 1,
      changes: { deleted: { seen: false, next: true }, notes_to: { seen: null, next: "trash" } },
    });
    await fila();
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM search_entries WHERE entity_id = $1", [id]),
    ).toEqual([]);
  });

  it("o texto que mudou vale o de agora, mesmo com o índice velho", async () => {
    const id = await tarefa("Comprar tinta");
    await fila();
    await aplicar("editarTarefa", {
      entity_id: id,
      observed_version: 1,
      changes: { title: { seen: "Comprar tinta", next: "Comprar papel" } },
    });
    expect(await achados("tinta")).toEqual([]);
    await fila();
    expect(await achados("papel")).toEqual([id]);
  });
});

describe("a conta B nunca recebe resultado de A", () => {
  it("nem pelo índice, nem com o índice adulterado", async () => {
    const tarefaDeA = await tarefa("Contrato confidencial");
    const notaDeA = await nota("Contrato", "cláusulas confidenciais");
    const projetoDeA = await projeto("Contrato Aurora");
    await fila();
    expect(await achados("contrato", b)).toEqual([]);

    // Alguém copia as linhas do índice de A para B, apontando para os registros de A.
    await ambiente.comoAdmin(
      `INSERT INTO search_entries (owner_id, entity_type, entity_id, title_words, words, changed_at)
       SELECT $2, entity_type, entity_id, title_words, words, changed_at
         FROM search_entries WHERE owner_id = $1`,
      [a.titular, b.titular],
    );
    expect(await buscar("contrato", b)).toMatchObject({ grupos: [] });
    for (const [tipo, id] of [
      ["tarefa", tarefaDeA],
      ["nota", notaDeA],
      ["projeto", projetoDeA],
    ] as const) {
      expect((await abrir(tipo, id, b)).corpo.receipt).toMatchObject({
        result: "rejected",
        code: "registro_indisponivel",
      });
    }
    await ambiente.comoAdmin(
      `INSERT INTO search_recents (owner_id, id, entity_type, entity_id, opened_at)
       VALUES ($1, $2, 'tarefa', $3, $4)`,
      [b.titular, ambiente.novoId(), tarefaDeA, ambiente.relogio.agora()],
    );
    expect(await recentes(b)).toEqual([]);
    expect(await achados("contrato")).toHaveLength(3);
  });

  it("palavras postas no índice não fazem o registro aparecer", async () => {
    const id = await tarefa("Planilha");
    await fila();
    await ambiente.comoAdmin(
      "UPDATE search_entries SET words = ' inventada', title_words = ' inventada' WHERE entity_id = $1",
      [id],
    );
    expect(await achados("inventada")).toEqual([]);
  });
});

describe("módulo desativado", () => {
  it("diz que Notas está desativado, sem o conteúdo nem a contagem", async () => {
    await nota("Ensaio", "tipografia");
    const id = await tarefa("Revisar tipografia");
    await fila();
    await desativar("notas");

    const resposta = await buscar("tipo");
    expect(resposta.desativados).toEqual([{ nome: "Notas", por: "voce" }]);
    expect(resposta.grupos.map(({ tipo, itens }) => [tipo, itens.map((i) => i.id)])).toEqual([
      ["tarefa", [id]],
    ]);
    expect(JSON.stringify(resposta)).not.toContain("Ensaio");
  });
});

describe("o texto da busca", () => {
  it("só vai no corpo, e não fica no endereço nem no diagnóstico", async () => {
    expect((await a.consulta("buscar", { termo: "sigiloso" })).status).toBe(404);
    const comEndereco = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/buscar?termo=sigiloso`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ termo: "sigiloso" }),
      }),
    );
    expect(comEndereco.status).toBe(400);
    const deFora = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/buscar`, {
        method: "POST",
        headers: { ...a.cabecalhos, origin: "https://outra.invalid", "content-type": "text/plain" },
        body: JSON.stringify({ termo: "sigiloso" }),
      }),
    );
    expect(deFora.status).toBe(403);
    await buscar("sigiloso");
    expect(JSON.stringify(ambiente.diagnosticos)).not.toContain("sigiloso");
  });
});

describe("acessados recentemente", () => {
  it("guarda os dez últimos, o mais novo primeiro, e some com o registro", async () => {
    const ids = [];
    for (let i = 0; i < 11; i++) ids.push(await tarefa(`Item ${i}`));
    for (const id of ids) {
      ambiente.relogio.avancar(1000);
      expect((await abrir("tarefa", id)).corpo.receipt).toMatchObject({ result: "applied" });
    }
    ambiente.relogio.avancar(1000);
    await abrir("tarefa", ids[5] as string);

    const lista = await recentes();
    expect(lista).toHaveLength(10);
    expect(lista[0]).toMatchObject({
      id: ids[5],
      titulo: "Item 5",
      grupo: "Tarefas",
      destino: { tela: "/tarefas", parametro: "tarefa" },
    });
    expect(lista.map((item) => item.id)).not.toContain(ids[0]);

    await excluir("excluirTarefa", ids[5] as string);
    expect((await recentes()).map((item) => item.id)).not.toContain(ids[5]);
    await fila();
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM search_recents WHERE entity_id = $1", [ids[5]]),
    ).toEqual([]);
  });
});

/** O mesmo trabalho que a publicação e a restauração gravam. */
const reconstruir = () =>
  ambiente.comoAdmin(
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
     VALUES ($1, $2, 'busca', 'indice', $1, $3)`,
    [a.titular, ambiente.novoId(), ambiente.relogio.agora()],
  );
const guardadas = (id: string) =>
  ambiente.comoAdmin("SELECT words FROM search_entries WHERE owner_id = $1 AND entity_id = $2", [
    a.titular,
    id,
  ]);

describe("os atalhos da conta", () => {
  const salvar = (seen: string, next: string, version: number) =>
    a.comando("salvarAtalhos", {
      entity_id: a.titular,
      observed_version: version,
      changes: { combos: { seen, next } },
    });

  it("guarda as trocas e recusa a combinação reservada ou repetida", async () => {
    const lidos = () => a.consulta("atalhos").then((resposta) => resposta.corpo.data);
    const inicio = await lidos();
    for (const recusada of [
      '{"tarefas.nova":"Meta+KeyT"}',
      '{"tarefas.nova":"Alt+Shift+KeyJ","notas.nova":"Alt+Shift+KeyJ"}',
      '{"tarefas.nova":"Shift+KeyJ"}',
      "nada",
    ]) {
      const resposta = await salvar(inicio.combos, recusada, inicio.version);
      expect(resposta.corpo.receipt, recusada).toMatchObject({ code: "invalido" });
    }
    const trocas = '{"tarefas.nova":"Alt+Shift+KeyJ"}';
    const feito = await salvar(inicio.combos, trocas, inicio.version);
    expect(feito.corpo.receipt.result).toBe("applied");
    expect(await lidos()).toEqual({ combos: trocas, version: feito.corpo.receipt.version });
    // Restaurar os padrões é gravar nenhuma troca.
    const restaurado = await salvar(trocas, "{}", feito.corpo.receipt.version);
    expect(restaurado.corpo.receipt.result).toBe("applied");
    expect((await lidos()).combos).toBe("{}");
  });
});

describe("o índice se refaz e diz o que falta", () => {
  it("retirado sem comando, como na restauração, as palavras saem quando ele se refaz", async () => {
    const id = await tarefa("Assunto apagado");
    const fica = await tarefa("Assunto que fica");
    await fila();
    expect((await abrir("tarefa", id)).corpo.receipt).toMatchObject({ result: "applied" });
    await ambiente.comoAdmin("DELETE FROM tasks WHERE owner_id = $1 AND id = $2", [a.titular, id]);
    expect(await guardadas(id)).toHaveLength(1);

    // O comando vale para o banco inteiro: esta conta é uma das que entram na fila.
    const naFila = await pedirReconstrucaoDaBusca(ambiente.fontes.banco, ambiente.relogio.agora());
    expect(naFila).toBeGreaterThanOrEqual(1);
    await fila();
    await fila();

    expect(await guardadas(id)).toEqual([]);
    expect(await achados("assunto")).toEqual([fica]);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM search_recents WHERE owner_id = $1", [a.titular]),
    ).toEqual([]);
  });

  it("uma página que falha de vez não para as seguintes, e a resposta diz que falta", async () => {
    // A montagem anda em ordem de identificador: a que falha é a da primeira página.
    const criadas = [await tarefa("Plano um"), await tarefa("Plano dois")].sort();
    const [ruim, bom] = criadas as [Id, Id];
    await fila();
    const tarefas = MODULOS.find(({ id }) => id === "tarefas") as ModuloNoServidor;
    const original = tarefas.busca?.fontes?.[0];
    if (!original) throw new Error("Tarefas deixou de se declarar na busca.");
    const quebrada = criarExecutor({
      ...ambiente.fontes,
      modulos: [
        criarBuscaNoServidor({
          ids: ambiente.fontes.ids,
          modulos: [
            {
              ...tarefas,
              busca: {
                fontes: [
                  {
                    ...original,
                    porPagina: 1,
                    async ler(contexto, ids) {
                      if (ids.includes(ruim)) throw new Error("Falha de prova.");
                      return original.ler(contexto, ids);
                    },
                  },
                ],
              },
            },
          ],
        }),
      ],
    });
    await reconstruir();
    const HORA = 3_600_000;
    for (let volta = 0; volta < 30; volta++) {
      await quebrada.executar();
      ambiente.relogio.avancar(HORA);
    }
    ambiente.relogio.avancar(-30 * HORA);

    const resposta = await buscar("plano");
    expect(resposta.grupos.flatMap(({ itens }) => itens.map(({ id }) => id))).toEqual([bom]);
    expect(resposta).toMatchObject({ preparando: false, incompleta: true });

    // Refeito sem a falha, o aviso sai e o que faltava volta.
    await reconstruir();
    await fila();
    await fila();
    await fila();
    expect((await buscar("plano")).incompleta).toBe(false);
    expect((await achados("plano")).sort()).toEqual([ruim, bom].sort());
  });

  it("a nota arquivada se diz arquivada", async () => {
    const id = await nota("Rascunho antigo", "Texto.");
    await aplicar("organizarNota", {
      entity_id: id,
      observed_version: 1,
      changes: { archived: { seen: false, next: true } },
    });
    await fila();

    const [grupo] = (await buscar("rascunho")).grupos;
    expect(grupo?.itens).toMatchObject([{ id, origem: "Notas rápidas · Arquivada" }]);
  });
});

it("acha a fala da revisão atual, respeita a lixeira e apaga o índice com a transcrição", async () => {
  const documento = ambiente.novoId();
  const fala = ambiente.novoId();
  const trabalho = ambiente.novoId();
  const conteudo = {
    title: "Reunião sintética",
    revision: 1,
    speakers: [{ id: "s1", label: "Pessoa sintética", labelStatus: "confirmed" }],
    utterances: [
      {
        id: fala,
        speakerId: "s1",
        startMs: 724000,
        endMs: 726000,
        text: "comparar os custos lado a lado",
        flags: [],
      },
    ],
    gaps: [],
  };
  await ambiente.comoAdmin(
    `INSERT INTO drive_entries (owner_id,id,name,modified_at,channel) VALUES ($1,$2,'Reunião sintética',now(),'timbro')`,
    [a.titular, documento],
  );
  await ambiente.comoAdmin(
    `INSERT INTO drive_transcripts (owner_id,id,content,stored_size) VALUES ($1,$2,$3::jsonb,100)`,
    [a.titular, documento, JSON.stringify(conteudo)],
  );
  await ambiente.comoAdmin(
    `INSERT INTO jobs (owner_id,id,kind,entity_type,entity_id,created_at) VALUES ($1,$2,'reunioes','transcricao',$3,$4)`,
    [a.titular, trabalho, documento, ambiente.relogio.agora()],
  );
  await criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "reunioes"),
  }).executar();
  const resposta = await buscar("custos lado", a);
  const item = resposta.grupos.find(({ tipo }) => tipo === "fala_reuniao")?.itens[0];
  expect(item).toMatchObject({ id: fala, documento, origem: "Pessoa sintética · 12:04" });
  expect(item?.trecho.map(({ texto }) => texto).join("")).toContain("custos lado a lado");
  expect(await achados("custos lado", b)).toEqual([]);
  expect(await achados("reuniao sintetica", a)).toContain(fala);
  expect(await achados("reuniao custos", a)).toContain(fala);
  expect(await achados("reuniao sintetica", b)).toEqual([]);
  await aplicar("editarItemDoDrive", {
    entity_id: documento,
    observed_version: 1,
    changes: { name: { seen: "Reunião sintética", next: "Encontro de planejamento" } },
  });
  await criarExecutor({
    ...ambiente.fontes,
    modulos: MODULOS.filter(({ id }) => id === "reunioes"),
  }).executar();
  expect(await achados("planejamento", a)).toContain(fala);
  expect(await achados("reuniao sintetica", a)).not.toContain(fala);
  expect(await achados("planejamento", b)).toEqual([]);

  await ambiente.comoAdmin(
    `UPDATE drive_entries SET trash_id=$3, deleted_at=now() WHERE owner_id=$1 AND id=$2`,
    [a.titular, documento, ambiente.novoId()],
  );
  expect(await achados("custos lado", a)).toEqual([]);
  expect(await achados("planejamento", a)).toEqual([]);
  await ambiente.comoAdmin(
    `UPDATE drive_entries SET trash_id=NULL, deleted_at=NULL WHERE owner_id=$1 AND id=$2`,
    [a.titular, documento],
  );
  expect(await achados("custos lado", a)).toContain(fala);
  await ambiente.comoAdmin(`UPDATE drive_transcripts SET version=2 WHERE owner_id=$1 AND id=$2`, [
    a.titular,
    documento,
  ]);
  expect(await achados("custos lado", a)).toEqual([]);
  await ambiente.comoAdmin(`UPDATE drive_transcripts SET version=1 WHERE owner_id=$1 AND id=$2`, [
    a.titular,
    documento,
  ]);
  expect((await abrir("fala_reuniao", fala)).corpo.receipt.result).toBe("applied");
  await desativar("arquivos");
  expect(await achados("planejamento", a)).not.toContain(fala);
  expect(await achados("custos lado", a)).not.toContain(fala);
  expect((await recentes(a)).map(({ id }) => id)).not.toContain(fala);
  expect((await abrir("fala_reuniao", fala)).corpo.receipt.result).not.toBe("applied");
  // Uma revisão diferente não pode mostrar o índice anterior, mesmo antes da limpeza.
  await ambiente.comoAdmin(`UPDATE drive_transcripts SET version=2 WHERE owner_id=$1 AND id=$2`, [
    a.titular,
    documento,
  ]);
  expect(await achados("custos lado", a)).toEqual([]);
  await ambiente.comoAdmin(
    `INSERT INTO jobs (owner_id,id,kind,entity_type,entity_id,status,created_at)
     VALUES ($1,$2,'reunioes','transcricao',$3,'failed',$4)`,
    [a.titular, ambiente.novoId(), documento, ambiente.relogio.agora()],
  );
  expect((await buscar("custos lado", a)).incompleta).toBe(true);
  await ambiente.banco.comoPessoa(a.titular, (banco) =>
    sql`DELETE FROM drive_transcripts WHERE owner_id=${a.titular} AND id=${documento}`.execute(
      banco,
    ),
  );
  expect((await buscar("custos lado", a)).incompleta).toBe(false);
  expect(
    await ambiente.comoAdmin(
      `SELECT id FROM jobs WHERE owner_id=$1 AND entity_id=$2 AND kind='reunioes' AND status='failed'`,
      [a.titular, documento],
    ),
  ).toEqual([]);
  expect(
    await ambiente.comoAdmin(
      `SELECT id FROM meeting_search_entries WHERE owner_id=$1 AND transcript_id=$2`,
      [a.titular, documento],
    ),
  ).toEqual([]);
});

it("acha lançamento pela descrição, nunca pelo valor, e respeita valores ocultos", async () => {
  const id = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO ledger_entries
    (owner_id,id,kind,amount_cents,occurred_on,description,origin,created_at,changed_at,changed_channel)
    VALUES ($1,$2,'saida',987654321,'2026-03-12','Despesa sintética','manual',now(),now(),'web')`,
    [a.titular, id],
  );
  const resposta = await buscar("despesa", a);
  const grupo = resposta.grupos.find(({ tipo }) => tipo === "lancamento");
  expect(grupo?.itens).toMatchObject([{ id, periodo: "2026-03" }]);
  expect(JSON.stringify(resposta)).not.toContain("987654321");
  expect(await achados("987654321", a)).toEqual([]);
  expect(await achados("despesa", b)).toEqual([]);
  await ambiente.comoAdmin(
    `INSERT INTO money_preferences (owner_id,version,hidden,changed_at,changed_channel)
    VALUES ($1,1,true,now(),'web') ON CONFLICT (owner_id) DO UPDATE SET hidden=true`,
    [a.titular],
  );
  expect(await achados("despesa", a)).toEqual([]);
});

it("acha arquivo pelo nome e não o mostra após ir à lixeira, mesmo com índice atrasado", async () => {
  const arquivo = ambiente.novoId();
  await ambiente.comoAdmin(
    `INSERT INTO stored_objects (owner_id,id,purpose,original_name,created_at)
    VALUES ($1,$2,'drive_pdf','Caderno sintético.pdf',now())`,
    [a.titular, arquivo],
  );
  await ambiente.comoAdmin(
    `INSERT INTO drive_entries (owner_id,id,object_id,name,origin,modified_at,channel)
    VALUES ($1,$2,$2,'Caderno sintético.pdf','envio',now(),'web')`,
    [a.titular, arquivo],
  );
  await ambiente.comoAdmin(
    `INSERT INTO jobs (owner_id,id,kind,entity_type,entity_id,created_at)
    VALUES ($1,$2,'busca','itemDoDrive',$3,$4)`,
    [a.titular, ambiente.novoId(), arquivo, ambiente.relogio.agora()],
  );
  await fila();
  expect(await achados("caderno sintetico", a)).toContain(arquivo);
  expect(await achados("caderno sintetico", b)).toEqual([]);
  await ambiente.comoAdmin(
    `UPDATE drive_entries SET trash_id=$3,deleted_at=now() WHERE owner_id=$1 AND id=$2`,
    [a.titular, arquivo, ambiente.novoId()],
  );
  expect(await achados("caderno sintetico", a)).toEqual([]);
});

it("não deixa documentos na lixeira ou revisões antigas ocuparem o limite de candidatos", async () => {
  const documentos: string[] = [];
  for (let n = 1; n <= 31; n++) {
    const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    documentos.push(id);
    const conteudo = {
      title: "Reunião sintética",
      revision: 1,
      speakers: [{ id: "s1", label: "Pessoa", labelStatus: "confirmed" }],
      utterances: [
        { id, speakerId: "s1", startMs: 0, endMs: 1000, text: "alvopaginacao", flags: [] },
      ],
      gaps: [],
    };
    await ambiente.comoAdmin(
      `INSERT INTO drive_entries (owner_id,id,name,modified_at,channel,trash_id,deleted_at)
       VALUES ($1,$2,'Sintético',now(),'timbro',$3,CASE WHEN $3::uuid IS NULL THEN NULL ELSE now() END)`,
      [a.titular, id, n <= 20 ? ambiente.novoId() : null],
    );
    await ambiente.comoAdmin(
      `INSERT INTO drive_transcripts (owner_id,id,content,stored_size,version) VALUES ($1,$2,$3::jsonb,100,$4)`,
      [a.titular, id, JSON.stringify(conteudo), n > 20 && n < 31 ? 2 : 1],
    );
    await ambiente.comoAdmin(
      `INSERT INTO meeting_search_entries (owner_id,transcript_id,id,source_revision,words)
       VALUES ($1,$2,$2,1,' alvopaginacao')`,
      [a.titular, id],
    );
  }
  expect(await achados("alvopaginacao", a)).toEqual([documentos[30]]);
  expect(await achados("alvopaginacao", b)).toEqual([]);
});

it("avisa a busca dos descendentes ao descartar, restaurar e apagar pastas, inclusive na limpeza diária", async () => {
  async function arvore(quem: Pessoa, nome: string) {
    const pasta = await criar("criarPasta", { name: `Pasta ${nome}`, parent_id: null }, quem);
    const sub = await criar("criarPasta", { name: `Sub ${nome}`, parent_id: pasta }, quem);
    const arquivo = ambiente.novoId();
    await ambiente.comoAdmin(
      `INSERT INTO stored_objects (owner_id,id,purpose,original_name,created_at)
       VALUES ($1,$2,'drive_pdf',$3,now())`,
      [quem.titular, arquivo, `${nome}.pdf`],
    );
    await aplicar(
      "registrarEnvioDoDrive",
      { entity_id: arquivo, changes: novos({ name: `${nome}.pdf`, parent_id: sub }) },
      quem,
    );
    return { pasta, sub, arquivo };
  }
  const primeira = await arvore(a, "arvorealfa");
  const outra = await arvore(b, "arvorebeta");
  await fila();
  const indexado = async (quem: Pessoa, id: string) =>
    (
      await ambiente.comoAdmin(
        `SELECT entity_id FROM search_entries WHERE owner_id=$1 AND entity_type='arquivo' AND entity_id=$2`,
        [quem.titular, id],
      )
    ).length;
  expect(await indexado(a, primeira.arquivo)).toBe(1);
  expect(await indexado(b, outra.arquivo)).toBe(1);
  await aplicar("excluirItemDoDrive", { entity_id: primeira.pasta, observed_version: 1 });
  await fila();
  expect(await indexado(a, primeira.arquivo)).toBe(0);
  expect(await indexado(b, outra.arquivo)).toBe(1);
  await aplicar("editarItemDoDrive", {
    entity_id: primeira.pasta,
    observed_version: 2,
    changes: { trashed: { seen: true, next: false } },
  });
  await fila();
  expect(await indexado(a, primeira.arquivo)).toBe(1);
  await aplicar("excluirItemDoDrive", { entity_id: primeira.pasta, observed_version: 3 });
  await aplicar("esvaziarLixeiraDoDrive", { entity_id: primeira.pasta, observed_version: 4 });
  await fila();
  expect(await indexado(a, primeira.arquivo)).toBe(0);
  expect(await indexado(b, outra.arquivo)).toBe(1);

  const vencida = await arvore(a, "arvorevencida");
  await fila();
  expect(await indexado(a, vencida.arquivo)).toBe(1);
  await aplicar("excluirItemDoDrive", { entity_id: vencida.pasta, observed_version: 1 });
  const ids = [vencida.pasta, vencida.sub, vencida.arquivo];
  await ambiente.comoAdmin(
    `DELETE FROM jobs WHERE owner_id=$1 AND kind='busca' AND entity_id=ANY($2::uuid[]) AND status='pending'`,
    [a.titular, ids],
  );
  await ambiente.comoAdmin(
    `UPDATE drive_entries SET deleted_at='2020-01-01' WHERE owner_id=$1 AND id=ANY($2::uuid[])`,
    [a.titular, ids],
  );
  await criarExecutor({ ...ambiente.fontes, modulos: MODULOS }).limpar();
  await fila();
  expect(await indexado(a, vencida.arquivo)).toBe(0);
  expect(await indexado(b, outra.arquivo)).toBe(1);
});

it("um módulo de prova não põe campo de dinheiro no índice", async () => {
  const id = await tarefa("Registro sintético");
  const tarefas = MODULOS.find((modulo) => modulo.id === "tarefas") as ModuloNoServidor;
  const original = tarefas.busca?.fontes?.[0];
  if (!original) throw new Error("Fonte de prova ausente.");
  const modulo = {
    ...tarefas,
    busca: {
      fontes: [
        {
          ...original,
          async ler(contexto: Parameters<typeof original.ler>[0], ids: readonly Id[]) {
            return (await original.ler(contexto, ids)).map((item) => ({
              ...item,
              campos: [
                { tipo: "texto" as const, valor: "descrição sintética" },
                { tipo: "dinheiro" as const, valor: 987654321 },
              ],
            }));
          },
        },
      ],
    },
  };
  const busca = criarBuscaNoServidor({ ids: ambiente.fontes.ids, modulos: [modulo] });
  await criarExecutor({ ...ambiente.fontes, modulos: [busca] }).executar();
  const linhas = await ambiente.comoAdmin<{ words: string }>(
    "SELECT words FROM search_entries WHERE owner_id=$1 AND entity_type='tarefa' AND entity_id=$2",
    [a.titular, id],
  );
  expect(linhas).toHaveLength(1);
  expect(linhas[0]?.words).toContain(" descricao");
  expect(linhas[0]?.words).not.toContain("987654321");
});

it("acha curso pelo nome apenas no titular e some ao excluir antes de atualizar o índice", async () => {
  const id = ambiente.novoId();
  const state = JSON.stringify({
    name: "Curso sintético de astronomia",
    project_id: null,
    notebook_id: null,
    subjects: [],
  });
  await aplicar("aceitarCurso", { entity_id: id, changes: novos({ state, notebook_name: null }) });
  await fila();
  expect(await achados("astronomia", a)).toContain(id);
  expect(await achados("astronomia", b)).toEqual([]);
  await aplicar("excluirCurso", {
    entity_id: id,
    observed_version: 1,
    changes: { deleted: { seen: false, next: true } },
  });
  expect(await achados("astronomia", a)).toEqual([]);
});
