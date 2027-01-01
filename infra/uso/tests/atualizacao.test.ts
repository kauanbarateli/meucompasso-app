import { describe, expect, it } from "vitest";
import {
  bancoAFrente,
  dataDaCopia,
  desconhecidasDoCodigo,
  faltamMigracoes,
  fraseDoBancoAFrente,
  qualServe,
  type Troca,
  trocar,
} from "../atualizacao.ts";

/** Um ambiente de mentira: o que foi ligado, e o que o banco diz que já aplicou. */
function ambiente({
  copia = () => {},
  migracao = "confirma" as "confirma" | "desfaz" | "sem novas" | "confirma e cai",
  falhasDaNova = 0,
  bancoMudo = false,
} = {}) {
  const passos: string[] = [];
  let banco = "001";
  let falhas = falhasDaNova;
  const troca: Troca = {
    async copiar() {
      copia();
      return "/pasta/copias/agora.dump";
    },
    async aplicadas() {
      if (bancoMudo && passos.includes("migrar")) throw new Error("banco fora");
      return banco;
    },
    async migrar() {
      passos.push("migrar");
      if (migracao === "desfaz") throw new Error("division by zero");
      if (migracao !== "sem novas") banco = "001,002";
      if (migracao === "confirma e cai") throw new Error("conexão caiu depois de confirmar");
    },
    async ligarNova() {
      passos.push("nova");
      if (falhas-- > 0) throw new Error("O serviço não respondeu.");
    },
    async voltarAntiga() {
      passos.push("antiga");
    },
    anotar: (antes) => void passos.push(`anota ${antes}`),
    concluir: () => void passos.push("conclui"),
    marcar: (versao) => void passos.push(`marca ${versao}`),
    comoVoltar: (caminho) => `voltar de ${caminho}`,
  };
  return { troca, passos };
}

const erroDe = (troca: Troca) =>
  trocar(troca).then(
    () => "",
    (erro: Error) => erro.message,
  );

describe("atualizar o ambiente de uso", () => {
  it("copia, marca a nova, migra e liga a nova", async () => {
    const { troca, passos } = ambiente();
    await expect(trocar(troca)).resolves.toBe("/pasta/copias/agora.dump");
    expect(passos).toEqual(["anota 001", "marca nova", "migrar", "nova", "conclui"]);
  });

  it("devolve a antiga quando a cópia falha", async () => {
    const { troca, passos } = ambiente({
      copia: () => {
        throw new Error("disco cheio");
      },
    });
    expect(await erroDe(troca)).toContain("o banco não mudou; a anterior está no ar");
    expect(passos).toEqual(["marca antiga", "conclui", "antiga"]);
  });

  it("devolve a antiga quando a migração se desfaz", async () => {
    const { troca, passos } = ambiente({ migracao: "desfaz" });
    const erro = await erroDe(troca);
    expect(erro).toContain("o banco não mudou; a anterior está no ar");
    expect(erro).toContain("division by zero");
    expect(passos).toEqual([
      "anota 001",
      "marca nova",
      "migrar",
      "marca antiga",
      "conclui",
      "antiga",
    ]);
  });

  it("não manda subir de novo quando a recusa da antiga já traz o comando dela", async () => {
    const { troca } = ambiente({ migracao: "desfaz" });
    troca.voltarAntiga = async () => {
      throw new Error("A compilação em uso é mais velha que o banco. Rode `pnpm uso:atualizar`.");
    };
    const erro = await erroDe(troca);
    expect(erro).toContain("a anterior também não subiu");
    expect(erro).toContain("pnpm uso:atualizar");
    expect(erro).not.toContain("pnpm uso:subir");
  });

  it("depois de confirmada, tenta a nova outra vez e fica nela", async () => {
    const { troca, passos } = ambiente({ falhasDaNova: 1 });
    expect(await erroDe(troca)).toBe("");
    expect(passos).toEqual(["anota 001", "marca nova", "migrar", "nova", "nova", "conclui"]);
  });

  it("depois de confirmada, nunca liga a antiga: deixa parado e diz como voltar", async () => {
    const { troca, passos } = ambiente({ falhasDaNova: 2 });
    const erro = await erroDe(troca);
    expect(erro).toContain("O banco já está na versão nova");
    expect(erro).toContain("/pasta/copias/agora.dump");
    expect(erro).toContain("voltar de /pasta/copias/agora.dump");
    expect(erro).not.toContain("a anterior está no ar");
    // Sem `conclui`: a anotação fica para o próximo comando.
    expect(passos).toEqual(["anota 001", "marca nova", "migrar", "nova", "nova"]);
  });

  it("acredita no banco, e não no lugar onde o erro apareceu", async () => {
    const { troca, passos } = ambiente({ migracao: "confirma e cai" });
    expect(await erroDe(troca)).toBe("");
    expect(passos).toEqual(["anota 001", "marca nova", "migrar", "nova", "conclui"]);
  });

  it("sem migração nova, a antiga volta: o banco é o mesmo", async () => {
    const { troca, passos } = ambiente({ migracao: "sem novas", falhasDaNova: 1 });
    expect(await erroDe(troca)).toContain("o banco não mudou");
    expect(passos).toEqual([
      "anota 001",
      "marca nova",
      "migrar",
      "nova",
      "marca antiga",
      "conclui",
      "antiga",
    ]);
  });

  it("sem resposta do banco, não liga versão nenhuma", async () => {
    const { troca, passos } = ambiente({ migracao: "desfaz", bancoMudo: true });
    const erro = await erroDe(troca);
    expect(erro).toContain("Não deu para saber se a migração entrou");
    expect(erro.indexOf("pnpm uso:subir")).toBeLessThan(erro.indexOf("voltar de"));
    expect(erro).toContain("voltar de");
    expect(passos).toEqual(["anota 001", "marca nova", "migrar"]);
  });

  it.each(["desfaz", "sem novas"] as const)(
    "presa por uma falha anterior (%s), não liga a antiga e aponta a primeira cópia",
    async (migracao) => {
      const { troca, passos } = ambiente({ migracao, falhasDaNova: 2 });
      troca.preso = { copia: "/pasta/copias/primeira.dump" };
      const erro = await erroDe(troca);
      expect(erro).toContain("voltar de /pasta/copias/primeira.dump");
      expect(erro).toContain("A desta tentativa");
      expect(erro).toContain("/pasta/copias/agora.dump");
      // Migração que não entrou: `subir` ligaria código sem ela.
      expect(erro).toContain(
        migracao === "desfaz"
          ? "a versão nova: pnpm uso:atualizar"
          : "a versão nova: pnpm uso:subir",
      );
      expect(passos).not.toContain("antiga");
      expect(passos.filter((passo) => /^(anota|marca|conclui)/.test(passo))).toEqual([]);
    },
  );
});

