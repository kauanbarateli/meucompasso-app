// @vitest-environment node
import { criarOperacao, type PortaDeDados } from "@app/cliente/dados";
import { afterEach, expect, it, vi } from "vitest";
import { ids, relogio } from "../local/pagina/dados.ts";
import { advance, type Choice, type Progress, templates } from "../local/pagina/modelos.ts";
import { aparelho, enviar, mandar } from "./aparelho-de-teste.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});
const read = (data: PortaDeDados) => data.consultar("primeiraAbertura") as Promise<Progress>;
async function prepare(data: PortaDeDados, model: Choice) {
  const first = await read(data);
  expect(first.step).toBe("start");
  expect((await mandar(data, advance(data.conta, first, "model"))).result).toBe("applied");
  expect((await mandar(data, advance(data.conta, await read(data), "backup", model))).result).toBe(
    "applied",
  );
  return advance(data.conta, await read(data), "done");
}
for (const [key, model] of Object.entries(templates)) {
  it(`${key} · cria tudo no mesmo lote e um recibo repetido não duplica`, async () => {
    const { abrir, disco } = aparelho();
    const data = abrir();
    const request = criarOperacao(await prepare(data, key as Choice), { ids, relogio });
    const last = abrir();
    expect(await read(last)).toMatchObject({ step: "backup", model: key });
    const before = disco.gravacoes.length;
    const receipt = await last.enviar(request);
    expect(receipt).toMatchObject({ result: "applied" });
    expect(disco.gravacoes.length).toBe(before + 1);
    const after = disco.conteudo();
    const again = abrir();
    expect((await read(again)).step).toBe("done");
    expect(await again.enviar(request)).toEqual(receipt);
    expect(disco.conteudo()).toEqual(after);
    expect((await again.enviar({ ...request, operation_id: ids.novo() })).result).not.toBe(
      "applied",
    );
    const rows = after
      .filter(([id]) => id.startsWith("copia.") && !id.startsWith("copia.recibo~"))
      .map(([, row]) => JSON.parse(row));
    const ofType = (kind: string) => rows.filter((row) => row.type === kind);
    expect(ofType("projeto").map((row) => row.fields.name)).toEqual([model.project]);
    expect(ofType("habito").map((row) => row.fields.name)).toEqual([model.habit]);
    expect(await again.consultar("rotinaDeHabitos")).toMatchObject({
      habitos: [{ nome: model.habit, metas: [{ vezes: model.days }] }],
    });
    expect(
      ofType("tarefa")
        .map((row) => row.fields.title)
        .sort(),
    ).toEqual([...model.tasks].sort());
    expect(ofType("tarefa").every((row) => row.fields.due_on == null)).toBe(true);
    const profile = JSON.parse(ofType("perfis_painel")[0].fields.state).profiles[0];
    expect(profile.blocks.slice(0, 3).map((block: { id: string }) => block.id)).toEqual(
      model.first,
    );
    expect(rows).toHaveLength(6);
    const task = ofType("tarefa")[0];
    expect(
      (
        await enviar(again, "editarTarefa", task.entity_id, 1, {
          title: { seen: task.fields.title, next: "Outra tarefa" },
        })
      ).result,
    ).toBe("applied");
    expect((await enviar(again, "excluirTarefa", task.entity_id, 2, {})).result).toBe("applied");
  });
}

it("não deixa itens pela metade e recupera uma resposta perdida", async () => {
  const { abrir, disco } = aparelho();
  const data = abrir();
  const last = criarOperacao(await prepare(data, "work"), { ids, relogio });
  const before = disco.conteudo();
  disco.falharNaProximaGravacao("no_meio");
  await expect(data.enviar(last)).rejects.toThrow();
  expect(disco.conteudo()).toEqual(before);
  expect((await read(data)).step).toBe("backup");
  disco.falharNaProximaGravacao("sem_resposta");
  expect((await data.enviar(last)).result).toBe("applied");
  expect((await read(data)).step).toBe("done");
  expect((await abrir().enviar(last)).result).toBe("applied");
  expect(disco.conteudo().filter(([id]) => id.startsWith("copia.tarefa~"))).toHaveLength(2);
});
it("pular e escolher em branco sobrevivem à reabertura sem modelo", async () => {
  for (const skip of [true, false]) {
    const { abrir, disco } = aparelho();
    const data = abrir();
    await mandar(
      data,
      skip ? advance(data.conta, await read(data), "done") : await prepare(data, "blank"),
    );
    expect((await read(abrir())).step).toBe("done");
    expect(
      disco
        .conteudo()
        .every(([id]) => id === "marcos" || /^copia\.(recibo|primeira_abertura)~/.test(id)),
    ).toBe(true);
  }
});
it("nunca mistura um modelo a uma base anterior ou uma tarefa criada durante a escolha", async () => {
  for (const old of [true, false]) {
    const { abrir, disco } = aparelho();
    const data = abrir();
    const request = old ? null : await prepare(data, "school");
    const id = ids.novo();
    expect(
      (
        await enviar(data, "criarTarefa", id, null, {
          title: { next: "Regar o jardim" },
          description: { next: "" },
          due_on: { next: null },
        })
      ).result,
    ).toBe("applied");
    await enviar(data, "excluirTarefa", id, 1, {});
    const before = disco.conteudo();
    expect((await read(data)).step).toBe("done");
    expect((await read(abrir())).step).toBe("done");
    expect(disco.conteudo()).toEqual(before);
    if (request) expect((await mandar(data, request)).result).not.toBe("applied");
  }
});
it("não cria itens ao voltar e rejeita confirmação de outro modelo", async () => {
  const { abrir } = aparelho();
  const data = abrir();
  await prepare(data, "home");
  const saved = await read(data);
  expect((await mandar(data, advance(data.conta, saved, "done", "solo"))).result).not.toBe(
    "applied",
  );
  await mandar(data, advance(data.conta, saved, "model"));
  expect(await read(abrir())).toMatchObject({ step: "model", model: "home" });
  expect(await data.consultar("perfisDoPainel")).toEqual({ state: null, version: 1 });
});
