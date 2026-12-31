import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { tarefasNoServidor } from "@app/tarefas/servidor";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mac } from "../../../packages/servidor/tests/aparelhos-apoio.ts";
import { exigidos, textosAtuais } from "../../web/legal/textos.ts";

let ambiente: Ambiente;
let apiComAceite: ReturnType<typeof criarApi>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [contaNoServidor, tarefasNoServidor],
    conta: contaNoServidor,
    capacidadesDosAplicativos: [{ nome: "tarefas.ler", texto: "Ver tarefas" }],
  });
  apiComAceite = criarApi({ ...ambiente.fontes, aceitesExigidos: exigidos() });
});
afterAll(() => ambiente?.fechar());

async function pessoaComAceite() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  return pessoa;
}

async function criar(pessoa: Pessoa, title: string) {
  const entity_id = ambiente.novoId();
  const resposta = await pessoa.comando("criarTarefa", {
    entity_id,
    changes: { title: { next: title }, description: { next: "" }, due_on: { next: null } },
  });
  expect(resposta.corpo.receipt?.result).toBe("applied");
  return entity_id;
}

async function receber(
  acesso: string,
  cursor: string | null = null,
  api = apiComAceite,
  types?: string[],
) {
  const request_id = ambiente.novoId();
  const resposta = await api.tratar(
    new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${acesso}` },
      body: JSON.stringify({ contract: "sync/v1", request_id, cursor, ...(types && { types }) }),
    }),
  );
  const corpo = await resposta.json();
  expect(corpo.request_id).toBe(request_id);
  return { status: resposta.status, corpo };
}

it("a carga e o diário obedecem a conta, a capacidade e a situação do aparelho", async () => {
  const a = await pessoaComAceite();
  const b = await pessoaComAceite();
  const idA = await criar(a, "Só a conta A");
  const idB = await criar(b, "Só a conta B");
  const app = mac(ambiente);
  const acessoA = await app.entrar(a);
  const acessoB = await app.entrar(b);

  const cargaA = await receber(acessoA.acesso);
  const cargaB = await receber(acessoB.acesso);
  expect(cargaA).toMatchObject({
    status: 200,
    corpo: { status: "ok", snapshot: true, changes: [{ entity_id: idA }] },
  });
  expect(cargaB).toMatchObject({
    status: 200,
    corpo: { status: "ok", snapshot: true, changes: [{ entity_id: idB }] },
  });
  expect((await receber(acessoB.acesso, cargaA.corpo.cursor)).corpo.status).toBe("cursor_expired");
  const tarefasDeA = () =>
    ambiente.comoAdmin("SELECT * FROM tasks WHERE owner_id = $1 ORDER BY id", [a.titular]);
  const antes = await tarefasDeA();
  vi.doMock("../../web/servidor/montagem.ts", async (original) => ({
    ...(await original<typeof import("../../web/servidor/montagem.ts")>()),
    api: () => apiComAceite,
  }));
  try {
    const { POST } = await import("../../web/app/api/v1/sync/recebimento/route.ts");
    const request_id = ambiente.novoId();
    const pedir = (cursor: string) =>
      POST(
        new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${acessoB.acesso}`,
          },
          body: JSON.stringify({ contract: "sync/v1", request_id, cursor }),
        }),
      );
    const alheio = await pedir(cargaA.corpo.cursor as string);
    const ausente = await pedir("cursor-inexistente");
    expect(alheio.status).toBe(ausente.status);
    expect(await alheio.json()).toEqual(await ausente.json());
    expect(await tarefasDeA()).toEqual(antes);
  } finally {
    vi.doUnmock("../../web/servidor/montagem.ts");
  }

  const novo = await criar(a, "Criada depois da fotografia");
  expect(await receber(acessoA.acesso, cargaA.corpo.cursor)).toMatchObject({
    status: 200,
    corpo: { snapshot: false, changes: [{ entity_id: novo }] },
  });

  const tarefasFechadas = criarApi({
    ...ambiente.fontes,
    modulos: [contaNoServidor, { ...tarefasNoServidor, liberado: () => false }],
    aceitesExigidos: exigidos(),
  });
  expect(await receber(acessoA.acesso, null, tarefasFechadas)).toMatchObject({
    status: 404,
    corpo: { error: { code: "nao_encontrado" } },
  });

  const aceite = criarApi({ ...ambiente.fontes, aceitesExigidos: { termos: 999 } });
  expect(await receber(acessoA.acesso, null, aceite)).toMatchObject({
    corpo: { error: { code: "aceite_pendente" } },
  });

  await ambiente.comoAdmin("DELETE FROM identity.approved_client_capability WHERE owner_id = $1", [
    a.titular,
  ]);
  expect(await receber(acessoA.acesso)).toMatchObject({
    status: 403,
    corpo: { error: { code: "sem_permissao" } },
  });

  await ambiente.comoAdmin("UPDATE identity.device SET ended_at = now() WHERE id = $1", [
    acessoB.aparelho,
  ]);
  expect(await receber(acessoB.acesso)).toMatchObject({
    status: 401,
    corpo: { error: { code: "sem_sessao" } },
  });
});