it("depois de um corte, o banco igual ao de antes fica com a antiga", () => {
  const emCurso = { antiga: ".next-uso", nova: ".next-uso-b", antes: "001" };
  expect(qualServe(emCurso, "001")).toBe("antiga");
  expect(qualServe(emCurso, "001,002")).toBe("nova");
});

it("aponta a migração que a compilação pede e o banco não tem", () => {
  expect(faltamMigracoes(["001", "002"], "001,002,003")).toEqual([]);
  expect(faltamMigracoes(["001", "002"], "001")).toEqual(["002"]);
});

it("lê a data no nome da cópia", () => {
  expect(dataDaCopia("/casa/copias/2026-12-27T10-23-50-556Z.dump")).toBe("2026-12-27 10:23 UTC");
});

describe("código mais velho que o banco", () => {
  it("aponta o que o banco tem e o código não conhece", () => {
    expect(desconhecidasDoCodigo(["001.sql", "002.sql"], "001.sql,002.sql")).toEqual([]);
    // Código mais novo que o banco é a atualização de sempre.
    expect(desconhecidasDoCodigo(["001.sql", "002.sql"], "001.sql")).toEqual([]);
    expect(desconhecidasDoCodigo(["001.sql"], "001.sql,002.sql,003.sql")).toEqual([
      "002.sql",
      "003.sql",
    ]);
    // Sem base, ou sem nada aplicado, não há o que recusar.
    expect(desconhecidasDoCodigo(["001.sql"], "")).toEqual([]);
  });
});

describe("o que o `uso:subir` liga", () => {
  const antigo = ["001.sql"];
  const novo = ["001.sql", "002.sql"];
  const ligar = (aplicadas: string, doCodigo: string[], daCompilacao?: string[]) =>
    bancoAFrente({ aplicadas, doCodigo, daCompilacao });

  it("recusa o código, ou a compilação, que não conhece o que o banco tem", () => {
    expect(ligar("001.sql,002.sql", antigo, novo)).toEqual({
      quem: "codigo",
      primeira: "002.sql",
      quantas: 1,
    });
    expect(ligar("001.sql,002.sql", novo, antigo)).toEqual({
      quem: "compilacao",
      primeira: "002.sql",
      quantas: 1,
    });
    // Sem a lista, de antes de ela existir, quem responde é o código.
    expect(ligar("001.sql,002.sql", antigo)?.quem).toBe("codigo");
  });

  it("sobe a volta a uma cópia antiga, e o código novo sobre ela", () => {
    expect(ligar("001.sql", antigo, antigo)).toBeUndefined();
    expect(ligar("001.sql", novo, antigo)).toBeUndefined();
  });
});

describe("a recusa do banco à frente", () => {
  const atrasado = { quem: "codigo" as const, primeira: "002.sql", quantas: 1 };

  it("traz o `git checkout` preenchido com a versão que atualizou o banco", () => {
    const frase = fraseDoBancoAFrente(atrasado, { comando: "subir", commit: "abc1234" });
    expect(frase).toContain("`git checkout abc1234`");
    expect(frase).toContain("`pnpm uso:subir`");
    // Sem a anotação da compilação, não inventa o commit.
    const semCommit = fraseDoBancoAFrente(atrasado, { comando: "atualizar" });
    expect(semCommit).not.toMatch(/undefined|git checkout/);
    expect(semCommit).toContain("`pnpm uso:atualizar`");
  });

  it("com a compilação atrasada, manda compilar o código de agora", () => {
    const frase = fraseDoBancoAFrente({ ...atrasado, quem: "compilacao" }, { comando: "subir" });
    expect(frase).toContain("`pnpm uso:atualizar`");
    expect(frase).not.toContain("git checkout");
  });
});
