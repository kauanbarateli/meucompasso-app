/**
 * A busca do app local: procura nos registros deste Mac, na hora, e aponta para o original. Cada
 * área entrega o que ela deixa procurar; o que está excluído não vem, e o Cofre não entra. O texto
 * digitado não se grava: os recentes guardam só qual registro foi aberto. O texto preparado para
 * comparar fica na memória, nunca no disco.
 */
import type {
  AcessoDaArea,
  AreaDeFora,
  ComandoDeFora,
  ConsultaDeFora,
  DecisaoDeFora,
  LeituraDaArea,
  Momento,
} from "@app/sync/area";
import {
  abertura,
  filtroDaBusca,
  type RespostaDaBusca,
  type RespostaDosRecentes,
  semEntrada,
} from "./contrato.ts";
import {
  type Encontravel,
  POR_GRUPO,
  POR_GRUPO_AMPLIADO,
  palavrasDoTermo,
  RECENTES,
  resultado,
  textoPesquisavel,
} from "./dominio.ts";

/** Um registro que a busca acha. */
export interface ItemDaBusca extends Encontravel {
  /** Só em compromisso: o dia que abre a semana certa da Agenda. */
  semana?: string;
  /** Mês do lançamento que a tela de Finanças precisa abrir. */
  periodo?: string;
}

/** Como o app lê um tipo de registro na busca. Quem monta o app entrega, na ordem dos grupos. */
export interface FonteDaBusca {
  /** De quem é o tipo. O Cofre é recusado. */
  modulo: string;
  tipo: string;
  nome: string;
  destino: { tela: string; parametro: string };
  /** Lido dentro da transação. Só o que existe e não está excluído. */
  listar(leitura: LeituraDaArea): readonly ItemDaBusca[];
  /**
   * Para o que mora fora do banco, como o texto das notas: lê antes de procurar. `preparando` faz a
   * tela perguntar de novo.
   */
  reunir?(
    acesso: AcessoDaArea,
    momento: Momento,
  ): Promise<{ itens: readonly ItemDaBusca[]; preparando: boolean; incompleta: boolean }>;
}

const ABERTURA = "busca_abertura";
/** Acima disto, o trecho sai de um pedaço do texto, e não dele inteiro. */
const TEXTO_LONGO = 2000;
const PEDACO = 1000;
const ANTES_DO_PEDACO = 200;

const FORA_DO_ASCII = /[\u0080-\uffff]/;

/**
 * O texto como se compara: sem acento, sem maiúscula, com um espaço antes de cada palavra. Casa
 * como o `casa` do domínio, mas sem partir o texto letra por letra, que custa caro em texto longo.
 */
function compactar(texto: string): string {
  const semAcento = FORA_DO_ASCII.test(texto)
    ? texto.normalize("NFD").replace(/\p{M}/gu, "")
    : texto;
  return ` ${semAcento.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")}`;
}

interface Achado {
  item: ItemDaBusca;
  noTitulo: boolean;
}

/** Um registro já pronto para comparar, com o texto que o gerou. Só na memória. */
interface Preparado {
  titulo: string;
  texto: string;
  formaDoTitulo: string;
  /** Título e texto juntos, feito quando o título sozinho não basta. */
  forma?: string;
}

/** O que já se preparou de uma fonte, por registro. */
type Preparados = Map<string, Preparado>;

/** Reaproveita o que já foi preparado; com outro título ou texto, prepara de novo. */
function preparar(item: ItemDaBusca, antes: Preparados | undefined): Preparado {
  const texto = textoPesquisavel(item);
  const feito = antes?.get(item.id);
  if (feito?.titulo === item.titulo && feito.texto === texto) return feito;
  return { titulo: item.titulo, texto, formaDoTitulo: compactar(item.titulo) };
}

const depois = (a: string, b: string) => (a === b ? 0 : a < b ? 1 : -1);

