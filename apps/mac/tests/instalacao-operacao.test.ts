/** Uma operação de cada vez, o processo alheio e o que abrir.sh diz do serviço. Os ajudantes e o que é de mentira: `instalacao-de-mentira.ts`. */
// @vitest-environment node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  ambiente,
  BANCO_DO_SERVICO,
  bancoDoServico,
  dados,
  destino,
  encurtarEsperaDoEncerrar,
  filhos,
  instalada,
  noRecibo,
  pasta,
  processoQualquer,
  provocar,
  retrato,
  rodar,
  script,
  travas,
  vivo,
} from "./instalacao-de-mentira.ts";

travas(() => {
  it.each(["instalar.sh", "abrir.sh", "remover.sh"])(
    "%s não roda enquanto outra operação desta instalação está viva",
    (nome) => {
      instalada();
      const { processo, inicio } = processoQualquer();
      writeFileSync(`${dados}.trava`, `${processo} ${inicio}\n`);
      const antes = [retrato(destino), retrato(dados)];

      const saida = rodar(nome);

      expect(saida.stderr).toContain(
        `Outra operação nesta instalação está rodando, no processo ${processo}`,
      );
      expect(saida.status).not.toBe(0);
      expect([retrato(destino), retrato(dados)]).toEqual(antes);
      // O número agora é de outro: o dono morreu, e a trava é de quem chegar.
      writeFileSync(`${dados}.trava`, `${processo} Mon Jan  1 00:00:00 2024\n`);
      const depois = rodar(nome);
      expect(depois.status, depois.stderr).toBe(0);
      // E se solta quando a operação termina.
      expect(readFileSync(`${dados}.trava`, "utf8")).toBe("");
    },
  );

  it("avisado, o processo que virou outro comando não leva KILL", { timeout: 60_000 }, async () => {
    const marca = join(pasta, "pronto");
    const filho = spawn("/bin/sh", [
      "-c",
      `trap 'exec /bin/sleep 61' TERM; : >"${marca}"; while :; do /bin/sleep 0.1; done`,
    ]);
    filhos.push(filho);
    await vi.waitFor(() => expect(existsSync(marca)).toBe(true));
    encurtarEsperaDoEncerrar();

    const saida = spawnSync(
      "/bin/bash",
      ["-c", 'set -eu; . "$1"; encerrar "$2"', "_", script("comum.sh"), String(filho.pid)],
      { encoding: "utf8", env: ambiente(), timeout: 30_000 },
    );

    expect(saida.status, saida.stderr).toBe(0);
    expect(vivo(filho)).toBe(true);
  });

  it("abrir.sh religa o serviço que está no ar respondendo erro", () => {
    instalada();
    const [pid, pasta_] = readFileSync(join(pasta, "porta-3991"), "utf8").split("|");
    // O mesmo processo do recibo, sem endereço de banco: responde a página e erra ao entrar.
    writeFileSync(join(pasta, "porta-3991"), `${pid}|${pasta_}|\n`);

    const saida = rodar("abrir.sh");

    expect(saida.status, saida.stderr).toBe(0);
    expect(bancoDoServico()).toBe(BANCO_DO_SERVICO);
    expect(noRecibo("processo")).not.toBe(pid);
  });

  it("abrir.sh não diz que está tudo certo quando o serviço continua respondendo erro", () => {
    instalada();
    provocar("falha-conferencia", "9");

    const saida = rodar("abrir.sh");

    expect(saida.status).not.toBe(0);
    expect(saida.stdout).not.toContain("Serviço local em");
    expect(saida.stderr).toContain("responde erro");
  });
});
