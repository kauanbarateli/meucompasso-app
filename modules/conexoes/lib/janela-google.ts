/** Começo móvel da janela autorizada, com data de aniversário limitada ao último dia do mês. */
export function inicioDaJanela(agora: string) {
  const atual = new Date(agora);
  const ano = atual.getUTCFullYear() - 1;
  const mes = atual.getUTCMonth();
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      ano,
      mes,
      Math.min(atual.getUTCDate(), ultimo),
      atual.getUTCHours(),
      atual.getUTCMinutes(),
      atual.getUTCSeconds(),
      atual.getUTCMilliseconds(),
    ),
  ).toISOString();
}
