/**
 * No ambiente de uso, o que a hospedagem faz de tempos em tempos: visitar `/api/trabalhos`. Sem
 * isto a conta excluída nunca sai, o e-mail que falhou não é tentado de novo e o lembrete só anda
 * quando alguém usa o sistema. Roda à parte do serviço e termina junto com ele.
 */
export {};

const INTERVALO_MS = 5 * 60 * 1000;
const servico = Number(process.argv[2]);
const { APP_ORIGEM, CRON_SECRET } = process.env;

function noAr() {
  try {
    process.kill(servico, 0);
    return true;
  } catch {
    return false;
  }
}

while (servico > 0 && noAr()) {
  const resposta = await fetch(`${APP_ORIGEM}/api/trabalhos`, {
    method: "POST",
    headers: { authorization: `Bearer ${CRON_SECRET}` },
    signal: AbortSignal.timeout(2 * 60 * 1000),
  }).catch(() => null);
  if (resposta?.status !== 204) {
    const motivo = resposta?.status ?? "sem resposta";
    console.log(`${new Date().toISOString()} visita sem êxito: ${motivo}`);
  }
  await new Promise((pronto) => setTimeout(pronto, INTERVALO_MS));
}
