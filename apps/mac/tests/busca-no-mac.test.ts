// @vitest-environment node
/** A busca do app local: o que ela acha, o que nunca mostra e quanto demora. */
import { respostaDaBusca, respostaDosRecentes } from "@app/busca/contrato";
import { ordenar, palavrasDoTermo } from "@app/busca/dominio";
import { montarAreaDeBusca } from "@app/busca/local";
import type { PortaDeDados } from "@app/cliente/dados";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ids } from "../local/pagina/dados.ts";
import { aparelho, enviar } from "./aparelho-de-teste.ts";

const AGORA = "2026-03-15T20:00:00Z";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const buscar = async (dados: PortaDeDados, termo: string, grupo?: string) =>
  respostaDaBusca.parse(await dados.consultar("buscar", { termo, ...(grupo && { grupo }) }));

/** Pergunta como a tela: de novo enquanto a busca disser que está se preparando. */
async function buscarPronta(dados: PortaDeDados, termo: string, grupo?: string) {
  for (let vez = 0; vez < 200; vez++) {
    const resposta = await buscar(dados, termo, grupo);
    if (!resposta.preparando) return resposta;
  }
  throw new Error("A busca não terminou de se preparar.");
}

const achados = async (dados: PortaDeDados, termo: string) =>
  (await buscarPronta(dados, termo)).grupos.flatMap(({ tipo, itens }) =>
    itens.map((item) => ({
      tipo,
      id: item.id,
      titulo: item.titulo.map(({ texto }) => texto).join(""),
      trecho: item.trecho.map(({ texto }) => texto).join(""),
      destaques: [...item.titulo, ...item.trecho].filter((p) => p.destaque).map((p) => p.texto),
      origem: item.origem,
      semana: item.semana,
    })),
  );

const recentes = async (dados: PortaDeDados) =>
  respostaDosRecentes.parse(await dados.consultar("buscasRecentes")).itens;

const abrir = (dados: PortaDeDados, record_type: string, record_id: string) =>
  enviar(dados, "registrarAbertura", ids.novo(), null, {
    record_type: { next: record_type },
    record_id: { next: record_id },
  });

async function criar(dados: PortaDeDados, comando: string, changes: Record<string, unknown>) {
  const id = ids.novo();
  const recibo = await enviar(
    dados,
    comando,
    id,
    null,
    Object.fromEntries(Object.entries(changes).map(([campo, next]) => [campo, { next }])) as never,
  );
  expect(recibo).toMatchObject({ result: "applied" });
  return id;
}

const tarefa = (dados: PortaDeDados, title: string, description = "") =>
  criar(dados, "criarTarefa", { title, description, due_on: null });

const evento = (dados: PortaDeDados, title: string, location = "") =>
  criar(dados, "criarEvento", {
    title,
    category: "work",
    location,
    description: "",
    quando: {
      schedule: {
        date: "2026-03-20",
        time: "09:00",
        time_zone: "America/Fortaleza",
        duration_minutes: 60,
      },
      recurrence: null,
    },
  });

async function curso(dados: PortaDeDados, name: string) {
  const id = ids.novo();
  const state = JSON.stringify({
    name,
    project_id: null,
    notebook_id: null,
    subjects: [
      {
        id: ids.novo(),
        name: "Matéria inventada",
        subject: "",
        status: "a_comecar",
        icon: "book",
        exam_name: "Prova",
        exam_on: "2026-06-01",
        lessons: [{ id: ids.novo(), name: "Aula 1", minutes: 30, completed: false }],
      },
    ],
  });
  expect(
    await enviar(dados, "aceitarCurso", id, null, {
      state: { next: state },
      notebook_name: { next: null },
    }),
  ).toMatchObject({ result: "applied" });
  return id;
}

