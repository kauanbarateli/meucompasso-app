/** O lado TypeScript de `contracts/ponte-mac`: os mesmos exemplos e casos que o Swift lê. */
import { readdirSync, readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it, vi } from "vitest";
import { FalhaDeDados, type Operacao } from "../dados.ts";
import {
  abrirDadosDoMac,
  acessoDoMac,
  type CanalDaPonte,
  canalDoApp,
  canalEmLote,
  conectarPorChaveNoMac,
  recusaDoPedido,
} from "../mac.ts";
import { recusaDoPedidoPrivado } from "../privadas.ts";

const PASTA = new URL("../../../contracts/ponte-mac/v1/", import.meta.url);
const ler = (arquivo: string) => JSON.parse(readFileSync(new URL(arquivo, PASTA), "utf8"));
const exemplos = (tipo: string) =>
  readdirSync(PASTA).filter((a) => a.startsWith(`${tipo}.`) && a.endsWith(".exemplo.json"));
const esquema = (tipo: string) =>
  new Ajv2020({ strict: false }).compile(ler(`${tipo}.schema.json`));

interface Caso {
  caso: string;
  recusa: string | null;
  pedido: unknown;
  bytes?: number;
  profundidade?: number;
}

/** Monta o que não caberia escrito em `casos.json`. */
function montar({ pedido, bytes, profundidade }: Caso): unknown {
  if (bytes === undefined && profundidade === undefined) return pedido;
  const copia = structuredClone(pedido) as { operation: { changes: unknown } };
  const trocar = (next: unknown) => {
    copia.operation.changes = { title: { next } };
  };
  if (profundidade !== undefined) {
    let valor: unknown = "fim";
    for (let nivel = 0; nivel < profundidade; nivel++) valor = [valor];
    trocar(valor);
  }
  if (bytes !== undefined) {
    trocar("");
    trocar("x".repeat(bytes - JSON.stringify(copia).length));
  }
  return copia;
}

describe("contrato da ponte em TypeScript", () => {
  it.each(["pedido", "resposta", "resposta-drive"])(
    "o esquema de %s aceita os exemplos",
    (tipo) => {
      const valido = esquema(tipo);
      expect(exemplos(tipo).length).toBeGreaterThan(0);
      for (const arquivo of exemplos(tipo)) expect(valido(ler(arquivo)), arquivo).toBe(true);
    },
  );

  it("o esquema aceita e recusa as consultas dos casos como a ponte", () => {
    const valido = esquema("pedido");
    const casos = (ler("casos.json") as Caso[]).filter(({ pedido }) =>
      /^consultar(?:Lote)?$/.test((pedido as { type?: string } | null)?.type ?? ""),
    );
    expect(casos.length).toBeGreaterThan(20);
    const diferentes = casos.filter(
      (um) => valido(montar(um)) !== (recusaDoPedido(montar(um)) === null),
    );
    expect(diferentes.map(({ caso }) => caso)).toEqual([]);
  });

  it("aceita os exemplos de pedido", () => {
    for (const arquivo of exemplos("pedido")) {
      const pedido = ler(arquivo) as { type?: string };
      const recusa =
        pedido.type === "privada" || pedido.type === "enviarPrivado"
          ? recusaDoPedidoPrivado(pedido)
          : recusaDoPedido(pedido);
      expect(recusa, arquivo).toBeNull();
    }
  });

  it.each(ler("casos.json") as Caso[])("decide como o Swift: $caso", (caso) => {
    const pedido = montar(caso);
    const tipo = (pedido as { type?: string } | null)?.type;
    const recusa =
      tipo === "privada" || tipo === "enviarPrivado"
        ? recusaDoPedidoPrivado(pedido)
        : recusaDoPedido(pedido);
    expect(recusa).toBe(caso.recusa);
  });
});

const CRIAR = ler("pedido.criar.exemplo.json").operation as Operacao;

const CONTA = ler("resposta.conta.exemplo.json");
const SEM_INTERNET = ler("resposta.sem-internet.exemplo.json");

/** `contas` responde às perguntas pela conta, na ordem; a última vale para as seguintes. */
async function porta(resposta: unknown, ...contas: unknown[]) {
  const enviadas: unknown[] = [];
  const perguntas: unknown[] = [];
  const respostasDaConta = contas.length ? contas : [CONTA];
  const canal: CanalDaPonte = {
    async postMessage(mensagem) {
      const pergunta = (mensagem as { type: string }).type === "conta";
      (pergunta ? perguntas : enviadas).push(mensagem);
      const atual = pergunta
        ? respostasDaConta[Math.min(perguntas.length, respostasDaConta.length) - 1]
        : resposta;
      if (atual instanceof Error) throw atual;
      return atual;
    },
  };
  const aoResponder = vi.fn();
  const aoSaberAHora = vi.fn();
  const dados = await abrirDadosDoMac({ canal, aoResponder, aoSaberAHora });
  return { enviadas, perguntas, aoResponder, aoSaberAHora, dados };
}

