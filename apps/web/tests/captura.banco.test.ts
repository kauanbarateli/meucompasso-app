/** Capturar, converter e desfazer no serviço montado, com os destinos de verdade. */
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let a: Pessoa;
let b: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: MODULOS,
    conta: CONTA,
    // Um cliente de fora que guarda e lê capturas, sem poder escrever em Tarefas.
    capacidadesDosAplicativos: [
      { nome: "captura.ler", texto: "Ver capturas" },
      { nome: "captura.escrever", texto: "Capturar" },
    ],
  });
});
beforeEach(async () => {
  a = await ambiente.pessoa();
  b = await ambiente.pessoa();
});
afterAll(() => ambiente?.fechar());

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));

async function capturar(pessoa: Pessoa, text = "Ligar para o contador sintético") {
  const id = ambiente.novoId();
  const resposta = await pessoa.comando("criarCaptura", {
    entity_id: id,
    changes: novos({ text }),
  });
  expect(resposta.corpo).toMatchObject({ receipt: { result: "applied", version: 1 } });
  return id;
}

/** Como a tela: parte de uma captura sem destino. */
const conversao = (id: string, destino: string, tipo = "tarefa", campos: object = {}) => ({
  entity_id: id,
  observed_version: 1,
  changes: {
    destination_type: { seen: null, next: tipo },
    destination_id: { seen: null, next: destino },
    destination_fields: { seen: null, next: JSON.stringify(campos) },
  },
});

const desfazimento = (id: string, destino: string, tipo = "tarefa") => ({
  entity_id: id,
  observed_version: 2,
  changes: {
    destination_type: { seen: tipo, next: null },
    destination_id: { seen: destino, next: null },
  },
});

const livro = {
  title: "Livro sintético",
  author: null,
  edition: null,
  page_count: 100,
  initial_page: 0,
};

const capturas = async (pessoa: Pessoa) => (await pessoa.consulta("capturas")).corpo.data;
const tarefas = (pessoa: Pessoa) =>
  ambiente.comoAdmin<{ id: string; title: string; description: string; deleted: boolean }>(
    `SELECT id, title, description, deleted_at IS NOT NULL AS deleted
       FROM tasks WHERE owner_id = $1 ORDER BY id`,
    [pessoa.titular],
  );

