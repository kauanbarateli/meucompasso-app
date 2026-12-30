/** Só marcadores fixos entram no diagnóstico, nunca o endereço ou seus parâmetros. */
export function telaDoDiagnosticoDoMac(caminho: string): string {
  if (caminho === "/") return "painel";
  if (caminho === "/ajustes/perfil") return "perfil";
  if (caminho === "/ajustes/conexoes") return "conexoes";
  if (caminho === "/entrar") return "entrada";
  const tela = caminho.slice(1);
  return [
    "tarefas",
    "habitos",
    "agenda",
    "financas",
    "biblioteca",
    "estudos",
    "drive",
    "ajustes",
  ].includes(tela)
    ? tela
    : "nao_encontrado";
}
