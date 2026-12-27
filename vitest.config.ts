import { configDefaults, defineConfig } from "vitest/config";

const BANCO = "**/*.banco.test.{ts,tsx}";

export default defineConfig({
  // O Vite leria `.env.local` da raiz ao subir. Os testes nunca precisam dele.
  envDir: false,
  test: {
    maxWorkers: 4,
    // Fuso que ninguém usa. Código que ler o fuso da máquina erra o dia aqui.
    env: { TZ: "Pacific/Kiritimati" },
    pool: "forks",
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
