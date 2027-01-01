/** Projeto e progresso pelas tarefas, pela API (MC08-01). */
import { respostaDoProjeto, respostaDosProjetos, respostaDoVinculo } from "@app/projetos/contrato";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let comeco: number;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
beforeEach(async () => {
  comeco = Date.parse(ambiente.relogio.agora());
  a = await ambiente.pessoa();
});
afterEach(() => ambiente.relogio.avancar(comeco - Date.parse(ambiente.relogio.agora())));
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

async function recibo(comando: string, dados: Record<string, unknown>, quem = a) {
  return (await quem.comando(comando, dados)).corpo.receipt;
}
async function aplicar(comando: string, dados: Record<string, unknown>, quem = a) {
  expect(await recibo(comando, dados, quem), comando).toMatchObject({ result: "applied" });
}
async function criar(comando: string, campos: Record<string, unknown>, quem = a) {
  const id = ambiente.novoId();
  await aplicar(comando, { entity_id: id, changes: novos(campos) }, quem);
  return id;
}

const projeto = (name = "Aurora", quem = a) => criar("criarProjeto", { name }, quem);
const tarefa = (title = "Etapa", quem = a, due_on: string | null = null) =>
  criar("criarTarefa", { title, description: "", due_on }, quem);

const vinculoDe = async (id: string, quem = a) =>
  respostaDoVinculo.parse((await quem.consulta("projetoDaTarefa", { id })).corpo.data);
async function ligacao(tarefaId: string, project: string | null, quem = a) {
  const atual = await vinculoDe(tarefaId, quem);
  return {
    entity_id: tarefaId,
    observed_version: atual?.version,
    changes: { project: { seen: atual?.projeto ?? null, next: project } },
  };
}
const ligar = async (tarefaId: string, project: string | null) =>
  aplicar("vincularTarefa", await ligacao(tarefaId, project));
async function ligada(project: string, title = "Etapa") {
  const id = await tarefa(title);
  await ligar(id, project);
  return id;
}
const situacao = (comando: string, id: string, seen: string, next: string, versao = 1) =>
  aplicar(comando, {
    entity_id: id,
    observed_version: versao,
    changes: { status: { seen, next } },
  });
const concluir = (id: string) => situacao("concluirTarefa", id, "open", "done");

const lista = async (quem = a) =>
  respostaDosProjetos.parse((await quem.consulta("projetos")).corpo.data);
const naLista = async (id: string) => (await lista()).projetos.find((p) => p.id === id);
const pagina = async (id: string) =>
  respostaDoProjeto.parse((await a.consulta("detalheDoProjeto", { id })).corpo.data);
const excluir = (id: string, versao = 1) =>
  aplicar("excluirProjeto", { entity_id: id, observed_version: versao });
const restaurar = (id: string, versao = 2) =>
  aplicar("restaurarProjeto", {
    entity_id: id,
    observed_version: versao,
    changes: { deleted: { seen: true, next: false } },
  });

/** O prazo do aviso mais o dia de folga da limpeza. */
async function passarOPrazoELimpar() {
  ambiente.relogio.avancar(32 * 86_400_000);
  await criarExecutor({ ...ambiente.fontes, modulos: MODULOS }).limpar();
}
async function sobram(tabela: string, coluna: string, id: string) {
  const [linha] = await ambiente.comoAdmin<{ total: string }>(
    `SELECT count(*) AS total FROM ${tabela} WHERE ${coluna} = $1`,
    [id],
  );
  return Number(linha?.total);
}
async function ultimaMudanca() {
  const [linha] = await ambiente.comoAdmin<{ numero: string }>(
    "SELECT coalesce(max(change_number), 0)::text AS numero FROM change_log WHERE owner_id = $1",
    [a.titular],
  );
  return linha?.numero;
}
async function mudadosDepoisDe(numero: string | undefined) {
  const linhas = await ambiente.comoAdmin<{ entity_type: string; entity_id: string }>(
    "SELECT entity_type, entity_id FROM change_log WHERE owner_id = $1 AND change_number > $2",
    [a.titular, numero],
  );
  return linhas.map((linha) => `${linha.entity_type} ${linha.entity_id}`);
}

