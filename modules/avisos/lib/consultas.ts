/** A central, o aviso de um item, as preferências e a prévia da troca de fuso. */
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, type Fuso, fuso, type Instante, instante, paredeDe } from "@app/base/tempo";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import type { Consulta, Contexto } from "@app/servidor/modulo";
import { fusoPedido, itemPedido, semEntrada } from "../contrato.ts";
import { atrasado, central, comecoDaMarca, devidoEm, previaDoFuso } from "../dominio.ts";
import { itemDoCompromisso } from "./compromissos.ts";
import type { FonteDeAvisos, FonteDeCompromissos } from "./fontes.ts";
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

/** Os tipos com dinheiro no nome em que a pessoa está com os valores à mostra. */
async function tiposComValoresAVista(
  contexto: Contexto,
  fontes: readonly FonteDeAvisos[],
  avisos: readonly AvisoGuardado[],
) {
  const tipos = new Set<string>();
  for (const fonte of fontes) {
    if (!fonte.valoresAVista || !avisos.some((aviso) => aviso.tipo === fonte.tipo)) continue;
    if (!contexto.temCapacidade?.(fonte.capacidade)) continue;
    if (await fonte.valoresAVista(contexto)) tipos.add(fonte.tipo);
  }
  return tipos;
}

/** "10h" ou "10h30": o que se mostra a quem pode saber a hora, e não o título. */
function horaCurta(momento: Instante, zona: Fuso) {
  const [hora = "", minuto = ""] = (paredeDe(momento, zona).split("T")[1] ?? "").split(":");
  return `${Number(hora)}h${minuto === "00" ? "" : minuto}`;
}

/** Os títulos dos avisos de compromisso, conforme o que este pedido pode ver. */
async function titulosDeCompromissos(
  contexto: Contexto,
  fonte: FonteDeCompromissos | undefined,
  avisos: readonly AvisoGuardado[],
) {
  const titulos = new Map<string, string>();
  const dela = avisos.filter((aviso) => aviso.tipo === fonte?.tipo);
  if (!fonte || !dela.length) return titulos;
  const comTitulo = contexto.temCapacidade?.(fonte.capacidade) === true;
  if (!comTitulo && !contexto.temCapacidade?.(fonte.capacidadeDaHora)) return titulos;
  const comecos = dela.map((aviso) => comecoDaMarca(aviso.marca)).sort();
  const lidos = comTitulo
    ? await fonte.entre(
        contexto,
        instante(new Date(Date.parse(comecos[0] as Instante) - 1).toISOString()),
        comecos.at(-1) as Instante,
      )
    : [];
  const porItem = new Map(
    lidos.map(({ chave, inicio, titulo }) => [
      `${itemDoCompromisso(chave)}|${inicio}`,
      // Vazio é a reserva de tarefa que este pedido não lê.
      titulo === null ? "Compromisso sem título" : titulo,
    ]),
  );
  for (const aviso of dela) {
    const inicio = comecoDaMarca(aviso.marca);
    const titulo = porItem.get(`${aviso.item}|${inicio}`);
    const soAHora = `Compromisso às ${horaCurta(inicio, contexto.fuso)}`;
    // Com permissão e sem achar, o compromisso saiu: a linha diz isso, sem título.
    if (!comTitulo || titulo === "") titulos.set(aviso.item, soAHora);
    else if (titulo !== undefined) titulos.set(aviso.item, titulo);
  }
  return titulos;
}

const preferencias = async (
  contexto: Contexto,
  fontes: readonly FonteDeAvisos[],
  compromissos?: FonteDeCompromissos,
) => {
  const deItens = await Promise.all(
    fontes.map(async ({ tipo, rotulo }) => {
      const { id, version, desligado, emailLigado } = await preferenciaDe(contexto, tipo);
      return { tipo, rotulo, ligado: !desligado, emailLigado, id, version };
    }),
  );
  if (!compromissos) return deItens;
  const { tipo, rotulo } = compromissos;
  const { id, version, desligado, emailLigado, antecedencia } = await preferenciaDe(contexto, tipo);
  const atualizadoEm = contexto.temCapacidade?.(compromissos.capacidadeDaHora)
    ? await compromissos.atualizadoEm(contexto)
    : null;
  return [
    ...deItens,
    { tipo, rotulo, ligado: !desligado, emailLigado, id, version, antecedencia, atualizadoEm },
  ];
};

