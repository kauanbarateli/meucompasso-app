/** Os hábitos do adaptador em memória: guarda as mesmas linhas que o serviço devolve. */

import type { DiaCivil } from "@app/base/tempo";
import type { Operacao } from "@app/cliente/dados";
import {
  diasEm,
  type HabitoGuardado,
  type IconeDoHabito,
  metaEm,
  type Parada,
  quantosDias,
  segundaDaSemana,
} from "@app/habitos/dominio";

export type HabitoEmMemoria = {
  -readonly [campo in keyof HabitoGuardado]: HabitoGuardado[campo];
};

const DIA = /^day_(\d{4})_(\d{2})_(\d{2})$/;
const aberta = (habito: HabitoEmMemoria, motivo: Parada["motivo"]) =>
  habito.paradas.some((parada) => parada.motivo === motivo && parada.ate === null);

/** Como o serviço: só a quantidade, sem os dias, tira os dias. */
function comMeta(habito: HabitoEmMemoria, changes: Operacao["changes"], hoje: DiaCivil) {
  const desde = segundaDaSemana(hoje);
  const pedida = changes.weekly_target?.next as number | undefined;
  const escolhidos =
    (changes.week_days?.next as number | undefined) ??
    (pedida === undefined ? diasEm(habito, hoje) : 0);
  const vezes = escolhidos ? quantosDias(escolhidos) : (pedida ?? metaEm(habito, hoje));
  return [
    ...habito.metas.filter((meta) => meta.desde !== desde),
    { desde, vezes, ...(escolhidos > 0 && { escolhidos }) },
  ];
}

function parar(habito: HabitoEmMemoria, motivo: Parada["motivo"], parado: boolean, hoje: DiaCivil) {
  if (parado) return [...habito.paradas, { motivo, de: hoje, ate: null }];
  return habito.paradas.flatMap((parada) => {
    if (parada.motivo !== motivo || parada.ate !== null) return [parada];
    return parada.de >= hoje ? [] : [{ ...parada, ate: hoje }];
  });
}

/** A versão gravada, ou nulo quando o serviço recusaria. */
export function aplicarAoHabito(
  habitos: HabitoEmMemoria[],
  { command, entity_id, observed_version, changes }: Operacao,
  hoje: DiaCivil,
): number | null {
  const habito = habitos.find(({ id }) => id === entity_id);
  if (command === "criarHabito") {
    if (habito) return null;
    habitos.push({
      id: entity_id as HabitoGuardado["id"],
      version: 1,
      nome: changes.name?.next as string,
      icone: changes.icon?.next as IconeDoHabito,
      inicio: hoje,
      metas: [
        {
          desde: segundaDaSemana(hoje),
          vezes: changes.weekly_target?.next as number,
          ...(changes.week_days && { escolhidos: changes.week_days.next as number }),
        },
      ],
      paradas: [],
      marcas: [],
    });
    return 1;
  }
  if (!habito || observed_version === null) return null;
  if (changes.weekly_target || changes.week_days) habito.metas = comMeta(habito, changes, hoje);
  for (const [campo, { next }] of Object.entries(changes)) {
    const dia = DIA.exec(campo);
    if (dia) {
      const qual = `${dia[1]}-${dia[2]}-${dia[3]}` as DiaCivil;
      habito.marcas = [...habito.marcas.filter((outro) => outro !== qual), ...(next ? [qual] : [])];
    } else if (campo === "name") habito.nome = next as string;
    else if (campo === "icon") habito.icone = next as IconeDoHabito;
    else if (campo === "paused" || campo === "archived") {
      const motivo = campo === "paused" ? "pausa" : "arquivo";
      if (aberta(habito, motivo) !== next) {
        habito.paradas = parar(habito, motivo, next === true, hoje);
      }
    }
  }
  habito.version++;
  return habito.version;
}
