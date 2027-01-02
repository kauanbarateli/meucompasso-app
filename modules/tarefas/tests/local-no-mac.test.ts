/** Tarefas gravadas no aparelho pelo executor comum, sem serviço. Só dados inventados. */
import { randomFillSync } from "node:crypto";
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { relogioControlado } from "@app/base/relogio";
import { fuso, instante } from "@app/base/tempo";
import { type Comando, criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import type { AreaLocal } from "@app/sync/area";
import { describe, expect, it } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { areaDeTarefas, montarAreaDeTarefas } from "../local.ts";

const DIA = 24 * 60 * 60 * 1000;

interface Linha {
  id: string;
  version: number;
  title: string;
  status: string;
  due_on: string | null;
  position?: string;
  completed_at?: string | null;
}

function aparelho(disco = armazemDoMac()) {
  // Segunda-feira, 11h em São Paulo.
  const relogio = relogioControlado(instante("2026-03-16T14:00:00Z"));
  const ids = criarGeradorDeIds({ relogio, preencherComAleatorios: randomFillSync });
  const abrir = (areas: readonly AreaLocal[] = [areaDeTarefas]) =>
    abrirDadosLocais({
      conta: "neste-mac",
      armazem: disco.porta,
      areas,
      relogio,
      fuso: () => fuso("America/Sao_Paulo"),
    });
  const enviar = (
    porta: PortaDeDados,
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) =>
    porta.enviar(
      criarOperacao({ command, entity_id, observed_version, changes }, { ids, relogio }),
    );
  async function criar(porta: PortaDeDados, campos: Record<string, unknown> = {}) {
    const id = ids.novo();
    const todos = { title: "Tarefa inventada", description: "", due_on: null, ...campos };
    const changes = Object.fromEntries(
      Object.entries(todos).map(([nome, next]) => [nome, { next }]),
    );
    const recibo = await enviar(porta, "criarTarefa", id, null, changes);
    expect(recibo).toMatchObject({ result: "applied", version: 1 });
    return id;
  }
  return { relogio, ids, disco, abrir, enviar, criar };
}

const lista = async (porta: PortaDeDados, status?: string) =>
  ((await porta.consultar("listaDeTarefas", status ? { status } : {})) as { tarefas: Linha[] })
    .tarefas;

const detalhe = async (porta: PortaDeDados, id: string) =>
  (await porta.consultar("detalheDaTarefa", { id })) as Linha & { description: string };

const tudo = async (porta: PortaDeDados) => ({
  lista: await lista(porta),
  excluidas: await lista(porta, "deleted"),
  hoje: await porta.consultar("tarefasDeHoje"),
  seuDia: await porta.consultar("tarefasDoSeuDia"),
});

const situacao = (de: string, para: string) => ({ status: { seen: de, next: para } });
const titulo = (de: string, para: string) => ({ title: { seen: de, next: para } });
const restauracao = { deleted: { seen: true, next: false } };

describe("Tarefas no aparelho", () => {
  it("aceita todos os comandos da tela e reabre com tudo", async () => {
    const { abrir, enviar, criar } = aparelho();
    const porta = abrir();
    const a = await criar(porta, { title: "Regar as plantas", due_on: "2026-03-16" });
    const b = await criar(porta, { title: "Revisar a lista", due_on: "2026-03-10" });
    const c = await criar(porta, { title: "Trocar a lâmpada" });
    const d = await criar(porta, { title: "Guardar as caixas" });

    const feito = async (recibo: Promise<{ result: string; version: number | null }>, v: number) =>
      expect(await recibo).toMatchObject({ result: "applied", version: v });

    await feito(enviar(porta, "editarTarefa", a, 1, titulo("Regar as plantas", "Regar")), 2);
    await feito(enviar(porta, "iniciarTarefa", a, 2, situacao("open", "in_progress")), 3);
    await feito(enviar(porta, "pausarTarefa", a, 3, situacao("in_progress", "paused")), 4);
    await feito(enviar(porta, "concluirTarefa", a, 4, situacao("paused", "done")), 5);
    expect((await detalhe(porta, a)).completed_at).toBe("2026-03-16T14:00:00.000Z");
    await feito(enviar(porta, "reabrirTarefa", a, 5, situacao("done", "open")), 6);
    expect(await detalhe(porta, a)).not.toHaveProperty("completed_at");
    await feito(enviar(porta, "cancelarTarefa", c, 1, situacao("open", "cancelled")), 2);

    const movimento = {
      board_move: {
        seen: null,
        next: { source_column: "open", column: "in_progress", before_id: null },
      },
    };
    await feito(enviar(porta, "moverTarefa", b, 1, movimento), 2);
    expect(await detalhe(porta, b)).toMatchObject({ status: "in_progress" });

    await feito(enviar(porta, "excluirTarefa", d, 1), 2);
    await feito(enviar(porta, "restaurarTarefa", d, 2, restauracao), 3);
    await feito(enviar(porta, "excluirTarefa", d, 3), 4);
    await feito(
      enviar(porta, "restaurarTarefaEditada", d, 4, {
        ...restauracao,
        ...titulo("Guardar as caixas", "Guardar no armário"),
        due_on: { seen: null, next: "2026-03-17" },
        due_time: { seen: null, next: "08:30" },
      }),
      5,
    );

    const antes = await tudo(porta);
    expect(antes.lista.map((tarefa) => [tarefa.title, tarefa.status])).toEqual([
      ["Revisar a lista", "in_progress"],
      ["Regar", "open"],
      ["Guardar no armário", "open"],
      ["Trocar a lâmpada", "cancelled"],
    ]);
    expect(antes.lista[0]?.position).toBeDefined();
    const reaberta = abrir();
    expect(await tudo(reaberta)).toEqual(antes);
    expect((await detalhe(reaberta, a)).title).toBe("Regar");
  });

  it("recusa pelas regras da área, sem gravar", async () => {
    const { abrir, ids, enviar, criar } = aparelho();
    const porta = abrir();
    const a = await criar(porta);
    expect(await enviar(porta, "pausarTarefa", a, 1, situacao("open", "paused"))).toMatchObject({
      result: "rejected",
    });
    const vazia = {
      title: { next: "" },
      description: { next: "" },
      due_on: { next: null },
    };
    expect(await enviar(porta, "criarTarefa", ids.novo(), null, vazia)).toMatchObject({
      result: "rejected",
      code: "invalido",
    });
    expect(await enviar(porta, "editarTarefa", ids.novo(), 1, titulo("a", "b"))).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
    expect(await lista(porta)).toHaveLength(1);
    expect((await detalhe(porta, a)).version).toBe(1);
  });

  it("não grava por cima com versão antiga", async () => {
    const { abrir, enviar, criar } = aparelho();
    const porta = abrir();
    const a = await criar(porta, { title: "Original" });
    await enviar(porta, "editarTarefa", a, 1, titulo("Original", "De outra janela"));

    expect(await enviar(porta, "editarTarefa", a, 1, titulo("Original", "A minha"))).toMatchObject({
      result: "conflict",
      version: 2,
      conflicts: [{ field: "title" }],
    });
    expect(await enviar(porta, "excluirTarefa", a, 1)).toMatchObject({ result: "conflict" });
    await enviar(porta, "excluirTarefa", a, 2);
    expect(
      await enviar(porta, "restaurarTarefaEditada", a, 2, {
        ...restauracao,
        ...titulo("Original", "A minha"),
        due_on: { seen: null, next: null },
        due_time: { seen: null, next: null },
      }),
    ).toMatchObject({ result: "conflict", code: "versao_antiga" });
    expect(await lista(porta, "deleted")).toMatchObject([{ title: "De outra janela" }]);
  });

  it("mostra as excluídas sem internet e as vence em 30 dias", async () => {
    const { abrir, relogio, enviar, criar } = aparelho();
    const porta = abrir();
    const a = await criar(porta, { title: "Vai e volta" });
    await enviar(porta, "excluirTarefa", a, 1);
    expect(await lista(porta)).toEqual([]);
    expect(await lista(porta, "deleted")).toMatchObject([{ id: a, version: 2 }]);
    await expect(detalhe(porta, a)).rejects.toMatchObject({ codigo: "nao_encontrado" });

    relogio.avancar(30 * DIA - 1);
    expect(await lista(abrir(), "deleted")).toHaveLength(1);
    relogio.avancar(1);
    expect(await lista(porta, "deleted")).toEqual([]);
    expect(await enviar(porta, "restaurarTarefa", a, 2, restauracao)).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  });

  it("grava posição, situação e recibo de um movimento de uma vez só", async () => {
    const { abrir, disco, enviar, criar } = aparelho();
    const porta = abrir();
    const a = await criar(porta);
    const antes = disco.conteudo();
    const movimento = {
      board_move: { seen: null, next: { source_column: "open", column: "done", before_id: null } },
    };
    disco.falharNaProximaGravacao("no_meio");
    await expect(enviar(porta, "moverTarefa", a, 1, movimento)).rejects.toMatchObject({
      codigo: "falha_no_disco",
    });
    expect(disco.conteudo()).toEqual(antes);

    await enviar(porta, "moverTarefa", a, 1, movimento);
    const ids = disco.gravacoes.at(-1)?.map((mudanca) => ("id" in mudanca ? mudanca.id : ""));
    expect(ids).toEqual(
      expect.arrayContaining([`copia.tarefa~${a}`, `copia.posicao-da-tarefa~${a}`, "marcos"]),
    );
    expect(await detalhe(abrir(), a)).toMatchObject({ status: "done", version: 2 });
  });

  it("sem prazo, a excluída fica até esvaziar", async () => {
    const { abrir, relogio, enviar, criar } = aparelho();
    const porta = abrir([montarAreaDeTarefas({ excluidasVencem: false })]);
    const volta = await criar(porta, { title: "Volta depois" });
    const sai = await criar(porta, { title: "Vai embora" });
    const fica = await criar(porta, { title: "Nunca saiu" });
    await enviar(porta, "excluirTarefa", volta, 1);
    await enviar(porta, "excluirTarefa", sai, 1);

    relogio.avancar(400 * DIA);
    expect(await lista(porta, "deleted")).toHaveLength(2);
    expect(await enviar(porta, "restaurarTarefa", volta, 2, restauracao)).toMatchObject({
      result: "applied",
    });
    // Nada saiu sozinho.
    expect(await lista(porta, "deleted")).toMatchObject([{ id: sai }]);

    expect(await enviar(porta, "esvaziarTarefasExcluidas", sai, null)).toMatchObject({
      result: "applied",
    });
    expect(await lista(porta, "deleted")).toEqual([]);
    const restantes = (await lista(porta)).map((tarefa) => tarefa.id);
    expect(restantes.sort()).toEqual([volta, fica].sort());
    expect(await enviar(porta, "restaurarTarefa", sai, 2, restauracao)).toMatchObject({
      result: "rejected",
      code: "nao_encontrado",
    });
  });

  it("esvazia 10 mil excluídas com posição em lotes que a ponte aceita", {
    timeout: 60_000,
  }, async () => {
    const { ids } = aparelho();
    const em = "2026-03-01T12:00:00.000Z";
    const linhas = Array.from({ length: 10_001 }, (_, indice) => {
      const id = ids.novo();
      const tarefa = {
        type: "tarefa",
        entity_id: id,
        version: 2,
        fields: {
          title: `Tarefa inventada ${indice}`,
          description: "",
          due_on: null,
          due_time: null,
          status: "open",
          completed_at: null,
          deleted_at: indice ? em : null,
          created_at: em,
          changed_at: em,
          changed_channel: "mac",
        },
      };
      const posicao = {
        type: "posicao-da-tarefa",
        entity_id: id,
        version: 1,
        fields: { position: "a0" },
      };
      return [
        [`copia.tarefa~${id}`, tarefa],
        [`copia.posicao-da-tarefa~${id}`, posicao],
      ] as const;
    }).flat();
    const { abrir, disco, enviar, ids: novos } = aparelho(armazemDoMac(linhas));
    const porta = abrir();

    expect(await enviar(porta, "esvaziarTarefasExcluidas", novos.novo(), null)).toMatchObject({
      result: "applied",
    });
    expect(disco.gravacoes).toHaveLength(5);
    const sobrou = disco.conteudo().map(([id]) => id.split("~")[0]);
    expect(sobrou.filter((tipo) => tipo === "copia.tarefa")).toHaveLength(1);
    expect(sobrou.filter((tipo) => tipo === "copia.posicao-da-tarefa")).toHaveLength(1);
  });

  it("outra área entra sem mudar quem executa", async () => {
    const { abrir, ids, enviar, criar } = aparelho();
    const lembretes: AreaLocal = {
      consultas: {
        listaDeLembretes: {
          entrada: { safeParse: () => ({ success: true, data: null }) },
          carregar: (leitura) => leitura.registros("lembrete").map(({ fields }) => fields.texto),
          montar: (textos) => ({ textos }),
        },
      },
      comandos: {
        criarLembrete: {
          operacao: "criar",
          entidade: {
            tipo: "lembrete",
            ler: () => null,
            inserir: (escrita, id, { versao, campos }) =>
              escrita.gravar({
                type: "lembrete",
                entity_id: id,
                version: versao,
                fields: { texto: String(campos.texto) },
              }),
            atualizar: () => {},
            remover: () => {},
          },
          campos: {
            safeParse: (valor) => ({ success: true, data: valor as Record<string, unknown> }),
          },
        },
      },
    };
    const porta = abrir([areaDeTarefas, lembretes]);
    await criar(porta);
    await enviar(porta, "criarLembrete", ids.novo(), null, { texto: { next: "beber água" } });

    const reaberta = abrir([areaDeTarefas, lembretes]);
    expect(await reaberta.consultar("listaDeLembretes")).toEqual({ textos: ["beber água"] });
    expect(await lista(reaberta)).toHaveLength(1);
    // Quem abre sem a área não perde o que ela gravou.
    await criar(abrir());
    expect(await abrir([lembretes]).consultar("listaDeLembretes")).toEqual({
      textos: ["beber água"],
    });
  });

  it("abre e grava com 10 mil tarefas e 10 mil notas", { timeout: 60_000 }, async () => {
    const { ids } = aparelho();
    const em = "2026-03-01T12:00:00.000Z";
    const inventadas = Array.from({ length: 10_000 }, (_, indice) => {
      const id = ids.novo();
      const feita = indice % 5 === 0;
      return [
        `copia.tarefa~${id}`,
        {
          type: "tarefa",
          entity_id: id,
          version: 1,
          fields: {
            title: `Tarefa inventada ${indice}`,
            description: "Texto inventado para medir. ".repeat(4),
            due_on: indice % 3 === 0 ? null : "2026-03-20",
            due_time: null,
            status: feita ? "done" : "open",
            completed_at: feita ? em : null,
            deleted_at: null,
            created_at: em,
            changed_at: em,
            changed_channel: "mac",
          },
        },
      ] as const;
    });
    // Registros de outra área: ocupam a mesma cópia e pesam em cada leitura e gravação.
    const alheios = Array.from({ length: 10_000 }, () => {
      const id = ids.novo();
      const fields = {
        title: "Nota inventada",
        content: "Texto inventado para medir. ".repeat(20),
      };
      return [`copia.nota~${id}`, { type: "nota", entity_id: id, version: 1, fields }] as const;
    });
    const cheio = aparelho(armazemDoMac([...inventadas, ...alheios]));
    const medidas: Record<string, number> = { tarefas: 10_000, notas: 10_000 };
    const medir = async <T>(nome: string, trabalho: () => Promise<T>) => {
      const inicio = performance.now();
      const resultado = await trabalho();
      medidas[nome] = Math.round(performance.now() - inicio);
      return resultado;
    };

    const porta = cheio.abrir();
    expect(await medir("abrir_ms", () => lista(porta))).toHaveLength(10_000);
    await medir("hoje_ms", () => porta.consultar("tarefasDeHoje"));
    await medir("criar_ms", () => cheio.criar(porta));
    const alvo = inventadas[1]?.[1].entity_id ?? "";
    const editada = await medir("editar_ms", () =>
      cheio.enviar(porta, "editarTarefa", alvo, 1, titulo("Tarefa inventada 1", "Mudada")),
    );
    expect(editada).toMatchObject({ result: "applied" });
    const movida = await medir("mover_ms", () =>
      cheio.enviar(porta, "moverTarefa", alvo, 2, {
        board_move: {
          seen: null,
          next: { source_column: "open", column: "done", before_id: null },
        },
      }),
    );
    expect(movida).toMatchObject({ result: "applied" });
    console.log(JSON.stringify(medidas));
    // Folga larga: a medida é o resultado, o limite só pega um custo que explodiu.
    expect(medidas.abrir_ms).toBeLessThan(5000);
    expect(medidas.criar_ms).toBeLessThan(2000);
  });
});
