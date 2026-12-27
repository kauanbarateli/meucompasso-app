import { describe, expect, it, vi } from "vitest";
import { conferirPublicacaoClickUp, executarPublicacaoClickUp } from "../clickup/publicacao.ts";
import type { PedidoExterno } from "../operacao.ts";

const base: PedidoExterno = {
  chave: "operacao-sintetica",
  tipo: "comentario.criar",
  titular: "titular-a",
  conta: "conexao-a",
  alvo: "tarefa-1",
  versaoObservada: null,
  mudancas: [
    { campo: "comentario", antes: null, depois: "Primeira linha\r\n  Segunda linha  " },
    { campo: "notificar", antes: null, depois: "true" },
  ],
};
const sinal = () => AbortSignal.timeout(5_000);

describe("publicação confirmada no ClickUp", () => {
  it("envia uma vez o texto exato confirmado e o aviso explícito", async () => {
    const pedidos: Request[] = [];
    const transportar = vi.fn(async (pedido: Request) => {
      pedidos.push(pedido);
      return Response.json({ id: "comentario-1" });
    });
    expect(
      await executarPublicacaoClickUp({
        acesso: "sintetico",
        pedido: base,
        sinal: sinal(),
        transportar,
      }),
    ).toEqual({ situacao: "feito" });
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]?.url).toBe("https://api.clickup.com/api/v2/task/tarefa-1/comment");
    expect(await pedidos[0]?.json()).toEqual({
      comment_text: "Primeira linha\r\n  Segunda linha  ",
      notify_all: true,
    });
  });
  it("resposta perdida não provoca outro POST nem prova sucesso por texto repetido", async () => {
    const transportar = vi.fn(async () => {
      throw new Error("resposta perdida");
    });
    await expect(
      executarPublicacaoClickUp({ acesso: "sintetico", pedido: base, sinal: sinal(), transportar }),
    ).rejects.toThrow();
    expect(await conferirPublicacaoClickUp()).toEqual({ situacao: "nao_da_para_provar" });
    expect(transportar).toHaveBeenCalledTimes(1);
  });
  it("cria na lista pedida com responsáveis, prazo e campos explícitos", async () => {
    const pedidos: Request[] = [];
    const transportar = vi.fn(async (pedido: Request) => {
      pedidos.push(pedido);
      if (pedido.method === "GET" && pedido.url.endsWith("/field"))
        return Response.json({
          fields: [{ id: "campo-1", name: "Campo", type: "short_text", required: true }],
        });
      if (pedido.method === "GET" && pedido.url.endsWith("/member"))
        return Response.json({ members: [{ id: 2, username: "Pessoa" }] });
      return Response.json({ id: "nova" });
    });
    const pedido: PedidoExterno = {
      ...base,
      tipo: "tarefa.criar",
      alvo: "lista-1",
      mudancas: [
        { campo: "titulo", antes: null, depois: "Nova tarefa" },
        { campo: "descricao", antes: null, depois: "Texto exato\n" },
        { campo: "responsaveis", antes: null, depois: '["2"]' },
        { campo: "rotulos", antes: null, depois: '["Pessoa"]' },
        { campo: "prazo", antes: null, depois: "1773748800000" },
        { campo: "campos", antes: null, depois: '[{"id":"campo-1","value":"sim"}]' },
      ],
    };
    expect(
      await executarPublicacaoClickUp({ acesso: "sintetico", pedido, sinal: sinal(), transportar }),
    ).toEqual({ situacao: "feito" });
    expect(pedidos.at(-1)?.url).toBe("https://api.clickup.com/api/v2/list/lista-1/task");
    expect(await pedidos.at(-1)?.json()).toEqual({
      name: "Nova tarefa",
      markdown_content: "Texto exato\n",
      assignees: [2],
      due_date: 1773748800000,
      custom_fields: [{ id: "campo-1", value: "sim" }],
    });
  });
  it("recusa campos desconhecidos e não chama a origem", async () => {
    const transportar = vi.fn(async () => Response.json({}));
    const pedido: PedidoExterno = {
      ...base,
      mudancas: [...base.mudancas, { campo: "extra", antes: null, depois: "x" }],
    };
    await expect(
      executarPublicacaoClickUp({ acesso: "sintetico", pedido, sinal: sinal(), transportar }),
    ).rejects.toThrow();
    expect(transportar).not.toHaveBeenCalled();
  });
});

