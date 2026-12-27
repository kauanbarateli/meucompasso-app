/**
 * Capturas no serviço. A captura não conhece destino nenhum: quem monta registra cada um, e
 * converter é uma operação só, que pede ao módulo do destino o registro novo na mesma transação.
 */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  CANAIS,
  type Campos,
  type ComandoComImpedimento,
  type ComandoJunto,
  type Consulta,
  type Contexto,
  definirServidor,
  parteDaContaPorId,
  SO_COMANDOS_E_BLOCOS,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import type { ZodType } from "zod";
import {
  CODIGOS,
  conversao,
  desfazimento,
  edicaoDeCaptura,
  LIMITES,
  listaPedida,
  novaCaptura,
  origemPedida,
  restauracaoDeCaptura,
  semEntrada,
} from "./contrato.ts";
import { captura, capturaParaRestaurar, PRAZO_DAS_EXCLUIDAS } from "./lib/entidade.ts";
import { inventario } from "./lib/inventario.ts";
import { capturasDoTitular, tabelas } from "./lib/tabelas.ts";

const LER = "captura.ler";
const ESCREVER = "captura.escrever";
const ARQUIVADAS = 50;
const CONVERTIDAS = 20;
/** Bytes que cada lista pode ocupar: somadas, cabem com folga no 1 MiB da ponte do Mac. */
const TETO = { pendentes: 500_000, arquivadas: 180_000, convertidas: 120_000 } as const;

/** Os primeiros que cabem, e ao menos um. A ponte do Mac escreve cada barra com duas. */
function ateOTeto<T>(itens: T[], teto: number): T[] {
  const codificador = new TextEncoder();
  let usado = 0;
  const passa = itens.findIndex((item) => {
    usado += codificador.encode(JSON.stringify(item).replaceAll("/", "\\/")).length;
    return usado > teto;
  });
  return passa < 0 ? itens : itens.slice(0, Math.max(1, passa));
}

/** O que quem monta entrega para uma captura poder virar um registro de outro módulo. */
export interface DestinoDaCaptura {
  rotulo: string;
  /** A capacidade para criar e desfazer lá; o caminho comum a confere. */
  capacidade: string;
  /** A capacidade para ler lá: sem ela, a captura diz o que virou e não o título. */
  capacidadeDeLer: string;
  /** O módulo de lá é só do aplicativo: nem o título vai para quem é de fora. */
  reservadoAoAplicativo?: true;
  /** O que a pessoa informa além do texto. */
  campos: ZodType<Campos>;
  criar(id: Id, campos: Campos, texto: string): ComandoJunto;
  /**
   * Só pode ser aplicado enquanto o registro está como foi criado. Ausente, a conversão não se
   * desfaz pela captura: a pessoa exclui o registro no módulo dele.
   */
  desfazer?(id: Id): ComandoJunto;
  /** O que outro módulo já ligou ao registro, e que desfazer levaria junto. */
  impedeDesfazer?(contexto: Contexto, id: Id): Promise<string | null>;
  /** Título dos que ainda existem para este titular. */
  titulos(contexto: Contexto, ids: readonly Id[]): Promise<ReadonlyMap<Id, string>>;
}

export type DestinosDaCaptura = Readonly<Record<string, DestinoDaCaptura>>;

const destinoIndisponivel = {
  code: CODIGOS.destinoIndisponivel,
  message: "Este destino não está disponível.",
};

const semDesfazer = {
  code: CODIGOS.destinoIndisponivel,
  message: "Esta conversão não se desfaz por aqui. Exclua o que foi criado no lugar dele.",
};

function lerCampos(destino: DestinoDaCaptura, texto: string): Campos | null {
  try {
    const dados: unknown = JSON.parse(texto);
    const lido = destino.campos.safeParse(dados);
    return lido.success ? lido.data : null;
  } catch {
    return null;
  }
}

const criarCaptura: ComandoComImpedimento = {
  acaoUtil: true,
  operacao: "criar",
  entidade: captura,
  capacidade: ESCREVER,
  campos: novaCaptura,
  sigilosos: ["text"],
};

const editarCaptura: ComandoComImpedimento = {
  operacao: "editar",
  entidade: captura,
  capacidade: ESCREVER,
  campos: edicaoDeCaptura,
  sigilosos: ["text"],
  async impedimento(contexto, id) {
    const linha = await capturasDoTitular(contexto)
      .select("destination_id")
      .where("id", "=", id)
      .executeTakeFirst();
    return linha?.destination_id
      ? { code: CODIGOS.jaConvertida, message: "Esta captura já foi convertida." }
      : null;
  },
};

const excluirCaptura: ComandoComImpedimento = {
  operacao: "excluir",
  entidade: captura,
  capacidade: ESCREVER,
};

const restaurarCaptura: ComandoComImpedimento = {
  operacao: "editar",
  entidade: capturaParaRestaurar,
  capacidade: ESCREVER,
  campos: restauracaoDeCaptura,
};