const falha = async (promessa: Promise<unknown>) => {
  const erro = await promessa.then(
    () => null,
    (e: unknown) => e,
  );
  expect(erro).toBeInstanceOf(FalhaDeDados);
  return [(erro as FalhaDeDados).codigo, (erro as FalhaDeDados).message];
};

describe("adaptador de dados do Mac", () => {
  it("exibe o código do pedido que atravessou a ponte numa falha do serviço", async () => {
    const resposta = ler("resposta.falha-do-pedido.exemplo.json");
    const { dados } = await porta(resposta);
    await expect(dados.consultar("tarefasDeHoje")).rejects.toMatchObject({
      codigo: "indisponivel",
      pedido: resposta.request_id,
      message: expect.stringContaining(resposta.request_id),
    });
  });

  it("pergunta a conta antes de qualquer coisa, e a tela nasce com ela", async () => {
    const { dados, perguntas, enviadas } = await porta(null);

    expect(perguntas).toEqual([ler("pedido.conta.exemplo.json")]);
    expect(enviadas).toEqual([]);
    expect(dados.conta).toBe(CONTA.account);
  });

  it("leva os parâmetros da consulta", async () => {
    const { dados, enviadas } = await porta(ler("resposta.dados.exemplo.json"));
    const { id } = ler("pedido.detalhe.exemplo.json").params;

    await dados.consultar("detalheDaTarefa", { id });

    expect(enviadas).toEqual([ler("pedido.detalhe.exemplo.json")]);
  });

  it("a pergunta livre sai com o identificador e o texto, e sem um deles não sai", () => {
    const params = { id: "019a1b2c-3d4e-7000-8000-000000000001", pergunta: "O que vence?" };
    const pedido = { contract: "ponte-mac/v1", type: "consultar", name: "perguntaLivre" };
    expect(recusaDoPedido({ ...pedido, params })).toBeNull();
    for (const incompleto of [{ id: params.id }, { pergunta: params.pergunta }])
      expect(recusaDoPedido({ ...pedido, params: incompleto })).toBe("campo_invalido");
    expect(recusaDoPedido({ ...pedido, params: { ...params, pergunta: "x".repeat(2001) } })).toBe(
      "campo_invalido",
    );
  });

  it("a busca no Google Drive leva o texto no corpo da ponte", async () => {
    const achou = await porta(ler("resposta.dados.exemplo.json"));
    await achou.dados.consultar("navegarDriveGoogle", {
      conexao: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31",
      nome: "arquivo sintetico",
    });
    expect(achou.enviadas).toEqual([ler("pedido.navegar-google.exemplo.json")]);
  });

  it("a consulta de fora leva o que se digita na mensagem, e sem internet diz que falta", async () => {
    const achou = await porta(ler("resposta.dados.exemplo.json"));
    await achou.dados.consultar("procurarNoClickUp", { termo: "etapa sintética" });
    expect(achou.enviadas).toEqual([ler("pedido.procurar-clickup.exemplo.json")]);

    const semRede = await porta(SEM_INTERNET);
    const busca = semRede.dados.consultar("procurarNoClickUp", { termo: "etapa" });
    expect(await falha(busca)).toEqual(["sem_internet", SEM_INTERNET.error.message]);
  });

  it("valida as consultas da anotação e da retomada de publicação no Mac", async () => {
    const { dados, enviadas } = await porta(ler("resposta.dados.exemplo.json"));
    const alvo = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12";
    await dados.consultar("anotacaoClickUp", { tarefa: alvo });
    await dados.consultar("pendentePublicacaoClickUp", { tipo: "comentario", alvo });
    await dados.consultar("configuracaoCriacaoClickUp", { lista: alvo });
    await dados.consultar("pessoasComentarioClickUp", { tarefa: alvo });
    expect(enviadas).toEqual([
      {
        contract: "ponte-mac/v1",
        type: "consultar",
        name: "anotacaoClickUp",
        params: { tarefa: alvo },
      },
      {
        contract: "ponte-mac/v1",
        type: "consultar",
        name: "pendentePublicacaoClickUp",
        params: { tipo: "comentario", alvo },
      },
      {
        contract: "ponte-mac/v1",
        type: "consultar",
        name: "configuracaoCriacaoClickUp",
        params: { lista: alvo },
      },
      {
        contract: "ponte-mac/v1",
        type: "consultar",
        name: "pessoasComentarioClickUp",
        params: { tarefa: alvo },
      },
    ]);
    expect(
      recusaDoPedido({
        contract: "ponte-mac/v1",
        type: "consultar",
        name: "pendentePublicacaoClickUp",
        params: { tipo: "outro", alvo },
      }),
    ).toBe("campo_invalido");
  });

  it("as consultas do Gmail vão pela ponte sem cópia quando falta internet", async () => {
    const ligada = await porta(ler("resposta.dados.exemplo.json"));
    const exemplo = ler("pedido.pesquisar-gmail.exemplo.json");
    await ligada.dados.consultar("pesquisarGmail", exemplo.params);
    expect(ligada.enviadas).toEqual([exemplo]);
    const semRede = await porta(SEM_INTERNET);
    expect(
      await falha(
        semRede.dados.consultar("mensagemGmail", ler("pedido.mensagem-gmail.exemplo.json").params),
      ),
    ).toEqual(["sem_internet", SEM_INTERNET.error.message]);
  });

  it("leva à ponte a conexão e o item escolhidos para conferir a cópia", async () => {
    const conexao = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31";
    const item = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a32";
    const pedido = {
      contract: "ponte-mac/v1",
      type: "consultar",
      name: "metadadosDaCopiaDoGoogle",
      params: { conexao, item },
    };
    const { dados, enviadas } = await porta(ler("resposta.dados.exemplo.json"));
    await dados.consultar(pedido.name, pedido.params);
    expect(enviadas).toEqual([pedido]);
    expect(esquema("pedido")(pedido)).toBe(true);
    for (const params of [
      { conexao },
      { item },
      { conexao, item: "inválido" },
      { conexao, item, extra: "x" },
    ]) {
      expect(recusaDoPedido({ ...pedido, params })).toBe("campo_invalido");
      expect(esquema("pedido")({ ...pedido, params })).toBe(false);
    }
    expect(
      recusaDoPedido({ contract: pedido.contract, type: pedido.type, name: pedido.name }),
    ).toBe("campo_invalido");
  });

  it("sem nenhum parâmetro, o pedido vai sem o campo, que a ponte recusaria vazio", async () => {
    const { dados, enviadas } = await porta(ler("resposta.dados.exemplo.json"));

    await dados.consultar("contasDoMes", {});
    await dados.consultar("gastosDoPeriodo", { periodo: "semana" });

    const pedido = { contract: "ponte-mac/v1", type: "consultar" };
    expect(enviadas).toEqual([
      { ...pedido, name: "contasDoMes" },
      { ...pedido, name: "gastosDoPeriodo", params: { periodo: "semana" } },
    ]);
  });

  it.each([
    "lista-filtrada",
    "historico-leitura",
    "semana-agenda",
    "detalhe-evento",
    "detalhe-reserva",
    "reservas-tarefa",
  ])("leva os parâmetros de %s ao Mac", async (nome) => {
    const { dados, enviadas } = await porta(ler("resposta.dados.exemplo.json"));
    const pedido = ler(`pedido.${nome}.exemplo.json`);

    await dados.consultar(pedido.name, pedido.params);

    expect(enviadas).toEqual([pedido]);
  });

  it.each(["leitura-atual", "resumo-biblioteca", "agenda-painel"])(
    "leva a consulta de %s ao Mac",
    async (nome) => {
      const { dados, enviadas } = await porta(ler("resposta.dados.exemplo.json"));
      const pedido = ler(`pedido.${nome}.exemplo.json`);

      await dados.consultar(pedido.name);

      expect(enviadas).toEqual([pedido]);
    },
  );

  it.each([
    "criar-livro",
    "registrar-leitura",
    "corrigir-leitura",
    "excluir-leitura",
    "desfazer-exclusao-leitura",
    "criar-evento",
    "editar-evento",
    "editar-ocorrencia",
    "excluir-evento",
    "restaurar-evento",
    "criar-reserva",
    "mover-reserva",
    "excluir-reserva",
    "restaurar-reserva",
  ])("leva o comando de %s ao Mac e recebe seu recibo", async (nome) => {
    const pedido = ler(`pedido.${nome}.exemplo.json`);
    const exemplo = ler("resposta.recibo.exemplo.json");
    const recibo = {
      ...exemplo.receipt,
      operation_id: pedido.operation.operation_id,
      entity_id: pedido.operation.entity_id,
    };
    const { dados, enviadas } = await porta({ ...exemplo, receipt: recibo });

    await expect(dados.enviar(pedido.operation)).resolves.toEqual(recibo);

    expect(enviadas).toEqual([pedido]);
  });

  const recusadas = ler("respostas-recusadas.json") as {
    caso: string;
    tipo?: string;
    resposta: unknown;
  }[];

  it.each(recusadas.filter(({ tipo }) => tipo === "conta"))(
    "não aceita como conta: $caso",
    async ({ resposta }) => {
      const { dados } = await porta(null, resposta);

      expect(dados.conta).toMatch(/^sem-conta\./);
    },
  );

  // A que vem nos dados é uma resposta de consulta bem formada: só não responde à pergunta.
  it.each(
    recusadas.filter(({ tipo }) => tipo === "conta").filter(({ caso }) => !/nos dados/.test(caso)),
  )("o esquema também recusa: $caso", ({ resposta }) => {
    expect(esquema("resposta")(resposta)).toBe(false);
  });

  it("sem saber a conta, não envia: nada sai que chegue e depois seja esquecido", async () => {
    const recibo = ler("resposta.recibo.exemplo.json");
    const { dados, enviadas } = await porta(recibo, SEM_INTERNET, CONTA);
    expect(dados.conta).toMatch(/^sem-conta\./);

    const [codigo] = await falha(dados.enviar(CRIAR));

    expect(codigo).toBe("sem_resposta");
    expect(enviadas).toEqual([]);
    // A tentativa seguinte já sai, com a conta que a tela passou a saber.
    expect(dados.conta).toBe(CONTA.account);
    await expect(dados.enviar(CRIAR)).resolves.toEqual(recibo.receipt);
  });

  it("aprende a conta depois da primeira leitura que dá certo", async () => {
    const { dados } = await porta(ler("resposta.dados.exemplo.json"), SEM_INTERNET, CONTA);

    await dados.consultar("tarefasDeHoje");

    expect(dados.conta).toBe(CONTA.account);
  });

  it("páginas sem conta não dividem o que guardaram", async () => {
    const [uma, outra] = [await porta(null, SEM_INTERNET), await porta(null, SEM_INTERNET)];

    expect(outra.dados.conta).not.toBe(uma.dados.conta);
  });

  it("consulta pela ponte e devolve os dados", async () => {
    const resposta = ler("resposta.dados.exemplo.json");
    const { dados, enviadas, aoResponder } = await porta(resposta);

    expect(await dados.consultar("tarefasDeHoje")).toEqual(resposta.data);
    expect(enviadas).toEqual([ler("pedido.consultar.exemplo.json")]);
    expect(aoResponder).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ pedido: expect.any(Number) }),
    );
  });

  it("a recusa do recebimento fica na mesma ordem das consultas da casca", async () => {
    const leitura = Promise.withResolvers<unknown>();
    const mensagem = "Há um texto novo para aceitar.";
    const aoResponder = vi.fn();
    const canal: CanalDaPonte = {
      async postMessage(pedido) {
        const { type } = pedido as { type: string };
        if (type === "conta") return CONTA;
        if (type === "consultar") return leitura.promise;
        return {
          contract: "ponte-mac/v1",
          ok: false,
          error: { code: "aceite_pendente", message: mensagem },
        };
      },
    };
    const dados = await abrirDadosDoMac({ canal, aoResponder });
    const consulta = dados.consultar("tarefasDeHoje");
    const recebimento = { contract: "sync/v1", request_id: CRIAR.operation_id, cursor: null };
    expect(await falha(dados.receberParaSincronizacao(recebimento))).toEqual([
      "aceite_pendente",
      mensagem,
    ]);

    leitura.resolve(ler("resposta.dados.exemplo.json"));
    await consulta;
    expect(aoResponder.mock.calls).toEqual([
      [
        { codigo: "aceite_pendente", mensagem },
        { pedido: 3, ultimoPedidoIniciado: 3 },
      ],
      [
        null,
        {
          pedido: 2,
          ultimoPedidoIniciado: 3,
          leituraDoServico: { consulta: "tarefasDeHoje", hora: null },
        },
      ],
    ]);
  });

  it("envia o envelope como o navegador escreveria e devolve o recibo", async () => {
    const resposta = ler("resposta.recibo.exemplo.json");
    const { dados, enviadas } = await porta(resposta);
    const comSobra = {
      ...CRIAR,
      changes: { ...CRIAR.changes, title: { seen: undefined, next: "Enviar a proposta" } },
    };

    expect(await dados.enviar(comSobra)).toEqual(resposta.receipt);
    expect(enviadas).toStrictEqual([ler("pedido.criar.exemplo.json")]);
  });

  it("sem internet vira falta de resposta para a tela, e a casca fica sabendo", async () => {
    const { dados, aoResponder } = await porta(ler("resposta.sem-internet.exemplo.json"));
    const mensagem = "Sem internet. Confira a conexão e tente de novo.";

    expect(await falha(dados.consultar("tarefasDeHoje"))).toEqual(["sem_resposta", mensagem]);
    expect(aoResponder).toHaveBeenCalledWith(
      { codigo: "sem_internet", mensagem },
      expect.any(Object),
    );
  });

  it("preserva a falta de rede escolhida pela casca só para consultas", async () => {
    const canal: CanalDaPonte = {
      preservarSemInternet: () => true,
      async postMessage(pedido) {
        return (pedido as { type: string }).type === "conta" ? CONTA : SEM_INTERNET;
      },
    };
    const dados = await abrirDadosDoMac({ canal });
    const mensagem = "Sem internet. Confira a conexão e tente de novo.";
    expect(await falha(dados.consultar("consultaSintetica"))).toEqual(["sem_internet", mensagem]);
    expect(await falha(dados.enviar(CRIAR))).toEqual(["sem_resposta", mensagem]);
  });

  it("entrega a hora do serviço de cada resposta, também nas de erro", async () => {
    const { dados, aoSaberAHora } = await porta(ler("resposta.hora.exemplo.json"));
    await dados.consultar("tarefasDeHoje");
    expect(aoSaberAHora).toHaveBeenCalledWith("2026-03-16T12:00:00.000Z");

    const erro = await porta({
      contract: "ponte-mac/v1",
      ok: false,
      server_time: "2026-03-16T12:00:01Z",
      error: { code: "nao_encontrado", message: "Não há." },
    });
    await falha(erro.dados.consultar("tarefasDeHoje"));
    expect(erro.aoSaberAHora).toHaveBeenCalledWith("2026-03-16T12:00:01.000Z");
  });

  it("resposta grande demais chega à tela com o código", async () => {
    const { dados } = await porta(ler("resposta.grande.exemplo.json"));
    await expect(falha(dados.consultar("tarefasDeHoje"))).resolves.toEqual([
      "grande_demais",
      "A resposta é grande demais para abrir aqui.",
    ]);
  });

  it.each(recusadas.filter(({ tipo }) => !tipo))(
    "não aceita resposta: $caso",
    async ({ resposta }) => {
      const { dados, aoSaberAHora } = await porta(resposta);
      await expect(falha(dados.consultar("tarefasDeHoje"))).resolves.toEqual([
        "sem_resposta",
        "Sem resposta. Confira a conexão e tente de novo.",
      ]);
      expect(aoSaberAHora).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "ontem", 3])("sem hora válida (%s), o relógio não muda", async (hora) => {
    const { dados, aoSaberAHora } = await porta({
      contract: "ponte-mac/v1",
      ok: true,
      data: 1,
      server_time: hora,
    });
    await dados.consultar("tarefasDeHoje");
    expect(aoSaberAHora).not.toHaveBeenCalled();
  });

  it("app desatualizado leva o código e a mensagem até a tela", async () => {
    const { dados } = await porta(ler("resposta.desatualizado.exemplo.json"));
    expect(await falha(dados.enviar(CRIAR))).toEqual([
      "app_desatualizado",
      "Atualize o app para continuar.",
    ]);
  });

  it.each([
    ["a ponte recusa", new Error("campo_invalido")],
    ["a resposta não tem forma", { ok: "sim" }],
    ["não há resposta", undefined],
  ])("sem recibo quando %s", async (_caso, resposta) => {
    const [codigo] = await falha((await porta(resposta)).dados.enviar(CRIAR));
    expect(codigo).toBe("sem_resposta");
  });

  it.each([
    ["número que não é número", Number.NaN],
    ["data solta", new Date()],
    ["texto acima do limite", "x".repeat(1_048_576)],
  ])("não manda o que a ponte não leva: %s", async (_caso, next) => {
    const { dados, enviadas } = await porta(ler("resposta.recibo.exemplo.json"));
    const [codigo] = await falha(dados.enviar({ ...CRIAR, changes: { title: { next } } }));
    expect(codigo).toBe("invalido");
    expect(enviadas).toEqual([]);
  });
});

