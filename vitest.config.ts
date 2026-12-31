import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const BANCO = "**/*.banco.test.{ts,tsx}";

// Só a publicação liga (docs/operacao/publicar.md): prazos vezes quatro e até duas repetições.
// O que cada teste exige não muda, e o que falha sempre continua falhando.
const aqui = (caminho: string) => new URL(caminho, import.meta.url);
const FOLGA = process.env.VERIFICAR_COM_FOLGA === "1" && {
  retry: 2,
  execArgv: ["--import", aqui("./infra/publicacao/lib/folga.mjs").href],
  reporters: ["default", fileURLToPath(aqui("./infra/publicacao/lib/repetidos.ts"))],
};

export default defineConfig({
  // O Vite leria `.env.local` da raiz ao subir. Os testes nunca precisam dele.
  envDir: false,
  test: {
    maxWorkers: 4,
    // Fuso que ninguém usa. Código que ler o fuso da máquina erra o dia aqui.
    env: { TZ: "Pacific/Kiritimati" },
    pool: "forks",
    ...FOLGA,
    projects: [
      {
        extends: true,
        test: {
          name: "unidade",
          include: [
            "apps/*/tests/**/*.test.{ts,tsx}",
            "config/*/tests/**/*.test.ts",
            "infra/*/tests/**/*.test.ts",
            "modules/*/tests/**/*.test.{ts,tsx}",
            "packages/*/tests/**/*.test.{ts,tsx}",
          ],
          exclude: [...configDefaults.exclude, BANCO],
        },
      },
      {
        extends: true,
        test: {
          name: "banco",
          include: [
            "apps/*/tests/**/*.banco.test.{ts,tsx}",
            "infra/*/tests/**/*.banco.test.ts",
            "modules/*/tests/**/*.banco.test.{ts,tsx}",
            "packages/*/tests/**/*.banco.test.{ts,tsx}",
          ],
          // Sobe o Postgres só quando há teste de banco na rodada.
          globalSetup: ["./infra/banco/preparar-testes.ts"],
          testTimeout: 20_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