describe("converter em tarefa", () => {
  it("cria a tarefa e marca a captura juntas, e a tarefa entra no diário", async () => {
    const id = await capturar(a);
    const tarefa = ambiente.novoId();

    const resposta = await a.comando("converterCaptura", conversao(id, tarefa));

    expect(resposta.corpo).toMatchObject({ receipt: { result: "applied", version: 2 } });
    expect(await tarefas(a)).toEqual([
      { id: tarefa, title: "Ligar para o contador sintético", description: "", deleted: false },
    ]);
    expect((await capturas(a)).convertidas).toMatchObject([
      { id, destination: { type: "tarefa", id: tarefa, title: "Ligar para o contador sintético" } },
    ]);
    expect((await a.consulta("capturaDeOrigem", { id: tarefa })).corpo.data).toMatchObject({
      captura: { id, text: "Ligar para o contador sintético" },
    });
    expect(
      await ambiente.comoAdmin(
        `SELECT entity_type, change_number::int AS numero FROM change_log
          WHERE owner_id = $1 ORDER BY change_number`,
        [a.titular],
      ),
    ).toEqual([
      { entity_type: "captura", numero: 1 },
      { entity_type: "tarefa", numero: 2 },
      { entity_type: "captura", numero: 3 },
    ]);
  });

  it("texto que não cabe no título vai inteiro para a descrição", async () => {
    const texto = `${"a".repeat(250)}\nsegunda linha`;
    const id = await capturar(a, texto);

    await a.comando("converterCaptura", conversao(id, ambiente.novoId()));

    const [tarefa] = await tarefas(a);
    expect(tarefa?.title).toBe(`${"a".repeat(199)}…`);
    expect(tarefa?.description).toBe(texto);
  });

  it("duas vezes, a mesma captura dá uma tarefa só", async () => {
    const id = await capturar(a);
    const envelope = a.envelope("converterCaptura", conversao(id, ambiente.novoId()));

    const primeira = await a.enviar(envelope);
    const repetida = await a.enviar(envelope);
    // Outro aparelho, que ainda via a captura pendente, escolheu outro identificador e destino.
    const doOutro = await a.comando(
      "converterCaptura",
      conversao(id, ambiente.novoId(), "livro", livro),
    );

    // Cada pedido tem o seu `request_id`; o recibo é o mesmo.
    expect(primeira.corpo).toMatchObject({ receipt: { result: "applied", version: 2 } });
    expect(repetida.corpo.receipt).toEqual(primeira.corpo.receipt);
    expect(doOutro.corpo).toMatchObject({ receipt: { result: "applied", version: 2, code: null } });
    expect(await tarefas(a)).toHaveLength(1);
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM works WHERE owner_id = $1", [a.titular]),
    ).toEqual([]);
  });

  it("de dois aparelhos ao mesmo tempo, dá uma tarefa só", async () => {
    const id = await capturar(a);

    const respostas = await Promise.all(
      [1, 2, 3].map(() => a.comando("converterCaptura", conversao(id, ambiente.novoId()))),
    );

    expect(respostas.map((r) => r.corpo.receipt?.result)).toEqual([
      "applied",
      "applied",
      "applied",
    ]);
    expect(await tarefas(a)).toHaveLength(1);
  });

  it("destino recusado não marca a captura", async () => {
    const id = await capturar(a);

    const resposta = await a.comando(
      "converterCaptura",
      conversao(id, ambiente.novoId(), "livro", { ...livro, title: "   " }),
    );

    expect(resposta.corpo).toMatchObject({ receipt: { result: "rejected", code: "invalido" } });
    expect((await capturas(a)).pendentes).toMatchObject([{ id, version: 1 }]);
  });

  it("de fora, sem poder escrever em Tarefas, não cria nada", async () => {
    const id = await capturar(a);
    const acesso = await mac(ambiente).entrar(a);

    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/comandos`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${acesso.acesso}` },
        body: JSON.stringify(a.envelope("converterCaptura", conversao(id, ambiente.novoId()))),
      }),
    );

    expect(resposta.status).toBe(403);
    expect(await tarefas(a)).toEqual([]);
    expect((await capturas(a)).pendentes).toMatchObject([{ id, version: 1 }]);
  });
});

