import { mkdir, mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, it } from "vitest";
import { abrirPastaDaExportacao, comPastaDaExportacao } from "../lib/exportacao-temporarios.ts";

it("limpa a pasta antiga mesmo se o processo novo tiver o mesmo PID", async () => {
  const raiz = await mkdtemp(join(tmpdir(), "prova-exportacao-"));
  try {
    const velha = `exportacao-lg01-${process.pid}-ABC123`;
    await mkdir(join(raiz, velha));
    const ontem = new Date(Date.now() - 86_400_000);
    await utimes(join(raiz, velha), ontem, ontem);
    const recente = "exportacao-lg01-DEF456";
    await mkdir(join(raiz, recente));
    const nova = await abrirPastaDaExportacao(raiz);
    expect(basename(nova)).toMatch(/^exportacao-lg01-\d+-[a-zA-Z0-9]{6}$/);
    expect((await readdir(raiz)).sort()).toEqual([recente, basename(nova)].sort());
  } finally {
    await rm(raiz, { recursive: true, force: true });
  }
});

it("remove a sobra antiga de outro PID vivo e preserva a pasta recente", async () => {
  const raiz = await mkdtemp(join(tmpdir(), "prova-exportacao-"));
  try {
    const antiga = `exportacao-lg01-${process.ppid}-ABC123`;
    const recente = `exportacao-lg01-${process.ppid}-DEF456`;
    await mkdir(join(raiz, antiga));
    await mkdir(join(raiz, recente));
    const anteontem = new Date(Date.now() - 2 * 86_400_000);
    await utimes(join(raiz, antiga), anteontem, anteontem);
    const nova = await abrirPastaDaExportacao(raiz);
    expect((await readdir(raiz)).sort()).toEqual([recente, basename(nova)].sort());
  } finally {
    await rm(raiz, { recursive: true, force: true });
  }
});

it("volta a varrer sobras que envelheceram entre duas montagens do mesmo processo", async () => {
  const raiz = await mkdtemp(join(tmpdir(), "prova-exportacao-"));
  try {
    const sobra = join(raiz, "exportacao-lg01-ABC123");
    await mkdir(sobra);
    await abrirPastaDaExportacao(raiz);
    expect(await readdir(raiz)).toContain(basename(sobra));
    const antiga = new Date(Date.now() - 2 * 86_400_000);
    await utimes(sobra, antiga, antiga);
    await abrirPastaDaExportacao(raiz);
    expect(await readdir(raiz)).not.toContain(basename(sobra));
  } finally {
    await rm(raiz, { recursive: true, force: true });
  }
});

it.each([true, false])(
  "varre no encerramento, inclusive se a montagem falhar (%s)",
  async (falha) => {
    const raiz = await mkdtemp(join(tmpdir(), "prova-exportacao-"));
    try {
      const recenteDeOutro = `exportacao-lg01-${process.ppid}-VIVA12`;
      await mkdir(join(raiz, recenteDeOutro));
      const perdida = "exportacao-lg01-2147483647-CAIU12";
      const montar = comPastaDaExportacao(async () => {
        await mkdir(join(raiz, perdida));
        if (falha) throw new Error("Falha sintética");
      }, raiz);
      if (falha) await expect(montar).rejects.toThrow("Falha sintética");
      else await montar;
      expect(await readdir(raiz)).toEqual([recenteDeOutro]);
    } finally {
      await rm(raiz, { recursive: true, force: true });
    }
  },
);
