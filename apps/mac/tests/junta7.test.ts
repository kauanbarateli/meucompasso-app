// @vitest-environment node
/** Junção 7: ClickUp junto do que já existe, e cópias restauradas com envio pela metade. */
import {
  type PedidoAoClickUp,
  type PortaDoClickUp,
  type RespostaDaPorta,
} from "@app/clickup/contrato";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { respostaContas } from "@app/conexoes/contrato";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DadosDoMac } from "../local/pagina/dados.ts";
import { aparelho, enviar, operacao } from "./aparelho-de-teste.ts";

const CHAVE = "pk_1_SINTETICA_FALSA";
const RECUSADA = "pk_1_RECUSADA_FALSA";
const PESSOA = "101";
const ESPACO = "900";
const QUINZE_MINUTOS = 15 * 60_000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function origem(quantas: number) {
  const simulado = criarClickUpSimulado();
  simulado.registrar(CHAVE, {
    workspace: ESPACO,
    identidade: PESSOA,
    membrosDoEspaco: [{ id: Number(PESSOA), username: "Pessoa Sintética" }],
    spaces: [{ id: "sp1", name: "Produto" }],
    folders: {},
    lists: { sp1: [{ id: "l1", name: "Entregas" }] },
    tasks: Array.from({ length: quantas }, (_, n) => ({
      id: `t${n + 1}`,
      name: `Tarefa ${n + 1}`,
      description: "",
      space: { id: "sp1" },
      list: { id: "l1" },
      status: { status: "to do", type: "open" },
      assignees: [{ id: PESSOA }],
    })),
  });
  return simulado;
}
type Origem = ReturnType<typeof origem>;

/** O que o Swift fará: só ele guarda a chave e a põe no pedido. */
function portaDeMentira(simulado: Origem) {
  const chaveiro = new Map<string, string>();
  const estado = { semInternet: false, naoApaga: false };
  const pedidos: PedidoAoClickUp[] = [];
  async function chamar(chave: string, pedido: PedidoAoClickUp): Promise<RespostaDaPorta> {
    if (estado.semInternet) return { situacao: "sem_internet" };
    try {
      const resposta = await simulado.transportar(
        new Request(`https://api.clickup.com${pedido.caminho}`, {
          method: pedido.metodo,
          headers: { authorization: chave },
          ...(pedido.corpo !== null && { body: pedido.corpo }),
        }),
      );
      return {
        situacao: "resposta",
        status: resposta.status,
        corpo: await resposta.text(),
        retryAfter: resposta.headers.get("retry-after"),
        rateLimitReset: null,
      };
    } catch {
      return { situacao: "sem_resposta" };
    }
  }
  const porta: PortaDoClickUp = {
    async conectar(chave) {
      const resposta = await chamar(chave, {
        metodo: "GET",
        caminho: "/api/v2/user",
        corpo: null,
      });
      if (resposta.situacao === "resposta" && resposta.status === 200) {
        const { user } = JSON.parse(resposta.corpo) as { user: { id: string } };
        chaveiro.set(String(user.id), chave);
      }
      return resposta;
    },
    async desconectar(conta) {
      if (estado.naoApaga) throw new Error("O Chaveiro recusou.");
      chaveiro.delete(conta);
    },
    async pedir(conta, pedido) {
      pedidos.push(pedido);
      const chave = chaveiro.get(conta);
      return chave ? chamar(chave, pedido) : { situacao: "sem_chave" };
    },
  };
  return { porta, chaveiro, estado, pedidos };
}

/** O que foi marcado para depois fica na mão do teste; o imediato roda sozinho. */
function agenda() {
  let marcados: { em: number; fazer: () => void }[] = [];
  return {
    agendar(em: number, fazer: () => void) {
      if (em === 0) setTimeout(fazer, 0);
      else marcados.push({ em, fazer });
    },
    prazos: () => marcados.map(({ em }) => em),
    /** Anda o relógio e roda o que venceu. */
    passar(milissegundos: number) {
      vi.setSystemTime(Date.now() + milissegundos + 1000);
      const vencidos = marcados.filter(({ em }) => em <= milissegundos);
      marcados = marcados.filter(({ em }) => em > milissegundos);
      for (const { fazer } of vencidos) fazer();
    },
  };
}