describe("progresso pelas tarefas", () => {
  it("6 de 8 são 75% na lista, no Painel e na página, e cancelar muda a conta", async () => {
    const id = await projeto();
    const etapas = [];
    for (let i = 0; i < 8; i++) etapas.push(await ligada(id, `Etapa ${i}`));
    for (const etapa of etapas.slice(0, 6)) await concluir(etapa);

    const esperado = { concluidas: 6, contam: 8, canceladas: 0, porcentagem: 75 };
    expect((await naLista(id))?.progresso).toEqual(esperado);
    expect((await pagina(id))?.projeto.progresso).toEqual(esperado);

    await situacao("cancelarTarefa", etapas[6] as string, "open", "cancelled");
    const depois = { concluidas: 6, contam: 7, canceladas: 1, porcentagem: 85 };
    expect((await naLista(id))?.progresso).toEqual(depois);
    expect((await pagina(id))?.projeto.progresso).toEqual(depois);
  });

  it("projeto sem tarefas não tem porcentagem", async () => {
    const id = await projeto();
    expect((await naLista(id))?.progresso).toMatchObject({ contam: 0, porcentagem: null });
    expect((await pagina(id))?.tarefas).toEqual([]);
  });

  it("a tarefa excluída sai da conta e volta ao restaurar", async () => {
    const id = await projeto();
    const feita = await ligada(id);
    await concluir(feita);
    const outra = await ligada(id);
    await aplicar("excluirTarefa", { entity_id: outra, observed_version: 1 });
    expect((await naLista(id))?.progresso).toMatchObject({ contam: 1, porcentagem: 100 });
    expect((await a.consulta("projetoDaTarefa", { id: outra })).corpo.data).toBeUndefined();

    await aplicar("restaurarTarefa", {
      entity_id: outra,
      observed_version: 2,
      changes: { deleted: { seen: true, next: false } },
    });
    expect((await naLista(id))?.progresso).toMatchObject({ contam: 2, porcentagem: 50 });
  });

  it("as entregas são as tarefas em aberto com prazo, pela ordem do dia", async () => {
    const id = await projeto();
    for (const [title, dia] of [
      ["depois", "2026-03-20"],
      ["antes", "2026-03-18"],
      ["sem prazo", null],
    ] as const) {
      await ligar(await tarefa(title, a, dia), id);
    }
    expect((await lista()).entregas.map((e) => [e.title, e.nomeDoProjeto])).toEqual([
      ["antes", "Aurora"],
      ["depois", "Aurora"],
    ]);
    expect((await naLista(id))?.proxima).toBe("2026-03-18");
  });
});

