// @vitest-environment node
/** Tarefas, executor, porta e ponte juntos, como a janela do app local os monta. */
import { criarOperacao } from "@app/cliente/dados";
import type { LinhaDoArmazem } from "@app/sync/armazem";
import { describe, expect, it, vi } from "vitest";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { abrirDadosDoMac, ids, relogio } from "../local/pagina/dados.ts";

const contract = "ponte-mac/v1";

/** Responde como o app: duas linhas por página e a revisão nova a cada gravação. */
function ponteDe(disco: ReturnType<typeof armazemDoMac>) {
  const acoes: string[] = [];
  const postMessage = async (mensagem: unknown) => {
    const pedido = mensagem as {
      action: string;
      depois: string | null;
      revisao: string;
      mudancas: Parameters<typeof disco.porta.gravar>[1];
    };
    acoes.push(pedido.action);
    if (pedido.action === "motorGravar") {
      const revisao = await disco.porta.gravar(pedido.revisao, pedido.mudancas);
      return { contract, ok: true, data: { revisao } };
    }
    const { revisao, linhas } = await disco.porta.carregar();
    const ordenadas = linhas.sort((a, b) => (a.id < b.id ? -1 : 1));
    const inicio = ordenadas.findIndex(({ id }) => id === pedido.depois) + 1;
    const pagina: LinhaDoArmazem[] = ordenadas.slice(inicio, inicio + 2);
    const proxima = inicio + 2 < ordenadas.length ? pagina.at(-1)?.id : null;
    return { contract, ok: true, data: { revisao, linhas: pagina, proxima } };
  };
  return { acoes, canal: { postMessage } };
}

const criar = (title: string) =>
  criarOperacao(
    {
      command: "criarTarefa",
      entity_id: ids.novo(),
      observed_version: null,
      changes: { title: { next: title }, description: { next: "" }, due_on: { next: null } },
    },
    { ids, relogio },
  );

describe("dados do app local", () => {
  it("grava Tarefas pela ponte e as encontra ao reabrir, só com ler e gravar", async () => {
    const disco = armazemDoMac();
    const { acoes, canal } = ponteDe(disco);
    const dados = abrirDadosDoMac(undefined, canal);
    for (const titulo of ["Regar a samambaia", "Trocar a lâmpada"])
      expect(await dados.enviar(criar(titulo))).toMatchObject({ result: "applied", version: 1 });

    const reaberto = abrirDadosDoMac(undefined, canal);
    const { tarefas } = (await reaberto.consultar("listaDeTarefas")) as {
      tarefas: { title: string }[];
    };
    expect(tarefas.map(({ title }) => title).sort()).toEqual([
      "Regar a samambaia",
      "Trocar a lâmpada",
    ]);
    expect(disco.gravacoes).toHaveLength(2);
    expect(new Set(acoes)).toEqual(new Set(["motorLer", "motorGravar"]));
  });

  it("guarda os Ajustes deste Mac ao lado das Tarefas", async () => {
    const disco = armazemDoMac();
    const { canal } = ponteDe(disco);
    const dados = abrirDadosDoMac(undefined, canal);
    await dados.enviar(criar("Regar a samambaia"));
    const tema = criarOperacao(
      {
        command: "mudarAparencia",
        entity_id: dados.conta,
        observed_version: 1,
        changes: { theme: { seen: "sistema", next: "grafite" } },
      },
      { ids, relogio },
    );
    expect(await dados.enviar(tema)).toMatchObject({ result: "applied", version: 2 });

    const reaberto = abrirDadosDoMac(undefined, canal);
    expect(await reaberto.consultar("minhaConta")).toMatchObject({
      aparencia: { theme: "grafite", version: 2 },
    });
    expect(await reaberto.consultar("listaDeTarefas")).toMatchObject({
      tarefas: [{ title: "Regar a samambaia" }],
    });
  });

  it("avisa que a chave sumiu e não grava", async () => {
    const avisar = vi.fn();
    const postMessage = vi
      .fn()
      .mockResolvedValue({ contract, ok: false, error: { code: "chave_perdida", message: "—" } });
    const dados = abrirDadosDoMac(avisar, { postMessage });
    await expect(dados.consultar("listaDeTarefas")).rejects.toMatchObject({
      codigo: "falha_no_disco",
    });
    await expect(dados.enviar(criar("Não entra"))).rejects.toMatchObject({
      codigo: "falha_no_disco",
    });
    expect(avisar).toHaveBeenCalledWith("chave_perdida");
    expect(postMessage.mock.calls.every(([pedido]) => pedido.action === "motorLer")).toBe(true);
  });
});
