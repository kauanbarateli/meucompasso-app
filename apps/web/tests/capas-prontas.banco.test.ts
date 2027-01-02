import { respostaDaCapa } from "@app/conta/contrato";
import { cenasDoTopo } from "@app/conta/dominio";
import { cenasDaPasta, respostaDoProjeto, respostaDosProjetos } from "@app/projetos/contrato";
import { abrirAmbiente } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

it("aplica oito cenas sem arquivos, preserva o código antigo e compara a escolha efetiva", async () => {
  const a = await ambiente.pessoa();
  const b = await ambiente.pessoa();
  const ler = async () => respostaDaCapa.parse((await a.consulta("capaDoPainel")).corpo.data);
  const escolher = async (choice: string, visto: Awaited<ReturnType<typeof ler>>) =>
    (
      await a.comando("escolherCapaDoPainel", {
        entity_id: a.titular,
        observed_version: visto.version,
        changes: { choice: { seen: visto.choice, next: choice } },
      })
    ).corpo.receipt;
  const inicial = await ler();
  expect(inicial.photo_available).toBe(false);
  expect(cenasDoTopo).toEqual(cenasDaPasta);
  for (const cena of cenasDoTopo) {
    expect((await escolher(cena, await ler())).result).toBe("applied");
    expect(await ler()).toMatchObject({ choice: cena, photo: null });
    expect(
      await ambiente.comoAdmin("SELECT fields FROM sync_panel_cover WHERE owner_id=$1", [
        a.titular,
      ]),
    ).toEqual([
      {
        fields: { choice: "gravura_1", scene: cena, photo_id: null, focus_x: 5000, focus_y: 5000 },
      },
    ]);
  }
  expect((await escolher("sem_imagem", inicial)).conflicts).toEqual([
    { field: "choice", current: "baleia" },
  ]);
  expect((await b.consulta("capaDoPainel")).corpo.data).not.toHaveProperty("scene");
  for (const escolha of ["sem_imagem", "gravura_2", "gravura_1"]) {
    expect((await escolher(escolha, await ler())).result).toBe("applied");
    expect((await ler()).choice).toBe(escolha);
    expect((await a.consulta("capaDoPainel")).corpo.data).not.toHaveProperty("scene");
  }
});

it("cria a pasta, troca só a gravura, conserva ao renomear e volta ao padrão", async () => {
  const a = await ambiente.pessoa();
  const id = ambiente.novoId();
  const ler = async () =>
    respostaDoProjeto.parse((await a.consulta("detalheDoProjeto", { id })).corpo.data)?.projeto;
  const editar = async (changes: Record<string, unknown>) =>
    (
      await a.comando("editarProjeto", {
        entity_id: id,
        observed_version: (await ler())?.version,
        changes,
      })
    ).corpo.receipt;
  const criar = await a.comando("criarProjeto", {
    entity_id: id,
    changes: { name: { next: "Oficina" }, cover_scene: { next: "farol" } },
  });
  expect(criar.corpo.receipt.result).toBe("applied");
  for (const cena of cenasDaPasta) {
    const atual = (await ler())?.cena;
    if (cena !== "farol")
      expect((await editar({ cover_scene: { seen: atual, next: cena } })).result).toBe("applied");
    expect((await ler())?.cena).toBe(cena);
    const lista = respostaDosProjetos.parse((await a.consulta("projetos")).corpo.data);
    expect(lista.projetos[0]).toMatchObject({ cena, capa_id: null });
    expect(
      await ambiente.comoAdmin(
        "SELECT fields->>'cover_scene' AS cena FROM sync_project_records WHERE id=$1",
        [id],
      ),
    ).toEqual([{ cena }]);
  }
  expect((await editar({ name: { seen: "Oficina", next: "Ateliê" } })).result).toBe("applied");
  expect((await ler())?.cena).toBe("baleia");
  expect((await editar({ cover_scene: { seen: "baleia", next: null } })).result).toBe("applied");
  expect(await ler()).not.toHaveProperty("cena");
  for (const tabela of ["projects", "account_profiles"]) {
    const coluna = tabela === "projects" ? "cover_scene" : "panel_cover_scene";
    await expect(
      ambiente.comoAdmin(`UPDATE ${tabela} SET ${coluna}='fora' WHERE owner_id=$1`, [a.titular]),
    ).rejects.toThrow();
  }
});
