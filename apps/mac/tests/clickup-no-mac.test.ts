// @vitest-environment node
/** O ClickUp do app local inteiro, sobre um ClickUp de faz de conta e um Chaveiro de memória. */
import {
  FORMATO_DA_CHAVE_DO_CLICKUP,
  type PedidoAoClickUp,
  type PortaDoClickUp,
  type RespostaDaPorta,
} from "@app/clickup/contrato";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { respostaContas } from "@app/conexoes/contrato";
import { FORMATO_DA_CHAVE_DO_CLICKUP as FORMATO_EM_CONEXOES } from "@app/conexoes/local";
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

describe("ClickUp no app local", { timeout: 30_000 }, () => {
  it("não pede nada ao ClickUp antes de conectar e, sem a porta, não oferece o serviço", async () => {
    const { simulado, swift, dados } = montar();
    await dados.aguardarClickUp();
    expect(await contas(dados)).toMatchObject({
      servicos: [{ servico: "clickup", entrada: "chave" }],
      conexoes: [],
    });
    expect(simulado.quantidadeDePedidos()).toBe(0);
    expect(swift.pedidos).toEqual([]);
    expect(await contas(aparelho().abrir())).toMatchObject({ servicos: [], conexoes: [] });
  });

  it("traz todas as páginas e atualizar não duplica nem apaga a anotação", async () => {
    const { simulado, swift, relogio, dados } = montar(230);
    pararORelogio();
    const { conexao } = await conectar(dados);
    await trazido(dados, conexao);

    const primeira = await tarefas(dados);
    expect(primeira).toHaveLength(230);
    expect(primeira[0]?.source).toMatchObject({
      id: "clickup",
      space: "Produto",
      list: "Entregas",
    });
    expect(swift.pedidos.filter(({ caminho }) => caminho.includes("page=2"))).toHaveLength(1);
    const um = await tarefa(dados, "Tarefa 1");
    await enviar(dados, "salvarAnotacaoClickUp", um.id, 1, {
      text: { seen: "", next: "só minha" },
    });

    simulado.mudar(CHAVE, "t1", { due_date: Date.parse("2027-02-01T02:00:00Z") });
    relogio.passar(QUINZE_MINUTOS);
    await ateQue(async () => {
      expect((await tarefa(dados, "Tarefa 1")).due_on).toBe("2027-02-01");
    });
    await trazido(dados, conexao);
    const segunda = await tarefas(dados);
    expect(segunda.map(({ id }) => id).sort()).toEqual(primeira.map(({ id }) => id).sort());
    expect(await dados.consultar("anotacaoClickUp", { tarefa: um.id })).toMatchObject({
      text: "só minha",
    });
  });

  it("com zero tarefas fica conectado e sem nada na lista", async () => {
    const { dados } = montar(0);
    const { conexao } = await conectar(dados);
    await trazido(dados, conexao);
    expect(await tarefas(dados)).toEqual([]);
    expect(await catalogo(dados, conexao)).toMatchObject({ tarefas: 0, semResposta: false });
    expect(await dados.consultar("tarefasClickUp")).toMatchObject({
      conectado: true,
      tarefas: [],
    });
    expect((await contas(dados)).conexoes).toMatchObject([{ situacao: "conectado" }]);
  });

  it("espera o tempo que o ClickUp pede antes de continuar", async () => {
    const { simulado, relogio, dados } = montar();
    pararORelogio();
    const { conexao } = await dados.conectarPorChave({
      servico: "clickup",
      chave: CHAVE,
      permissoes: ["consultar_tarefas"],
    });
    simulado.limitarProxima(CHAVE, 120);
    await enviar(dados, "descobrirClickUp", crypto.randomUUID(), null, {
      connection_id: { next: conexao },
      trazer: { next: true },
    });
    await ateQue(async () => {
      expect(await catalogo(dados, conexao)).toMatchObject({ esperando: true });
    });
    await dados.aguardarClickUp();
    const pedidos = simulado.quantidadeDePedidos();
    expect(relogio.prazos()).toContain(120_000);

    relogio.passar(120_000);
    await trazido(dados, conexao);
    expect(simulado.quantidadeDePedidos()).toBeGreaterThan(pedidos);
    expect(await tarefas(dados)).toHaveLength(3);
  });

  it("recusa a chave errada sem guardar nada e sem repetir a chave no erro", async () => {
    const { simulado, swift, dados } = montar();
    const recusa = await conectar(dados, { chave: RECUSADA }).catch((erro: unknown) => erro);
    expect(recusa).toMatchObject({ codigo: "chave_recusada" });
    expect(String((recusa as Error).message)).not.toContain(RECUSADA);
    const pedidos = simulado.quantidadeDePedidos();
    await expect(conectar(dados, { chave: "isto não é chave" })).rejects.toMatchObject({
      codigo: "chave_invalida",
    });
    expect(simulado.quantidadeDePedidos()).toBe(pedidos);
    expect(swift.chaveiro.size).toBe(0);
    expect((await contas(dados)).conexoes).toEqual([]);
  });

  it("sem internet diz que não foi, mantém o que já tinha e continua quando a rede volta", async () => {
    const { swift, relogio, dados } = montar();
    pararORelogio();
    swift.estado.semInternet = true;
    await expect(conectar(dados)).rejects.toMatchObject({ codigo: "sem_internet" });
    expect(swift.chaveiro.size).toBe(0);

    swift.estado.semInternet = false;
    const { conexao } = await conectar(dados);
    await trazido(dados, conexao);

    swift.estado.semInternet = true;
    relogio.passar(QUINZE_MINUTOS);
    await ateQue(async () => {
      expect(await catalogo(dados, conexao)).toMatchObject({ semResposta: true });
    });
    await dados.aguardarClickUp();
    expect(await tarefas(dados)).toHaveLength(3);
    expect((await contas(dados)).conexoes).toMatchObject([{ situacao: "conectado" }]);

    swift.estado.semInternet = false;
    relogio.passar(60_000);
    await ateQue(async () => {
      expect(await catalogo(dados, conexao)).toMatchObject({ semResposta: false, cargas: [] });
    });
  });

  it("só envia depois de confirmar; sem internet nada sai e a pessoa confirma de novo", async () => {
    const { simulado, swift, dados } = montar();
    await trazido(dados, (await conectar(dados)).conexao);
    const id = await proporConclusao(dados);
    await dados.aguardarClickUp();
    expect(simulado.escritas).toEqual([]);

    swift.estado.semInternet = true;
    await confirmar(dados, id);
    await ateQue(async () => {
      expect(await operacaoDe(dados, id)).toMatchObject({
        status: "proposed",
        reason: "no_response",
      });
    });
    expect(simulado.escritas).toEqual([]);

    swift.estado.semInternet = false;
    await confirmar(dados, id);
    await ateQue(async () => {
      expect(await operacaoDe(dados, id)).toMatchObject({ status: "done" });
    });
    expect(simulado.escritas).toHaveLength(1);
  });

  it("perdida a resposta de um envio que gravou, confere na origem e não envia outra vez", async () => {
    const { simulado, relogio, dados } = montar();
    pararORelogio();
    await trazido(dados, (await conectar(dados)).conexao);
    const id = await proporConclusao(dados);
    simulado.falhar("grava_sem_responder");
    await confirmar(dados, id);
    await conferidoNaOrigem(dados, relogio, id);
    expect(simulado.escritas).toHaveLength(1);
    expect(simulado.ler(CHAVE, "t1")?.status.status).toBe("complete");
  });

  it("perdida a resposta de um envio que não gravou, termina em revisão sem repetir", async () => {
    const { simulado, relogio, dados } = montar();
    pararORelogio();
    await trazido(dados, (await conectar(dados)).conexao);
    const id = await proporConclusao(dados);
    simulado.falhar("nao_grava_sem_responder");
    await confirmar(dados, id);
    await ateQue(async () => {
      expect(await operacaoDe(dados, id)).toMatchObject({ status: "uncertain" });
    });
    // O primeiro minuto é o descanso da conta; os outros, o intervalo entre as conferências.
    for (const minutos of [1, 1, 5, 15, 60]) {
      const prazo = minutos * 60_000;
      await ateQue(async () => {
        await dados.aguardarClickUp();
        expect(relogio.prazos().some((em) => em <= prazo && em > prazo - 30_000)).toBe(true);
      });
      relogio.passar(prazo);
    }
    await ateQue(async () => {
      expect(await operacaoDe(dados, id)).toMatchObject({ status: "manual_review" });
    });
    expect(simulado.escritas).toHaveLength(1);
    const { version } = await operacaoDe(dados, id);
    expect(
      await enviar(dados, "reproporOperacao", id, version, {
        status: { seen: "manual_review", next: "proposed" },
      }),
    ).toMatchObject({ result: "rejected", code: "ainda_pode_concluir" });
  });

  it("numa cópia restaurada sem a chave, as tarefas voltam e a chave é pedida de novo", async () => {
    const { simulado, mac, dados } = montar();
    await trazido(dados, (await conectar(dados)).conexao);
    const pedidos = simulado.quantidadeDePedidos();

    const outro = portaDeMentira(simulado);
    const restaurado = mac.abrir({ porta: outro.porta, agendar: agenda().agendar });
    await ateQue(async () => {
      expect((await contas(restaurado)).conexoes).toMatchObject([
        { situacao: "precisa_reconectar", motivo: null },
      ]);
    });
    const guardadas = await tarefas(restaurado);
    expect(guardadas).toHaveLength(3);
    expect(guardadas.every(({ source }) => source?.outdated)).toBe(true);
    expect(simulado.quantidadeDePedidos()).toBe(pedidos);

    const [conta] = (await contas(restaurado)).conexoes;
    const { conexao } = await conectar(restaurado, { reconectar: conta?.id ?? "" });
    await trazido(restaurado, conexao);
    await ateQue(async () => {
      expect((await tarefas(restaurado)).some(({ source }) => source?.outdated)).toBe(false);
    });
    expect((await tarefas(restaurado)).map(({ id }) => id).sort()).toEqual(
      guardadas.map(({ id }) => id).sort(),
    );
  });

  it("desconectar apaga a chave, deixa as tarefas e para de chamar o ClickUp", async () => {
    const { simulado, swift, relogio, dados } = montar();
    pararORelogio();
    await trazido(dados, (await conectar(dados)).conexao);

    swift.estado.naoApaga = true;
    expect(await desconectar(dados)).toMatchObject({
      result: "rejected",
      code: "servico_indisponivel",
    });
    expect(swift.chaveiro.size).toBe(1);
    expect((await contas(dados)).conexoes).toHaveLength(1);

    swift.estado.naoApaga = false;
    expect(await desconectar(dados)).toMatchObject({ result: "applied" });
    expect(swift.chaveiro.size).toBe(0);
    expect((await contas(dados)).conexoes).toEqual([]);
    const pedidos = simulado.quantidadeDePedidos();
    relogio.passar(QUINZE_MINUTOS);
    await dados.aguardarClickUp();
    const ficaram = await tarefas(dados);
    expect(ficaram).toHaveLength(3);
    expect(ficaram.every(({ source }) => source?.outdated)).toBe(true);
    expect(simulado.quantidadeDePedidos()).toBe(pedidos);
  });

  it("a chave não fica no banco, nas respostas, nos recibos, nos pedidos nem no console", async () => {
    const escrito: unknown[] = [];
    const ouvidos = (["log", "info", "warn", "error", "debug"] as const).map((nivel) =>
      vi.spyOn(console, nivel).mockImplementation((...partes) => void escrito.push(partes)),
    );
    const { simulado, mac, swift, relogio, dados } = montar();
    pararORelogio();
    const recusa = await conectar(dados, { chave: RECUSADA }).catch((erro: Error) => erro.message);
    const conectada = await conectar(dados);
    await trazido(dados, conectada.conexao);
    const id = await proporConclusao(dados);
    simulado.falhar("grava_sem_responder");
    await confirmar(dados, id);
    await conferidoNaOrigem(dados, relogio, id);
    const um = await tarefa(dados, "Tarefa 2");
    const respostas = [
      recusa,
      conectada,
      await contas(dados),
      await catalogo(dados, conectada.conexao),
      await dados.consultar("tarefasClickUp"),
      await tarefas(dados),
      await dados.consultar("alteracaoClickUp", { tarefa: um.id }),
      await operacaoDe(dados, id),
      await desconectar(dados),
    ];
    const lugares = JSON.stringify([
      respostas,
      (await mac.disco.porta.carregar()).linhas,
      mac.disco.gravacoes,
      swift.pedidos,
      escrito,
    ]);
    for (const ouvido of ouvidos) ouvido.mockRestore();
    expect(lugares).toContain("Tarefa 2");
    expect(lugares).not.toContain("pk_");
    expect(lugares).not.toContain("SINTETICA");
    expect(lugares).not.toContain("RECUSADA_FALSA");
  });

  it("Conexões e ClickUp aceitam o mesmo formato de chave", () => {
    expect(FORMATO_EM_CONEXOES.source).toBe(FORMATO_DA_CHAVE_DO_CLICKUP.source);
  });
});

