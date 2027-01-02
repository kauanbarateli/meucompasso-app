/**
 * O que falta gravar para os avisos deste aparelho baterem com os itens de agora. Aqui não há fila
 * nem relógio que acorde: a conta é feita quando o app abre, quando algo muda e antes de ler. Feita
 * de novo sobre o que ela mesma gravou, não devolve nada.
 */
import type { Instante } from "@app/base/tempo";
import { instante } from "@app/base/tempo";
import type { LeituraDaArea, Momento } from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import {
  type AntecedenciaDeCompromisso,
  devidoEm,
  marcaDoAviso,
  planejar,
  planejarCompromissos,
} from "../dominio.ts";
import type { FonteNoAparelho, FontesNoAparelho } from "./fontes-no-aparelho.ts";
import { idDoAviso, itemDoCompromisso } from "./ids-no-aparelho.ts";
import {
  type AvisoNoAparelho,
  avisosGuardados,
  type CamposDoAvisoGuardado,
  escolhaDe,
  escolhasGuardadas,
  preferenciaDe,
  TIPOS,
} from "./registros-no-aparelho.ts";

/** Até onde o app entrega compromissos ao sistema: ele pode passar dias sem ser aberto. */
export const HORIZONTE_DE_COMPROMISSOS_NO_APARELHO_MS = 30 * 24 * 60 * 60_000;
const DIA = 86_400_000;
/** Não há canal de uma pessoa: quem mudou o aviso foi a própria conta. */
const CANAL = "trabalho";

const somar = (momento: Instante, ms: number) =>
  instante(new Date(Date.parse(momento) + ms).toISOString());

const pendente = (aviso: AvisoNoAparelho) => !aviso.cancelado && !aviso.tocadoEm;

/** Os avisos como ficam depois desta conta, e quais deles mudaram. */
function rascunho(leitura: LeituraDaArea, { agora }: Momento) {
  const avisos = new Map(avisosGuardados(leitura).map((aviso) => [aviso.id as string, aviso]));
  const mudados = new Set<string>();
  /** Os criados ou remarcados agora. */
  const marcados = new Set<string>();
  return {
    avisos,
    mudar(id: string, mudanca: Partial<AvisoNoAparelho>) {
      const atual = avisos.get(id);
      if (!atual) return;
      avisos.set(id, { ...atual, ...mudanca });
      mudados.add(id);
    },
    marcar(id: string, horario: Instante) {
      this.mudar(id, { horario, cancelado: false });
      marcados.add(id);
    },
    criar(tipo: string, item: string, marca: string, horario: Instante) {
      const id = idDoAviso(item, marca);
      if (avisos.has(id)) return;
      avisos.set(id, {
        id,
        version: 0,
        tipo,
        item: item as AvisoNoAparelho["item"],
        marca,
        horario,
        adiadoAte: null,
        tocadoEm: null,
        vistoEm: null,
        cancelado: false,
      });
      mudados.add(id);
      marcados.add(id);
    },
    registros(): RegistroLocal[] {
      // O que acabou de ser marcado para uma hora que já passou aparece só na central: pedir um
      // toque atrasado ao sistema não é avisar.
      for (const id of marcados) {
        const aviso = avisos.get(id);
        if (aviso && pendente(aviso) && devidoEm(aviso) <= agora) {
          avisos.set(id, { ...aviso, tocadoEm: agora });
        }
      }
      return [...mudados].map((id) => {
        const aviso = avisos.get(id) as AvisoNoAparelho;
        const antes = leitura.registro(TIPOS.aviso, id);
        const criadoEm = (antes?.fields as unknown as CamposDoAvisoGuardado | undefined)
          ?.created_at;
        const campos: CamposDoAvisoGuardado = {
          item_type: aviso.tipo,
          item_id: aviso.item,
          mark: aviso.marca,
          due_at: aviso.horario,
          snoozed_until: aviso.adiadoAte,
          rang_at: aviso.tocadoEm,
          seen_at: aviso.vistoEm,
          canceled: aviso.cancelado,
          created_at: criadoEm ?? agora,
          changed_at: agora,
          changed_channel: CANAL,
        };
        return {
          type: TIPOS.aviso,
          entity_id: id,
          version: (antes?.version ?? 0) + 1,
          fields: campos as unknown as RegistroLocal["fields"],
        };
      });
    },
  };
}

type Rascunho = ReturnType<typeof rascunho>;

const mais = (...momentos: (Instante | null | undefined)[]) =>
  momentos.reduce<Instante | null>(
    (maior, momento) => (momento && (!maior || momento > maior) ? momento : maior),
    null,
  );

