/** OP-04: o comando de quem opera o interruptor (ADR 0076), contra o banco, no papel dele. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { type Ambiente, abrirAmbiente } from "../../../packages/testes/ambiente.ts";
import { modulosDoRepositorio, tratarInterruptor } from "../interruptor.ts";

let ambiente: Ambiente;
let operacao: pg.Client;
const AGORA = new Date("2026-03-16T14:00:00Z");

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    modulos: [],
    conta: { ler: async () => null, criar: async () => {} },
  });
  operacao = new pg.Client(ambiente.configuracao(inject("banco").usuario));
  await operacao.connect();
  await operacao.query("SET ROLE app_operator");
});

afterAll(async () => {
  await operacao?.end();
  await ambiente?.fechar();
});

const comando = async (argumentos: string[], agora = AGORA) => {
  const linhas: string[] = [];
  await tratarInterruptor(operacao, argumentos, (linha) => linhas.push(linha), agora);
  return linhas.join("\n");
};
const RESTO = ["--quem", "responsavel", "--nota", "anotacao sintetica"];
const DESLIGAR = [...RESTO, "--motivo", "defeito", "--previsao", "2026-03-16T18:00:00Z"];

describe("pnpm interruptor", () => {
  it("conhece os módulos com lado servidor, menos conta", () => {
    expect(modulosDoRepositorio()).toContain("tarefas");
    expect(modulosDoRepositorio()).toContain("operacoes");
    expect(modulosDoRepositorio()).not.toContain("conta");
    expect(modulosDoRepositorio()).not.toContain("painel");
  });

  it("registra quem, quando e por quê, e diz há quanto tempo está desligado", async () => {
    await comando(["desligar", "connector", "google", ...DESLIGAR]);
    const lista = await comando(["listar"], new Date(Date.now() + 5 * 60_000));

    expect(lista).toContain("connector google · há 5 min · defeito");
    expect(lista).toContain(
      `responsavel (${inject("banco").usuario}) · desligou connector google · defeito`,
    );
    expect(lista).toContain("anotacao sintetica");

    await comando(["ligar", "connector", "google", ...RESTO]);
    const depois = await comando(["listar"]);
    expect(depois).toContain("Nada desligado.");
    expect(depois).toContain("ficou desligado");
  });

  it.each([
    [["desligar", "module", "tarefa", ...DESLIGAR], /desconhecido/],
    [["desligar", "module", "conta", ...DESLIGAR], /nunca são desligadas/],
    [["desligar", "module", "tarefas", ...RESTO], /motivo/],
    [["desligar", "module", "tarefas", ...DESLIGAR, "--previsao", "2026-03-16T18:00"], /fuso/],
    [["desligar", "module", "tarefas", ...DESLIGAR, "--previsao", "2026-03-16T13:00Z"], /futuro/],
    [["ligar", "module", "tarefas", "--quem", "responsavel"], /--quem e --nota/],
    [["apagar", "module", "tarefas", ...RESTO], /Use:/],
  ])("recusa %j sem gravar", async (argumentos, motivo) => {
    const total = () => ambiente.comoAdmin("SELECT id FROM operation_switches.changes");
    const antes = (await total()).length;

    await expect(comando(argumentos)).rejects.toThrow(motivo);

    expect((await total()).length).toBe(antes);
  });
});
