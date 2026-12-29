/** Falha depois de migrar: o que volta, o que se restaura e o que se diz. Os ajudantes e o que é de mentira: `instalacao-de-mentira.ts`. */
// @vitest-environment node
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  chamadas,
  conferencias,
  copias,
  dados,
  falharNaTroca,
  falhou,
  instalada,
  migracaoNova,
  migradaEFalha,
  noAr,
  noRecibo,
  pasta,
  provocar,
  restauracoes,
  rodar,
  semPortas,
  travas,
} from "./instalacao-de-mentira.ts";

travas(() => {
  it("migrado e com falha depois: só diz que voltou depois de ler e gravar pela anterior", () => {
    const antes = migradaEFalha();
    writeFileSync(join(pasta, "chamadas"), "");

    const saida = rodar("instalar.sh", semPortas);

    falhou(saida, antes, /ao trocar o app/, /^A versão anterior voltou ao ar\.$/);
    expect(saida.stderr).toContain("conferi que a versão anterior lê e grava");
    // Uma da versão nova, antes da troca, e uma da anterior, na volta.
    expect(conferencias()).toEqual([
      expect.stringMatching(/--gravar$/),
      expect.stringMatching(/--gravar$/),
    ]);
    // Cada uma numa cópia do banco, que sai depois: nada do que a conferência grava fica.
    const pedidos = chamadas().filter((c) => /copiar-para-prova|fim-da-prova|--gravar$/.test(c));
    expect(pedidos.map((c) => c.split(" ").at(-1))).toEqual([
      "copiar-para-prova",
      "--gravar",
      "fim-da-prova",
      "copiar-para-prova",
      "--gravar",
      "fim-da-prova",
    ]);
    expect(restauracoes()).toEqual([]);
  });

  it("se a anterior não funciona no banco migrado, restaura a cópia de antes, com o app parado", () => {
    migradaEFalha();
    migracaoNova();
    provocar("quebra");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(restauracoes()).toEqual([
      expect.stringContaining(join(dados, "copias", copias()[0] ?? "-")),
    ]);
    expect(saida.stderr).toContain("voltou à cópia feita antes de migrar");
    expect(saida.stderr).toContain("A versão anterior voltou ao ar.");
    expect(noAr(noRecibo("processo"))).toBe(true);
    // Restaurou antes de religar a anterior no banco de verdade, e não depois.
    const tudo = chamadas();
    const restaurou = tudo.findIndex((c) => c.includes("app-de-teste.ts restaurar "));
    expect(tudo.slice(restaurou).filter((c) => c.endsWith("server.js")).length).toBeGreaterThan(0);
  });

  it("se a restauração também falhar, diz a verdade e mostra o comando", () => {
    migradaEFalha();
    migracaoNova();
    provocar("quebra");
    provocar("falha-restauracao");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).not.toContain("Nada foi perdido");
    expect(saida.stderr).not.toContain("voltou ao ar");
    expect(saida.stderr).toContain("FALHOU");
    expect(saida.stderr).toMatch(
      /docker exec -i app-de-teste-\w+-banco-1 pg_restore .*--clean --if-exists --create .*\.dump"/,
    );
    // O diário fica: a atualização não terminou nem voltou.
    expect(existsSync(join(dados, "troca.plist"))).toBe(true);
  });

  it("nunca diz que nada foi perdido sem ter conferido", () => {
    instalada();
    falharNaTroca();
    provocar("falha-conferencia", "9");

    const saida = rodar("instalar.sh", semPortas);

    expect(saida.status).not.toBe(0);
    expect(saida.stderr).not.toContain("Nada foi perdido");
    expect(restauracoes()).toEqual([]);
  });

  it("o diário guarda a cópia antes de migrar e só sai depois de restaurar", () => {
    instalada();
    migracaoNova();
    provocar("quebra");
    falharNaTroca();

    expect(rodar("instalar.sh", semPortas).status).not.toBe(0);

    expect(chamadas()).toContain(
      `diário na migração: ${join(dados, "copias", copias()[0] ?? "-")}`,
    );
    expect(chamadas()).toContain("restaurou com o diário");
    expect(existsSync(join(dados, "troca.plist"))).toBe(false);
  });
});
