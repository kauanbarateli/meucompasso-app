/** Esta extensão entra na configuração do Next apenas na fase de servidor de desenvolvimento. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ provedoresSimulados }, registro, { barrarCredencialSimulada }] = await Promise.all([
    import("./servidor/provedores-simulados.ts"),
    import("./servidor/registro-provedores.ts"),
    import("./servidor/guarda-do-simulado.ts"),
  ]);
  registro.instalarProvedoresDeDesenvolvimento(provedoresSimulados);
  registro.instalarGuardaDoGoogle(barrarCredencialSimulada);
}
