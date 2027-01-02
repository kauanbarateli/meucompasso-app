// @vitest-environment node
/** Só para medir: a busca com Biblioteca, Finanças, Avisos e primeira abertura juntos. */
import type { PortaDeDados } from "@app/cliente/dados";
import type { PortaDoClickUp } from "@app/clickup/contrato";
import { criarClickUpSimulado } from "@app/conectores/clickup/simulador";
import { afterAll, it, vi } from "vitest";
import { ids } from "../local/pagina/dados.ts";
import { aparelho, enviar } from "./aparelho-de-teste.ts";

const AGORA = "2026-03-15T20:00:00Z";
const TERMOS = ["a", "manutencao 4321", "nada disso", "jardim", "adubo"];
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type Linhas = (readonly [string, never])[];

async function semear(): Promise<Linhas> {
  const semente = aparelho();
  const dados = semente.abrir();
  const novos = (campos: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(campos).map(([n, next]) => [n, { next }])) as never;
  const tarefa = ids.novo();
  const lancamento = ids.novo();
  const a = await enviar(
    dados,
    "criarTarefa",
    tarefa,
    null,
    novos({ title: "SEMENTE", description: "DESCRICAO", due_on: null }),
  );
  const b = await enviar(
    dados,
    "criarLancamento",
    lancamento,
    null,
    novos({
      kind: "saida",
      amount_cents: 500,
      occurred_on: "2026-03-15",
      description: "SEMENTE_DA_RAZAO",
      category: null,
      account_id: null,
      destination_id: null,
    }),
  );
  if (a.result !== "applied" || b.result !== "applied") throw new Error("A semente não entrou.");
  const linhas = semente.disco.conteudo();
  const copias = (id: string, total: number, trocas: (n: number) => [string, string][]) => {
    const [chave, valor] = linhas.find(
      ([nome]) => nome.startsWith("copia.") && nome.endsWith(`~${id}`),
    ) as [string, string];
    return Array.from({ length: total }, (_, n) => {
      const outro = ids.novo();
      let linha = valor.replaceAll(id, outro);
      for (const [de, para] of trocas(n)) linha = linha.replace(de, para);
      return [chave.replace(id, outro), JSON.parse(linha)] as const;
    });
  };
  return [
    ...linhas.map(([nome, texto]) => [nome, JSON.parse(texto)] as const),
    ...copias(tarefa, 9999, (n) => [
      ["SEMENTE", `Tarefa inventada ${n} de manutenção`],
      ["DESCRICAO", "Revisar a calha, a irrigação e o portão antes das chuvas."],
    ]),
    ...copias(lancamento, 999, (n) => [["SEMENTE_DA_RAZAO", `Adubo inventado ${n}`]]),
  ] as Linhas;
}

const buscar = (dados: PortaDeDados, termo: string) =>
  dados.consultar("buscar", { termo }) as Promise<{ preparando: boolean }>;

const CHAVE = "pk_1_SINTETICA_FALSA";
function portaCom(quantas: number): PortaDoClickUp {
  const simulado = criarClickUpSimulado();
  simulado.registrar(CHAVE, {
    workspace: "900",
    identidade: "101",
    membrosDoEspaco: [{ id: 101, username: "Pessoa Sintética" }],
    spaces: [{ id: "sp1", name: "Produto" }],
    folders: {},
    lists: { sp1: [{ id: "l1", name: "Entregas" }] },
    tasks: Array.from({ length: quantas }, (_, n) => ({
      id: `t${n}`,
      name: `Jardim trazido ${n}`,
      description: "",
      space: { id: "sp1" },
      list: { id: "l1" },
      status: { status: "to do", type: "open" },
      assignees: [{ id: "101" }],
    })),
  });
  const chamar = async (pedido: { metodo: string; caminho: string; corpo: string | null }) => {
    const r = await simulado.transportar(
      new Request(`https://api.clickup.com${pedido.caminho}`, {
        method: pedido.metodo,
        headers: { authorization: CHAVE },
        ...(pedido.corpo !== null && { body: pedido.corpo }),
      }),
    );
    return {
      situacao: "resposta" as const,
      status: r.status,
      corpo: await r.text(),
      retryAfter: null,
      rateLimitReset: null,
    };
  };
  return {
    conectar: () => chamar({ metodo: "GET", caminho: "/api/v2/user", corpo: null }),
    desconectar: async () => {},
    pedir: (_conta, pedido) => chamar(pedido),
  };
}

async function medir(linhas: Linhas, trazidas: number) {
  const um = aparelho(linhas);
  const corpo = "Anotação inventada sobre o **jardim** e a composteira.\n\n".repeat(30);
  for (let n = 0; n < 1000; n++)
    um.pasta.porFora.escrever(`Caderno ${n % 8}/Nota ${n}.md`, `${corpo}Fim da nota ${n}.\n`);
  const dados = um.abrir(
    trazidas
      ? { porta: portaCom(trazidas), agendar: (em, fazer) => void (em === 0 && setTimeout(fazer, 0)) }
      : undefined,
  );
  const abriu = performance.now();
  await dados.consultar("contasDoMes", { mes: "2026-03" });
  const abertura = Math.round(performance.now() - abriu);
  let carga = 0;
  if (trazidas) {
    const de = performance.now();
    await dados.conectarPorChave({
      servico: "clickup",
      chave: CHAVE,
      permissoes: ["consultar_tarefas"],
      trazer: true,
    });
    await vi.waitFor(
      async () => {
        const { tarefas } = (await dados.consultar("tarefasClickUp")) as { tarefas: unknown[] };
        if (tarefas.length < trazidas) throw new Error(`${tarefas.length} trazidas`);
      },
      { timeout: 120_000, interval: 250 },
    );
    await dados.aguardarClickUp();
    carga = Math.round(performance.now() - de);
  }
  const deLista = performance.now();
  await dados.consultar("listaDeTarefas");
  const lista = Math.round(performance.now() - deLista);
  const inicio = performance.now();
  const passadas: number[] = [];
  for (let vez = 0; vez < 200; vez++) {
    const de = performance.now();
    const { preparando } = await buscar(dados, "composteira");
    passadas.push(Math.round(performance.now() - de));
    if (!preparando) break;
  }
  const preparo = Math.round(performance.now() - inicio);
  const consultas: string[] = [];
  for (const termo of TERMOS) {
    const vezes: number[] = [];
    for (let vez = 0; vez < 7; vez++) {
      const de = performance.now();
      await buscar(dados, termo);
      vezes.push(performance.now() - de);
    }
    vezes.sort((a, b) => a - b);
    consultas.push(`${termo}=${Math.round(vezes[3] as number)}/${Math.round(vezes[6] as number)}`);
  }
  return `trazidas=${trazidas} abertura=${abertura} carga=${carga} lista=${lista} preparo=${preparo} passadas=${passadas} | ${consultas.join(" ; ")}`;
}

/** O relatório do GitHub só mostra o motivo de quem cai: cada linha da medida sai por um caso. */
const saida: string[] = [];

it("mede a busca", { timeout: 600_000 }, async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
  const linhas = await semear();
  for (let rodada = 1; rodada <= 4; rodada++) saida.push(`r${rodada} ${await medir(linhas, rodada > 2 ? 1000 : 0)}`);
});

for (let n = 0; n < 4; n++) {
  it(`linha ${n}`, () => {
    throw new Error(`JUNTA7 ${saida[n] ?? "sem medida"}`);
  });
}
