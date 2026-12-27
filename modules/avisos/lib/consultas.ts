/** A central, o aviso de um item, as preferências e a prévia da troca de fuso. */
import type { Id } from "@app/base/identificadores";
import { type Fuso, fuso, type Instante } from "@app/base/tempo";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { fusoPedido, itemPedido, semEntrada } from "../contrato.ts";
import { atrasado, central, devidoEm, previaDoFuso } from "../dominio.ts";
import type { FonteDeAvisos } from "./fontes.ts";
import {
  type AvisoGuardado,
  avisosDoTitular,
  escolhasDoTitular,
  preferenciaDe,
} from "./leitura.ts";

const LER = "avisos.ler";
// Dinheiro e avisos ficam só no aplicativo até o ticket dos agentes (MC26-01).
const LEITURA = { soNoAplicativo: true, capacidadeDoAplicativo: LER } as const;

/** Os títulos, só dos tipos que este pedido pode ler. */
async function titulosDe(
  contexto: Contexto,
  fontes: readonly FonteDeAvisos[],
  avisos: readonly AvisoGuardado[],
) {
  const titulos = new Map<string, string>();
  for (const fonte of fontes) {
    const ids = avisos.filter((aviso) => aviso.tipo === fonte.tipo).map((aviso) => aviso.item);
    if (!ids.length || !contexto.temCapacidade?.(fonte.capacidade)) continue;
    for (const [id, titulo] of await fonte.titulos(contexto, ids)) titulos.set(id, titulo);
  }
  return titulos;
}

const preferencias = async (contexto: Contexto, fontes: readonly FonteDeAvisos[]) =>
  Promise.all(
    fontes.map(async ({ tipo, rotulo }) => {
      const { id, version, desligado, emailLigado } = await preferenciaDe(contexto, tipo);
      return { tipo, rotulo, ligado: !desligado, emailLigado, id, version };
    }),
  );

export function consultas(fontes: ReadonlyMap<string, FonteDeAvisos>) {
  const todas = [...fontes.values()];

  const centralDeAvisos: Consulta<object, unknown> = {
    ...LEITURA,
    entrada: semEntrada,
    async carregar(contexto) {
      const avisos = await avisosDoTitular(contexto);
      const tela = central(avisos, contexto.agora);
      const titulos = await titulosDe(contexto, todas, [...tela.proximos, ...tela.historico]);
      const linha = (aviso: AvisoGuardado) => ({
        id: aviso.id,
        version: aviso.version,
        tipo: aviso.tipo,
        item: aviso.item,
        titulo: titulos.get(aviso.item) ?? null,
        horario: aviso.horario,
        devido: devidoEm(aviso),
        adiado: aviso.adiadoAte !== null,
        atrasado: atrasado(aviso, contexto.agora),
        visto: aviso.vistoEm !== null,
      });
      return {
        agora: contexto.agora,
        fuso: contexto.fuso,
        proximos: tela.proximos.map(linha),
        historico: tela.historico.map(linha),
        naoVistos: tela.naoVistos,
        tipos: (await preferencias(contexto, todas)).map(({ tipo, rotulo, ligado }) => ({
          tipo,
          rotulo,
          ligado,
        })),
      };
    },
    montar: (linhas) => linhas,
  };

  const avisoDoItem: Consulta<{ tipo: string; id: string }, unknown> = {
    ...LEITURA,
    entrada: itemPedido,
    async carregar(contexto, { tipo, id }) {
      const fonte = fontes.get(tipo);
      if (!fonte) return undefined;
      const item = contexto.temCapacidade?.(fonte.capacidade)
        ? await fonte.ler(contexto, id as Id)
        : null;
      const [escolha] = await escolhasDoTitular(contexto, { item: id as Id });
      const [proximo] = central(
        await avisosDoTitular(contexto, { item: id as Id }),
        contexto.agora,
      ).proximos;
      return {
        escolha: escolha
          ? { version: escolha.version, antecedencia: escolha.antecedencia, hora: escolha.hora }
          : null,
        item: item && {
          temPrazo: item.prazo !== null,
          temHora: item.hora !== null,
          ativo: item.ativo,
        },
        proximo: proximo ? devidoEm(proximo) : null,
        ligado: !(await preferenciaDe(contexto, tipo)).desligado,
        fuso: contexto.fuso,
      };
    },
    montar: (linhas) => linhas ?? null,
  };

  const preferenciasDeAvisos: Consulta<object, unknown> = {
    ...LEITURA,
    entrada: semEntrada,
    carregar: async (contexto) => ({ tipos: await preferencias(contexto, todas) }),
    montar: (linhas) => linhas,
  };

  const previaDosAvisos: Consulta<{ fuso: string }, unknown> = {
    ...LEITURA,
    entrada: fusoPedido,
    async carregar(contexto, entrada) {
      const novo: Fuso = fuso(entrada.fuso);
      const linhas = previaDoFuso(
        await avisosDoTitular(contexto, { pendentes: true }),
        novo,
        contexto.agora,
      );
      const titulos = await titulosDe(
        contexto,
        todas,
        linhas.map(({ aviso }) => aviso),
      );
      return {
        avisos: linhas.map(({ aviso, antes, depois }) => ({
          titulo: titulos.get(aviso.item) ?? null,
          antes: antes satisfies Instante,
          depois,
        })),
      };
    },
    montar: (linhas) => linhas,
  };

  return { centralDeAvisos, avisoDoItem, preferenciasDeAvisos, previaDosAvisos };
}
