import type { NextConfig } from "next";

const configuracao: NextConfig = {
  poweredByHeader: false,
  agentRules: false,
  // O `next dev` também escreve em AGENTS.md para lembrar de atualizar o Next.
  experimental: { agentUpgrade: false },
  pageExtensions:
    process.env.FN03_VITRINE === "1"
      ? ["vitrine.tsx", "tsx", "ts", "jsx", "js"]
      : ["tsx", "ts", "jsx", "js"],
  // Os pacotes do repositório chegam em TypeScript.
  transpilePackages: [
    "@app/base",
    "@app/cliente",
    "@app/conta",
    "@app/painel",
    "@app/servidor",
    "@app/tarefas",
    "@app/ui",
  ],
};

export default configuracao;