/** Só a data é de mentira: o teste a anda junto com os prazos marcados. */
const pararORelogio = () => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });

function montar(quantas = 3) {
  const simulado = origem(quantas);
  const mac = aparelho();
  const swift = portaDeMentira(simulado);
  const relogio = agenda();
  const dados = mac.abrir({ porta: swift.porta, agendar: relogio.agendar });
  return { simulado, mac, swift, relogio, dados };
}

const conectar = (dados: DadosDoMac, extra: { chave?: string; reconectar?: string } = {}) =>
  dados.conectarPorChave({
    servico: "clickup",
    chave: CHAVE,
    permissoes: ["consultar_tarefas", "alterar_tarefas"],
    trazer: true,
    ...extra,
  });

const contas = async (dados: DadosDoMac) =>
  respostaContas.parse(await dados.consultar("contasConectadas"));

interface Linha {
  id: string;
  version: number;
  title: string;
  status: string;
  due_on: string | null;
  source?: { id: string; outdated?: boolean; space?: string; list?: string };
}
const tarefas = async (dados: DadosDoMac) =>
  ((await dados.consultar("listaDeTarefas")) as { tarefas: Linha[] }).tarefas;

async function tarefa(dados: DadosDoMac, titulo: string) {
  const achada = (await tarefas(dados)).find(({ title }) => title === titulo);
  if (!achada) throw new Error(`Sem a ${titulo}.`);
  return achada;
}

interface Catalogo {
  itens: { kind: string; loaded_at: string | null }[];
  cargas: unknown[];
  descobrindo: boolean;
  esperando: boolean;
  semResposta: boolean;
  tarefas: number;
}
const catalogo = async (dados: DadosDoMac, conexao: string) =>
  (await dados.consultar("catalogoClickUp", { conexao })) as Catalogo;

const ateQue = (fazer: () => Promise<void> | void) => vi.waitFor(fazer, { timeout: 20_000 });

/** A busca de espaços e a carga terminaram. */
async function trazido(dados: DadosDoMac, conexao: string) {
  await ateQue(async () => {
    const visto = await catalogo(dados, conexao);
    expect(visto.descobrindo).toBe(false);
    expect(visto.cargas).toEqual([]);
    expect(visto.itens.find(({ kind }) => kind === "workspace")?.loaded_at).toBeTruthy();
  });
  await dados.aguardarClickUp();
}

interface Operacao {
  status: string;
  reason: string | null;
  seal: string | null;
  version: number;
}
const operacaoDe = async (dados: DadosDoMac, id: string) =>
  (await dados.consultar("detalheDaOperacao", { id })) as Operacao;

/** Sem resposta, a conta descansa um minuto e só então confere na origem. */
async function conferidoNaOrigem(
  dados: DadosDoMac,
  relogio: ReturnType<typeof agenda>,
  id: string,
) {
  await ateQue(async () => {
    expect(await operacaoDe(dados, id)).toMatchObject({ status: "uncertain" });
  });
  await dados.aguardarClickUp();
  relogio.passar(60_000);
  await ateQue(async () => {
    expect(await operacaoDe(dados, id)).toMatchObject({ status: "done" });
  });
}

/** Relê a tarefa no ClickUp e propõe concluir, como a tela faz. */
async function proporConclusao(dados: DadosDoMac) {
  const { id, version } = await tarefa(dados, "Tarefa 1");
  // O `seen` é o que a tela manda: sem ele o comando é recusado.
  expect(
    await enviar(dados, "conferirTarefaClickUp", id, version, {
      check: { seen: null, next: { requested: true } },
    }),
  ).toMatchObject({ result: "applied" });
  await ateQue(async () => {
    expect(await dados.consultar("alteracaoClickUp", { tarefa: id })).toMatchObject({
      falha: null,
      lida: true,
    });
  });
  const proposta = operacao("proporAlteracaoClickUp", crypto.randomUUID(), null, {
    task_id: { next: id },
    status: { next: "complete" },
  });
  expect(await dados.enviar(proposta)).toMatchObject({ result: "applied" });
  return proposta.entity_id;
}

