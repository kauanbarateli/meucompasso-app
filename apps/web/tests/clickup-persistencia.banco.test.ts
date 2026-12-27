import { fuso } from "@app/base/tempo";
import {
  apagarCopiaDaConexao,
  criarClickupNoServidor,
  gravarPaginaPersistida,
  iniciarCargaPersistida,
} from "@app/clickup/servidor";
import { conexoesParaIa, criarConexoes } from "@app/conexoes/servidor";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarSegredos } from "@app/servidor/segredos";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

let ambiente: Ambiente;
let pessoa: Pessoa;
let conexoes: ReturnType<typeof criarConexoes> & {
  servicoValido: (contexto: Parameters<typeof conexoesParaIa>[0], id: string) => Promise<boolean>;
};
const tarefa = {
  id: "remota",
  titulo: "Sintética",
  descricao: "",
  espaco: "espaco",
  lista: "lista",
  situacao: "Aberta",
  tipo: "open",
  prazo: null,
  fechadaEm: null,
  responsaveis: ["pessoa"],
  url: null,
};
beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [
      contaNoServidor,
      criarClickupNoServidor(async (contexto) =>
        (await conexoesParaIa(contexto))
          .filter(
            (item) => item.servico === "clickup" && item.permissoes.includes("consultar_tarefas"),
          )
          .map((item) => item.id),
      ),
    ],
    conta: contaNoServidor,
  });
  const base = criarConexoes({
    banco: ambiente.banco,
    conta: contaNoServidor,
    provedores: [],
    segredos: criarSegredos(null),
    chaveDosResumos: "chave-sintetica",
    relogio: ambiente.relogio,
    ids: { novo: ambiente.novoId },
    retorno: () => "https://exemplo.invalid/retorno",
    registrar: () => {},
  });
  conexoes = {
    ...base,
    servicoValido: async (contexto, id) =>
      (await conexoesParaIa(contexto)).some((item) => item.id === id && item.servico === "clickup"),
  };
});
beforeEach(async () => {
  pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, { privacidade: 1, termos: 1 });
});
afterAll(() => ambiente?.fechar());

async function conectar(p: Pessoa) {
  const id = ambiente.novoId();
  const agora = ambiente.relogio.agora();
  await ambiente.banco.comoPessoa(p.titular, async (banco) => {
    await banco
      .insertInto("connections")
      .values({
        owner_id: p.titular,
        id,
        version: 1,
        generation: 1,
        service: "clickup",
        external_id: id,
        label: "Conta sintética",
        status: "active",
        connected_at: agora,
        changed_at: agora,
        changed_channel: "web",
      })
      .execute();
    await banco
      .insertInto("connection_permissions")
      .values({
        owner_id: p.titular,
        connection_id: id,
        permission: "consultar_tarefas",
        version: 1,
      })
      .execute();
  });
  return id;
}
const como = <T>(
  p: Pessoa,
  f: (contexto: Parameters<typeof iniciarCargaPersistida>[0]) => Promise<T>,
) =>
  ambiente.banco.comoPessoa(p.titular, (banco) =>
    f({ banco, titular: p.titular, fuso: fuso("UTC"), agora: ambiente.relogio.agora() }),
  );
async function ler(p: Pessoa) {
  const resposta = await p.consulta("tarefasClickUp");
  expect(resposta.status).toBe(200);
  return resposta.corpo.data.tarefas;
}

it("isola contas e publica só depois da última página, sem duplicar na retomada", async () => {
  const outra = await ambiente.pessoa();
  await aceitar(ambiente.banco, outra.titular, { privacidade: 1, termos: 1 });
  const conexao = await conectar(pessoa);
  const alvo = { conexao, geracao: 1, workspace: "workspace" };
  const cargaId = ambiente.novoId();
  await como(pessoa, (contexto) =>
    iniciarCargaPersistida(contexto, conexoes, alvo, {
      id: cargaId,
      responsavel: "pessoa",
      listas: ["lista"],
      fechadasDesde: ambiente.relogio.agora(),
    }),
  );
  const pagina = { tarefas: [tarefa], proxima: 1 };
  expect(
    await como(pessoa, (contexto) =>
      gravarPaginaPersistida(
        contexto,
        conexoes,
        { novo: ambiente.novoId },
        alvo,
        0,
        pagina,
        cargaId,
      ),
    ),
  ).toBe(true);
  expect(
    await como(pessoa, (contexto) =>
      gravarPaginaPersistida(
        contexto,
        conexoes,
        { novo: ambiente.novoId },
        alvo,
        0,
        pagina,
        cargaId,
      ),
    ),
  ).toBe(true);
  expect(await ler(pessoa)).toEqual([]);
  expect(await ler(outra)).toEqual([]);
  expect(
    await como(pessoa, (contexto) =>
      gravarPaginaPersistida(
        contexto,
        conexoes,
        { novo: ambiente.novoId },
        alvo,
        1,
        {
          tarefas: [],
          proxima: null,
        },
        cargaId,
      ),
    ),
  ).toBe(true);
  expect(await ler(pessoa)).toHaveLength(1);
  expect(await ler(outra)).toEqual([]);
});

