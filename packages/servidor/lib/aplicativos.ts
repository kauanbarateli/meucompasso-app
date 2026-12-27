/**
 * Os aplicativos instalados que o serviço atende. A lista é fechada: o cliente existe por
 * migração, a tela de aceite mostra o tipo daqui, e cada um deles é um aparelho, com vida
 * própria sem a sessão do navegador (ADR 0029).
 */
export const APLICATIVOS: Readonly<Record<string, { tipo: string; canal: "mac" }>> = {
  "app-mac": { tipo: "Aplicativo para Mac", canal: "mac" },
};

/** Uma capacidade que um aplicativo pede, com o texto que a pessoa lê antes de aceitar. */
export interface CapacidadeDoAplicativo {
  nome: string;
  texto: string;
}

export const aplicativo = (cliente: unknown) =>
  typeof cliente === "string" && Object.hasOwn(APLICATIVOS, cliente)
    ? APLICATIVOS[cliente]
    : undefined;

/**
 * Os agentes de fora (MC26-01, ADR 0125): cliente fixo, cadastrado por migração, sem cadastro
 * aberto. Cada um é um aparelho por conta, e o acesso dele só vale no servidor MCP.
 */
export const AGENTES: Readonly<Record<string, { tipo: string; canal: "agente" }>> = {
  "agente-claude-code": { tipo: "Claude Code", canal: "agente" },
  "agente-codex": { tipo: "Codex", canal: "agente" },
};

export const agente = (cliente: unknown) =>
  typeof cliente === "string" && Object.hasOwn(AGENTES, cliente) ? AGENTES[cliente] : undefined;