it("cursor podado ou anterior à restauração pede uma nova carga", async () => {
  const a = await pessoaComAceite();
  const { acesso } = await mac(ambiente).entrar(a);
  const inicial = await receber(acesso);
  await criar(a, "Mudança que será podada");
  await ambiente.comoAdmin("DELETE FROM change_log WHERE owner_id = $1", [a.titular]);
  expect((await receber(acesso, inicial.corpo.cursor)).corpo).toMatchObject({
    status: "cursor_expired",
    epoch: inicial.corpo.epoch,
  });

  const antes = await receber(acesso);
  await ambiente.comoAdmin("UPDATE sync_meta.journal_epoch SET epoch = gen_random_uuid()");
  const depois = await receber(acesso, antes.corpo.cursor);
  expect(depois.corpo.status).toBe("cursor_expired");
  expect(depois.corpo.epoch).not.toBe(antes.corpo.epoch);
});

async function semearPaginas(a: Pessoa) {
  await ambiente.comoAdmin(
    `INSERT INTO tasks (owner_id, id, title, created_at, changed_at, changed_channel)
       SELECT $1, ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
              'Tarefa sintética ' || i, $2, $2, 'web'
       FROM generate_series(1, 501) i`,
    [a.titular, ambiente.relogio.agora()],
  );
}

it("limita a carga a 500 mudanças e confere exclusões entre páginas", async () => {
  const a = await pessoaComAceite();
  const primeiro = "00000000-0000-4000-8000-000000000001";
  await semearPaginas(a);
  const { acesso } = await mac(ambiente).entrar(a);
  const primeira = await receber(acesso);
  expect(primeira.corpo).toMatchObject({ snapshot: true, has_more: true });
  expect(primeira.corpo.changes).toHaveLength(500);

  const exclusao = await a.comando("excluirTarefa", {
    entity_id: primeiro,
    observed_version: 1,
    changes: {},
  });
  expect(exclusao.corpo.receipt?.result).toBe("applied");

  const ultimaDaVarredura = await receber(acesso, primeira.corpo.cursor);
  expect(ultimaDaVarredura.corpo).toMatchObject({ snapshot: true, has_more: true });
  expect(ultimaDaVarredura.corpo.changes).toHaveLength(1);
  const conferida = await receber(acesso, ultimaDaVarredura.corpo.cursor);
  expect(conferida.corpo).toMatchObject({
    snapshot: true,
    has_more: false,
    changes: [{ operation: "delete", entity_id: primeiro }],
  });
  expect((await receber(acesso, conferida.corpo.cursor)).corpo).toMatchObject({
    snapshot: false,
    has_more: false,
    changes: [],
  });
});

async function voltarDiario(a: Pessoa, numero: number) {
  await ambiente.comoAdmin("DELETE FROM change_log WHERE owner_id = $1 AND change_number > $2", [
    a.titular,
    numero,
  ]);
  await ambiente.comoAdmin(
    "DELETE FROM operation_receipts WHERE owner_id = $1 AND change_number > $2",
    [a.titular, numero],
  );
  await ambiente.comoAdmin("UPDATE change_counters SET last_change = $2 WHERE owner_id = $1", [
    a.titular,
    numero,
  ]);
}

