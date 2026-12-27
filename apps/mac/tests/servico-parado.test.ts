import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { avisoSemServico, tituloSemServico } from "@app/ui";
import { afterEach, expect, it } from "vitest";

const ler = (caminho: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${caminho}`, import.meta.url)), "utf8");
const marcar = (local: boolean) =>
  Object.assign(globalThis, { __servicoDesteMac: local || undefined });

afterEach(() => marcar(false));

it("a tela e a ponte do Mac dizem a mesma frase, e na web fica o texto de sempre", () => {
  expect(avisoSemServico("Sem internet.")).toBe("Sem internet.");
  expect(tituloSemServico("Sem internet")).toBe("Sem internet");
  marcar(true);
  const frase = avisoSemServico("Sem internet.");
  expect(frase).toContain("Ligar o serviço");
  expect(ler("apps/mac/Packages/ShellKit/Sources/Ponte.swift")).toContain(`"${frase}"`);
  expect(avisoSemServico("Sem internet.", "E depois.")).toBe(`${frase} E depois.`);
});

/** O que escapar volta a dizer "sem internet" com o serviço deste Mac parado. */
it("nenhuma tela do Mac escreve falta de internet por fora do lugar único", () => {
  const arquivos = execFileSync("git", ["ls-files", "modules", "packages/ui", "apps/mac/pacote"], {
    cwd: fileURLToPath(new URL("../../../", import.meta.url)),
    encoding: "utf8",
  })
    .split("\n")
    .filter((nome) => /\.tsx?$/.test(nome) && !/(\.test\.|\/tests\/|servico-parado)/.test(nome))
    // O erro da cópia da Agenda é do domínio: quem o mostra é o app, que o embrulha.
    .filter((nome) => nome !== "modules/agenda/local.ts")
    // Apagado e ainda não confirmado continua na lista do git.
    .filter((nome) => existsSync(new URL(`../../../${nome}`, import.meta.url)));
  const escapes = arquivos.flatMap((arquivo) =>
    ler(arquivo)
      // O que já vai embrulhado, com o texto de sempre dentro.
      .replace(/(avisoSemServico|tituloSemServico)\(\s*("[^"]*"|`[^`]*`)(,\s*"[^"]*")?,?\s*\)/g, "")
      // O que já escolhe entre a frase do serviço e a de sempre.
      .replace(/servicoDesteMac\(\)\s*\?\s*"[^"]*"\s*:\s*"[^"]*"/g, "")
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(linha))
      .filter((linha) =>
        /["`>][^"`<]*(Sem internet|Sem conexão|precisa de internet|Confira (a )?(conexão com a )?internet|[Cc]onecte[^"`<.]* à internet)/.test(
          linha,
        ),
      )
      .map((linha) => `${arquivo}: ${linha.trim()}`),
  );
  expect(escapes).toEqual([]);
});
