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
} from "@app/servidor/modulo";
import { sql } from "kysely";
import type { ZodType } from "zod";
import {
  CODIGOS,
  conversao,
  desfazimento,
  edicaoDeCaptura,
  LIMITES,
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

/** O que quem monta entrega para uma captura poder virar um registro de outro módulo. */
export interface DestinoDaCaptura {
  rotulo: string;
  /** A capacidade para criar e desfazer lá; o caminho comum a confere. */
  capacidade: string;
  /** O que a pessoa informa além do texto. */
  campos: ZodType<Campos>;
  criar(id: Id, campos: Campos, texto: string): ComandoJunto;
  /** Só pode ser aplicado enquanto o registro está como foi criado. */
  desfazer(id: Id): ComandoJunto;
  /** Título dos que ainda existem para este titular. */
  titulos(contexto: Contexto, ids: readonly Id[]): Promise<ReadonlyMap<Id, string>>;
}

export type DestinosDaCaptura = Readonly<Record<string, DestinoDaCaptura>>;

const destinoIndisponivel = {
  code: CODIGOS.destinoIndisponivel,
  message: "Este destino não está disponível.",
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
        .select("destination_type")
        .where("id", "=", id)
        .executeTakeFirst();
      // Sem quem saiba desfazer lá, desligar deixaria o registro solto e a captura pendente.
      return destinoDe(linha?.destination_type) ? null : destinoIndisponivel;
    },
    async junto(_contexto, _id, _campos, atual) {
      const destino = destinoDe(atual.campos.destination_type);
      if (!destino) return null;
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
  const capturas: Consulta<Record<string, never>, unknown> = {
    capacidade: LER,
    entrada: semEntrada,
    async carregar(contexto) {
      const soltas = linhasLidas(contexto)
        .where("destination_id", "is", null)
        .orderBy("created_at", "desc")
        .orderBy("id", "desc");
      const pendentes = await soltas
        .where("archived", "=", false)
        .limit(LIMITES.lista + 1)
        .execute();
      const arquivadas = await soltas.where("archived", "=", true).limit(ARQUIVADAS).execute();
      const convertidas = await linhasLidas(contexto)
        .where("destination_id", "is not", null)
        .orderBy("converted_at", "desc")
        .orderBy("id", "desc")
        .limit(CONVERTIDAS)
        .execute();
      const titulos = new Map<string, string>();
      for (const [tipo, destino] of Object.entries(destinos)) {
        // Quem não pode ler o destino vê que ele existe, sem o título.
        const ids = convertidas
          .filter((linha) => linha.destination_type === tipo)
          .map((linha) => linha.destination_id as Id);
        if (!ids.length) continue;
        for (const [id, titulo] of await destino.titulos(contexto, ids)) {
          titulos.set(`${tipo}:${id}`, titulo);
        }
      }
      return {
        pendentes: pendentes.slice(0, LIMITES.lista).map(lida),
        arquivadas: arquivadas.map(lida),
        convertidas: convertidas.map((linha) => ({
          ...lida(linha),
          destination: {
            type: linha.destination_type as string,
            id: linha.destination_id as string,
            title: titulos.get(`${linha.destination_type}:${linha.destination_id}`) ?? null,
          },
        })),
        mais: pendentes.length > LIMITES.lista,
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
    async excluir(contexto: Contexto) {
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