it("a mesma operação reenviada no mesmo número vence o cursor pela hora gravada", async () => {
  const a = await pessoaComAceite();
  const { acesso } = await mac(ambiente).entrar(a);
  const operacao = a.envelope("criarTarefa", {
    changes: {
      title: { next: "Operação reenviada" },
      description: { next: "" },
      due_on: { next: null },
    },
  });
  expect((await a.enviar(operacao)).corpo.receipt?.result).toBe("applied");
  const anterior = await receber(acesso);
  const linha = () =>
    ambiente.comoAdmin(
      "SELECT change_number, operation_id, changed_at::text FROM change_log WHERE owner_id = $1",
      [a.titular],
    );
  const [antes] = await linha();

  await voltarDiario(a, 0);
  await ambiente.comoAdmin("DELETE FROM tasks WHERE owner_id = $1 AND id = $2", [
    a.titular,
    operacao.entity_id,
  ]);
  await ambiente.comoAdmin("DELETE FROM used_identifiers WHERE owner_id = $1 AND entity_id = $2", [
    a.titular,
    operacao.entity_id,
  ]);
  ambiente.relogio.avancar(1_000);
  expect((await a.enviar(operacao)).corpo.receipt?.result).toBe("applied");
  const [depois] = await linha();
  expect(depois).toMatchObject({ change_number: "1", operation_id: antes?.operation_id });
  expect(depois?.changed_at).not.toBe(antes?.changed_at);
  expect((await receber(acesso, anterior.corpo.cursor)).corpo).toMatchObject({
    status: "cursor_expired",
    epoch: anterior.corpo.epoch,
  });
});

it("uma volta entre páginas da varredura vence o cursor parcial", async () => {
  const a = await pessoaComAceite();
  await semearPaginas(a);
  await criar(a, "Tarefa posterior à cópia de segurança");
  const { acesso } = await mac(ambiente).entrar(a);
  const primeira = await receber(acesso);
  expect(primeira.corpo).toMatchObject({ snapshot: true, has_more: true });

  await voltarDiario(a, 0);
  expect((await receber(acesso, primeira.corpo.cursor)).corpo).toMatchObject({
    status: "cursor_expired",
    epoch: primeira.corpo.epoch,
  });
});

it("uma volta entre a segunda página e a conferência vence pela cabeça que a página viu", async () => {
  const a = await pessoaComAceite();
  const ultima = "00000000-0000-4000-8000-000000000501";
  await semearPaginas(a);
  await criar(a, "Presente na cópia de segurança");
  const { acesso } = await mac(ambiente).entrar(a);
  const primeira = await receber(acesso);
  expect(primeira.corpo).toMatchObject({ snapshot: true, has_more: true });

  const edicao = await a.comando("editarTarefa", {
    entity_id: ultima,
    observed_version: 1,
    changes: { title: { seen: "Tarefa sintética 501", next: "Editada depois da cópia" } },
  });
  expect(edicao.corpo.receipt?.result).toBe("applied");
  const nova = await criar(a, "Criada depois da cópia");
  const segunda = await receber(acesso, primeira.corpo.cursor);
  expect(segunda.corpo).toMatchObject({
    snapshot: true,
    has_more: true,
    changes: expect.arrayContaining([
      expect.objectContaining({
        entity_id: ultima,
        fields: expect.objectContaining({ title: "Editada depois da cópia" }),
      }),
      expect.objectContaining({ entity_id: nova }),
    ]),
  });

  // Recoloca o diário e os registros no ponto da primeira página.
  await voltarDiario(a, 1);
  await ambiente.comoAdmin("DELETE FROM tasks WHERE owner_id = $1 AND id = $2", [a.titular, nova]);
  await ambiente.comoAdmin(
    "UPDATE tasks SET title = 'Tarefa sintética 501', version = 1 WHERE owner_id = $1 AND id = $2",
    [a.titular, ultima],
  );
  expect((await receber(acesso, segunda.corpo.cursor)).corpo).toMatchObject({
    status: "cursor_expired",
    epoch: primeira.corpo.epoch,
  });
});

