import { type DiaCivil, diaCivil, somarDias } from "@app/base/tempo";

export {
  posicaoNaSerie,
  recusaDaNovaMedida,
  recusaDoEpisodio,
  recusaDoMinuto,
  situacaoDaObra,
} from "./lib/assistir.ts";

interface MedidasDeLeitura {
  pagina: number | null;
  minutos: number | null;
}

export interface RegistroDeLeitura extends MedidasDeLeitura {
  id: string;
  dia: string;
  criadoEm: string;
  ordem?: number;
}

function compararCriacao(
  a: Pick<RegistroDeLeitura, "id" | "criadoEm" | "ordem">,
  b: Pick<RegistroDeLeitura, "id" | "criadoEm" | "ordem">,
): number {
  return (
    (a.ordem ?? 0) - (b.ordem ?? 0) ||
    a.criadoEm.localeCompare(b.criadoEm) ||
    a.id.localeCompare(b.id)
  );
}

export function compararRegistros(a: RegistroDeLeitura, b: RegistroDeLeitura): number {
  return a.dia.localeCompare(b.dia) || compararCriacao(a, b);
}

/** Progresso é derivado dos registros, sem misturar tempo e páginas. */
export function montarProgressoDeLeitura({
  total,
  registros,
}: {
  total: number | null;
  registros: readonly RegistroDeLeitura[];
}) {
  let ultimo: RegistroDeLeitura | undefined;
  let minutos = 0;
  for (const registro of registros) {
    if (registro.pagina !== null && (!ultimo || compararRegistros(ultimo, registro) < 0))
      ultimo = registro;
    minutos += registro.minutos ?? 0;
  }
  const pagina = ultimo?.pagina ?? null;
  return {
    pagina,
    percentual: pagina !== null && total !== null ? (pagina / total) * 100 : null,
    minutos,
    lido: pagina !== null && total !== null && pagina === total,
  };
}

export function recusaDoRegistro(dados: {
  pagina: number | null;
  total: number | null;
  paginaAnterior: number | null;
  confirmouVolta: boolean;
}): string | null {
  if (dados.pagina !== null && dados.total !== null && dados.pagina > dados.total) {
    return "A página não pode passar do total do livro.";
  }
  if (
    dados.pagina !== null &&
    dados.paginaAnterior !== null &&
    dados.pagina < dados.paginaAnterior &&
    !dados.confirmouVolta
  ) {
    return "Confirme que deseja voltar páginas.";
  }
  return null;
}

type RegistroDaSemana = MedidasDeLeitura & { dia: string; criadoEm?: string };

/** O dia informado já é o dia civil no fuso da conta, calculado pela consulta. */
export function montarSemanaDeLeitura(
  hoje: DiaCivil | string,
  registros: readonly RegistroDaSemana[],
) {
  const diaAtual = diaCivil(hoje);
  const diaDaSemana = new Date(`${hoje}T00:00:00.000Z`).getUTCDay();
  const inicio = somarDias(diaAtual, -((diaDaSemana + 6) % 7));
  const fim = somarDias(inicio, 6);
  const porDia = new Map<string, number>();
  let ultimaSessao: RegistroDaSemana | undefined;

  for (const registro of registros) {
    if (registro.dia < inicio || registro.dia > fim) continue;
    porDia.set(registro.dia, (porDia.get(registro.dia) ?? 0) + (registro.minutos ?? 0));
    if (
      registro.minutos !== null &&
      (!ultimaSessao ||
        (registro.criadoEm ?? registro.dia) >= (ultimaSessao.criadoEm ?? ultimaSessao.dia))
    ) {
      ultimaSessao = registro;
    }
  }

  return {
    hoje: diaAtual,
    inicio,
    fim,
    minutos: [...porDia.values()].reduce((total, minutos) => total + minutos, 0),
    diasDeLeitura: porDia.size,
    dias: Array.from({ length: 7 }, (_, indice) => {
      const dia = somarDias(inicio, indice);
      return { dia, minutos: porDia.get(dia) ?? 0, temRegistro: porDia.has(dia) };
    }),
    ultimaSessao: ultimaSessao?.minutos ?? null,
  };
}

/** O último registro criado define a obra em destaque. */
export function obraDaLeituraAtual(
  registros: readonly (Pick<RegistroDeLeitura, "id" | "criadoEm" | "ordem"> & { obra: string })[],
): string | null {
  let ultimo: (typeof registros)[number] | undefined;
  for (const registro of registros) {
    if (!ultimo || compararCriacao(ultimo, registro) < 0) ultimo = registro;
  }
  return ultimo?.obra ?? null;
}
