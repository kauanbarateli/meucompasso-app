// @vitest-environment node
/** A captura rápida no app local: sem serviço, sem fila e sem prazo. */
import {
  CODIGOS,
  LIMITES,
  respostaCapturas,
  respostaCapturasExcluidas,
  respostaContagem,
  respostaOrigem,
} from "@app/captura/contrato";
import type { Comando, PortaDeDados } from "@app/cliente/dados";
import { captureShortcut } from "@app/cliente/mac";
import { textoDoDocumento } from "@app/notas/dominio";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ids } from "../local/pagina/dados.ts";
import { aparelho, enviar, mandar } from "./aparelho-de-teste.ts";

/* Os envelopes que a tela manda, como `modules/captura/lib/comandos.ts` os monta. */
const comando = (
  command: string,
  entity_id: string,
  observed_version: number | null,
  changes: Comando["changes"] = {},
): Comando => ({ command, entity_id, observed_version, changes });
type Vista = { id: string; version: number };
const criar = (id: string, texto: string) =>
  comando("criarCaptura", id, null, { text: { next: texto } });
const editar = ({ id, version }: Vista, changes: Comando["changes"]) =>
  comando("editarCaptura", id, version, changes);
const converter = ({ id, version }: Vista, tipo: string, destino: string, campos: object) =>
  comando("converterCaptura", id, version, {
    destination_type: { seen: null, next: tipo },
    destination_id: { seen: null, next: destino },
    destination_fields: { seen: null, next: JSON.stringify(campos) },
  });
const desfazerConversao = ({ id, version }: Vista, destino: { type: string; id: string }) =>
  comando("desfazerConversao", id, version, {
    destination_type: { seen: destino.type, next: null },
    destination_id: { seen: destino.id, next: null },
  });
const excluir = ({ id, version }: Vista) => comando("excluirCaptura", id, version);
const restaurar = ({ id, version }: Vista) =>
  comando("restaurarCaptura", id, version, { deleted: { seen: true, next: false } });
const esvaziarExcluidas = (id: string) => comando("esvaziarCapturasExcluidas", id, null);

const AGORA = "2026-03-15T20:00:00Z";
const HOJE = "2026-03-16";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const capturas = async (dados: PortaDeDados, pedido?: { id?: string; antes?: string }) =>
  respostaCapturas.parse(await dados.consultar("capturas", pedido));

const excluidas = async (dados: PortaDeDados) =>
  respostaCapturasExcluidas.parse(await dados.consultar("capturasExcluidas"));

const contagem = async (dados: PortaDeDados) =>
  respostaContagem.parse(await dados.consultar("contagemDeCapturas"));

const origem = async (dados: PortaDeDados, id: string) =>
  respostaOrigem.parse(await dados.consultar("capturaDeOrigem", { id })).captura;

const itens = async <T>(dados: PortaDeDados, consulta: string) =>
  ((await dados.consultar(consulta)) as { items: T[] }).items;

interface Tarefa {
  id: string;
  version: number;
  title: string;
  description: string;
}

const tarefas = async (dados: PortaDeDados) =>
  ((await dados.consultar("listaDeTarefas")) as { tarefas: Tarefa[] }).tarefas;

async function guardar(dados: PortaDeDados, texto: string) {
  const id = ids.novo();
  await expect(mandar(dados, criar(id, texto))).resolves.toMatchObject({ result: "applied" });
  return { id, version: 1, text: texto };
}

describe("atalho de captura no Mac", () => {
  it("mantém a escolha quando o novo atalho está ocupado e permite desligar", async () => {
    const postMessage = vi
      .fn()
      .mockResolvedValueOnce({ selected: "n", unavailable: "" })
      .mockResolvedValueOnce({ selected: "n", unavailable: "c" })
      .mockResolvedValueOnce({ selected: "off", unavailable: "" });
    vi.stubGlobal("webkit", { messageHandlers: { captureShortcut: { postMessage } } });
    expect(await captureShortcut()).toEqual({ selected: "n", unavailable: "" });
    expect(await captureShortcut("c")).toEqual({ selected: "n", unavailable: "c" });
    expect(await captureShortcut("off")).toEqual({ selected: "off", unavailable: "" });
    expect(postMessage.mock.calls).toEqual([["state"], ["c"], ["off"]]);
  });

  it("oculta o controle sem a ponte e recusa opções e respostas desconhecidas", async () => {
    vi.stubGlobal("webkit", undefined);
    expect(await captureShortcut()).toBeUndefined();
    const postMessage = vi.fn().mockResolvedValue({ selected: "z", unavailable: "" });
    vi.stubGlobal("webkit", { messageHandlers: { captureShortcut: { postMessage } } });
    await expect(captureShortcut("z")).rejects.toThrow("Atalho inválido.");
    expect(postMessage).not.toHaveBeenCalled();
    await expect(captureShortcut("space")).rejects.toThrow("Atalho indisponível.");
  });
});

