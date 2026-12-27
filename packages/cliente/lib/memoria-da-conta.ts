/**
 * O que precisa sobreviver à troca de tela: fica só em memória, nunca no navegador, e é de uma
 * conta. Pedir por outra conta começa do zero.
 */
export function criarMemoriaDaConta() {
  let dona: string | null = null;
  const itens = new Map<string, { valor: unknown; pendente: () => boolean }>();
  const ouvintes = new Set<() => void>();
  let versao = 0;
  return {
    abrir<T>(conta: string, chave: string, criar: () => T, pendente: (valor: T) => boolean): T {
      if (dona !== conta) {
        itens.clear();
        dona = conta;
      }
      let item = itens.get(chave);
      if (!item) {
        const valor = criar();
        item = { valor, pendente: () => pendente(valor) };
        itens.set(chave, item);
      }
      return item.valor as T;
    },
    mudou() {
      versao++;
      for (const ouvinte of ouvintes) ouvinte();
    },
    observar(ouvinte: () => void) {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    versao: () => versao,
    haPendencia: () => [...itens.values()].some((item) => item.pendente()),
  };
}
