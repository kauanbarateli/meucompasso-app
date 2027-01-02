import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FalhaDeDados } from "@app/cliente/dados";
import { avisoSemConcluir, avisoSemServico, tituloSemServico } from "@app/ui";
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
  expect(avisoSemServico("Sem internet.", undefined, "E depois.")).toBe(`${frase} E depois.`);
});

/** Os códigos da camada de dados e da ponte do Mac para quem não teve resposta. */
const semRede = [
  ...["sem_resposta", "sem_internet", "sem_contato"].map(
    (codigo) => new FalhaDeDados(codigo, "Falha sintética."),
  ),
  new TypeError("Failed to fetch"),
  new DOMException("O prazo acabou.", "TimeoutError"),
];
const comResposta = [
  ...["indisponivel", "invalido", "sem_permissao"].map(
    (codigo) => new FalhaDeDados(codigo, "Falha sintética."),
  ),
  new Error("Resposta que a tela não entende."),
];

it.each([
  ["no app do Mac com o serviço nele", true],
  ["fora dele", false],
])("%s, só a falta de resposta fala de internet ou de serviço parado", (_caso, local) => {
  marcar(local);
  const semNada = avisoSemServico("Confira a conexão.");
  expect(semNada).toEqual(
    local ? expect.stringContaining("Ligar o serviço") : "Confira a conexão.",
  );
  for (const erro of semRede) expect(avisoSemServico("Confira a conexão.", erro)).toBe(semNada);
  for (const erro of comResposta)
    expect(avisoSemServico("Confira a conexão.", erro, "E depois.")).toBe(
      "Não foi possível carregar agora. Tente de novo.",
    );
  // Onde a ação grava, a falta de resposta é a mesma; o erro do serviço não fala em carregar.
  expect(avisoSemConcluir("Confira a conexão.")).toBe(semNada);
  for (const erro of comResposta)
    expect(avisoSemConcluir("Confira a conexão.", erro)).toBe(
      "Não foi possível concluir agora. Tente de novo.",
    );
});

/** A "conexão" destas é a da conta de fora, e só o serviço no ar é que a manda conferir. */
const DA_CONTA_DE_FORA = [
  "O ClickUp não deixou ler esta tarefa. Confira a conexão em Ajustes.",
  "Nenhuma lista disponível. Confira a conexão no ClickUp.",
  "A conta não permite copiar este arquivo. Confira a conexão.",
];

const DO_CLICKUP_NO_APP_LOCAL = [
  "modules/clickup/lib/alteracao-local.ts",
  "modules/clickup/lib/busca-local.ts",
  "modules/clickup/lib/publicacao-local.ts",
  "modules/conexoes/lib/contas-no-mac.ts",
];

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
    // A lógica do ClickUp no app local, sem serviço no meio: ali a falta de resposta é da rede.
    .filter((nome) => !DO_CLICKUP_NO_APP_LOCAL.includes(nome))
    // Apagado e ainda não confirmado continua na lista do git.
    .filter((nome) => existsSync(new URL(`../../../${nome}`, import.meta.url)));
  const escapes = arquivos.flatMap((arquivo) =>
    ler(arquivo)
      // O que já vai embrulhado, com o texto de sempre dentro.
      .replace(
        /(avisoSemServico|avisoSemConcluir|tituloSemServico)\(\s*("[^"]*"|`[^`]*`)(,\s*[^()"`]*)?(,\s*"[^"]*")?,?\s*\)/g,
        "",
      )
      // O que já escolhe entre a frase do serviço e a de sempre.
      .replace(/servicoDesteMac\(\)\s*\?\s*"[^"]*"\s*:\s*"[^"]*"/g, "")
      .split("\n")
      .filter((linha) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(linha))
      .filter((linha) =>
        /["`>][^"`<]*(Sem internet|Sem conexão|precisa de internet|Confira (a )?(conexão com a )?internet|Confira (a |sua )?conexão|[Cc]onecte[^"`<.]* à internet)/.test(
          linha,
        ),
      )
      .filter((linha) => !DA_CONTA_DE_FORA.some((frase) => linha.includes(frase)))
      .map((linha) => `${arquivo}: ${linha.trim()}`),
  );
  expect(escapes).toEqual([]);
});
