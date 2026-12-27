import { type Fuso, type Instante, paredeDe } from "@app/base/tempo";

/** Usa exclusivamente o instante corrigido e o fuso fornecidos pela casca. */
export function montarCabecalho({
  agora,
  fuso,
  nome,
}: {
  agora: Instante;
  fuso: Fuso;
  nome: string;
}) {
  const hora = Number(paredeDe(agora, fuso).slice(11, 13));
  const periodo =
    hora >= 5 && hora < 12 ? "Bom dia" : hora >= 12 && hora < 18 ? "Boa tarde" : "Boa noite";
  const primeiroNome = nome.trim().split(/\s+/)[0];
  const saudacao = `${periodo}${primeiroNome ? `, ${primeiroNome}` : ""}.`;
  const data = new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(agora));
  return { saudacao, data };
}

/** Um registro pode ser declarado por mais de uma origem. */
export interface ItemDoDia {
  id: string;
  registro: string;
  titulo: string;
  dia: import("@app/base/tempo").DiaCivil;
  hora: string | null;
}

/** Ordena no dia civil da conta, sem consultar o relógio nem alterar a entrada. */
export function selecionarPrioridadesDoDia<T extends ItemDoDia>(
  itens: readonly T[],
  agora: Instante,
  fuso: Fuso,
  limite = 3,
): T[] {
  const hoje = paredeDe(agora, fuso).slice(0, 10);
  const grupo = (item: T) => (item.dia < hoje ? 0 : item.dia === hoje ? (item.hora ? 1 : 2) : 3);
  const ordenados = [...itens].sort(
    (a, b) =>
      grupo(a) - grupo(b) ||
      a.dia.localeCompare(b.dia) ||
      (a.hora ?? "99:99").localeCompare(b.hora ?? "99:99") ||
      a.titulo.localeCompare(b.titulo, "pt-BR") ||
      a.id.localeCompare(b.id),
  );
  const vistos = new Set<string>();
  return ordenados
    .filter((item) => {
      if (vistos.has(item.registro)) return false;
      vistos.add(item.registro);
      return true;
    })
    .slice(0, limite);
}
