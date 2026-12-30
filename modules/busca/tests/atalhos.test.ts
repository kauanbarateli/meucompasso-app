import {
  alvoDoComando,
  atenderComando,
  type ComandoDeTeclado,
  pedirComando,
} from "@app/cliente/comandos";
import { describe, expect, it, vi } from "vitest";
import {
  atalhosValendo,
  comandosDaCasca,
  combinacaoDe,
  nomeDaCombinacao,
  quemUsa,
  recusaDaCombinacao,
} from "../dominio.ts";

const tecla = (
  code: string,
  mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", true>>,
) =>
  combinacaoDe({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

const comandos: ComandoDeTeclado[] = [
  { id: "captura.capturar", nome: "Capturar", atalho: "Alt+Shift+KeyC" },
  { id: "tarefas.nova", nome: "Nova tarefa", atalho: "Alt+Shift+KeyT", tela: "/tarefas" },
];

describe("a combinação", () => {
  it("tem um texto só, e sem Control, Option ou Command não é atalho", () => {
    expect(tecla("KeyT", { shiftKey: true, altKey: true })).toBe("Alt+Shift+KeyT");
    expect(tecla("KeyT", { shiftKey: true })).toBeNull();
    expect(tecla("ArrowDown", { shiftKey: true })).toBeNull();
    expect(tecla("ShiftLeft", { altKey: true })).toBeNull();
  });

  it.each([
    "Meta+KeyT",
    "Ctrl+KeyT",
    "Meta+KeyC",
    "Shift+Meta+Digit4",
    "Alt+ArrowLeft",
    "Meta+KeyK",
  ])("recusa %s, que o sistema ou o navegador já usam, e diz por quê", (reservada) => {
    expect(recusaDaCombinacao(reservada)).toMatch(/\.$/);
  });

  it("aceita a de fábrica e recusa a escrita fora de ordem", () => {
    for (const { atalho } of comandos) expect(recusaDaCombinacao(atalho as string)).toBeNull();
    expect(recusaDaCombinacao("Shift+Alt+KeyT")).not.toBeNull();
    expect(recusaDaCombinacao("Shift+KeyT")).not.toBeNull();
  });

  it("vale a escolha, e a de fábrica cede para quem a tomou", () => {
    const escolhas = { "captura.capturar": "Alt+Shift+KeyT" };
    expect(atalhosValendo(comandos, escolhas)).toEqual(
      new Map([
        ["captura.capturar", "Alt+Shift+KeyT"],
        ["tarefas.nova", null],
      ]),
    );
    expect(atalhosValendo(comandos, { "tarefas.nova": null }).get("tarefas.nova")).toBeNull();
    expect(quemUsa(comandos, {}, "Alt+Shift+KeyT", "captura.capturar")?.nome).toBe("Nova tarefa");
    expect(nomeDaCombinacao("Alt+Shift+KeyT", true)).toBe("⌥⇧T");
    expect(nomeDaCombinacao("Alt+Shift+Digit1", false)).toBe("Alt+Shift+1");
  });
});

describe("os comandos de cada casca", () => {
  const telas = [
    { id: "tarefas", titulo: "Tarefas", endereco: "/tarefas" },
    { id: "drive", modulo: "arquivos", titulo: "Drive", endereco: "/drive" },
  ];

  it("comando novo de um módulo entra só por ter sido declarado", () => {
    const novo = { id: "tarefas.duplicar", modulo: "tarefas", nome: "Duplicar", tela: "/tarefas" };
    const nomes = comandosDaCasca([novo], telas, new Set()).map(({ nome }) => nome);
    expect(nomes).toEqual([
      "Duplicar",
      "Ir para Tarefas",
      "Ir para Drive",
      "Ver os atalhos de teclado",
    ]);
  });

  it("o de área desativada some, e o de tela que a casca não tem não aparece", () => {
    const declarados = [
      { id: "capturar.ja", modulo: "captura", nome: "Capturar" },
      { id: "projetos.novo", modulo: "projetos", nome: "Novo projeto", tela: "/projetos" },
      { id: "tarefas.nova", modulo: "tarefas", nome: "Nova tarefa", tela: "/tarefas" },
    ];
    const oferecidos = comandosDaCasca(declarados, telas, new Set(["captura", "arquivos"]));
    expect(oferecidos.map(({ id }) => id)).toEqual(["tarefas.nova", "ir.tarefas", "ir.atalhos"]);
  });
});

describe("o comando", () => {
  it("é atendido por quem está na tela; sem ninguém, vai à tela dele e roda quando ela chega", () => {
    const irPara = vi.fn();
    const executar = vi.fn();
    const nova = comandos[1] as ComandoDeTeclado;
    expect(alvoDoComando(nova)).toBeNull();
    pedirComando(nova, irPara);
    expect(irPara).toHaveBeenCalledWith("/tarefas");
    const largar = atenderComando(nova.id, executar);
    expect(executar).toHaveBeenCalledTimes(1);
    pedirComando(nova, irPara);
    expect(executar).toHaveBeenCalledTimes(2);
    expect(irPara).toHaveBeenCalledTimes(1);
    largar();
    expect(alvoDoComando(nova)).toBeNull();
  });

  it("de navegação só navega", () => {
    const irPara = vi.fn();
    pedirComando({ id: "ir.notas", nome: "Ir para Notas", tela: "/notas" }, irPara);
    expect(irPara).toHaveBeenCalledWith("/notas");
  });
});