async function confirmar(dados: DadosDoMac, id: string) {
  const { seal, version } = await operacaoDe(dados, id);
  const recibo = await enviar(dados, "confirmarOperacao", id, version, {
    status: { seen: "proposed", next: "confirmed" },
    seal: { seen: seal, next: seal },
    expired: { seen: false, next: false },
  });
  expect(recibo).toMatchObject({ result: "applied" });
}

const desconectar = async (dados: DadosDoMac) => {
  const [conta] = (await contas(dados)).conexoes;
  if (!conta) throw new Error("Sem conta.");
  return enviar(dados, "desconectarServico", conta.id, conta.version, {
    connected: { seen: true, next: false },
  });
};

type Mac = ReturnType<typeof aparelho>;
const guardado = (mac: Mac) => mac.disco.conteudo();
const copiar = (linhas: ReturnType<typeof guardado>, trocar = (texto: string) => texto) =>
  linhas.map(([id, valor]) => [id, JSON.parse(trocar(valor))] as const) as never;
const criar = async (dados: DadosDoMac, comando: string, campos: Record<string, unknown>) => {
  const id = crypto.randomUUID();
  const mudancas = Object.fromEntries(Object.entries(campos).map(([n, next]) => [n, { next }]));
  expect(await enviar(dados, comando, id, null, mudancas as never)).toMatchObject({
    result: "applied",
  });
  return id;
};
async function achados(dados: DadosDoMac, termo: string) {
  for (let vez = 0; vez < 200; vez++) {
    const r = (await dados.consultar("buscar", { termo })) as {
      preparando: boolean;
      grupos: { itens: { id: string }[] }[];
    };
    if (!r.preparando) return r.grupos.flatMap(({ itens }) => itens.map(({ id }) => id)).sort();
  }
  throw new Error("A busca não terminou.");
}
const fila = async (dados: DadosDoMac) =>
  (
    (await dados.consultar("proximasNotificacoes")) as { notificacoes: { item: string }[] }
  ).notificacoes
    .map(({ item }) => item)
    .sort();
const avisar = async (dados: DadosDoMac, id: string) =>
  expect(
    await enviar(dados, "marcarAviso", id, null, {
      item_type: { next: "tarefa" },
      lead: { next: "na_hora" },
      hour: { next: "15:00" },
    }),
  ).toMatchObject({ result: "applied" });

it("três sincronias não mexem no que é local, nem repetem busca e aviso", { timeout: 60_000 }, async () => {
  pararORelogio();
  const { simulado, mac, relogio, dados } = montar(3);
  const dia = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  const minha = await criar(dados, "criarTarefa", {
    title: "Tarefa 1",
    description: "só deste Mac",
    due_on: dia,
  });
  const conta = await criar(dados, "criarContaAPagar", {
    name: "Tarefa 1 da oficina",
    amount_cents: 100,
    due_on: dia,
    alert_time: null,
  });
  simulado.mudar(CHAVE, "t1", { due_date: Date.now() + 3 * 86_400_000 });
  const { conexao } = await conectar(dados);
  await trazido(dados, conexao);
  const trazida = (await tarefas(dados)).find(
    ({ title, source }) => title === "Tarefa 1" && source,
  ) as Linha;
  await avisar(dados, minha);
  await avisar(dados, trazida.id);
  await enviar(dados, "salvarAnotacaoClickUp", trazida.id, 1, {
    text: { seen: "", next: "só minha" },
  });
  const locais = () =>
    guardado(mac).filter(([id, v]) => [minha, conta].some((um) => `${id}${v}`.includes(um)));
  const antes = locais();
  expect(antes.length).toBeGreaterThan(2);
  const esperados = [minha, trazida.id].sort();
  const busca = await achados(dados, "Tarefa 1");
  expect(busca).toEqual(expect.arrayContaining(esperados));
  expect(new Set(busca).size).toBe(busca.length);

  for (const vez of [1, 2, 3]) {
    const de = (await tarefas(dados)).find(({ id }) => id === trazida.id)?.due_on;
    simulado.mudar(CHAVE, "t1", { due_date: Date.now() + (3 + vez) * 86_400_000 });
    relogio.passar(QUINZE_MINUTOS);
    await ateQue(async () => {
      const agora = (await tarefas(dados)).find(({ id }) => id === trazida.id)?.due_on;
      expect(agora).not.toBe(de);
    });
    await trazido(dados, conexao);
    expect(locais()).toEqual(antes);
    expect(await tarefas(dados)).toHaveLength(4);
    expect(await achados(dados, "Tarefa 1")).toEqual(busca);
    expect(await fila(dados)).toEqual(esperados);
  }
  const copia = aparelho(copiar(guardado(mac))).abrir({
    porta: portaDeMentira(simulado).porta,
    agendar: agenda().agendar,
  });
  await copia.aguardarClickUp();
  expect(await fila(copia)).toEqual(esperados);
  expect(await achados(copia, "Tarefa 1")).toEqual(busca);
  expect(await dados.consultar("anotacaoClickUp", { tarefa: trazida.id })).toMatchObject({
    text: "só minha",
  });
});

