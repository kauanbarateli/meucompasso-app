// @vitest-environment node
/** A busca guarda o texto pronto para comparar: o que ela responde tem de seguir o que está salvo. */
import { fuso, instante } from "@app/base/tempo";
import { respostaDaBusca } from "@app/busca/contrato";
import { ordenar, palavrasDoTermo } from "@app/busca/dominio";
import { type ItemDaBusca, montarAreaDeBusca } from "@app/busca/local";
import type { Comando, PortaDeDados } from "@app/cliente/dados";
import type { AcessoDaArea } from "@app/sync/area";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ids } from "../local/pagina/dados.ts";
import { aparelho, enviar } from "./aparelho-de-teste.ts";

const AGORA = "2026-03-15T20:00:00.000Z";
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];
const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];

async function valer(
  dados: PortaDeDados,
  comando: string,
  id: string,
  versao: number | null,
  changes: Comando["changes"] = {},
) {
  expect(await enviar(dados, comando, id, versao, changes)).toMatchObject({ result: "applied" });
}

const buscar = async (dados: PortaDeDados, termo: string, grupo?: string) =>
  respostaDaBusca.parse(await dados.consultar("buscar", { termo, ...(grupo && { grupo }) }));

const titulos = async (dados: PortaDeDados, termo: string) =>
  (await buscar(dados, termo)).grupos.flatMap(({ itens }) =>
    itens.map(({ titulo }) => titulo.map(({ texto }) => texto).join("")),
  );

describe("busca com o texto já preparado", () => {
  it("segue a ordem do serviço a cada mudança, exclusão e restauração", async () => {
    const dados = aparelho().abrir();
    const salvas = new Map<string, ItemDaBusca>();
    const excluidas = new Map<string, ItemDaBusca>();
    const guardar = (id: string, titulo: string, texto: string) =>
      salvas.set(id, {
        id,
        titulo,
        texto,
        origem: null,
        mudadoEm: new Date().toISOString(),
      });
    const textos = [
      ["Orçamento do pátio", ""],
      ["Pátio", "orçamento: revisar"],
      ["orcamento_final.v2", "patio"],
      ["Reorçamento", "pátio"],
      ["Decomposto: orc\u0327amento", "PA\u0301TIO"],
      ["Sem relação", "nada aqui"],
    ] as const;
    for (const [titulo, texto] of textos) {
      vi.setSystemTime(new Date(Date.now() + 1000));
      const id = ids.novo();
      await valer(
        dados,
        "criarTarefa",
        id,
        null,
        novos({ title: titulo, description: texto, due_on: null }),
      );
      guardar(id, titulo, texto);
    }

    /** Duas vezes: a primeira pode preparar, a segunda só reaproveita. */
    async function conferir() {
      for (const termo of ["orcamento", "orç pát", "v2", "patio orc", "çamento", "calha"]) {
        const esperado = ordenar([...salvas.values()], palavrasDoTermo(termo)).map(({ id }) => id);
        for (let vez = 0; vez < 2; vez++) {
          const [grupo] = (await buscar(dados, termo, "tarefa")).grupos;
          expect(grupo?.itens.map(({ id }) => id) ?? []).toEqual(esperado);
        }
      }
    }
    await conferir();

    const [primeira, segunda] = [...salvas.values()] as [ItemDaBusca, ItemDaBusca];
    vi.setSystemTime(new Date(Date.now() + 1000));
    await valer(dados, "editarTarefa", primeira.id, 1, {
      ...visto("title", primeira.titulo, "Calha do telhado"),
    });
    guardar(primeira.id, "Calha do telhado", primeira.texto);
    await conferir();

    // Só o texto muda: o título preparado não pode segurar o texto antigo.
    await valer(dados, "editarTarefa", segunda.id, 1, {
      ...visto("description", segunda.texto, "limpar a calha"),
    });
    guardar(segunda.id, segunda.titulo, "limpar a calha");
    await conferir();

    await valer(dados, "excluirTarefa", segunda.id, 2);
    excluidas.set(segunda.id, salvas.get(segunda.id) as ItemDaBusca);
    salvas.delete(segunda.id);
    await conferir();

    vi.setSystemTime(new Date(Date.now() + 1000));
    await valer(dados, "restaurarTarefa", segunda.id, 3, visto("deleted", true, false));
    const volta = excluidas.get(segunda.id) as ItemDaBusca;
    guardar(volta.id, volta.titulo, volta.texto);
    await conferir();
  });

  it("tira o lançamento na busca seguinte à de ocultar os valores, e devolve depois", async () => {
    const dados = aparelho().abrir();
    await valer(
      dados,
      "criarLancamento",
      ids.novo(),
      null,
      novos({
        kind: "saida",
        amount_cents: 500,
        occurred_on: "2026-03-15",
        description: "Adubo inventado",
        category: null,
        account_id: null,
        destination_id: null,
      }),
    );
    expect(await titulos(dados, "adubo")).toEqual(["Adubo inventado"]);

    await valer(dados, "mudarValoresOcultos", ESTE_MAC, 1, visto("hidden", false, true));
    expect(await titulos(dados, "adubo")).toEqual([]);

    await valer(dados, "mudarValoresOcultos", ESTE_MAC, 2, visto("hidden", true, false));
    expect(await titulos(dados, "adubo")).toEqual(["Adubo inventado"]);
  });

  it("não responde com o texto de antes quando o mesmo registro volta com outro", async () => {
    // Como numa cópia restaurada: os mesmos identificadores e outro conteúdo.
    let salvos: ItemDaBusca[] = [];
    const area = montarAreaDeBusca([
      {
        modulo: "inventado",
        tipo: "coisa",
        nome: "Coisas",
        destino: { tela: "/coisas", parametro: "coisa" },
        listar: () => salvos,
      },
    ]);
    const acesso = {
      transacao: async <T>(trabalho: (leitura: never) => T) =>
        structuredClone(trabalho(undefined as never)),
    } as unknown as AcessoDaArea;
    const responder = area.consultas.buscar?.responder;
    const achados = async (termo: string) =>
      respostaDaBusca
        .parse(await responder?.(acesso, { termo }, { agora: instante(AGORA), fuso: fuso("UTC") }))
        .grupos.flatMap(({ itens }) => itens.map(({ id }) => id));
    const mesmo = ids.novo();
    const item = (titulo: string, texto: string): ItemDaBusca => ({
      id: mesmo,
      titulo,
      texto,
      origem: null,
      mudadoEm: AGORA,
    });

    salvos = [item("Vaso", "barro")];
    expect(await achados("barro")).toEqual([mesmo]);
    salvos = [item("Vaso", "louça")];
    expect(await achados("barro")).toEqual([]);
    expect(await achados("louca")).toEqual([mesmo]);
    salvos = [item("Jarro", "louça")];
    expect(await achados("vaso")).toEqual([]);
    salvos = [];
    expect(await achados("louca")).toEqual([]);
    salvos = [item("Vaso", "barro")];
    expect(await achados("louca")).toEqual([]);
    expect(await achados("barro")).toEqual([mesmo]);
  });
});
