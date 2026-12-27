/** A versão nova antes e depois de chegar à porta real, e as cópias. Os ajudantes e o que é de mentira: `instalacao-de-mentira.ts`. */
// @vitest-environment node
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  chamadas,
  comMigracaoNova,
  comTarefas,
  copias,
  dados,
  falharNaTroca,
  instalada,
  ler,
  migracaoNova,
  noRecibo,
  pasta,
  provocar,
  quatroVersoes,
  restauracoes,
  rodar,
  semPortas,
  travas,
} from "./instalacao-de-mentira.ts";

travas(() => {
  it("nenhuma cópia sai enquanto a atualização não termina bem, e a repetida não cria outra", () => {
    instalada();
    comMigracaoNova();
    falharNaTroca();
    for (const conteudo of ["um ", "um ", "dois ", "dois ", "três "]) {
      provocar("banco", conteudo);
      expect(rodar("instalar.sh", semPortas).status).not.toBe(0);
    }

    expect(copias()).toHaveLength(3);
    rmSync(join(pasta, "bin/mv"));
    expect(rodar("instalar.sh", semPortas).status).toBe(0);
    expect(copias()).toHaveLength(2);
  });

  it("a porta real só abre depois do recibo, e a versão nova é provada no banco já migrado", () => {
    instalada();
    migracaoNova();
    writeFileSync(join(pasta, "subidas"), "");
    writeFileSync(join(pasta, "chamadas"), "");

    expect(rodar("instalar.sh", { ...semPortas, PORTA: "3995" }).status).toBe(0);

    // Quando o serviço sobe na porta de verdade, o recibo já diz a versão e a porta novas.
    const naReal = ler(join(pasta, "subidas")).filter((linha) => linha.startsWith("3995 "));
    expect(naReal.map((linha) => linha.split(" ").slice(2))).toEqual([
      [noRecibo("versao"), "3995"],
    ]);
    const feitas = chamadas();
    const migrou = feitas.findIndex((c) => c.endsWith("app-de-teste.ts atualizar"));
    expect(migrou).toBeGreaterThan(-1);
    expect(feitas.findIndex((c) => c.endsWith("--gravar"))).toBeGreaterThan(migrou);
  });

  it("a versão nova que não entra nunca chega à porta real, e nada do que se grava se perde", () => {
    const antes = instalada();
    comTarefas();
    migracaoNova();
    provocar("nova-nao-entra");
    provocar("quebra");
    writeFileSync(join(pasta, "subidas"), "");

    const saida = rodar("instalar.sh", { ...semPortas, PORTA: "3995" });

    expect(saida.status).not.toBe(0);
    expect(ler(join(pasta, "subidas")).filter((linha) => linha.startsWith("3995 "))).toEqual([]);
    expect(saida.stderr).toContain("A versão anterior voltou ao ar.");
    quatroVersoes();
    expect(noRecibo("versao")).toBe(antes.versao);
  });

  it("a porta real que não sobe não desfaz nada: fica a versão nova, com o motivo e o abrir.sh", () => {
    const antes = instalada();
    comTarefas();
    migracaoNova();
    provocar("quebra");
    provocar("porta-real-falha");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).toContain("A versão nova está instalada");
    expect(saida.stderr).toContain("O serviço não subiu");
    expect(saida.stderr).toContain("abrir.sh");
    expect(restauracoes()).toEqual([]);
    expect(noRecibo("versao")).not.toBe(antes.versao);
    expect(existsSync(join(dados, "troca.plist"))).toBe(false);
    rmSync(join(pasta, "porta-real-falha"));
    expect(rodar("abrir.sh").status).toBe(0);
    quatroVersoes();
  });
});