describe("entrada do Mac pela ponte", () => {
  function canal(resposta: unknown) {
    const enviadas: unknown[] = [];
    const acesso = acessoDoMac({
      async postMessage(mensagem) {
        enviadas.push(mensagem);
        if (resposta instanceof Error) throw resposta;
        return resposta;
      },
    });
    return { acesso, enviadas };
  }

  it.each([
    ["situacao", "pedido.acesso.exemplo.json"],
    ["entrar", "pedido.entrar.exemplo.json"],
    ["cancelar", "pedido.cancelar-entrada.exemplo.json"],
    ["abrirAceite", "pedido.abrir-aceite.exemplo.json"],
    ["abrirConfirmacaoDeEmail", "pedido.abrir-confirmacao-de-email.exemplo.json"],
    ["abrirConexoes", "pedido.abrir-conexoes.exemplo.json"],
  ] as const)("%s manda só o que o contrato diz", async (pedido, exemplo) => {
    const { acesso, enviadas } = canal(ler("resposta.acesso.exemplo.json"));

    await expect(acesso[pedido]()).resolves.toEqual({ situacao: "pausado" });

    expect(enviadas).toStrictEqual([ler(exemplo)]);
  });

  it("lê o acesso guardado que o Chaveiro não entregou", async () => {
    const resposta = { contract: "ponte-mac/v1", ok: true, access: { status: "trancado" } };
    await expect(canal(resposta).acesso.situacao()).resolves.toEqual({ situacao: "trancado" });
    expect(esquema("resposta")(resposta)).toBe(true);
  });

  it("traz o aviso quando há", async () => {
    const { acesso } = canal(ler("resposta.acesso-aviso.exemplo.json"));
    await expect(acesso.situacao()).resolves.toEqual({ situacao: "entrada", aviso: "vencida" });
  });

  const recusadas = (
    ler("respostas-recusadas.json") as { caso: string; tipo?: string; resposta: unknown }[]
  ).filter(({ tipo }) => tipo === "acesso");

  it.each(recusadas)("não aceita como acesso: $caso", async ({ resposta }) => {
    expect((await falha(canal(resposta).acesso.situacao()))[0]).toBe("sem_resposta");
    expect(esquema("resposta")(resposta)).toBe(false);
  });

  it.each([
    ["a ponte recusa", new Error("campo_invalido")],
    ["vem uma falha", ler("resposta.sem-internet.exemplo.json")],
  ])("sem acesso quando %s", async (_caso, resposta) => {
    expect((await falha(canal(resposta).acesso.entrar()))[0]).toBe("sem_resposta");
  });
});

