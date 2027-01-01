/** Mensagem de erro de biblioteca pode trazer servidor, usuário ou segredo. */
export function semSegredos(texto: string, variaveis: NodeJS.ProcessEnv): string {
  const sensiveis = Object.entries(variaveis)
    .filter(([nome]) => /URL$|SEGREDO$|SECRET$|CHAVES?$|TOKEN$/.test(nome))
    .flatMap(([, valor = ""]) => {
      // Chave com versão (`1:chave`) também aparece sozinha, sem o número.
      if (/^\d+:/.test(valor))
        return [valor, ...valor.split(",").map((v) => v.replace(/^\d+:/, ""))];
      if (!URL.canParse(valor)) return [valor];
      const { hostname, username, password, pathname } = new URL(valor);
      return [valor, hostname, username, password, pathname.slice(1)];
    })
    .filter((trecho) => trecho.length >= 4)
    .sort((a, b) => b.length - a.length);
  return sensiveis.reduce((resto, trecho) => resto.replaceAll(trecho, "▒"), texto);
}
