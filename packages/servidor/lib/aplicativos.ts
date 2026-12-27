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