/**
 * Quem tem o termo no título vem antes; depois, o mudado há menos tempo. É o `ordenar` do domínio.
 * O que está pronto sai de `antes` para `agora`: o que não veio na lista não fica guardado.
 */
function achar(
  itens: readonly ItemDaBusca[],
  termos: readonly string[],
  antes: Preparados | undefined,
  agora: Preparados,
): ItemDaBusca[] {
  const procurados = termos.map((termo) => ` ${termo}`);
  const achados: Achado[] = [];
  for (const item of itens) {
    const pronto = preparar(item, antes);
    agora.set(item.id, pronto);
    const titulo = pronto.formaDoTitulo;
    if (procurados.every((termo) => titulo.includes(termo))) {
      achados.push({ item, noTitulo: true });
      continue;
    }
    pronto.forma ??= titulo + compactar(pronto.texto);
    const tudo = pronto.forma;
    if (procurados.every((termo) => tudo.includes(termo))) achados.push({ item, noTitulo: false });
  }
  return achados
    .sort(
      (a, b) =>
        Number(b.noTitulo) - Number(a.noTitulo) ||
        depois(a.item.mudadoEm, b.item.mudadoEm) ||
        depois(a.item.id, b.item.id),
    )
    .map(({ item }) => item);
}

/** O pedaço de um texto longo em volta do primeiro achado; sem achado nele, o começo. */
function perto(texto: string, termos: readonly string[]): string {
  if (texto.length <= TEXTO_LONGO) return texto;
  const procurados = termos.map((termo) => ` ${termo}`);
  const espacoDepois = (de: number) => {
    const achado = texto.slice(de, de + PEDACO).search(/\s/);
    return achado < 0 ? de : de + achado;
  };
  for (let de = 0; de < texto.length; ) {
    const ate = de + PEDACO < texto.length ? espacoDepois(de + PEDACO) : texto.length;
    const forma = compactar(texto.slice(de, ate));
    if (procurados.some((termo) => forma.includes(termo))) {
      const inicio = de > ANTES_DO_PEDACO ? espacoDepois(de - ANTES_DO_PEDACO) : 0;
      return texto.slice(inicio, ate + PEDACO);
    }
    de = ate;
  }
  return texto.slice(0, PEDACO);
}

const semAchados = (): RespostaDaBusca => ({
  grupos: [],
  desativados: [],
  preparando: false,
  incompleta: false,
});

