// @vitest-environment node
/** O Painel do app local: a ordem e os blocos escondidos ficam, e um evento se liga a um projeto. */
import type { PortaDeDados } from "@app/cliente/dados";
import { BLOCOS_DO_PAINEL_NO_MAC, mudancaDoPainel } from "@app/painel/contrato";
import { ID_DO_ESTADO_DO_PAINEL } from "@app/painel/dominio";
import { respostaDosItens } from "@app/projetos/contrato";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ids } from "../local/pagina/dados.ts";
import { aparelho, enviar } from "./aparelho-de-teste.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const PERFIL = "01990000-0000-7000-8000-0000000000aa";

/** "Estudos" em primeiro lugar e a agenda escondida. */
const escolhas = () => {
  const blocks = BLOCOS_DO_PAINEL_NO_MAC.map((id) => ({
    id: id as string,
    visible: true,
    size: "estreita" as const,
  }));
  const mudados = [...blocks]
    .sort((a, b) => Number(b.id === "estudos") - Number(a.id === "estudos"))
    .map((bloco) => ({ ...bloco, visible: bloco.id !== "agenda" }));
  return JSON.stringify({
    selected: PERFIL,
    profiles: [{ id: PERFIL, name: "Meu painel", blocks: mudados, defaults: blocks }],
  });
};

const ler = (dados: PortaDeDados) => dados.consultar("perfisDoPainel", {});

const mudar = (dados: PortaDeDados, version: number, seen: string | null, next: string) =>
  enviar(dados, "mudarPainel", ID_DO_ESTADO_DO_PAINEL, version, { state: { seen, next } });

describe("o Painel no app local", () => {
  it("começa sem escolhas e guarda a ordem e os blocos escondidos ao reabrir", async () => {
    const { abrir } = aparelho();
    const dados = await abrir();
    expect(await ler(dados)).toEqual({ version: 1, state: null });
    const estado = escolhas();
    expect(mudancaDoPainel.safeParse({ state: estado }).success).toBe(true);
    expect(await mudar(dados, 1, null, estado)).toMatchObject({ result: "applied", version: 2 });
    expect(await ler(await abrir())).toEqual({ version: 2, state: estado });
  });

  it("não deixa uma tela atrasada apagar a escolha feita depois", async () => {
    const { abrir } = aparelho();
    const dados = await abrir();
    const estado = escolhas();
    await mudar(dados, 1, null, estado);
    const outro = estado.replace("Meu painel", "Outro nome");
    expect(await mudar(dados, 1, null, outro)).toMatchObject({ result: "conflict" });
    expect(await ler(dados)).toEqual({ version: 2, state: estado });
  });

  it("recusa um estado que não é um Painel", async () => {
    const { abrir } = aparelho();
    const dados = await abrir();
    expect(await mudar(dados, 1, null, "{}")).toMatchObject({ result: "rejected" });
    expect(await ler(dados)).toEqual({ version: 1, state: null });
  });
});

describe("evento ligado a um projeto no app local", () => {
  it("aparece entre os itens do projeto, como nota e tarefa", async () => {
    const { abrir } = aparelho();
    const dados = await abrir();
    const projeto = ids.novo();
    await enviar(dados, "criarProjeto", projeto, null, { name: { next: "Horta" } });
    const evento = ids.novo();
    await enviar(dados, "criarEvento", evento, null, {
      title: { next: "Plantio das mudas" },
      category: { next: "work" },
      location: { next: "" },
      description: { next: "" },
      quando: {
        next: {
          schedule: {
            date: "2026-03-20",
            time: "09:00",
            time_zone: "America/Fortaleza",
            duration_minutes: 60,
          },
          recurrence: null,
        },
      },
    } as never);
    expect(
      await enviar(dados, "vincularRegistro", ids.novo(), null, {
        project: { next: projeto },
        kind: { next: "compromisso" },
        target: { next: evento },
      }),
    ).toMatchObject({ result: "applied" });

    const reaberto = await abrir();
    const grupos = respostaDosItens.parse(
      await reaberto.consultar("itensDoProjeto", { id: projeto }),
    )?.grupos;
    expect(grupos?.find((grupo) => grupo.tipo === "compromisso")?.itens).toMatchObject([
      { alvo: evento, titulo: "Plantio das mudas", indisponivel: null },
    ]);
  });
});