describe("excluir e arquivar", () => {
  it("excluir preserva as tarefas, e desfazer religa só o que ninguém ligou a outro", async () => {
    const id = await projeto();
    const fica = await ligada(id, "Fica");
    const muda = await ligada(id, "Muda");
    await excluir(id);
    expect((await lista()).projetos).toEqual([]);
    const tarefas = (await a.consulta("listaDeTarefas")).corpo.data;
    expect(JSON.stringify(tarefas)).toContain("Fica");
    expect((await vinculoDe(fica))?.projeto).toBeNull();

    const novo = await projeto("Outro");
    await ligar(muda, novo);
    await restaurar(id);
    expect((await pagina(id))?.tarefas.map((t) => t.title)).toEqual(["Fica"]);
    expect((await vinculoDe(muda))?.projeto).toBe(novo);
  });

  it("arquivado continua com as tarefas, fora das entregas, e não recebe outra", async () => {
    const id = await projeto();
    await ligar(await tarefa("Com prazo", a, "2026-03-18"), id);
    await aplicar("arquivarProjeto", {
      entity_id: id,
      observed_version: 1,
      changes: { archived: { seen: false, next: true } },
    });
    expect((await naLista(id))?.arquivado).toBe(true);
    expect((await lista()).entregas).toEqual([]);
    expect((await pagina(id))?.tarefas).toHaveLength(1);

    const solta = await tarefa();
    expect(await recibo("vincularTarefa", await ligacao(solta, id))).toMatchObject({
      result: "rejected",
      code: "projeto_indisponivel",
    });
  });

  it("a mesma tarefa não entra em dois projetos ao mesmo tempo", async () => {
    const um = await projeto("Um");
    const dois = await projeto("Dois");
    const id = await tarefa();
    const primeiro = await ligacao(id, um);
    const segundo = await ligacao(id, dois);
    await aplicar("vincularTarefa", primeiro);
    expect(await recibo("vincularTarefa", segundo)).toMatchObject({ result: "conflict" });
    expect((await vinculoDe(id))?.projeto).toBe(um);
  });

  it("a limpeza apaga o projeto excluído há mais de 30 dias e a tarefa fica sem projeto", async () => {
    const id = await projeto();
    const etapa = await ligada(id);
    const nota = await criar("criarNota", {
      title: "Ata",
      content: '{"version":1,"blocks":[]}',
      notebook_id: null,
    });
    const vinculo = await criar("vincularRegistro", { project: id, kind: "nota", target: nota });
    await excluir(id);
    const antes = await ultimaMudanca();
    await passarOPrazoELimpar();
    expect(await sobram("projects", "id", id)).toBe(0);
    expect(await sobram("project_links", "id", vinculo)).toBe(0);
    expect((await vinculoDe(etapa))?.projeto).toBeNull();
    // Sem cascata, o que saiu junto com o projeto chega à cópia pelo diário.
    expect(await mudadosDepoisDe(antes)).toEqual(
      expect.arrayContaining([`vinculo_de_projeto ${vinculo}`, `projeto_da_tarefa ${etapa}`]),
    );
  });

  it("a limpeza de Tarefas solta antes o projeto da tarefa excluída há mais de 30 dias", async () => {
    const id = await projeto();
    const etapa = await ligada(id);
    await aplicar("excluirTarefa", { entity_id: etapa, observed_version: 1 });
    const antes = await ultimaMudanca();
    await passarOPrazoELimpar();
    expect(await sobram("tasks", "id", etapa)).toBe(0);
    expect(await sobram("project_tasks", "task_id", etapa)).toBe(0);
    expect(await mudadosDepoisDe(antes)).toContain(`projeto_da_tarefa ${etapa}`);
    expect((await naLista(id))?.progresso).toMatchObject({ contam: 0 });
  });
});

it("uma tarefa de A não entra num projeto de B, nem por pedido direto", async () => {
  const b = await ambiente.pessoa();
  const deA = await tarefa("De A");
  const projetoDeB = await projeto("De B", b);
  const atravessado = {
    entity_id: deA,
    observed_version: 1,
    changes: { project: { seen: null, next: projetoDeB } },
  };
  // A não alcança o projeto de B, e B não alcança a tarefa de A.
  expect(await recibo("vincularTarefa", atravessado)).toMatchObject({
    code: "projeto_indisponivel",
  });
  expect(await recibo("vincularTarefa", atravessado, b)).toMatchObject({ code: "nao_encontrado" });
  expect(
    await recibo("vincularTarefa", { ...atravessado, entity_id: ambiente.novoId() }, b),
  ).toMatchObject({ code: "nao_encontrado" });
});