it("a operação confirmada usa o conector único e, sem resposta, não publica outra vez", async () => {
  const { criarConectorClickUp } = await import("../clickup/escrita.ts");
  const transportar = vi.fn(async () => {
    throw new Error("resposta perdida");
  });
  const conector = criarConectorClickUp({
    transportar,
    async comAcesso(_titular, _conexao, usar) {
      await usar("acesso-sintetico");
      return true;
    },
  });
  await expect(conector.executar(base, sinal())).rejects.toThrow();
  expect(await conector.conferir(base, sinal())).toEqual({ situacao: "nao_da_para_provar" });
  expect(transportar).toHaveBeenCalledTimes(1);
});

it("o simulador registra comentário uma vez mesmo com resposta perdida", async () => {
  const { criarClickUpSimulado } = await import("../clickup/simulador.ts");
  const { criarConectorClickUp } = await import("../clickup/escrita.ts");
  const origem = criarClickUpSimulado();
  origem.registrar("acesso-sintetico", {
    workspace: "1",
    spaces: [{ id: "2", name: "Espaço" }],
    folders: {},
    lists: { "2": [{ id: "3", name: "Lista" }] },
    tasks: [
      {
        id: "tarefa-1",
        name: "Tarefa",
        space: { id: "2" },
        list: { id: "3" },
        status: { status: "open", type: "open" },
        assignees: [{ id: 1 }],
      },
    ],
  });
  const conector = criarConectorClickUp({
    transportar: origem.transportar,
    async comAcesso(_titular, _conexao, usar) {
      await usar("acesso-sintetico");
      return true;
    },
  });
  origem.falhar("grava_sem_responder");
  await expect(conector.executar(base, sinal())).rejects.toThrow();
  expect(await conector.conferir(base, sinal())).toEqual({ situacao: "nao_da_para_provar" });
  expect(origem.publicacoes).toHaveLength(1);
  expect(origem.comentarios("acesso-sintetico", "tarefa-1")[0]?.text).toBe(
    base.mudancas[0]?.depois,
  );
});

it("consulta os membros e os campos obrigatórios da lista sem gravar", async () => {
  const { criarClickUpSimulado } = await import("../clickup/simulador.ts");
  const { lerConfiguracaoDaListaClickUp } = await import("../clickup/publicacao.ts");
  const origem = criarClickUpSimulado();
  origem.registrar("acesso-sintetico", {
    workspace: "1",
    spaces: [{ id: "2", name: "Espaço" }],
    folders: {},
    lists: { "2": [{ id: "3", name: "Lista" }] },
    tasks: [],
    camposObrigatorios: {
      "3": [{ id: "campo-1", name: "Código", type: "short_text", required: true }],
    },
    membros: { "3": [{ id: 42, username: "Pessoa sintética" }] },
  });
  await expect(
    lerConfiguracaoDaListaClickUp({
      acesso: "acesso-sintetico",
      lista: "3",
      sinal: sinal(),
      transportar: origem.transportar,
    }),
  ).resolves.toEqual({
    campos: [{ id: "campo-1", nome: "Código", tipo: "short_text", obrigatorio: true, opcoes: [] }],
    membros: [{ id: "42", nome: "Pessoa sintética" }],
    acompanhantes: null,
    responsaveisDaLista: null,
  });
  expect(origem.publicacoes).toHaveLength(0);
});

it("campo obrigatório ausente impede a chamada de criação", async () => {
  const pedidos: Request[] = [];
  const transportar = vi.fn(async (pedido: Request) => {
    pedidos.push(pedido);
    if (pedido.url.endsWith("/field"))
      return Response.json({
        fields: [{ id: "obrigatorio", name: "Campo", type: "short_text", required: true }],
      });
    return Response.json({ members: [] });
  });
  const pedido: PedidoExterno = {
    ...base,
    tipo: "tarefa.criar",
    alvo: "lista-1",
    mudancas: [
      { campo: "titulo", antes: null, depois: "Tarefa" },
      { campo: "descricao", antes: null, depois: "" },
      { campo: "responsaveis", antes: null, depois: "[]" },
      { campo: "rotulos", antes: null, depois: "[]" },
      { campo: "campos", antes: null, depois: "[]" },
    ],
  };
  await expect(
    executarPublicacaoClickUp({ acesso: "sintetico", pedido, sinal: sinal(), transportar }),
  ).rejects.toThrow();
  expect(pedidos.every((chamada) => chamada.method === "GET")).toBe(true);
});

