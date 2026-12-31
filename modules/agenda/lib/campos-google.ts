import { diaCivil, type Fuso, instante, paredeDe, somarDias } from "@app/base/tempo";

/** O Google usa fim exclusivo; a pessoa escolhe o último dia incluído. */
export const ultimoDiaIncluido = (fim: string) => somarDias(diaCivil(fim), -1);
export const fimExclusivo = (ultimoDia: string) => somarDias(diaCivil(ultimoDia), 1);
export const campoNaParede = (valor: string, fuso: Fuso) =>
  valor.length === 10 ? valor : paredeDe(instante(valor), fuso).slice(0, 16);

export function mostrarCampoGoogle(campo: string, valor: string | null, fuso: Fuso): string {
  if (valor === null) return "";
  if (campo === "all_day") return valor === "true" ? "Sim" : "Não";
  if (campo !== "start" && campo !== "end") return valor;
  const diaInteiro = /^\d{4}-\d{2}-\d{2}$/.test(valor);
  try {
    if (diaInteiro) {
      const dia = campo === "end" ? ultimoDiaIncluido(valor) : diaCivil(valor);
      return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "UTC" }).format(
        new Date(`${dia}T12:00:00Z`),
      );
    }
    return new Intl.DateTimeFormat("pt-BR", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: fuso,
    }).format(new Date(instante(valor)));
  } catch {
    return "Horário indisponível";
  }
}