it("lista e detalhe limitam a pasta às três próximas abertas sem mudar o progresso", async () => {
  const id = await projeto("Folhas");
  const depois = await tarefa("Depois", a, "2026-03-20");
  const antes = await tarefa("Antes", a, "2026-03-17");
  const feita = await tarefa("Concluída", a, "2026-03-16");
  const meio = await tarefa("Meio", a, "2026-03-19");
  const extra = await tarefa("Sem prazo");
  for (const tarefaId of [extra, depois, antes, feita, meio]) await ligar(tarefaId, id);
  await concluir(feita);
  const lista = respostaDosProjetos.parse((await a.consulta("projetos")).corpo.data);
  const lido = lista.projetos.find((projeto) => projeto.id === id);
  if (!lido) throw new Error("A pasta de prova não apareceu na lista.");
  expect(lido.folhas).toEqual([
    { id: antes, title: "Antes" },
    { id: meio, title: "Meio" },
    { id: depois, title: "Depois" },
  ]);
  expect(lido.progresso).toMatchObject({ concluidas: 1, contam: 5, porcentagem: 20 });
  const comQuatro = { ...lido, folhas: [...lido.folhas, { id: extra, title: "Sem prazo" }] };
  expect(respostaDosProjetos.safeParse({ ...lista, projetos: [comQuatro] }).success).toBe(false);
  const detalhe = respostaDoProjeto.parse(
    (await a.consulta("detalheDoProjeto", { id })).corpo.data,
  );
  expect(detalhe?.projeto.folhas).toEqual(lido.folhas);
  expect(detalhe?.tarefas).toHaveLength(5);
});

it("ao apagar projeto elimina histórico e preserva proposta externa ainda pendente", async () => {
  const id = await projeto();
  const confirmada = ambiente.novoId();
  const pendente = ambiente.novoId();
  await ambiente.banco.comoPessoa(a.titular, async (banco) => {
    for (const [operacao, confirmado] of [
      [confirmada, true],
      [pendente, false],
    ] as const) {
      await sql`INSERT INTO project_delegations
        (owner_id, id, task_id, connection_id, project_id, recipients, removed_self, created_at, confirmed_at, version)
        VALUES (${a.titular}, ${operacao}, ${ambiente.novoId()}, ${ambiente.novoId()}, ${id}, '["Pessoa sintética"]'::jsonb, true, now(), ${confirmado ? ambiente.relogio.agora() : null}, 1)`.execute(
        banco,
      );
    }
  });
  await excluir(id);
  await passarOPrazoELimpar();
  const linhas = await ambiente.comoAdmin<{
    id: string;
    project_id: string | null;
    recipients: string[];
  }>("SELECT id, project_id, recipients FROM project_delegations WHERE owner_id = $1 ORDER BY id", [
    a.titular,
  ]);
  expect(linhas).toEqual([{ id: pendente, project_id: null, recipients: [] }]);
});

it("guarda a descrição só na conta dona, com limite e padrão compatíveis", async () => {
  const b = await ambiente.pessoa();
  const id = await criar("criarProjeto", {
    name: "Projeto sintético",
    description: "Texto sintético",
  });
  expect((await pagina(id))?.projeto.descricao).toBe("Texto sintético");
  expect((await lista(b)).projetos.some((item) => item.id === id)).toBe(false);
  const alheio = await b.consulta("detalheDoProjeto", { id });
  const inexistente = await b.consulta("detalheDoProjeto", { id: ambiente.novoId() });
  expect(alheio.status).toBe(404);
  expect(alheio.status).toBe(inexistente.status);
  expect(alheio.corpo.data).toBeUndefined();
  await aplicar("editarProjeto", {
    entity_id: id,
    observed_version: 1,
    changes: { description: { seen: "Texto sintético", next: "Outro texto" } },
  });
  expect((await pagina(id))?.projeto.descricao).toBe("Outro texto");
  const copia = await ambiente.comoAdmin<{ fields: { description: string } }>(
    "SELECT fields FROM sync_project_records WHERE owner_id = $1 AND id = $2",
    [a.titular, id],
  );
  expect(copia[0]?.fields.description).toBe("Outro texto");
  const antigo = await projeto("Sem descrição");
  expect((await pagina(antigo))?.projeto.descricao).toBe("");
  const recusado = await recibo("criarProjeto", {
    entity_id: ambiente.novoId(),
    changes: novos({ name: "Projeto", description: "x".repeat(281) }),
  });
  expect(recusado.result).not.toBe("applied");
});