it("tarefa criada para outra pessoa fica fora da leitura atribuída a mim", async () => {
  const { criarClickUpSimulado } = await import("../clickup/simulador.ts");
  const origem = criarClickUpSimulado();
  origem.registrar("acesso-sintetico", {
    workspace: "1",
    identidade: "1",
    spaces: [{ id: "2", name: "Espaço" }],
    folders: {},
    lists: { "2": [{ id: "3", name: "Lista" }] },
    tasks: [],
    membros: { "3": [{ id: 2, username: "Outra pessoa" }] },
  });
  const pedido: PedidoExterno = {
    ...base,
    tipo: "tarefa.criar",
    alvo: "3",
    mudancas: [
      { campo: "titulo", antes: null, depois: "Tarefa para outra pessoa" },
      { campo: "descricao", antes: null, depois: "" },
      { campo: "responsaveis", antes: null, depois: '["2"]' },
      { campo: "rotulos", antes: null, depois: '["Outra pessoa"]' },
      { campo: "campos", antes: null, depois: "[]" },
    ],
  };
  await executarPublicacaoClickUp({
    acesso: "acesso-sintetico",
    pedido,
    sinal: sinal(),
    transportar: origem.transportar,
  });
  const resposta = await origem.transportar(
    new Request("https://api.clickup.com/api/v2/team/1/task?assignees%5B%5D=1", {
      headers: { authorization: "acesso-sintetico" },
    }),
  );
  const lista = (await resposta.json()) as { tasks: unknown[] };
  expect(lista.tasks).toEqual([]);
  expect(origem.publicacoes).toHaveLength(1);
});

it("lê opções dos campos obrigatórios e distingue acompanhantes desconhecidos de lista vazia", async () => {
  const { lerConfiguracaoDaListaClickUp } = await import("../clickup/publicacao.ts");
  const transportar = vi.fn(async (pedido: Request) => {
    if (pedido.url.endsWith("/field"))
      return Response.json({
        fields: [
          {
            id: "escolha",
            name: "Escolha",
            type: "drop_down",
            required: true,
            type_config: { options: [{ id: "a", name: "Primeira", orderindex: 0 }] },
          },
          {
            id: "etiquetas",
            name: "Etiquetas",
            type: "labels",
            required: true,
            type_config: { options: [{ id: "b", label: "Azul" }] },
          },
        ],
      });
    if (pedido.url.endsWith("/member")) return Response.json({ members: [] });
    return Response.json({ watchers: [{ username: "Pessoa sintética" }] });
  });
  const lida = await lerConfiguracaoDaListaClickUp({
    acesso: "sintetico",
    lista: "lista",
    sinal: sinal(),
    transportar,
  });
  expect(lida.campos[0]?.opcoes).toEqual([{ id: "a", nome: "Primeira", ordem: 0 }]);
  expect(lida.campos[1]?.opcoes).toEqual([{ id: "b", nome: "Azul", ordem: null }]);
  expect(lida.acompanhantes).toEqual(["Pessoa sintética"]);
});

it("lê responsáveis e acompanhantes da tarefa sem registrar nem gravar nomes", async () => {
  const { lerPessoasDaTarefaClickUp } = await import("../clickup/publicacao.ts");
  const transportar = vi.fn(async () =>
    Response.json({
      assignees: [{ username: "Responsável sintético" }],
      watchers: [{ username: "Acompanhante sintético" }],
    }),
  );
  expect(
    await lerPessoasDaTarefaClickUp({
      acesso: "sintetico",
      tarefa: "tarefa",
      sinal: sinal(),
      transportar,
    }),
  ).toEqual({ responsaveis: ["Responsável sintético"], acompanhantes: ["Acompanhante sintético"] });
  expect(transportar).toHaveBeenCalledTimes(1);
});

