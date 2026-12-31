/** O macOS mínimo é um número só, e abaixo dele a instalação diz o motivo. */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { recursos } from "../../web/telas/conheca/conteudo.ts";

const ler = (caminho: string) => readFileSync(new URL(caminho, import.meta.url), "utf8");
const { sistemaMinimo } = JSON.parse(ler("../identidade.json")) as { sistemaMinimo: string };
const COMUM = fileURLToPath(new URL("../scripts/comum.sh", import.meta.url));

/** A conferência dos scripts, com o sistema e o chip ditos pelo teste. */
function conferir(sistema: string, chipApple: boolean) {
  const roteiro = `. "$1"; SISTEMA="$2" CHIP="$3"
    sistema_do_mac() { echo "$SISTEMA"; }
    tem_chip_apple() { [ "$CHIP" = sim ]; }
    exigir_sistema`;
  const argumentos = ["-c", roteiro, "_", COMUM, sistema, chipApple ? "sim" : "nao"];
  return spawnSync("/bin/bash", argumentos, { encoding: "utf8" });
}

describe("o macOS mínimo", () => {
  it("é o mesmo no pacote Swift, no README e na página de download", () => {
    expect(ler("../Package.swift")).toContain(`.macOS("${sistemaMinimo}")`);
    expect(ler("../README.md")).toContain(`macOS ${sistemaMinimo} ou mais novo`);
    expect(recursos.download?.minimo ?? sistemaMinimo).toContain(sistemaMinimo);
  });

  // `plutil` e a ordenação são os do macOS.
  describe.skipIf(process.platform !== "darwin")("na instalação", () => {
    it.each(["13.2.1", "12.7", "9.0"])("no macOS %s, para e diz o que falta", (sistema) => {
      const { status, stderr } = conferir(sistema, true);
      expect(status).toBe(1);
      expect(stderr).toContain(`precisa do macOS ${sistemaMinimo} ou mais novo`);
      expect(stderr).toContain(`está no ${sistema}. Nada foi feito.`);
    });

    it.each(["13.3", "13.3.1", "14.0", "27.2"])("no macOS %s, segue", (sistema) => {
      expect(conferir(sistema, true)).toMatchObject({ status: 0, stderr: "" });
    });

    it("em Mac Intel, para mesmo com o sistema novo", () => {
      const { status, stderr } = conferir("15.0", false);
      expect(status).toBe(1);
      expect(stderr).toContain("chip Apple");
    });
  });
});