it("a poda vence a cabeça antiga e a conta parada continua da cabeça sem linha", async () => {
  const a = await pessoaComAceite();
  const { acesso } = await mac(ambiente).entrar(a);
  const id = await criar(a, "Continua na cópia quando o diário é podado");
  const anterior = await receber(acesso);
  await ambiente.comoAdmin("DELETE FROM change_log WHERE owner_id = $1", [a.titular]);
  expect((await receber(acesso, anterior.corpo.cursor)).corpo).toMatchObject({
    status: "cursor_expired",
    epoch: anterior.corpo.epoch,
  });

  const recarga = await receber(acesso);
  expect(recarga.corpo).toMatchObject({
    status: "ok",
    snapshot: true,
    changes: [{ entity_id: id }],
  });
  const primeiraEspera = await receber(acesso, recarga.corpo.cursor);
  const segundaEspera = await receber(acesso, primeiraEspera.corpo.cursor);
  expect(segundaEspera.corpo).toMatchObject({ status: "ok", snapshot: false, changes: [] });
  const nova = await criar(a, "Primeira mudança depois da poda");
  expect((await receber(acesso, segundaEspera.corpo.cursor)).corpo).toMatchObject({
    status: "ok",
    changes: [{ entity_id: nova }],
  });
});

it("a cabeça antes sem linha vence se uma restauração devolve aquela linha", async () => {
  const a = await pessoaComAceite();
  const { acesso } = await mac(ambiente).entrar(a);
  await criar(a, "Mudança que volta de uma cópia anterior à poda");
  const [salva] = await ambiente.comoAdmin<{ linha: object }>(
    "SELECT to_jsonb(d) AS linha FROM change_log d WHERE owner_id = $1",
    [a.titular],
  );
  await ambiente.comoAdmin("DELETE FROM change_log WHERE owner_id = $1", [a.titular]);
  const semLinha = await receber(acesso);
  await ambiente.comoAdmin(
    "INSERT INTO change_log SELECT * FROM jsonb_populate_record(NULL::change_log, $1)",
    [salva?.linha],
  );
  expect((await receber(acesso, semLinha.corpo.cursor)).corpo).toMatchObject({
    status: "cursor_expired",
    epoch: semLinha.corpo.epoch,
  });
});

it("negocia tipos e vincula o cursor ao conjunto entendido", async () => {
  const a = await pessoaComAceite();
  const id = await criar(a, "Tarefa sintética");
  const { acesso } = await mac(ambiente).entrar(a);
  const antigo = await receber(acesso);
  expect(antigo.corpo.changes).toMatchObject([{ type: "tarefa", entity_id: id }]);
  const desconhecido = await receber(acesso, antigo.corpo.cursor, apiComAceite, [
    "tarefa",
    "futuro",
  ]);
  expect(desconhecido.corpo.status).toBe("ok");
  const semTipos = await receber(acesso, antigo.corpo.cursor, apiComAceite, []);
  expect(semTipos.corpo.status).toBe("cursor_expired");
  const vazia = await receber(acesso, null, apiComAceite, []);
  expect(vazia.corpo).toMatchObject({ status: "ok", snapshot: true, changes: [] });
});

