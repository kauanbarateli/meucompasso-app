// @vitest-environment node
/** Só para medir: a busca com Biblioteca, Finanças, Avisos e primeira abertura juntos. */
import type { PortaDeDados } from "@app/cliente/dados";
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

async function medir(linhas: Linhas) {
  const um = aparelho(linhas);
  const corpo = "Anotação inventada sobre o **jardim** e a composteira.\n\n".repeat(30);
  for (let n = 0; n < 1000; n++)
    um.pasta.porFora.escrever(`Caderno ${n % 8}/Nota ${n}.md`, `${corpo}Fim da nota ${n}.\n`);
  const dados = um.abrir();
  await dados.consultar("contasDoMes", { mes: "2026-03" });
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
  return `preparo=${preparo} passadas=${passadas} | ${consultas.join(" ; ")}`;
}

/** O relatório do GitHub só mostra o motivo de quem cai: cada linha da medida sai por um caso. */
const saida: string[] = [];

it("mede a busca", { timeout: 600_000 }, async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
  const linhas = await semear();
  for (let rodada = 1; rodada <= 4; rodada++) saida.push(`r${rodada} ${await medir(linhas)}`);
});

for (let n = 0; n < 4; n++) {
  it(`linha ${n}`, () => {
    throw new Error(`JUNTA6 ${saida[n] ?? "sem medida"}`);
  });
}
