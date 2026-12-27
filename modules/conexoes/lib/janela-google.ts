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

/** Intervalo decidido a partir da última leitura dos eventos por uma tela. */
export function intervaloDeConferencia(agora: string, ultimaLeitura: Date | null) {
  if (!ultimaLeitura) return 6 * 60 * 60_000;
  const idade = Date.parse(agora) - ultimaLeitura.getTime();
  if (idade < 30 * 60_000) return 15 * 60_000;
  if (idade < 24 * 60 * 60_000) return 60 * 60_000;
  return 6 * 60 * 60_000;
}
