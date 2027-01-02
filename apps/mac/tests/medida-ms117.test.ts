// @vitest-environment node
/** Só para medir a MS-117: a busca da base e a do ramo, alternadas, na mesma máquina. */
import { Session } from "node:inspector/promises";
import type { PortaDeDados } from "@app/cliente/dados";
import { afterAll, it, vi } from "vitest";

const AGORA = "2026-03-15T20:00:00Z";
const TERMOS = ["a", "manutencao 4321", "nada disso", "jardim", "adubo"];
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function montar(versao: "antes" | "depois") {
  vi.resetModules();
  vi.unstubAllGlobals();
  if (versao === "antes") {
    vi.doMock("@app/busca/local", () => import("../../../modules/busca/local-antes.ts"));
  } else vi.doUnmock("@app/busca/local");
  const { aparelho, enviar } = await import("./aparelho-de-teste.ts");
  const { ids } = await import("../local/pagina/dados.ts");
  return { aparelho, enviar, ids };
}

type Linhas = (readonly [string, never])[];

async function semear(): Promise<Linhas> {
  const { aparelho, enviar, ids } = await montar("depois");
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
  dados.consultar("buscar", { termo }) as Promise<{
    preparando: boolean;
    grupos: { tipo: string; mais: boolean; itens: unknown[] }[];
  }>;

async function aberto(versao: "antes" | "depois", linhas: Linhas) {
  const { aparelho } = await montar(versao);
  const um = aparelho(linhas);
  const corpo = "Anotação inventada sobre o **jardim** e a composteira.\n\n".repeat(30);
  for (let n = 0; n < 1000; n++) {
    um.pasta.porFora.escrever(`Caderno ${n % 8}/Nota ${n}.md`, `${corpo}Fim da nota ${n}.\n`);
  }
  const dados = um.abrir();
  // A repetição de Finanças roda ao abrir: não entra na conta.
  await dados.consultar("contasDoMes", { mes: "2026-03" });
  return dados;
}

async function medir(versao: "antes" | "depois", linhas: Linhas) {
  const dados = await aberto(versao, linhas);
  const inicio = performance.now();
  const passadas: number[] = [];
  for (let vez = 0; vez < 200; vez++) {
    const de = performance.now();
    const resposta = await buscar(dados, "composteira");
    passadas.push(Math.round(performance.now() - de));
    if (!resposta.preparando) break;
  }
  const preparo = Math.round(performance.now() - inicio);
  const consultas: Record<string, [number, number]> = {};
  const respostas: string[] = [];
  for (const termo of TERMOS) {
    const vezes: number[] = [];
    let ultima: unknown;
    for (let vez = 0; vez < 7; vez++) {
      const de = performance.now();
      ultima = await buscar(dados, termo);
      vezes.push(performance.now() - de);
    }
    respostas.push(JSON.stringify(ultima));
    vezes.sort((a, b) => a - b);
    consultas[termo] = [Math.round(vezes[3] as number), Math.round(vezes[6] as number)];
  }
  return { preparo, passadas, consultas, respostas: respostas.join("\n") };
}

/** O relatório do GitHub só mostra o motivo de quem cai: cada linha da medida sai por um caso. */
const saida: string[] = [];
const dizer = (linha: string) => saida.push(linha);

it("mede antes e depois", { timeout: 900_000 }, async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
  const linhas = await semear();
  const iguais: boolean[] = [];
  for (let rodada = 1; rodada <= 3; rodada++) {
    const antes = await medir("antes", linhas);
    const depois = await medir("depois", linhas);
    for (const [versao, medida] of [
      ["antes", antes],
      ["depois", depois],
    ] as const) {
      const { preparo, passadas, consultas } = medida;
      const termos = Object.entries(consultas).map(([t, [meio, pior]]) => `${t}=${meio}/${pior}`);
      dizer(`r${rodada} ${versao} preparo=${preparo} passadas=${passadas} | ${termos.join(" ; ")}`);
    }
    // Os identificadores das notas saem do caminho e os dos registros são os mesmos nas duas.
    iguais.push(antes.respostas === depois.respostas);
  }
  dizer(`respostas iguais ${JSON.stringify(iguais)}`);

  // Onde o tempo vai, só no ramo e fora da medida.
  const dados = await aberto("depois", linhas);
  while ((await buscar(dados, "composteira")).preparando);
  const sessao = new Session();
  sessao.connect();
  await sessao.post("Profiler.enable");
  await sessao.post("Profiler.start");
  for (let vez = 0; vez < 15; vez++) await buscar(dados, "manutencao 4321");
  const { profile } = await sessao.post("Profiler.stop");
  sessao.disconnect();
  const proprio = new Map<number, number>();
  profile.samples?.forEach((no, i) => {
    proprio.set(no, (proprio.get(no) ?? 0) + (profile.timeDeltas?.[i] ?? 0));
  });
  const porFuncao = new Map<string, number>();
  for (const no of profile.nodes) {
    const { functionName, url, lineNumber } = no.callFrame;
    const nome = `${functionName || "(anônima)"} ${url.split("/").slice(-3).join("/")}:${lineNumber + 1}`;
    porFuncao.set(nome, (porFuncao.get(nome) ?? 0) + (proprio.get(no.id) ?? 0));
  }
  for (const [nome, us] of [...porFuncao].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
    dizer(`perfil ${Math.round(us / 15000)}ms ${nome}`);
  }
});

for (let n = 0; n < 34; n++) {
  it(`linha ${String(n).padStart(2, "0")}`, () => {
    const linha = saida[n];
    if (linha) throw new Error(`MS117 ${linha}`);
  });
}