describe("entrada com senha pela ponte", () => {
  function canal(resposta: unknown) {
    const enviadas: unknown[] = [];
    const acesso = acessoDoMac({
      async postMessage(mensagem) {
        enviadas.push(mensagem);
        if (resposta instanceof Error) throw resposta;
        return resposta;
      },
    });
    return { acesso, enviadas };
  }
  const conectado = { contract: "ponte-mac/v1", ok: true, access: { status: "conectado" } };

  it("manda só o que o contrato diz e lê o acesso aberto", async () => {
    for (const [pedido, exemplo] of [
      ["entrarComSenha", "pedido.entrar-com-senha.exemplo.json"],
      ["criarConta", "pedido.criar-conta.exemplo.json"],
    ] as const) {
      const { acesso, enviadas } = canal(conectado);
      await expect(acesso[pedido](ler(exemplo).input)).resolves.toEqual({
        acesso: { situacao: "conectado" },
      });
      expect(enviadas).toStrictEqual([ler(exemplo)]);
    }
  });

  it.each([
    ["resposta.recusa-da-entrada.exemplo.json", "aceite"],
    ["resposta.desafio-da-entrada.exemplo.json", "desafio_necessario"],
  ])("entrega a recusa de %s com o que a tela precisa", async (arquivo, codigo) => {
    const { error } = ler(arquivo);
    const { acesso } = canal(ler(arquivo));
    const { code, message, ...resto } = error;

    await expect(
      acesso.entrarComSenha({ email: "a@exemplo.invalid", senha: "x" }),
    ).resolves.toEqual({ recusa: { codigo, mensagem: message, ...resto } });
    expect(code).toBe(codigo);
  });

  it("a falha do canal não repete a senha", async () => {
    const senha = "senha sintetica que nao vaza";
    const { acesso } = canal(new Error(`falhou com ${senha}`));

    const erro = await acesso
      .entrarComSenha({ email: "a@exemplo.invalid", senha })
      .catch((falha: unknown) => falha);

    expect(erro).toBeInstanceOf(FalhaDeDados);
    expect(JSON.stringify(erro, Object.getOwnPropertyNames(erro))).not.toContain(senha);
  });

  it("lê o que a entrada oferece; sem o campo do envio, há envio", async () => {
    const resposta = ler("resposta.entrada-do-app.exemplo.json");
    const { acesso, enviadas } = canal(resposta);

    await expect(acesso.opcoesDaEntrada()).resolves.toStrictEqual({
      cadastroAberto: true,
      textos: resposta.data.textos,
    });
    expect(enviadas).toStrictEqual([ler("pedido.entrada-do-app.exemplo.json")]);
  });

  it("lê que o serviço não envia e-mail, e ignora o campo que não conhece", async () => {
    const resposta = ler("resposta.entrada-do-app-sem-envio.exemplo.json");
    // A leitura só pega o que nomeia: é o que deixa o app anterior aceitar um campo novo.
    const data = { ...resposta.data, campo_de_uma_versao_seguinte: "x" };
    const { acesso } = canal({ ...resposta, data });

    await expect(acesso.opcoesDaEntrada()).resolves.toStrictEqual({
      cadastroAberto: true,
      textos: resposta.data.textos,
      semEnvio: true,
    });
  });

  it("pede o link e abre o documento", async () => {
    const link = canal({ contract: "ponte-mac/v1", ok: true, data: {} });
    await expect(
      link.acesso.recuperarSenha(ler("pedido.recuperar-senha.exemplo.json").input),
    ).resolves.toEqual({});
    expect(link.enviadas).toStrictEqual([ler("pedido.recuperar-senha.exemplo.json")]);

    const documento = canal(conectado);
    await documento.acesso.abrirDocumento("privacidade");
    expect(documento.enviadas).toStrictEqual([ler("pedido.abrir-documento.exemplo.json")]);
  });
});