it("um tipo registrado respeita a conta e desaparece quando perde a capacidade", async () => {
  const a = await pessoaComAceite();
  const b = await pessoaComAceite();
  const idA = await criar(a, "Só A");
  const idB = await criar(b, "Só B");
  const fonte = { tipo: "sintetico", consulta: "consultaSintetica", vista: "sync_task_records" };
  const modulo = {
    ...tarefasNoServidor,
    copia: [fonte],
    consultas: {
      ...tarefasNoServidor.consultas,
      consultaSintetica: {
        ...tarefasNoServidor.consultas.listaDeTarefas,
        capacidade: "tarefas.ler",
      },
    },
  };
  const comTipo = criarApi({
    ...ambiente.fontes,
    modulos: [contaNoServidor, modulo],
    aceitesExigidos: exigidos(),
  });
  const { acesso } = await mac(ambiente).entrar(a);
  const antigos = await receber(acesso, null, comTipo);
  expect(antigos.corpo.changes).toMatchObject([{ type: "tarefa", entity_id: idA }]);
  const solicitados = ["tarefa", "sintetico"];
  expect((await receber(acesso, antigos.corpo.cursor, comTipo, solicitados)).corpo.status).toBe(
    "cursor_expired",
  );
  const ambos = await receber(acesso, null, comTipo, solicitados);
  expect(ambos.corpo.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "tarefa", entity_id: idA }),
      expect.objectContaining({ type: "sintetico", entity_id: idA }),
    ]),
  );
  expect(
    ambos.corpo.changes.some((mudanca: { entity_id: string }) => mudanca.entity_id === idB),
  ).toBe(false);
  const semPermissao = criarApi({
    ...ambiente.fontes,
    modulos: [
      contaNoServidor,
      {
        ...modulo,
        consultas: {
          ...modulo.consultas,
          consultaSintetica: { ...modulo.consultas.consultaSintetica, capacidade: "outra.ler" },
        },
      },
    ],
    aceitesExigidos: exigidos(),
  });
  expect((await receber(acesso, ambos.corpo.cursor, semPermissao, solicitados)).corpo.status).toBe(
    "cursor_expired",
  );
  const restante = await receber(acesso, null, semPermissao, solicitados);
  expect(restante.corpo.changes).toMatchObject([{ type: "tarefa", entity_id: idA }]);
});

it("recebe outro tipo quando o módulo de tarefas está desligado", async () => {
  const a = await pessoaComAceite();
  const id = await criar(a, "Dado sintético");
  const contaComCopia = {
    ...contaNoServidor,
    copia: [{ tipo: "sintetico", consulta: "consultaSintetica", vista: "sync_task_records" }],
    consultas: {
      ...contaNoServidor.consultas,
      consultaSintetica: {
        ...tarefasNoServidor.consultas.listaDeTarefas,
        capacidade: "tarefas.ler",
      },
    },
  };
  const api = criarApi({
    ...ambiente.fontes,
    modulos: [contaComCopia, { ...tarefasNoServidor, liberado: () => false }],
    aceitesExigidos: exigidos(),
  });
  const { acesso } = await mac(ambiente).entrar(a);
  const resposta = await receber(acesso, null, api, ["tarefa", "sintetico"]);
  expect(resposta.corpo).toMatchObject({
    status: "ok",
    changes: [{ type: "sintetico", entity_id: id }],
  });
});

it("um corpo que demora a chegar não segura conexão do banco", async () => {
  const pessoa = await pessoaComAceite();
  const { acesso } = await mac(ambiente).entrar(pessoa);
  let envio!: ReadableStreamDefaultController<Uint8Array>;
  let comecouALer = () => {};
  const lendo = new Promise<void>((resolver) => {
    comecouALer = resolver;
  });
  // Sem folga na fila: `pull` só é chamado quando o serviço pede o corpo.
  const corpo = new ReadableStream<Uint8Array>(
    {
      start(controle) {
        envio = controle;
      },
      pull: () => comecouALer(),
    },
    { highWaterMark: 0 },
  );
  const resposta = apiComAceite.tratar(
    new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${acesso}` },
      body: corpo,
      duplex: "half",
    } as RequestInit & { duplex: "half" }),
  );

  await lendo;
  // Tempo para uma transação aberta junto com a leitura aparecer.
  await new Promise((resolver) => setTimeout(resolver, 100));
  const { totalCount, idleCount } = ambiente.banco.conexoes;
  expect(totalCount - idleCount).toBe(0);

  const pedido = { contract: "sync/v1", request_id: ambiente.novoId(), cursor: null };
  envio.enqueue(new TextEncoder().encode(JSON.stringify(pedido)));
  envio.close();
  expect((await resposta).status).toBe(200);
});