it("refaz busca e fila local ao mudar a seleção e perder a tarefa no ClickUp", async () => {
  pararORelogio();
  const { dados, simulado, relogio } = montar(1);
  simulado.mudar(CHAVE, "t1", { due_date: Date.now() + 3 * 86_400_000 });
  const { conexao } = await conectar(dados);
  await trazido(dados, conexao);
  const item = await tarefa(dados, "Tarefa 1");
  expect(
    await enviar(dados, "marcarAviso", item.id, null, {
      item_type: { next: "tarefa" },
      lead: { next: "na_hora" },
      hour: { next: "15:00" },
    }),
  ).toMatchObject({ result: "applied" });
  const check = async (count: number) => {
    const search = (await dados.consultar("buscar", { termo: "Tarefa 1" })) as {
      grupos: { itens: unknown[] }[];
    };
    const queue = (await dados.consultar("proximasNotificacoes")) as {
      notificacoes: { item: string }[];
    };
    expect(search.grupos.flatMap((group) => group.itens)).toHaveLength(count);
    expect(queue.notificacoes.map((row) => row.item)).toEqual(count ? [item.id] : []);
    expect(JSON.stringify({ search, queue })).not.toContain(CHAVE);
  };
  await check(1);
  for (const selected of [false, true]) {
    const data = (await dados.consultar("catalogoClickUp", { conexao })) as {
      itens: { kind: string; id: string; version: number; selected: boolean }[];
    };
    const list = data.itens.find((row) => row.kind === "list");
    if (!list) throw Error("Sem lista");
    expect(
      await enviar(dados, "escolherListaClickUp", list.id, list.version, {
        selected: { seen: list.selected, next: selected },
      }),
    ).toMatchObject({ result: "applied" });
    await ateQue(async () => expect(await tarefas(dados)).toHaveLength(Number(selected)));
    await dados.aguardarClickUp();
    await check(Number(selected));
  }
  simulado.mudar(CHAVE, "t1", { assignees: { rem: [PESSOA] } });
  relogio.passar(QUINZE_MINUTOS);
  await ateQue(async () => expect(await tarefas(dados)).toEqual([]));
  await check(0);
});