describe("chave de serviço pela ponte", () => {
  const pedido = ler("pedido.conectar-por-chave.exemplo.json").input;
  const conexao = "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a21";

  function canal(resposta: unknown) {
    const enviadas: unknown[] = [];
    return {
      enviadas,
      conectar: () =>
        conectarPorChaveNoMac(
          {
            async postMessage(mensagem) {
              enviadas.push(mensagem);
              if (resposta instanceof Error) throw resposta;
              return resposta;
            },
          },
          pedido,
        ),
    };
  }

  it("manda só o que o contrato diz, numa mensagem, e devolve a conexão", async () => {
    const data = { situacao: "conectada", conexao, rotulo: "Ensaio" };
    const { conectar, enviadas } = canal({ contract: "ponte-mac/v1", ok: true, data });

    await expect(conectar()).resolves.toEqual({ conexao });

    expect(enviadas).toStrictEqual([ler("pedido.conectar-por-chave.exemplo.json")]);
  });

  it.each([
    ["chave_recusada", "O serviço não aceitou esta chave. Gere outra e tente de novo."],
    ["sem_internet", "Essa ação precisa de internet."],
  ])("a recusa %s chega com o código, sem a chave", async (code, message) => {
    const { conectar } = canal({ contract: "ponte-mac/v1", ok: false, error: { code, message } });

    await expect(falha(conectar())).resolves.toEqual([code, message]);
  });

  it.each([
    ["a ponte recusa e a falha repete a chave", new Error(`campo_invalido: ${pedido.chave}`)],
    ["a resposta vem sem a conexão", { contract: "ponte-mac/v1", ok: true, data: {} }],
    ["a resposta é de outro formato", { ok: true }],
  ])("sem conexão quando %s", async (_caso, resposta) => {
    const erro = await canal(resposta)
      .conectar()
      .catch((ocorrido: unknown) => ocorrido);

    expect(erro).toBeInstanceOf(FalhaDeDados);
    expect((erro as FalhaDeDados).codigo).toBe("sem_resposta");
    expect(JSON.stringify(erro, Object.getOwnPropertyNames(erro))).not.toContain(pedido.chave);
  });
});