function planejarItens(
  leitura: LeituraDaArea,
  momento: Momento,
  fonte: FonteNoAparelho,
  folha: Rascunho,
) {
  const { agora, fuso } = momento;
  const preferencia = preferenciaDe(leitura, fonte.tipo);
  const doItem = new Map<string, string[]>();
  for (const aviso of folha.avisos.values()) {
    if (aviso.tipo !== fonte.tipo) continue;
    doItem.set(aviso.item, [...(doItem.get(aviso.item) ?? []), aviso.id]);
  }
  const ids = new Set([
    ...doItem.keys(),
    ...escolhasGuardadas(leitura)
      .filter((escolha) => escolha.tipo === fonte.tipo)
      .map((escolha) => escolha.item),
    ...(fonte.comAviso?.(leitura, momento) ?? []),
  ]);
  if (!ids.size) return;
  const itens = fonte.ler(leitura, [...ids], momento);

  for (const id of ids) {
    const item = itens.get(id) ?? null;
    const escolha = (fonte.horaNoItem ? item?.escolha : escolhaDe(leitura, id)) ?? null;
    const desejada =
      !preferencia.desligado && item?.ativo && escolha ? marcaDoAviso(item, escolha) : null;
    const desde = mais(item?.mudadoEm, escolha?.definidaEm, preferencia.mudadoEm);
    const guardados = () =>
      (doItem.get(id) ?? []).map((aviso) => folha.avisos.get(aviso) as AvisoNoAparelho);

    // O que venceu com o app fechado tocou, se nada mudou antes da hora. O sistema o mostrou.
    for (const aviso of guardados()) {
      const devido = devidoEm(aviso);
      if (!pendente(aviso) || devido > agora) continue;
      if (aviso.marca === desejada || !desde || desde >= devido) {
        folha.mudar(aviso.id, { tocadoEm: devido });
      }
    }

    const plano = planejar({ item, escolha, preferencia, avisos: guardados(), fuso, agora });
    for (const marca of plano.cancelar) folha.mudar(idDoAviso(id, marca), { cancelado: true });
    for (const { marca, horario } of plano.marcar) folha.marcar(idDoAviso(id, marca), horario);
    if (plano.criar) folha.criar(fonte.tipo, id, plano.criar.marca, plano.criar.horario);
  }
}

function planejarAgenda(
  leitura: LeituraDaArea,
  momento: Momento,
  { compromissos }: FontesNoAparelho,
  folha: Rascunho,
) {
  const { agora } = momento;
  const { tipo } = compromissos;
  const preferencia = preferenciaDe(leitura, tipo);
  const dela = () => [...folha.avisos.values()].filter((aviso) => aviso.tipo === tipo);
  // Com o app fechado, o que venceu já foi mostrado pelo sistema.
  for (const aviso of dela()) {
    const devido = devidoEm(aviso);
    if (pendente(aviso) && devido <= agora) folha.mudar(aviso.id, { tocadoEm: devido });
  }
  const lidos = preferencia.desligado
    ? []
    : compromissos.entre(
        leitura,
        agora,
        somar(agora, HORIZONTE_DE_COMPROMISSOS_NO_APARELHO_MS),
        momento,
      );
  const plano = planejarCompromissos({
    compromissos: lidos.map(({ chave, inicio, proprio }) => {
      const escolhida = proprio ? escolhaDe(leitura, proprio)?.antecedencia : undefined;
      const propria = escolhida === "padrao" ? undefined : escolhida;
      return {
        item: itemDoCompromisso(chave),
        inicio,
        antecedencia:
          propria === undefined
            ? preferencia.antecedencia
            : (propria as AntecedenciaDeCompromisso | null),
      };
    }),
    avisos: dela().filter((aviso) => pendente(aviso) || aviso.horario >= somar(agora, -DIA)),
    preferencia,
    agora,
  });
  for (const { item, marca } of plano.cancelar) {
    folha.mudar(idDoAviso(item, marca), { cancelado: true });
  }
  for (const { item, marca, horario } of plano.marcar) {
    folha.marcar(idDoAviso(item, marca), horario);
  }
  for (const { item, marca, horario } of plano.criar) folha.criar(tipo, item, marca, horario);
}

/** Os registros a gravar, cada um uma vez. Vazio: está tudo em dia. */
export function planoDosAvisos(
  leitura: LeituraDaArea,
  momento: Momento,
  fontes: FontesNoAparelho,
): RegistroLocal[] {
  const folha = rascunho(leitura, momento);
  for (const fonte of fontes.fontes) planejarItens(leitura, momento, fonte, folha);
  planejarAgenda(leitura, momento, fontes, folha);
  return folha.registros();
}