export function consultas(
  fontes: ReadonlyMap<string, FonteDeAvisos>,
  email: { emailDisponivel: boolean; emailConfirmado: (contexto: Contexto) => Promise<boolean> },
  compromissos?: FonteDeCompromissos,
) {
  const todas = [...fontes.values()];
  const titulosDosAvisos = async (contexto: Contexto, avisos: readonly AvisoGuardado[]) =>
    new Map([
      ...(await titulosDe(contexto, todas, avisos)),
      ...(await titulosDeCompromissos(contexto, compromissos, avisos)),
    ]);

  const centralDeAvisos: Consulta<object, unknown> = {
    ...LEITURA,
    entrada: semEntrada,
    async carregar(contexto) {
      const avisos = await avisosDoTitular(contexto);
      const lida = central(avisos, contexto.agora);
      // Área desativada não prevê nada: o app do Mac marca os alertas dele por esta lista.
      const calada = await desativadoPelaPessoa(contexto, "avisos");
      const tela = calada ? { ...lida, proximos: [] } : lida;
      const titulos = await titulosDosAvisos(contexto, [...tela.proximos, ...tela.historico]);
      const aVista = await tiposComValoresAVista(contexto, todas, [
        ...tela.proximos,
        ...tela.historico,
      ]);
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
        ...(aviso.tipo === compromissos?.tipo && {
          dia: diaCivilDe(comecoDaMarca(aviso.marca), contexto.fuso),
        }),
        ...(aVista.has(aviso.tipo) && { valoresAVista: true }),
      });
      return {
        agora: contexto.agora,
        fuso: contexto.fuso,
        proximos: tela.proximos.map(linha),
        historico: tela.historico.map(linha),
        naoVistos: tela.naoVistos,
        tipos: (await preferencias(contexto, todas, compromissos)).map(
          ({ tipo, rotulo, ligado }) => ({
            tipo,
            rotulo,
            ligado,
          }),
        ),
      };
    },
    montar: (linhas) => linhas,
  };

  const avisoDoItem: Consulta<{ tipo: string; id: string }, unknown> = {
    ...LEITURA,
    entrada: itemPedido,
    async carregar(contexto, { tipo, id }) {
      if (compromissos && tipo === compromissos.tipo) {
        const pode = contexto.temCapacidade?.(compromissos.capacidadeDaHora) === true;
        const existe = pode && (await compromissos.eventoProprio(contexto, id as Id));
        const [escolha] = await escolhasDoTitular(contexto, { item: id as Id });
        const { desligado, antecedencia } = await preferenciaDe(contexto, tipo);
        return {
          escolha: escolha
            ? { version: escolha.version, antecedencia: escolha.antecedencia, hora: null }
            : null,
          item: existe ? { temPrazo: true, temHora: true, ativo: true } : null,
          proximo: null,
          ligado: !desligado,
          fuso: contexto.fuso,
          geral: antecedencia,
        };
      }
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
    carregar: async (contexto) => ({
      fuso: contexto.fuso,
      tipos: await preferencias(contexto, todas, compromissos),
      emailDisponivel: email.emailDisponivel,
      emailConfirmado: await email.emailConfirmado(contexto),
    }),
    montar: (linhas) => linhas,
  };

  const previaDosAvisos: Consulta<{ fuso: string }, unknown> = {
    ...LEITURA,
    entrada: fusoPedido,
    async carregar(contexto, entrada) {
      const novo: Fuso = fuso(entrada.fuso);
      const linhas = previaDoFuso(
        // O compromisso não muda de instante com o fuso: não entra na prévia.
        (await avisosDoTitular(contexto, { pendentes: true })).filter(
          (aviso) => aviso.tipo !== compromissos?.tipo,
        ),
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