it("leva tipos obrigatórios suportados e barra tipo dependente de outra tela antes da criação", async () => {
  const campos = [
    {
      id: "opcao",
      name: "Opção",
      type: "drop_down",
      required: true,
      type_config: { options: [{ id: "a", name: "A", orderindex: 0 }] },
    },
    {
      id: "tags",
      name: "Etiquetas",
      type: "labels",
      required: true,
      type_config: { options: [{ id: "b", label: "B" }] },
    },
    ...["date", "checkbox", "currency", "url", "email", "phone"].map((type) => ({
      id: type,
      name: type,
      type,
      required: true,
    })),
  ];
  const pedidos: Request[] = [];
  const transportar = vi.fn(async (pedido: Request) => {
    pedidos.push(pedido);
    if (pedido.url.endsWith("/field")) return Response.json({ fields: campos });
    if (pedido.url.endsWith("/member")) return Response.json({ members: [] });
    if (pedido.method === "GET") return Response.json({});
    return Response.json({ id: "nova" });
  });
  const valores = [
    { id: "opcao", value: 0 },
    { id: "tags", value: ["b"] },
    { id: "date", value: 1773748800000 },
    { id: "checkbox", value: false },
    { id: "currency", value: 12.34 },
    { id: "url", value: "https://exemplo.invalid" },
    { id: "email", value: "pessoa@exemplo.invalid" },
    { id: "phone", value: "+55 11 5555-0101" },
  ];
  const pedido: PedidoExterno = {
    ...base,
    tipo: "tarefa.criar",
    alvo: "lista",
    mudancas: [
      { campo: "titulo", antes: null, depois: "Tarefa" },
      { campo: "descricao", antes: null, depois: "" },
      { campo: "responsaveis", antes: null, depois: "[]" },
      { campo: "rotulos", antes: null, depois: "[]" },
      { campo: "campos", antes: null, depois: JSON.stringify(valores) },
    ],
  };
  await executarPublicacaoClickUp({ acesso: "sintetico", pedido, sinal: sinal(), transportar });
  const ultima = pedidos.at(-1);
  if (!ultima) throw new Error("Faltou o pedido de criação.");
  const corpo = (await ultima.json()) as { custom_fields: unknown };
  expect(corpo.custom_fields).toEqual(valores);
  campos.push({ id: "relacao", name: "Relação", type: "relationship", required: true });
  pedidos.length = 0;
  await expect(
    executarPublicacaoClickUp({ acesso: "sintetico", pedido, sinal: sinal(), transportar }),
  ).rejects.toThrow();
  expect(pedidos.every((p) => p.method === "GET")).toBe(true);
});

it("o simulador devolve os nomes das pessoas da tarefa e da lista, sem torná-los gravação", async () => {
  const { criarClickUpSimulado } = await import("../clickup/simulador.ts");
  const { lerPessoasDaTarefaClickUp, lerConfiguracaoDaListaClickUp } = await import(
    "../clickup/publicacao.ts"
  );
  const origem = criarClickUpSimulado();
  origem.registrar("sintetico", {
    workspace: "1",
    spaces: [{ id: "2", name: "Espaço" }],
    folders: {},
    lists: { "2": [{ id: "3", name: "Lista" }] },
    tasks: [
      {
        id: "tarefa",
        name: "Tarefa",
        space: { id: "2" },
        list: { id: "3" },
        status: { status: "open", type: "open" },
        assignees: [{ id: 1, username: "Responsável" }],
        watchers: [{ id: 2, username: "Acompanhante" }],
      },
    ],
    acompanhantesDaLista: { "3": [{ id: 2, username: "Acompanhante da lista" }] },
  });
  const chamada = { acesso: "sintetico", sinal: sinal(), transportar: origem.transportar };
  expect(await lerPessoasDaTarefaClickUp({ ...chamada, tarefa: "tarefa" })).toEqual({
    responsaveis: ["Responsável"],
    acompanhantes: ["Acompanhante"],
  });
  expect((await lerConfiguracaoDaListaClickUp({ ...chamada, lista: "3" })).acompanhantes).toEqual([
    "Acompanhante da lista",
  ]);
  expect(origem.publicacoes).toHaveLength(0);
});