describe("o que quem só pode ver capturas enxerga", () => {
  it("vê que a captura virou tarefa, e não o título que só Tarefas mostra", async () => {
    const id = await capturar(a);
    const destino = ambiente.novoId();
    await a.comando("converterCaptura", conversao(id, destino));
    const edicao = await a.comando("editarTarefa", {
      entity_id: destino,
      observed_version: 1,
      changes: {
        title: {
          seen: "Ligar para o contador sintético",
          next: "Título que só Tarefas mostra",
        },
      },
    });
    expect(edicao.corpo.receipt?.result).toBe("applied");
    const acesso = await mac(ambiente).entrar(a);

    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/capturas`, {
        headers: { authorization: `Bearer ${acesso.acesso}` },
      }),
    );

    expect(resposta.status).toBe(200);
    const texto = await resposta.text();
    expect(texto).toContain(destino);
    expect(texto).not.toContain("Título que só Tarefas mostra");
  });
});

describe("um destino que não está liberado para a conta", () => {
  it("não recebe nada pela conversão, e a captura continua pendente", async () => {
    const semBiblioteca = await abrirAmbiente({
      modulos: MODULOS.map((modulo) =>
        modulo.id === "biblioteca" ? { ...modulo, liberado: () => false } : modulo,
      ),
      conta: CONTA,
    });
    try {
      const pessoa = await semBiblioteca.pessoa();
      const id = semBiblioteca.novoId();
      await pessoa.comando("criarCaptura", { entity_id: id, changes: novos({ text: "Livro" }) });

      const resposta = await pessoa.comando(
        "converterCaptura",
        conversao(id, semBiblioteca.novoId(), "livro", livro),
      );

      expect(resposta.corpo.receipt).toBeUndefined();
      expect(resposta.corpo.error?.code).toBe("sem_permissao");
      expect((await capturas(pessoa)).pendentes).toMatchObject([{ id, version: 1 }]);
    } finally {
      await semBiblioteca.fechar();
    }
  });
});

describe("pedir por uma captura de outra conta", () => {
  it("não traz nada, nem pelo identificador nem como ponto de partida da página", async () => {
    const deA = await capturar(a);
    await capturar(b, "Captura de B");

    for (const parametros of [{ id: deA }, { antes: deA }]) {
      const { corpo } = await b.consulta("capturas", parametros);
      expect(corpo.data).toMatchObject({ pendentes: [], arquivadas: [], convertidas: [] });
    }
  });
});

describe("a lista de capturas longas", () => {
  it("vem em páginas que cabem na ponte do Mac, sem faltar nem repetir", async () => {
    await ambiente.comoAdmin(
      `INSERT INTO captures (owner_id, id, version, content, created_at, changed_at, changed_channel)
       SELECT $1, gen_random_uuid(), 1, repeat('a', 10000), now() - make_interval(secs => n), now(), 'web'
         FROM generate_series(1, 120) AS n`,
      [a.titular],
    );
    const vistas: string[] = [];
    let antes: string | undefined;
    for (let pagina = 0; pagina < 10; pagina += 1) {
      const { corpo } = await a.consulta("capturas", antes ? { antes } : undefined);
      // Ponte.limite, no pacote da casca do Mac.
      expect(Buffer.byteLength(JSON.stringify(corpo))).toBeLessThanOrEqual(1_048_576);
      vistas.push(...corpo.data.pendentes.map((item: { id: string }) => item.id));
      antes = vistas.at(-1);
      if (!corpo.data.mais) break;
    }

    expect(vistas).toHaveLength(120);
    expect(new Set(vistas).size).toBe(120);
  });
});

describe("desfazer a conversão", () => {
  async function convertida(tipo = "tarefa", campos: object = {}) {
    const id = await capturar(a);
    const destino = ambiente.novoId();
    const resposta = await a.comando("converterCaptura", conversao(id, destino, tipo, campos));
    expect(resposta.corpo.receipt?.result).toBe("applied");
    return { id, destino };
  }

  it("com a tarefa como nasceu, apaga a tarefa e volta a captura para as pendentes", async () => {
    const { id, destino } = await convertida();

    const resposta = await a.comando("desfazerConversao", desfazimento(id, destino));

    expect(resposta.corpo).toMatchObject({ receipt: { result: "applied", version: 3 } });
    expect(await tarefas(a)).toMatchObject([{ id: destino, deleted: true }]);
    expect((await capturas(a)).pendentes).toMatchObject([{ id, version: 3 }]);
  });

  it("com tempo reservado na Agenda, recusa com o motivo, e a reserva continua", async () => {
    const { id, destino } = await convertida();
    const reserva = await a.comando("criarReserva", {
      entity_id: ambiente.novoId(),
      changes: novos({
        task_id: destino,
        quando: {
          date: "2026-03-16",
          time: "14:00",
          time_zone: "America/Sao_Paulo",
          duration_minutes: 30,
        },
      }),
    });
    expect(reserva.corpo.receipt?.result).toBe("applied");

    const desfeita = await a.comando("desfazerConversao", desfazimento(id, destino));

    expect(desfeita.corpo.receipt).toMatchObject({ result: "rejected", code: "destino_mudou" });
    expect(desfeita.corpo.receipt?.message).toContain("como nasceu");
    const semana = await a.consulta("semanaDaAgenda", { date: "2026-03-16" });
    expect(semana.corpo.data.occurrences).toHaveLength(1);
  });

  it("com a tarefa já alterada, não apaga nada", async () => {
    const { id, destino } = await convertida();
    const edicao = await a.comando("editarTarefa", {
      entity_id: destino,
      observed_version: 1,
      changes: {
        description: { seen: "", next: "Trabalho feito depois da conversão" },
      },
    });
    expect(edicao.corpo.receipt?.result).toBe("applied");

    const resposta = await a.comando("desfazerConversao", desfazimento(id, destino));

    expect(resposta.corpo).toMatchObject({
      receipt: { result: "rejected", code: "destino_mudou" },
    });
    expect(await tarefas(a)).toMatchObject([
      { description: "Trabalho feito depois da conversão", deleted: false },
    ]);
    expect((await capturas(a)).convertidas).toMatchObject([{ id, version: 2 }]);
  });

  it("do livro recém-cadastrado, apaga o livro", async () => {
    const { id, destino } = await convertida("livro", livro);

    const resposta = await a.comando("desfazerConversao", desfazimento(id, destino, "livro"));

    expect(resposta.corpo).toMatchObject({ receipt: { result: "applied" } });
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM works WHERE owner_id = $1", [a.titular]),
    ).toEqual([]);
  });

  it("do livro que já tem leitura, não apaga nada", async () => {
    const { id, destino } = await convertida("livro", livro);
    ambiente.relogio.avancar(1000);
    const leitura = await a.comando("registrarLeitura", {
      entity_id: ambiente.novoId(),
      changes: novos({ work_id: destino, page: 10, minutes: null, confirmed_rewind: false }),
    });
    expect(leitura.corpo.receipt?.result).toBe("applied");

    const resposta = await a.comando("desfazerConversao", desfazimento(id, destino, "livro"));

    expect(resposta.corpo).toMatchObject({
      receipt: { result: "rejected", code: "destino_mudou" },
    });
    expect(
      await ambiente.comoAdmin("SELECT 1 FROM works WHERE owner_id = $1", [a.titular]),
    ).toHaveLength(1);
  });

  it("excluir a tarefa não apaga a captura, e a ligação fica sem título", async () => {
    const { id, destino } = await convertida();
    await a.comando("excluirTarefa", { entity_id: destino, observed_version: 1 });

    expect((await capturas(a)).convertidas).toMatchObject([
      { id, destination: { type: "tarefa", id: destino, title: null } },
    ]);
  });
});

describe("isolamento", () => {
  it("uma conta não vê, não converte e não desfaz a captura de outra", async () => {
    const id = await capturar(a);
    const tarefa = ambiente.novoId();
    await a.comando("converterCaptura", conversao(id, tarefa));

    const converter = await b.comando("converterCaptura", conversao(id, ambiente.novoId()));
    const desfazer = await b.comando("desfazerConversao", desfazimento(id, tarefa));

    expect(converter.corpo).toMatchObject({ receipt: { code: "nao_encontrado" } });
    expect(desfazer.corpo).toMatchObject({ receipt: { code: "nao_encontrado" } });
    expect(await capturas(b)).toMatchObject({ pendentes: [], convertidas: [] });
    expect((await b.consulta("capturaDeOrigem", { id: tarefa })).corpo.data).toEqual({
      captura: null,
    });
    expect(await tarefas(b)).toEqual([]);
  });

  it("o texto não fica no diário, no recibo nem no diagnóstico", async () => {
    const segredo = "texto que só a conta pode ler";
    const id = await capturar(a, segredo);
    await a.comando("editarCaptura", {
      entity_id: id,
      observed_version: 1,
      changes: { text: { seen: "outro texto", next: `${segredo} novo` } },
    });

    const guardado = await ambiente.comoAdmin(
      "SELECT receipt FROM operation_receipts WHERE owner_id = $1",
      [a.titular],
    );
    expect(JSON.stringify([guardado, ambiente.diagnosticos])).not.toContain(segredo);
  });
});