describe("Hábitos pela ponte do Mac", () => {
  it.each([
    "rotina-habitos",
    "lista-habitos",
    "detalhe-habito",
    "conexoes-transcricao",
    "detalhe-transcricao",
    "trechos-transcricao",
  ])("leva a consulta de %s", async (nome) => {
    const { dados, enviadas } = await porta(ler("resposta.dados.exemplo.json"));
    const pedido = ler(`pedido.${nome}.exemplo.json`);

    await dados.consultar(pedido.name, pedido.params);

    expect(enviadas).toEqual([pedido]);
  });

  it.each([
    "criar-habito",
    "editar-habito",
    "pausar-habito",
    "retomar-habito",
    "arquivar-habito",
    "desarquivar-habito",
    "marcar-dia",
    "desmarcar-dia",
    "encerrar-conexao-transcricao",
  ])("leva o comando de %s e recebe o recibo", async (nome) => {
    const pedido = ler(`pedido.${nome}.exemplo.json`);
    const exemplo = ler("resposta.recibo.exemplo.json");
    const recibo = {
      ...exemplo.receipt,
      operation_id: pedido.operation.operation_id,
      entity_id: pedido.operation.entity_id,
    };
    const { dados, enviadas } = await porta({ ...exemplo, receipt: recibo });

    await expect(dados.enviar(pedido.operation)).resolves.toEqual(recibo);

    expect(enviadas).toEqual([pedido]);
  });
});

