import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants.js";

const configuracao = (fase: string): NextConfig => ({
  poweredByHeader: false,
  // Duas pastas, para a atualização compilar uma enquanto a outra serve.
  ...(process.env.USO_LOCAL === "1" && { distDir: process.env.USO_DIST || ".next-uso" }),
  ...((process.env.FN07_ROTEIRO === "1" || process.env.CAPTURAS === "1") && {
    devIndicators: false as const,
  }),
  // Só os três roteiros que aquecem antes da primeira prova conservam as páginas compiladas.
  ...(fase === PHASE_DEVELOPMENT_SERVER &&
    process.env.AQUECER_ROTEIROS === "1" && {
      onDemandEntries: { maxInactiveAge: 60 * 60_000, pagesBufferLength: 64 },
    }),
  // O serviço que se instala em um computador roda sozinho, fora do repositório.
  ...(process.env.SERVICO_AUTONOMO === "1" && { output: "standalone" as const }),
  agentRules: false,
  // O `next dev` também escreve em AGENTS.md para lembrar de atualizar o Next.
  experimental: { agentUpgrade: false },
  pageExtensions: [
    ...(process.env.FN03_VITRINE === "1" ? ["vitrine.tsx"] : []),
    // O ambiente de uso leva os simuladores, em pasta própria; a produção recusa a variável.
    ...(fase === PHASE_DEVELOPMENT_SERVER || process.env.USO_LOCAL === "1"
      ? ["desenvolvimento.ts"]
      : []),
    "tsx",
    "ts",
    "jsx",
    "js",
  ],
  async headers() {
    return [
      {
        source: "/_next/static/:arquivo*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'",
          },
        ],
      },
    ];
  },
  // Os pacotes do repositório chegam em TypeScript.
  transpilePackages: [
    "@app/agenda",
    "@app/reunioes",
    "@app/arquivos",
    "@app/assistente",
    "@app/base",
    "@app/biblioteca",
    "@app/busca",
    "@app/cliente",
    "@app/cofre",
    "@app/conectores",
    "@app/conexoes",
    "@app/conta",
    "@app/painel",
    "@app/servidor",
    "@app/tarefas",
    "@app/ui",
  ],
});

export default configuracao;
