import { FalhaDeDados } from "@app/cliente/dados";

/** A ponte do Mac pode substituir o texto do serviço; nunca mostramos esse texto. */
export function mensagemDaCota(falha: unknown, agora: string): string | null {
  if (!(falha instanceof FalhaDeDados) || falha.codigo !== "limite_gravacoes_conta_nova")
    return null;
  const informado = Number(/em até (\d{1,4}) minutos?\./.exec(falha.message)?.[1]);
  const valido = Number.isInteger(informado) && informado >= 1 && informado <= 1440;
  const instante = Date.parse(agora);
  const minutos = valido
    ? informado
    : Math.max(1, Math.ceil((86_400_000 - (instante % 86_400_000)) / 60_000));
  const quantidade = minutos > 60 ? Math.ceil(minutos / 60) : minutos;
  const unidade =
    minutos > 60 ? (quantidade === 1 ? "hora" : "horas") : quantidade === 1 ? "minuto" : "minutos";
  return `O limite diário de gravações desta conta foi atingido. Tente novamente em ${valido ? "até" : "cerca de"} ${quantidade} ${unidade}.`;
}