it("a mesma tarefa mantém o vínculo local e o outro acesso ao desconectar", async () => {
  const primeira = await conectar(pessoa);
  const segunda = await conectar(pessoa);
  for (const conexao of [primeira, segunda]) {
    const alvo = { conexao, geracao: 1, workspace: "workspace" };
    const cargaId = ambiente.novoId();
    await como(pessoa, (contexto) =>
      iniciarCargaPersistida(contexto, conexoes, alvo, {
        id: cargaId,
        responsavel: "pessoa",
        listas: ["lista"],
        fechadasDesde: ambiente.relogio.agora(),
      }),
    );
    expect(
      await como(pessoa, (contexto) =>
        gravarPaginaPersistida(
          contexto,
          conexoes,
          { novo: ambiente.novoId },
          alvo,
          0,
          {
            tarefas: [tarefa],
            proxima: null,
          },
          cargaId,
        ),
      ),
    ).toBe(true);
  }
  const antes = await ler(pessoa);
  expect(antes).toHaveLength(1);
  await como(pessoa, (contexto) => apagarCopiaDaConexao(contexto, primeira));
  expect(await ler(pessoa)).toMatchObject([{ id: antes[0].id }]);
  await como(pessoa, (contexto) => apagarCopiaDaConexao(contexto, segunda));
  expect(await ler(pessoa)).toEqual([]);
});

it("resultado de uma geração revogada não altera a cópia", async () => {
  const conexao = await conectar(pessoa);
  const alvo = { conexao, geracao: 1, workspace: "workspace" };
  const cargaId = ambiente.novoId();
  await como(pessoa, (contexto) =>
    iniciarCargaPersistida(contexto, conexoes, alvo, {
      id: cargaId,
      responsavel: "pessoa",
      listas: ["lista"],
      fechadasDesde: ambiente.relogio.agora(),
    }),
  );
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    banco
      .updateTable("connections")
      .set({ generation: 2 })
      .where("owner_id", "=", pessoa.titular)
      .where("id", "=", conexao)
      .execute(),
  );
  expect(
    await como(pessoa, (contexto) =>
      gravarPaginaPersistida(
        contexto,
        conexoes,
        { novo: ambiente.novoId },
        alvo,
        0,
        {
          tarefas: [tarefa],
          proxima: null,
        },
        cargaId,
      ),
    ),
  ).toBe(false);
  expect(await ler(pessoa)).toEqual([]);
});

it("uma página antiga não entra em uma carga substituta da mesma geração", async () => {
  const conexao = await conectar(pessoa);
  const alvo = { conexao, geracao: 1, workspace: "workspace" };
  const antiga = ambiente.novoId();
  const nova = ambiente.novoId();
  const iniciar = (id: typeof antiga) =>
    como(pessoa, (contexto) =>
      iniciarCargaPersistida(contexto, conexoes, alvo, {
        id,
        responsavel: "pessoa",
        listas: ["lista"],
        fechadasDesde: ambiente.relogio.agora(),
      }),
    );
  await iniciar(antiga);
  await iniciar(nova);
  const aplicada = await como(pessoa, (contexto) =>
    gravarPaginaPersistida(
      contexto,
      conexoes,
      { novo: ambiente.novoId },
      alvo,
      0,
      { tarefas: [tarefa], proxima: null },
      antiga,
    ),
  );
  expect(aplicada).toBe(false);
  expect(await ler(pessoa)).toEqual([]);
  expect(
    await como(pessoa, (contexto) =>
      gravarPaginaPersistida(
        contexto,
        conexoes,
        { novo: ambiente.novoId },
        alvo,
        0,
        { tarefas: [tarefa], proxima: null },
        nova,
      ),
    ),
  ).toBe(true);
  expect(await ler(pessoa)).toHaveLength(1);
});

it("seleção nova e desconexão levam as páginas antes da carga, que não tem cascata", async () => {
  const conexao = await conectar(pessoa);
  const alvo = { conexao, geracao: 1, workspace: "workspace" };
  const paginas = async () =>
    (
      await ambiente.comoAdmin(
        "SELECT external_id FROM clickup_load_items WHERE owner_id = $1 AND connection_id = $2",
        [pessoa.titular, conexao],
      )
    ).length;
  const carregarPrimeira = async () => {
    const carga = ambiente.novoId();
    await como(pessoa, (contexto) =>
      iniciarCargaPersistida(contexto, conexoes, alvo, {
        id: carga,
        responsavel: "pessoa",
        listas: ["lista"],
        fechadasDesde: ambiente.relogio.agora(),
      }),
    );
    expect(await paginas()).toBe(0);
    await como(pessoa, (contexto) =>
      gravarPaginaPersistida(
        contexto,
        conexoes,
        { novo: ambiente.novoId },
        alvo,
        0,
        { tarefas: [tarefa], proxima: 1 },
        carga,
      ),
    );
    expect(await paginas()).toBe(1);
  };
  await carregarPrimeira();
  await carregarPrimeira();
  await como(pessoa, (contexto) => apagarCopiaDaConexao(contexto, conexao));
  expect(await paginas()).toBe(0);
});