/** O pior caso: a cópia volta no mesmo Mac, com a chave ainda no Chaveiro. */
it("cópia com envio pela metade, no mesmo Mac com a chave, não envia nada sozinha", { timeout: 90_000 }, async () => {
  pararORelogio();
  const { simulado, mac, swift, dados } = montar(3);
  const { conexao } = await conectar(dados);
  await trazido(dados, conexao);
  const id = await proporConclusao(dados);
  const proposta = guardado(mac);

  // Prende o envio no meio: é a cópia tirada com a operação em execução.
  let soltar = () => {};
  let preso = false;
  const pedir = swift.porta.pedir.bind(swift.porta);
  swift.porta.pedir = async (quem, pedido) => {
    if (pedido.metodo !== "GET") {
      preso = true;
      await new Promise<void>((seguir) => {
        soltar = seguir;
      });
    }
    return pedir(quem, pedido);
  };
  await confirmar(dados, id);
  await ateQue(() => expect(preso).toBe(true));
  const executando = guardado(mac);
  expect(simulado.escritas).toHaveLength(0);

  const casos: [string, never][] = [
    ["proposta", copiar(proposta)],
    ["em execução", copiar(executando)],
    ["confirmada", copiar(executando, (texto) => texto.replaceAll('"executing"', '"confirmed"'))],
  ];
  for (const [nome, linhas] of casos) {
    const relogio = agenda();
    const outro = aparelho(linhas).abrir({
      porta: { ...swift.porta, pedir },
      agendar: relogio.agendar,
    });
    await outro.consultar("listaDeTarefas");
    await outro.aguardarClickUp();
    for (const minutos of [1, 1, 5, 15, 60, 60]) {
      relogio.passar(minutos * 60_000);
      await outro.aguardarClickUp();
    }
    expect(simulado.escritas, nome).toHaveLength(0);
    expect((await operacaoDe(outro, id)).status, nome).not.toBe("done");
    expect(simulado.ler(CHAVE, "t1")?.status.status, nome).toBe("to do");
    expect(JSON.stringify(linhas), nome).not.toContain(CHAVE);
  }
  soltar();
  await ateQue(async () => {
    expect(await operacaoDe(dados, id)).toMatchObject({ status: "done" });
  });
  expect(simulado.escritas).toHaveLength(1);
});

it("confirmar duas vezes ao mesmo tempo envia uma vez só", { timeout: 60_000 }, async () => {
  const { simulado, dados } = montar(1);
  const { conexao } = await conectar(dados);
  await trazido(dados, conexao);
  const id = await proporConclusao(dados);
  const { seal, version } = await operacaoDe(dados, id);
  const mudancas = {
    status: { seen: "proposed", next: "confirmed" },
    seal: { seen: seal, next: seal },
    expired: { seen: false, next: false },
  };
  await Promise.all([1, 2, 3].map(() => enviar(dados, "confirmarOperacao", id, version, mudancas)));
  await ateQue(async () => {
    expect(await operacaoDe(dados, id)).toMatchObject({ status: "done" });
  });
  await dados.aguardarClickUp();
  expect(simulado.escritas).toHaveLength(1);
});
