import { identificador } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import type { Contexto, FonteDePergunta, ModuloNoServidor } from "@app/servidor/modulo";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";
import { afterAll, describe, expect, it, vi } from "vitest";
import { perguntarAoRegistro, registrarPerguntas } from "../lib/perguntas.ts";

const banco = new Kysely<object>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});
afterAll(() => banco.destroy());
const comContexto = <T>(trabalho: (contexto: Contexto) => Promise<T>) =>
  banco
    .transaction()
    .execute((transacao) =>
      trabalho({
        banco: transacao,
        titular: identificador("00000000-0000-4000-8000-000000000001"),
        fuso: fuso("UTC"),
        agora: instante("2026-12-27T12:00:00Z"),
        alcanca: () => true,
      }),
    );
function modulo(id: string, fontes: FonteDePergunta[]): ModuloNoServidor {
  return {
    id,
    perguntas: fontes,
    comandos: {},
    consultas: {},
    inventario: [],
    dadosDaConta: {
      async exportar() {
        return {};
      },
      async excluir() {},
    },
  };
}
function fonte(ler: FonteDePergunta["ler"]): FonteDePergunta {
  return { tipo: "hoje", titulo: "Tarefas", capacidade: "tarefas.ler", ler };
}

describe("perguntas registradas", () => {
  it("não consulta a fonte que não recebeu permissão", async () => {
    const ler = vi.fn(async () => ({ total: 0, registros: [] }));
    const fontes = registrarPerguntas([modulo("tarefas", [fonte(ler)])]);
    expect(
      await comContexto((contexto) =>
        perguntarAoRegistro(contexto, fontes, "hoje", async () => false),
      ),
    ).toEqual({
      situacao: "sem_permissao",
      fonte: "Tarefas",
    });
    expect(ler).not.toHaveBeenCalled();
  });
  it("sem capacidade nem consulta a regra ou a fonte", async () => {
    const ler = vi.fn(async () => ({ total: 0, registros: [] }));
    const permitida = vi.fn(async () => true);
    const fontes = registrarPerguntas([modulo("tarefas", [fonte(ler)])]);
    expect(
      await comContexto((contexto) =>
        perguntarAoRegistro({ ...contexto, alcanca: () => false }, fontes, "hoje", permitida),
      ),
    ).toEqual({ situacao: "sem_permissao", fonte: "Tarefas" });
    expect(ler).not.toHaveBeenCalled();
    expect(permitida).not.toHaveBeenCalled();
  });
  it("usa a contagem e as referências que vieram da fonte autorizada", async () => {
    const ler = vi.fn(async () => ({ total: 0, registros: [] }));
    const fontes = registrarPerguntas([modulo("tarefas", [fonte(ler)])]);
    expect(
      await comContexto((contexto) =>
        perguntarAoRegistro(contexto, fontes, "hoje", async () => true),
      ),
    ).toEqual({
      situacao: "encontrada",
      fonte: "Tarefas",
      total: 0,
      registros: [],
    });
  });
  it("recusa o Cofre e duas fontes com o mesmo tipo na montagem", () => {
    const item = fonte(async () => ({ total: 0, registros: [] }));
    expect(() => registrarPerguntas([modulo("cofre", [item])])).toThrow(/Cofre/);
    expect(() => registrarPerguntas([modulo("tarefas", [item]), modulo("outra", [item])])).toThrow(
      /repetida/,
    );
  });
});
