import type { NextConfig } from "next";

const configuracao: NextConfig = {
  poweredByHeader: false,
  // O serviço que se instala em um computador roda sozinho, fora do repositório.
  ...(process.env.SERVICO_AUTONOMO === "1" && { output: "standalone" as const }),
  agentRules: false,
  // O `next dev` também escreve em AGENTS.md para lembrar de atualizar o Next.
  experimental: { agentUpgrade: false },
  pageExtensions:
    process.env.FN03_VITRINE === "1"
      ? ["vitrine.tsx", "tsx", "ts", "jsx", "js"]
      : ["tsx", "ts", "jsx", "js"],
  // Os pacotes do repositório chegam em TypeScript.
  transpilePackages: [
    "@app/agenda",
    "@app/arquivos",
    "@app/base",
    "@app/biblioteca",
    "@app/cliente",
    "@app/conectores",
    "@app/conta",
    "@app/painel",
    "@app/servidor",
    "@app/tarefas",
    "@app/ui",
  ],
};

export default configuracao;