describe("busca no app local", () => {
  it("acha sem acento nos seis tipos e aponta para o original", async () => {
    const um = aparelho();
    um.pasta.porFora.escrever("Jardim/Poda.md", "A **pitangueira** pede irrigação leve.");
    const dados = um.abrir();
    const daTarefa = await tarefa(dados, "Comprar mangueira", "para a irrigação");
    const doProjeto = await criar(dados, "criarProjeto", { name: "Irrigação da horta" });
    const doEvento = await evento(dados, "Visita técnica", "Estufa de irrigação");
    const doHabito = await criar(dados, "criarHabito", {
      name: "Conferir irrigação",
      weekly_target: 3,
      icon: "target",
    });
    const doCurso = await curso(dados, "Irrigação por gotejamento");

    const lidos = await achados(dados, "IRRIGAC");
    expect(lidos.map(({ tipo }) => tipo)).toEqual([
      "tarefa",
      "nota",
      "projeto",
      "compromisso",
      "habito",
      "curso",
    ]);
    expect(lidos.map(({ id }) => id)).toEqual([
      daTarefa,
      expect.any(String),
      doProjeto,
      doEvento,
      doHabito,
      doCurso,
    ]);
    expect(lidos[1]).toMatchObject({
      titulo: "Poda",
      origem: "Jardim",
      trecho: "A pitangueira pede irrigação leve.",
      destaques: ["irrigaç"],
    });
    expect(lidos[3]?.semana).toBe("2026-03-20");
    const { grupos } = await buscarPronta(dados, "irrigacao");
    expect(grupos.map(({ destino }) => destino)).toEqual([
      { tela: "/tarefas", parametro: "tarefa" },
      { tela: "/notas", parametro: "nota" },
      { tela: "/projetos", parametro: "projeto" },
      { tela: "/agenda", parametro: "compromisso" },
      { tela: "/habitos", parametro: "habito" },
      { tela: "/estudos", parametro: "curso" },
    ]);
  });

  it("não mostra o que está excluído", async () => {
    const um = aparelho();
    um.pasta.porFora.escrever(".excluidas/Rascunho.md", "lanterna antiga");
    const dados = um.abrir();
    const daTarefa = await tarefa(dados, "Trocar a lanterna");
    const doEvento = await evento(dados, "Passeio de lanterna");
    const doProjeto = await criar(dados, "criarProjeto", { name: "Lanterna de papel" });
    expect(await achados(dados, "lanterna")).toHaveLength(3);

    await enviar(dados, "excluirTarefa", daTarefa, 1, {});
    await enviar(dados, "excluirEvento", doEvento, 1, { excluido: { seen: false, next: true } });
    await enviar(dados, "excluirProjeto", doProjeto, 1, {});
    expect(await achados(dados, "lanterna")).toEqual([]);
  });

  it("acompanha a nota que muda por fora", async () => {
    const um = aparelho();
    um.pasta.porFora.escrever("Lista.md", "sementes de coentro");
    const dados = um.abrir();
    expect(await achados(dados, "coentro")).toHaveLength(1);

    um.pasta.porFora.escrever("Lista.md", "sementes de manjericão");
    expect(await achados(dados, "coentro")).toEqual([]);
    expect(await achados(dados, "manjericao")).toHaveLength(1);

    um.pasta.porFora.apagar("Lista.md");
    expect(await achados(dados, "manjericao")).toEqual([]);
  });

  it("mostra no trecho o achado que está no fim de uma nota longa", async () => {
    const um = aparelho();
    um.pasta.porFora.escrever("Longa.md", `${"terra adubada ".repeat(2000)}e no fim um girassol.`);
    const [nota] = await achados(um.abrir(), "girass");
    expect(nota?.trecho).toMatch(/^….*um girassol\.$/);
    expect(nota?.destaques).toEqual(["girass"]);
  });

  it("casa e ordena como o serviço", async () => {
    const dados = aparelho().abrir();
    const textos = [
      ["Orçamento do pátio", ""],
      ["Pátio", "orçamento: revisar"],
      ["orcamento_final.v2", "patio"],
      ["Reorçamento", "pátio"],
      ["Decomposto: orc\u0327amento", "PA\u0301TIO"],
      ["Sem relação", "nada aqui"],
    ] as const;
    const itens = [];
    for (const [titulo, texto] of textos) {
      const id = await tarefa(dados, titulo, texto);
      itens.push({ id, titulo, texto, origem: null, mudadoEm: "2026-03-15T20:00:00.000Z" });
    }
    for (const termo of ["orcamento", "orç pát", "v2", "patio orc", "çamento"]) {
      const esperado = ordenar(itens, palavrasDoTermo(termo)).map(({ id }) => id);
      expect((await achados(dados, termo)).map(({ id }) => id)).toEqual(esperado);
    }
  });

  it("mostra cinco por grupo, e cinquenta no grupo pedido", async () => {
    const dados = aparelho().abrir();
    for (let n = 0; n < 7; n++) await tarefa(dados, `Vaso ${n}`);
    const [curto] = (await buscar(dados, "vaso")).grupos;
    expect(curto).toMatchObject({ mais: true });
    expect(curto?.itens).toHaveLength(5);
    const [longo] = (await buscar(dados, "vaso", "tarefa")).grupos;
    expect(longo).toMatchObject({ mais: false });
    expect(longo?.itens).toHaveLength(7);
    expect((await buscar(dados, " ... ")).grupos).toEqual([]);
  });

  it("guarda só o que foi aberto, nunca o que foi digitado", async () => {
    const um = aparelho();
    um.pasta.porFora.escrever("Receita.md", "bolo de fubá\n\numa pitada de erva-doce");
    const dados = um.abrir();
    const daTarefa = await tarefa(dados, "Assar o bolo");
    expect(await achados(dados, "pitada")).toHaveLength(1);
    await buscarPronta(dados, "xilofonista");
    const noBanco = JSON.stringify(um.disco.conteudo());
    expect(noBanco).not.toContain("xilofonista");
    // O texto da nota é lido para procurar, e não entra no banco.
    expect(noBanco).not.toContain("pitada");

    const daNota = (await achados(dados, "fuba"))[0]?.id ?? "";
    expect(await abrir(dados, "tarefa", daTarefa)).toMatchObject({ result: "applied" });
    vi.setSystemTime(new Date("2026-03-15T20:01:00Z"));
    expect(await abrir(dados, "nota", daNota)).toMatchObject({ result: "applied" });
    expect(await recentes(um.abrir())).toMatchObject([
      { tipo: "nota", grupo: "Notas", titulo: "Receita", id: daNota },
      { tipo: "tarefa", grupo: "Tarefas", titulo: "Assar o bolo", id: daTarefa },
    ]);

    await enviar(dados, "excluirTarefa", daTarefa, 1, {});
    expect(await recentes(dados)).toMatchObject([{ id: daNota }]);
    expect(await abrir(dados, "tarefa", daTarefa)).toMatchObject({
      result: "rejected",
      code: "registro_indisponivel",
    });
  });

  it("guarda os dez últimos abertos, sem repetir", async () => {
    const dados = aparelho().abrir();
    const feitas: string[] = [];
    for (let n = 0; n < 12; n++) {
      vi.setSystemTime(new Date(Date.parse(AGORA) + n * 1000));
      const id = await tarefa(dados, `Item ${n}`);
      feitas.push(id);
      await abrir(dados, "tarefa", id);
    }
    vi.setSystemTime(new Date(Date.parse(AGORA) + 60_000));
    await abrir(dados, "tarefa", feitas[5] as string);
    const lidos = (await recentes(dados)).map(({ id }) => id);
    expect(lidos).toHaveLength(10);
    expect(lidos.slice(0, 2)).toEqual([feitas[5], feitas[11]]);
    expect(new Set(lidos).size).toBe(10);
  });

  it("recusa o Cofre como fonte", () => {
    expect(() =>
      montarAreaDeBusca([
        {
          modulo: "cofre",
          tipo: "segredo",
          nome: "Cofre",
          destino: { tela: "/cofre", parametro: "item" },
          listar: () => [],
        },
      ]),
    ).toThrow("Cofre");
  });

  it("responde depressa com 10 mil tarefas e mil notas", { timeout: 300_000 }, async () => {
    const semente = aparelho();
    const id = await tarefa(semente.abrir(), "SEMENTE", "DESCRICAO");
    const linhas = semente.disco.conteudo();
    const [chave, valor] = linhas.find(([nome]) => nome === `copia.tarefa~${id}`) as [
      string,
      string,
    ];
    const muitas = Array.from({ length: 9999 }, (_, n) => {
      const outro = ids.novo();
      const linha = valor
        .replaceAll(id, outro)
        .replace("SEMENTE", `Tarefa inventada ${n} de manutenção`)
        .replace("DESCRICAO", "Revisar a calha, a irrigação e o portão antes das chuvas.");
      return [chave.replace(id, outro), JSON.parse(linha)] as const;
    });
    const um = aparelho([
      ...linhas.map(([nome, texto]) => [nome, JSON.parse(texto)] as const),
      ...muitas,
    ]);
    const corpo = "Anotação inventada sobre o **jardim** e a composteira.\n\n".repeat(30);
    for (let n = 0; n < 1000; n++) {
      um.pasta.porFora.escrever(`Caderno ${n % 8}/Nota ${n}.md`, `${corpo}Fim da nota ${n}.\n`);
    }
    const dados = um.abrir();

    // A pasta se lê sem erro: é o que a busca precisa para achar as notas.
    await expect(dados.consultar("notas")).resolves.toBeDefined();
    let inicio = performance.now();
    const primeira = await buscarPronta(dados, "composteira");
    const preparo = performance.now() - inicio;
    expect(primeira.grupos).toMatchObject([{ tipo: "nota", mais: true }]);
    expect(primeira.incompleta).toBe(false);

    const medidas: Record<string, number> = { preparo: Math.round(preparo) };
    // O pior caso casa com tudo; os outros, com pouco e com nada.
    for (const termo of ["a", "manutencao 4321", "nada disso"]) {
      const vezes: number[] = [];
      for (let vez = 0; vez < 7; vez++) {
        inicio = performance.now();
        await buscarPronta(dados, termo);
        vezes.push(performance.now() - inicio);
      }
      medidas[termo] = Math.round(vezes.sort((a, b) => a - b)[3] as number);
    }
    console.log(`BUSCA 10000 tarefas, 1000 notas (ms, mediana): ${JSON.stringify(medidas)}`);
    expect((await achados(dados, "manutencao 4321"))[0]?.titulo).toContain("4321");
    // Folga para a máquina de teste; a medida de verdade é a impressa acima.
    for (const termo of ["a", "manutencao 4321", "nada disso"]) {
      expect(medidas[termo]).toBeLessThan(1500);
    }
  });
});
