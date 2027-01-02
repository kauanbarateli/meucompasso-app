// @vitest-environment node
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const root = new URL("../../../", import.meta.url);
const file = (name: string) => readFileSync(new URL(`apps/mac/${name}`, root), "utf8");

it("mantém o app anterior e a montagem local separados", () => {
  expect(JSON.parse(file("identidade.json")).identificador).toBe("br.organizacaopessoal.mac");
  expect(file("local/sandbox.plist")).not.toContain("com.apple.security.network");
  const rights = file("local/janela.plist");
  expect(rights).toContain("com.apple.security.app-sandbox");
  expect(rights).toContain("com.apple.security.network.client");
  expect(rights).toContain("com.apple.security.files.user-selected.read-write");
  expect(rights).toContain("com.apple.security.files.bookmarks.app-scope");
  expect(rights).not.toContain("com.apple.security.network.server");
  expect(file("local/sandbox.plist")).not.toContain("com.apple.security.files");
  const page = file("Packages/ShellKit/Sources/Pacote.swift");
  expect(page).toContain("connect-src 'none'");
  expect(page).toContain("img-src 'self' data:");
  expect(file("local/montar.sh")).not.toMatch(
    /scripts\/(instalar|construir|remover)|--servico|--conta/,
  );
  expect(file("local/Sources/main.swift")).not.toMatch(
    /import Acesso|URLSession|NSWorkspace|abrirExterno/,
  );
});

describe.runIf(process.env.GITHUB_REF_NAME?.startsWith("provas/so-mac-testes-app-local"))(
  "app local no Mac descartável",
  () => {
    const restore = process.env.GITHUB_REF_NAME?.startsWith("provas/so-mac-testes-app-local-ms94-");
    // As quatro quedas rodam em processos separados, cada uma seguida de reabertura.
    const timeout = restore ? 1_000_000 : 600_000;
    let report = "";
    let ok = false;
    let reason = "";
    beforeAll(() => {
      const output = join(process.env.RUNNER_TEMP ?? "", "entrega");
      const result = spawnSync("bash", ["apps/mac/local/provar.sh", output], {
        cwd: root,
        timeout,
        encoding: "utf8",
      });
      ok = result.status === 0;
      reason = [result.error?.message, result.stderr, result.stdout]
        .filter(Boolean)
        .join(" ")
        .replaceAll(process.cwd(), "")
        .slice(0, 280);
      if (ok) {
        report = readFileSync(join(output, "provas.txt"), "utf8");
        if (process.env.GITHUB_STEP_SUMMARY) {
          appendFileSync(
            process.env.GITHUB_STEP_SUMMARY,
            `### App local\n\n\`\`\`\n${result.stdout}\n\`\`\`\n`,
          );
        }
      }
    }, timeout + 20_000);

    it.runIf(restore)("confere todos os arquivos, a cópia diária e as quatro quedas", () => {
      expect(ok, reason).toBe(true);
      expect(report.split("\n")).toContain("MS94 10000 1000 arquivos-iguais diaria");
      expect(report.split("\n")).toContain("MS94 4 interrupcoes 3 antigas 1 nova");
    });

    it.runIf(process.env.GITHUB_REF_NAME?.startsWith("provas/so-mac-testes-app-local-ms114"))(
      "a segunda versão relê a pasta, recusa soma antiga e só apaga em Excluídas",
      () => {
        expect(ok, reason).toBe(true);
        expect(report).toContain("OK notes1");
        expect(report).toContain("OK notes2");
        expect(report).toContain("OK notesMissing");
      },
    );

    if (process.env.GITHUB_REF_NAME?.startsWith("provas/so-mac-testes-app-local-ms115")) {
      it.each(["OK photoFirst", "foto antes de COMMIT", "OK photoRecover", "OK original intacto"])(
        "fotos locais no WebKit · %s",
        (marker) => {
          expect(ok, reason).toBe(true);
          expect(report.split("\n")).toContain(marker);
        },
      );
      it("mede cinco recortes de 24 megapixels até a imagem abrir", () => {
        expect(report).toMatch(/^MS115 6000 4000 \d+$/m);
        expect(report.match(/^MS115(?: \d+){5}$/gm)).toHaveLength(5);
      });
    }

    if (process.env.GITHUB_REF_NAME?.startsWith("provas/so-mac-testes-app-local-ms114b")) {
      it.each([
        "OK pastas",
        "OK criar",
        "OK editar",
        "OK externo",
        "OK conflito",
        "OK excluir",
        "OK restaurar",
        "OK esvaziar",
        "metade do temporário",
        "OK retomada",
        "OK índice",
      ])("área de notas no disco da janela · %s", (marker) => {
        expect(ok, reason).toBe(true);
        expect(report.split("\n")).toContain(marker);
      });
    }

    if (process.env.GITHUB_REF_NAME?.startsWith("provas/so-mac-testes-app-local-ms85b")) {
      it.each([
        [
          "botão de fechar espera, mantém a janela na recusa e no erro e tenta de novo",
          "saveButton",
        ],
        ["⌘Q espera, mantém a janela na recusa e no erro e tenta de novo", "saveQuit"],
        ["sem a função de Notas a janela pode sair", "saveAbsent"],
      ])("%s", (_, mode) => {
        expect(ok, reason).toBe(true);
        expect(report.split("\n")).toContain(`OK ${mode}`);
      });
    }

    it.each([
      ["a página grava e lê na versão 1", "OK first"],
      ["a versão 2 abre os dados no mesmo caminho", "OK update"],
      ["bloqueia rede, navegação e pedidos não locais", "OK network"],
      ["recebe as 40 confirmações e encerra antes da 41ª", "40 ACK, 41 antes de COMMIT"],
      ["reabre as 40 linhas intactas e volta a gravar", "OK recover"],
      [
        "confere a assinatura do ZIP arm64 e as quatro permissões da janela",
        "OK sandbox arm64 zip",
      ],
    ])("%s", (_, marker) => {
      expect(ok, reason).toBe(true);
      expect(report).toContain(marker);
    });
  },
);