describe("recorte nativo de imagem", () => {
  it("recusa bytes e coordenadas inválidas na ponte", () => {
    const pedido = {
      contract: "ponte-mac/v1",
      type: "recortarImagem",
      selection_id: "11111111-1111-4111-8111-111111111111",
      x: 0,
      y: 0,
      width: 0.5,
      height: 0.5,
      purpose: "foto_perfil",
    };
    expect(recusaDoPedido(pedido)).toBeNull();
    expect(recusaDoPedido({ ...pedido, bytes: "imagem" })).toBe("campo_invalido");
    expect(recusaDoPedido({ ...pedido, x: 0.8 })).toBe("campo_invalido");
    expect(recusaDoPedido({ ...pedido, purpose: "drive_pdf" })).toBe("campo_invalido");
  });
});

it("descarta a resposta nativa quando a leitura de foto é cancelada", async () => {
  const resposta = Promise.withResolvers<unknown>();
  vi.stubGlobal("webkit", { messageHandlers: { ponte: { postMessage: () => resposta.promise } } });
  try {
    const controle = new AbortController();
    const pendente = canalDoApp().postMessage({ type: "consultar" }, { sinal: controle.signal });
    controle.abort();
    await expect(pendente).rejects.toThrow("Leitura cancelada.");
    resposta.resolve({ data: "foto sintética atrasada" });
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("imagem nativa no Mac", () => {
  it("aceita a guarda da capa por transferência e recusa bytes junto dela", () => {
    const pedido = {
      contract: "ponte-mac/v1",
      type: "copia",
      action: "capaGuardar",
      image_id: "11111111-1111-4111-8111-111111111111",
      transfer_id: "22222222-2222-4222-8222-222222222222",
      version: 1,
      focus_x: 5000,
      focus_y: 5000,
    };
    expect(recusaDoPedido(pedido)).toBeNull();
    expect(recusaDoPedido({ ...pedido, bytes: "YWJj" })).toBe("campo_invalido");
    const { transfer_id: _, ...semTransferencia } = pedido;
    expect(recusaDoPedido({ ...semTransferencia, mime: "image/jpeg", bytes: "YWJj" })).toBe(
      "campo_invalido",
    );
  });
  it("recusa endereço externo na leitura de imagem", () => {
    const pedido = {
      contract: "ponte-mac/v1",
      type: "lerImagem",
      object_id: "11111111-1111-4111-8111-111111111111",
    };
    expect(recusaDoPedido(pedido)).toBeNull();
    expect(recusaDoPedido({ ...pedido, url: "https://exemplo.invalid" })).toBe("campo_invalido");
  });
});

it("manda a prévia no corpo pela ponte e não põe o conteúdo na URL", async () => {
  const { dados, enviadas } = await porta({
    contract: "ponte-mac/v1",
    ok: true,
    data: { linhas: [] },
  });
  const body = {
    account_id: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a12",
    format: "ofx",
    content: "c2ludGV0aWNv",
  };
  expect(await dados.consultarComCorpo?.("extratos/previa", body)).toEqual({ linhas: [] });
  expect(enviadas).toEqual([{ contract: "ponte-mac/v1", type: "preverExtrato", body }]);
});

describe("consultas juntas num pedido só", () => {
  const consultar = (name: string) => ({ contract: "ponte-mac/v1", type: "consultar", name });
  function canalQueResponde(responder: (mensagem: { type: string }) => unknown) {
    const enviadas: { type: string }[] = [];
    const canal = canalEmLote(
      {
        async postMessage(mensagem) {
          enviadas.push(mensagem as { type: string });
          return responder(mensagem as { type: string });
        },
      },
      ["situacaoDoCofre"],
    );
    return { canal, enviadas };
  }

  it("as feitas ao mesmo tempo saem num lote, e cada uma recebe a sua resposta", async () => {
    const { canal, enviadas } = canalQueResponde(() => ler("resposta.lote.exemplo.json"));
    const [uma, outra] = await Promise.all([
      canal.postMessage(consultar("tarefasDeHoje")),
      canal.postMessage({ ...consultar("listaDeTarefas"), params: { status: "open" } }),
    ]);

    expect(enviadas).toEqual([ler("pedido.consultar-lote.exemplo.json")]);
    const hora = "2026-12-27T12:00:00Z";
    expect(uma).toEqual({
      contract: "ponte-mac/v1",
      ok: true,
      server_time: hora,
      data: { tarefas: [] },
    });
    expect(outra).toMatchObject({ ok: false, error: { code: "sem_permissao" } });
  });

  it("sozinha, ou fora do lote, a consulta vai como sempre foi", async () => {
    const { canal, enviadas } = canalQueResponde(() => ler("resposta.dados.exemplo.json"));
    await canal.postMessage(consultar("tarefasDeHoje"));
    await Promise.all([
      canal.postMessage(consultar("situacaoDoCofre")),
      canal.postMessage(consultar("tarefasDeHoje")),
    ]);

    expect(enviadas.map(({ type }) => type)).toEqual(["consultar", "consultar", "consultar"]);
  });

  it("a leitura ao vivo da Agenda vai sozinha mesmo durante o lote de abertura", async () => {
    const { canal, enviadas } = canalQueResponde(() => ler("resposta.lote.exemplo.json"));
    const leitura = {
      ...consultar("leituraAgendaGoogle"),
      params: { evento: "0198f5c2-7a10-7c3e-9b1a-2f4c6d8e0a31", alcance: "este" },
    };
    await Promise.all([
      canal.postMessage(leitura),
      canal.postMessage(consultar("tarefasDeHoje")),
      canal.postMessage(consultar("minhaConta")),
    ]);
    expect(enviadas).toHaveLength(2);
    expect(enviadas).toContainEqual(leitura);
    expect(enviadas.map(({ type }) => type)).toContain("consultarLote");
  });

  it("a falta de internet do pedido inteiro vale para cada uma, e a próxima não herda nada", async () => {
    const semInternet = ler("resposta.sem-internet.exemplo.json");
    const { canal, enviadas } = canalQueResponde(() => semInternet);
    const respostas = await Promise.all([
      canal.postMessage(consultar("tarefasDeHoje")),
      canal.postMessage(consultar("minhaConta")),
    ]);
    await canal.postMessage(consultar("minhaConta"));

    expect(respostas).toEqual([semInternet, semInternet]);
    expect(enviadas).toHaveLength(2);
  });
});