describe("captura no app local", () => {
  it("guarda, edita, exclui e restaura, sem fila e sem serviço", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const captura = await guardar(dados, "Ideia inventada");
    expect(await capturas(dados)).toMatchObject({
      pendentes: [{ id: captura.id, version: 1, text: "Ideia inventada" }],
      arquivadas: [],
      convertidas: [],
      mais: false,
    });
    expect((await capturas(dados)).so_deste_aparelho).toBeUndefined();
    await expect(
      mandar(dados, editar(captura, { text: { seen: captura.text, next: "Outro texto" } })),
    ).resolves.toMatchObject({ result: "applied", version: 2 });
    await expect(
      mandar(dados, editar({ ...captura, version: 2 }, { archived: { seen: false, next: true } })),
    ).resolves.toMatchObject({ result: "applied", version: 3 });
    expect(await capturas(dados)).toMatchObject({
      pendentes: [],
      arquivadas: [{ text: "Outro texto" }],
    });
    await mandar(dados, excluir({ id: captura.id, version: 3 }));
    expect(await capturas(dados)).toMatchObject({ pendentes: [], arquivadas: [] });
    expect(await excluidas(dados)).toMatchObject({
      items: [{ id: captura.id, version: 4, text: "Outro texto" }],
      mais: false,
    });
    await expect(mandar(dados, restaurar({ id: captura.id, version: 4 }))).resolves.toMatchObject({
      result: "applied",
      version: 5,
    });
    expect((await capturas(um.abrir())).arquivadas).toMatchObject([{ text: "Outro texto" }]);
    // Não há fila de sincronização no app local.
    expect(um.disco.conteudo().filter(([linha]) => linha.startsWith("fila."))).toEqual([]);
  });

  it("não aceita texto vazio nem maior que o limite", async () => {
    const dados = aparelho().abrir();
    for (const texto of ["   ", "a".repeat(LIMITES.texto + 1)]) {
      await expect(mandar(dados, criar(ids.novo(), texto))).resolves.toMatchObject({
        result: "rejected",
        code: "invalido",
      });
    }
  });

  it("não perde as excluídas com o tempo: só esvaziar apaga, e o texto some do disco", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const fica = await guardar(dados, "Fica pendente");
    const sai = await guardar(dados, "Texto que vai embora");
    await mandar(dados, excluir(sai));
    vi.setSystemTime(new Date("2027-03-15T20:00:00Z"));
    expect((await excluidas(um.abrir())).items).toMatchObject([{ id: sai.id }]);
    await expect(mandar(dados, esvaziarExcluidas(ids.novo()))).resolves.toMatchObject({
      result: "applied",
    });
    expect((await excluidas(dados)).items).toEqual([]);
    expect((await capturas(dados)).pendentes).toMatchObject([{ id: fica.id }]);
    expect(JSON.stringify(um.disco.conteudo())).not.toContain("Texto que vai embora");
  });

  it("vira tarefa na mesma gravação, uma vez só, e o desfazer tira a tarefa", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const captura = await guardar(dados, "Ligar para a gráfica");
    const destino = ids.novo();
    const antes = um.disco.gravacoes.length;
    await expect(mandar(dados, converter(captura, "tarefa", destino, {}))).resolves.toMatchObject({
      result: "applied",
      version: 2,
    });
    expect(um.disco.gravacoes).toHaveLength(antes + 1);
    expect(await tarefas(dados)).toMatchObject([
      { id: destino, title: "Ligar para a gráfica", description: "" },
    ]);
    const lidas = await capturas(dados);
    expect(lidas.pendentes).toEqual([]);
    expect(lidas.convertidas).toMatchObject([
      {
        id: captura.id,
        destination: { type: "tarefa", id: destino, title: "Ligar para a gráfica" },
      },
    ]);
    expect(await origem(dados, destino)).toMatchObject({
      id: captura.id,
      text: "Ligar para a gráfica",
    });

    // Converter de novo responde aplicado e não cria outra.
    await expect(
      mandar(dados, converter(captura, "tarefa", ids.novo(), {})),
    ).resolves.toMatchObject({ result: "applied", change_number: null });
    expect(await tarefas(dados)).toHaveLength(1);

    // Convertida não se edita.
    await expect(
      mandar(
        dados,
        editar({ ...captura, version: 2 }, { text: { seen: captura.text, next: "x" } }),
      ),
    ).resolves.toMatchObject({ result: "rejected", code: CODIGOS.jaConvertida });

    await expect(
      mandar(
        dados,
        desfazerConversao({ id: captura.id, version: 2 }, { type: "tarefa", id: destino }),
      ),
    ).resolves.toMatchObject({ result: "applied", version: 3 });
    expect(await tarefas(dados)).toEqual([]);
    expect((await capturas(dados)).pendentes).toMatchObject([{ id: captura.id }]);
    expect(await origem(dados, destino)).toBeNull();
  });

  it("não desfaz a tarefa que já mudou nem a que tem tempo reservado", async () => {
    const dados = aparelho().abrir();
    const editada = await guardar(dados, "Tarefa que muda");
    const um = ids.novo();
    await mandar(dados, converter(editada, "tarefa", um, {}));
    await enviar(dados, "editarTarefa", um, 1, {
      title: { seen: "Tarefa que muda", next: "Mudou" },
    });
    await expect(
      mandar(dados, desfazerConversao({ id: editada.id, version: 2 }, { type: "tarefa", id: um })),
    ).resolves.toMatchObject({ result: "rejected", code: CODIGOS.destinoMudou });

    const reservada = await guardar(dados, "Tarefa com hora");
    const dois = ids.novo();
    await mandar(dados, converter(reservada, "tarefa", dois, {}));
    await expect(
      enviar(dados, "criarReserva", ids.novo(), null, {
        task_id: { next: dois },
        quando: {
          next: { date: HOJE, time_zone: "UTC", time: "10:00", duration_minutes: 30 },
        },
      }),
    ).resolves.toMatchObject({ result: "applied" });
    await expect(
      mandar(
        dados,
        desfazerConversao({ id: reservada.id, version: 2 }, { type: "tarefa", id: dois }),
      ),
    ).resolves.toMatchObject({
      result: "rejected",
      code: CODIGOS.destinoMudou,
      message: expect.stringContaining("tempo reservado"),
    });
    expect(await tarefas(dados)).toHaveLength(2);
    expect((await capturas(dados)).convertidas).toHaveLength(2);

    // A excluída continua na lista de convertidas, sem título.
    await enviar(dados, "excluirTarefa", um, 2, {});
    const convertida = (await capturas(dados)).convertidas.find(({ id }) => id === editada.id);
    expect(convertida?.destination).toMatchObject({ id: um, title: null });
  });

  it("recusa destino que não existe no app local e deixa a captura como estava", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const captura = await guardar(dados, "Segredo inventado");
    for (const [tipo, campos] of [
      ["senha", {}],
      ["tarefa", { sobra: 1 }],
      ["nota", { notebook_id: ids.novo() }],
      [
        "sessao_de_estudo",
        { course_id: ids.novo(), subject_id: ids.novo(), day: HOJE, minutes: 20 },
      ],
    ] as const) {
      const recibo = await mandar(dados, converter(captura, tipo, ids.novo(), campos));
      expect(recibo.result, tipo).toBe("rejected");
    }
    expect((await capturas(dados)).pendentes).toMatchObject([{ id: captura.id, version: 1 }]);
    expect(await tarefas(dados)).toEqual([]);
  });

  it("vira sessão de estudo, que não se desfaz por aqui", async () => {
    const dados = aparelho().abrir();
    const materia = ids.novo();
    const curso = ids.novo();
    const state = JSON.stringify({
      name: "Curso inventado",
      project_id: null,
      notebook_id: null,
      subjects: [
        {
          id: materia,
          name: "Matéria inventada",
          subject: "",
          status: "a_comecar",
          icon: "book",
          exam_name: "Prova",
          exam_on: null,
          lessons: [],
        },
      ],
    });
    await expect(
      enviar(dados, "aceitarCurso", curso, null, {
        state: { next: state },
        notebook_name: { next: null },
      }),
    ).resolves.toMatchObject({ result: "applied" });
    const captura = await guardar(dados, "Li o capítulo dois");
    const sessao = ids.novo();
    await expect(
      mandar(
        dados,
        converter(captura, "sessao_de_estudo", sessao, {
          course_id: curso,
          subject_id: materia,
          day: HOJE,
          minutes: 45,
        }),
      ),
    ).resolves.toMatchObject({ result: "applied" });
    const [gravada] = await itens<{ id: string; state: string }>(dados, "sessoesDeEstudo");
    expect(gravada?.id).toBe(sessao);
    expect(JSON.parse(gravada?.state ?? "")).toMatchObject({
      course_id: curso,
      minutes: 45,
      status: "concluida",
      note: "Li o capítulo dois",
    });
    expect((await capturas(dados)).convertidas[0]?.destination).toMatchObject({
      type: "sessao_de_estudo",
      title: "Sessão de estudo",
    });
    await expect(
      mandar(
        dados,
        desfazerConversao({ id: captura.id, version: 2 }, { type: "sessao_de_estudo", id: sessao }),
      ),
    ).resolves.toMatchObject({ result: "rejected", code: CODIGOS.destinoIndisponivel });
  });

  it("vira nota com o texto no arquivo, e o desfazer manda o arquivo para as excluídas", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const captura = await guardar(dados, "Primeira linha\nSegunda linha");
    const destino = ids.novo();
    await expect(
      mandar(dados, converter(captura, "nota", destino, { notebook_id: null })),
    ).resolves.toMatchObject({ result: "applied", version: 2 });
    const [caminho, ...outros] = um.pasta.caminhos();
    expect(outros).toEqual([]);
    expect(um.pasta.texto(caminho ?? "")).toContain("Segunda linha");
    const nota = (await dados.consultar("nota", { id: destino })) as { content: string };
    expect(textoDoDocumento(JSON.parse(nota.content))).toContain("Segunda linha");
    expect((await capturas(dados)).convertidas[0]?.destination).toMatchObject({
      type: "nota",
      id: destino,
    });
    expect(await origem(dados, destino)).toMatchObject({ id: captura.id });

    await expect(
      mandar(
        dados,
        desfazerConversao({ id: captura.id, version: 2 }, { type: "nota", id: destino }),
      ),
    ).resolves.toMatchObject({ result: "applied" });
    expect(um.pasta.caminhos().every((c) => c.startsWith(".excluidas/"))).toBe(true);
    expect((await capturas(dados)).pendentes).toMatchObject([{ id: captura.id }]);
  });

  it("não desfaz a nota que já foi editada", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const captura = await guardar(dados, "Rascunho de nota");
    const destino = ids.novo();
    await mandar(dados, converter(captura, "nota", destino, { notebook_id: null }));
    await expect(
      enviar(dados, "salvarNota", destino, 1, { title: { seen: null, next: "Título novo" } }),
    ).resolves.toMatchObject({ result: "applied" });
    await expect(
      mandar(
        dados,
        desfazerConversao({ id: captura.id, version: 2 }, { type: "nota", id: destino }),
      ),
    ).resolves.toMatchObject({ result: "rejected", code: CODIGOS.destinoMudou });
    expect(um.pasta.caminhos().some((c) => c.startsWith(".excluidas/"))).toBe(false);
    expect((await capturas(dados)).convertidas).toHaveLength(1);
  });

  it("nunca tira o texto da captura antes de a nota existir, e o reenvio não a duplica", async () => {
    const um = aparelho();
    const dados = um.abrir();
    const captura = await guardar(dados, "Texto que não pode sumir");
    const destino = ids.novo();
    const pedido = converter(captura, "nota", destino, { notebook_id: null });
    um.pasta.situar("ausente");
    const tentativa = await mandar(dados, pedido).then(
      ({ result }) => result,
      () => "falhou",
    );
    expect(tentativa).not.toBe("applied");
    expect((await capturas(um.abrir())).pendentes).toMatchObject([
      { id: captura.id, version: 1, text: "Texto que não pode sumir" },
    ]);

    um.pasta.situar("disponivel");
    // A nota entra e o banco cai antes de gravar a captura: o texto fica nos dois.
    const outra = um.abrir();
    await outra.consultar("cadernos");
    um.falharAoGravar("copia.captura~");
    await mandar(outra, pedido).catch(() => {});
    expect((await capturas(um.abrir())).pendentes).toMatchObject([{ id: captura.id }]);
    expect(um.pasta.caminhos()).toHaveLength(1);

    await expect(mandar(um.abrir(), pedido)).resolves.toMatchObject({ result: "applied" });
    expect(um.pasta.caminhos()).toHaveLength(1);
    expect((await capturas(um.abrir())).convertidas).toHaveLength(1);
  });

  it("entrega as pendentes em páginas, a partir da captura pedida", async () => {
    const dados = aparelho().abrir();
    const feitas = [];
    for (let i = 0; i < LIMITES.lista + 1; i++) {
      vi.setSystemTime(new Date(Date.parse(AGORA) + i * 1000));
      feitas.push(await guardar(dados, `Captura ${i}`));
    }
    const primeira = await capturas(dados);
    expect(primeira.pendentes).toHaveLength(LIMITES.lista);
    expect(primeira.mais).toBe(true);
    const segunda = await capturas(dados, { antes: primeira.pendentes.at(-1)?.id ?? "" });
    expect(segunda).toMatchObject({ mais: false, pendentes: [{ text: "Captura 0" }] });
    expect(await contagem(dados)).toEqual({ pendentes: LIMITES.lista + 1 });
    const [uma] = (await capturas(dados, { id: feitas[3]?.id ?? "" })).pendentes;
    expect(uma?.text).toBe("Captura 3");
  });
});