function comandosDeConversao(destinos: DestinosDaCaptura) {
  const destinoDe = (tipo: unknown) =>
    typeof tipo === "string" && Object.hasOwn(destinos, tipo) ? destinos[tipo] : undefined;
  const convertida = (atual: { campos: Campos }) => atual.campos.destination_id !== null;

  const converterCaptura: ComandoComImpedimento = {
    acaoUtil: true,
    operacao: "editar",
    entidade: captura,
    capacidade: ESCREVER,
    campos: conversao,
    sigilosos: ["destination_fields"],
    // Outro aparelho, ou outra tentativa, chegou antes: vale o primeiro destino.
    jaCumprido: convertida,
    async impedimento(_contexto, _id, campos) {
      const destino = destinoDe(campos.destination_type);
      if (!destino) return destinoIndisponivel;
      return lerCampos(destino, campos.destination_fields as string)
        ? null
        : { code: "invalido", message: "Confira os campos do destino." };
    },
    async junto(_contexto, _id, campos, atual) {
      const destino = destinoDe(campos.destination_type);
      const informados = destino && lerCampos(destino, campos.destination_fields as string);
      if (!destino || !informados) return null;
      return destino.criar(campos.destination_id as Id, informados, atual.campos.text as string);
    },
  };

  const desfazerConversao: ComandoComImpedimento = {
    operacao: "editar",
    entidade: captura,
    capacidade: ESCREVER,
    campos: desfazimento,
    jaCumprido: (atual) => !convertida(atual),
    async impedimento(contexto, id) {
      const linha = await capturasDoTitular(contexto)
        .select(["destination_type", "destination_id"])
        .where("id", "=", id)
        .executeTakeFirst();
      // Sem quem saiba desfazer lá, desligar deixaria o registro solto e a captura pendente.
      const destino = destinoDe(linha?.destination_type);
      if (!destino) return destinoIndisponivel;
      if (!destino.desfazer) return semDesfazer;
      const motivo = await destino.impedeDesfazer?.(contexto, linha?.destination_id as Id);
      return motivo ? { code: CODIGOS.destinoMudou, message: motivo } : null;
    },
    async junto(_contexto, _id, _campos, atual) {
      const destino = destinoDe(atual.campos.destination_type);
      if (!destino?.desfazer) return null;
      return {
        ...destino.desfazer(atual.campos.destination_id as Id),
        recusa: {
          code: CODIGOS.destinoMudou,
          message: "O que a captura virou já mudou ou foi excluído. Nada foi desfeito.",
        },
      };
    },
  };

  return { converterCaptura, desfazerConversao };
}

const linhasLidas = (contexto: Contexto) =>
  capturasDoTitular(contexto)
    .select([
      "id",
      "version",
      "content as text",
      "created_at",
      "destination_type",
      "destination_id",
    ])
    .where("deleted_at", "is", null);

type Linha = Awaited<ReturnType<ReturnType<typeof linhasLidas>["executeTakeFirstOrThrow"]>>;

const lida = ({ id, version, text, created_at }: Linha) => ({
  id,
  version,
  text,
  created_at: instante(new Date(created_at).toISOString()),
});