export function montarAreaDeBusca(fontes: readonly FonteDaBusca[]): AreaDeFora {
  if (fontes.some(({ modulo }) => modulo === "cofre"))
    throw new Error("O Cofre não entra na busca.");

  /** Vale enquanto o app está aberto; restaurar uma cópia reabre a janela e descarta tudo. */
  const preparados = new Map<FonteDaBusca, Preparados>();

  const buscar: ConsultaDeFora<{ termo: string; grupo?: string | undefined }> = {
    entrada: filtroDaBusca,
    async responder(acesso, { termo, grupo }, momento) {
      const termos = palavrasDoTermo(termo);
      if (!termos.length) return semAchados();
      const procuradas = grupo ? fontes.filter(({ tipo }) => tipo === grupo) : fontes;
      const deFora = new Map<FonteDaBusca, readonly ItemDaBusca[]>();
      let preparando = false;
      let incompleta = false;
      for (const fonte of procuradas) {
        if (!fonte.reunir) continue;
        const reunido = await fonte.reunir(acesso, momento);
        deFora.set(fonte, reunido.itens);
        preparando ||= reunido.preparando;
        incompleta ||= reunido.incompleta;
      }
      const limite = grupo ? POR_GRUPO_AMPLIADO : POR_GRUPO;
      // Procura dentro da transação, para só sair dela o que a tela vai mostrar: copiar as listas
      // inteiras a cada tecla custa caro. A fonte, que tem funções, fica do lado de fora.
      const listas = await acesso.transacao((leitura) =>
        procuradas.map((fonte) => {
          const agora: Preparados = new Map();
          const itens = deFora.get(fonte) ?? fonte.listar(leitura);
          const achados = achar(itens, termos, preparados.get(fonte), agora);
          preparados.set(fonte, agora);
          return { itens: achados.slice(0, limite), mais: achados.length > limite };
        }),
      );
      const grupos = procuradas.flatMap((fonte, ordem) => {
        const achados = listas[ordem];
        if (!achados?.itens.length) return [];
        return [
          {
            tipo: fonte.tipo,
            nome: fonte.nome,
            destino: fonte.destino,
            mais: achados.mais,
            itens: achados.itens.map((item) => {
              const texto = perto(textoPesquisavel(item), termos);
              return {
                ...resultado({ ...item, texto, campos: [] }, termos),
                ...(item.semana !== undefined && { semana: item.semana }),
                ...(item.periodo !== undefined && { periodo: item.periodo }),
              };
            }),
          },
        ];
      });
      return { grupos, desativados: [], preparando, incompleta } satisfies RespostaDaBusca;
    },
  };

  const buscasRecentes: ConsultaDeFora<Record<string, never>> = {
    entrada: semEntrada,
    responder: (acesso) =>
      acesso.transacao((leitura): RespostaDosRecentes => {
        const listas = new Map<string, ReadonlyMap<string, ItemDaBusca>>();
        const doTipo = (fonte: FonteDaBusca) => {
          const lida =
            listas.get(fonte.tipo) ?? new Map(fonte.listar(leitura).map((item) => [item.id, item]));
          listas.set(fonte.tipo, lida);
          return lida;
        };
        return {
          itens: abertas(leitura).flatMap(({ id, tipo }) => {
            const fonte = fontes.find((candidata) => candidata.tipo === tipo);
            const item = fonte && doTipo(fonte).get(id);
            if (!fonte || !item) return [];
            return [
              {
                tipo,
                grupo: fonte.nome,
                destino: fonte.destino,
                id,
                titulo: item.titulo,
                ...(item.semana !== undefined && { semana: item.semana }),
                ...(item.periodo !== undefined && { periodo: item.periodo }),
              },
            ];
          }),
        };
      }),
  };

  const registrarAbertura: ComandoDeFora = {
    tipo: ABERTURA,
    async executar(acesso, pedido, momento) {
      const lida = abertura.safeParse({
        record_type: pedido.changes.record_type?.next,
        record_id: pedido.changes.record_id?.next,
      });
      if (!lida.success) return recusa("invalido", "Este pedido não foi aceito.");
      const { record_type, record_id } = lida.data;
      return acesso.transacao((escrita): DecisaoDeFora => {
        const fonte = fontes.find(({ tipo }) => tipo === record_type);
        if (!fonte?.listar(escrita).some(({ id }) => id === record_id)) {
          return recusa("registro_indisponivel", "Este registro não está mais disponível.");
        }
        const antes = escrita.registro(ABERTURA, record_id);
        escrita.gravar({
          type: ABERTURA,
          entity_id: record_id,
          version: (antes?.version ?? 0) + 1,
          fields: { record_type, opened_at: momento.agora },
        });
        for (const { id } of abertas(escrita).slice(RECENTES)) escrita.apagar(ABERTURA, id);
        return { result: "applied", code: null, message: null, version: 1, mudou: true };
      });
    },
  };

  return { consultas: { buscar, buscasRecentes }, comandos: { registrarAbertura } };
}

/** O que se abriu pela busca, o mais novo antes. */
const abertas = (leitura: LeituraDaArea) =>
  leitura
    .registros(ABERTURA)
    .map(({ entity_id, fields }) => ({
      id: entity_id,
      tipo: String(fields.record_type),
      quando: String(fields.opened_at),
    }))
    .sort((a, b) => depois(a.quando, b.quando) || depois(a.id, b.id));

const recusa = (code: string, message: string): DecisaoDeFora => ({
  result: "rejected",
  code,
  message,
  version: null,
});
