/**
 * As variáveis do Google que só fazem sentido juntas. Pela metade, o serviço sobe com aquilo
 * desligado e sem avisar (`apps/web/servidor/registro-provedores.ts`): quem publicou acharia que
 * ligou. Recebe só os nomes: o valor não é lido nem escrito.
 */
const JUNTAS = [
  ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "a conexão Google ficaria desligada"],
  ["GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_ID", "a conexão Google ficaria desligada"],
  ["GOOGLE_GMAIL_ENVIO", "GOOGLE_GMAIL_LEITURA", "o envio pelo Gmail ficaria desligado"],
] as const;

export function conferirGoogle(nomes: Iterable<string>): void {
  const tem = new Set(nomes);
  const soltas = JUNTAS.filter(([uma, par]) => tem.has(uma) && !tem.has(par));
  if (!soltas.length) return;
  const frases = soltas.map(([uma, par, efeito]) => `há ${uma} sem ${par}: ${efeito}.`);
  throw new Error(
    `${frases.join("\n")}\nNas variáveis de produção da Vercel, acrescente a que falta ou ` +
      "apague a que sobra, e publique de novo. Nada foi publicado.",
  );
}