function consultas(destinos: DestinosDaCaptura) {
  const capturas: Consulta<{ id?: string | undefined; antes?: string | undefined }, unknown> = {
    capacidade: LER,
    entrada: listaPedida,
    async carregar(contexto, { id, antes }) {
      const pedidas = () =>
        id ? linhasLidas(contexto).where("id", "=", id) : linhasLidas(contexto);
      const soltas = pedidas()
        .where("destination_id", "is", null)
        .orderBy("created_at", "desc")
        .orderBy("id", "desc");
      let daVez = soltas.where("archived", "=", false);
      if (antes) {
        daVez = daVez.where(
          sql<boolean>`(created_at, id) < (SELECT c.created_at, c.id FROM captures c
                        WHERE c.owner_id = ${contexto.titular} AND c.id = ${antes})`,
        );
      }
      const pendentes = await daVez.limit(LIMITES.lista + 1).execute();
      // As outras listas vêm só na primeira página.
      const arquivadas = antes
        ? []
        : await soltas.where("archived", "=", true).limit(ARQUIVADAS).execute();
      const convertidas = antes
        ? []
        : await pedidas()
            .where("destination_id", "is not", null)
            .orderBy("converted_at", "desc")
            .orderBy("id", "desc")
            .limit(CONVERTIDAS)
            .execute();
      const titulos = new Map<string, string>();
      for (const [tipo, destino] of Object.entries(destinos)) {
        // Quem não pode ler o destino vê que ele existe, sem o título.
        const podeLer = destino.reservadoAoAplicativo
          ? contexto.alcanca?.({
              soNoAplicativo: true,
              capacidadeDoAplicativo: destino.capacidadeDeLer,
            }) === true
          : contexto.temCapacidade?.(destino.capacidadeDeLer) === true;
        const ids = convertidas
          .filter((linha) => linha.destination_type === tipo)
          .map((linha) => linha.destination_id as Id);
        if (!ids.length) continue;
        for (const [id, titulo] of await destino.titulos(contexto, ids)) {
          titulos.set(`${tipo}:${id}`, podeLer ? titulo : "");
        }
      }
      const mostradas = ateOTeto(pendentes.slice(0, LIMITES.lista).map(lida), TETO.pendentes);
      return {
        pendentes: mostradas,
        arquivadas: ateOTeto(arquivadas.map(lida), TETO.arquivadas),
        convertidas: ateOTeto(
          convertidas.map((linha) => ({
            ...lida(linha),
            destination: {
              type: linha.destination_type as string,
              id: linha.destination_id as string,
              title: titulos.get(`${linha.destination_type}:${linha.destination_id}`) ?? null,
            },
          })),
          TETO.convertidas,
        ),
        mais: pendentes.length > mostradas.length,
      };
    },
    montar: (linhas) => linhas,
  };

  const contagemDeCapturas: Consulta<Record<string, never>, { pendentes: number }> = {
    capacidade: LER,
    entrada: semEntrada,
    async carregar(contexto) {
      const linha = await capturasDoTitular(contexto)
        .select((e) => e.fn.countAll<string>().as("total"))
        .where("deleted_at", "is", null)
        .where("destination_id", "is", null)
        .where("archived", "=", false)
        .executeTakeFirstOrThrow();
      return { pendentes: Number(linha.total) };
    },
    montar: (linhas) => linhas,
  };

  /** O detalhe de um registro pergunta de onde ele veio. */
  const capturaDeOrigem: Consulta<{ id: string }, unknown> = {
    capacidade: LER,
    entrada: origemPedida,
    async carregar(contexto, { id }) {
      const linha = await linhasLidas(contexto).where("destination_id", "=", id).executeTakeFirst();
      if (!linha) return { captura: null };
      const { version: _, ...captura } = lida(linha);
      return { captura };
    },
    montar: (linhas) => linhas,
  };

  return { capturas, contagemDeCapturas, capturaDeOrigem };
}

const canais = {
  web: "Navegador",
  mac: "App do Mac",
  timbro: "Timbro",
  assistente: "Assistente",
  agente: "Agente",
  trabalho: "Trabalho em segundo plano",
};

function dadosDaConta(destinos: DestinosDaCaptura) {
  const colunas = (contexto: Contexto) =>
    capturasDoTitular(contexto).select([
      "id",
      "version",
      "content",
      "archived",
      "destination_type",
      "destination_id",
      "converted_at",
      "created_at",
      "changed_at",
      "changed_channel",
      "deleted_at",
    ]);
  const naCopia = parteDaContaPorId("capturas", colunas, "id", {
    data: "created_at",
    leitura: {
      titulo: "Capturas",
      arquivo: "capturas",
      omitir: ["destination_id"],
      campos: {
        content: { rotulo: "Texto" },
        archived: { rotulo: "Arquivada" },
        destination_type: {
          rotulo: "Virou",
          codigos: Object.keys(destinos),
          valores: Object.fromEntries(
            Object.entries(destinos).map(([tipo, { rotulo }]) => [tipo, rotulo]),
          ),
        },
        converted_at: { rotulo: "Convertida em", formato: "instante" as const },
        created_at: { rotulo: "Criada em", formato: "instante" as const },
        changed_at: { rotulo: "Alterada em", formato: "instante" as const },
        changed_channel: { rotulo: "Canal da alteração", codigos: CANAIS, valores: canais },
        deleted_at: { rotulo: "Exclusão", formato: "instante" as const },
      },
    },
  });
  return {
    partes: [naCopia],
    async exportar(contexto: Contexto) {
      return { capturas: await colunas(contexto).orderBy("id").execute() };
    },
    async excluirDoTitular(contexto: Contexto) {
      await tabelas(contexto)
        .deleteFrom("captures")
        .where("owner_id", "=", contexto.titular)
        .execute();
    },
  };
}

export function criarCapturaNoServidor(destinos: DestinosDaCaptura) {
  return definirServidor({
    id: "captura",
    desativacao: SO_COMANDOS_E_BLOCOS,
    inventario,
    rotulosDeCapacidade: { [LER]: "Ler capturas", [ESCREVER]: "Capturar e organizar ideias" },
    comandos: {
      criarCaptura,
      editarCaptura,
      ...comandosDeConversao(destinos),
      excluirCaptura,
      restaurarCaptura,
    },
    consultas: consultas(destinos),
    excluidos: {
      prazoEmDias: PRAZO_DAS_EXCLUIDAS,
      async apagarAnteriores(contexto, limite) {
        await tabelas(contexto)
          .deleteFrom("captures")
          .where("owner_id", "=", contexto.titular)
          .where("deleted_at", "<", sql<Date>`${limite}`)
          .execute();
      },
    },
    dadosDaConta: dadosDaConta(destinos),
  });
}
