/**
 * A busca no serviço (MC23-01, ADR 0098). Ela não conhece tarefas, notas nem projetos: cada módulo
 * declara o que se pode achar, e a busca lê pela declaração. O índice só aponta candidatos; o que
 * aparece vem da fonte, na hora, com a permissão do pedido.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { desativadoPelaPessoa } from "@app/servidor/interruptores";
import {
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  definirServidor,
  type Entidade,
  type FonteDeBusca,
  type ModuloDeclarado,
  type ModuloNoServidor,
  type OrigemDaBusca,
  parteDaContaPorId,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  abertura,
  filtroDaBusca,
  type RespostaDaBusca,
  type RespostaDosRecentes,
  semEntrada,
} from "./contrato.ts";
import {
  ordenar,
  POR_GRUPO,
  POR_GRUPO_AMPLIADO,
  palavrasDoTermo,
  RECENTES,
  resultado,
} from "./dominio.ts";
import { atalhos, lerAtalhos, salvarAtalhos } from "./lib/atalhos-servidor.ts";
import { daMontagem, trabalhoDoIndice } from "./lib/indice.ts";
import { inventario } from "./lib/inventario.ts";
import { tabelas } from "./lib/tabelas.ts";

export { pedirReconstrucaoDaBusca } from "./lib/reconstrucao.ts";

/** Candidatos a mais por item mostrado: o índice atrasado aponta o que já mudou ou saiu. */
const FOLGA = 4;

interface Declarada<T> {
  modulo: string;
  declaracao: T;
}

/**
 * Junta o que os módulos declaram. O Cofre é recusado aqui, na montagem, e não por um filtro na
 * leitura: nem ele se declara, nem outro declara um registro dele.
 */
function reunir(modulos: readonly ModuloNoServidor[]) {
  const doCofre = new Set(
    modulos
      .filter(({ id }) => id === "cofre")
      .flatMap(({ comandos }) => Object.values(comandos).map(({ entidade }) => entidade.tipo))
      .concat("cofre"),
  );
  const fontes = new Map<string, Declarada<FonteDeBusca>>();
  const origens: Declarada<OrigemDaBusca>[] = [];
  const recusados = new Set<string>();
  const fora: Declarada<{ nome: string }>[] = [];
  for (const { id, busca } of modulos) {
    if (!busca) continue;
    if (id === "cofre") throw new Error("O Cofre não se registra na busca.");
    for (const fonte of busca.fontes ?? []) {
      if (doCofre.has(fonte.tipo)) throw new Error("O Cofre não se registra na busca.");
      if (fontes.has(fonte.tipo)) throw new Error(`Tipo de busca repetido: ${fonte.tipo}.`);
      fontes.set(fonte.tipo, { modulo: id, declaracao: fonte });
    }
    for (const recusa of busca.recusados ?? []) {
      if (!recusa.motivo.trim()) throw new Error(`Recusa sem motivo: ${recusa.tipo}.`);
      recusados.add(recusa.tipo);
      if (recusa.nome?.trim()) fora.push({ modulo: id, declaracao: { nome: recusa.nome } });
    }
    for (const origem of busca.origens ?? []) origens.push({ modulo: id, declaracao: origem });
  }
  for (const tipo of recusados) {
    if (fontes.has(tipo)) throw new Error(`Tipo recusado registrado na busca: ${tipo}.`);
  }
  const emOrdem = [...fontes.values()].sort((a, b) => a.declaracao.ordem - b.declaracao.ordem);
  return { fontes: new Map(emOrdem.map((f) => [f.declaracao.tipo, f])), origens, fora };
}

export function criarBuscaNoServidor({
  modulos,
  ids,
  desligado,
}: {
  modulos: readonly ModuloNoServidor[];
  ids: GeradorDeIds;
  /** O interruptor de operação, que a transação da pessoa não lê. */
  desligado?: (modulo: string) => Promise<unknown>;
}): ModuloDeclarado {
  const { fontes, origens, fora } = reunir(modulos);

  async function parado(contexto: Contexto, modulo: string) {
    if (await desativadoPelaPessoa(contexto, modulo)) return "voce" as const;
    return (await desligado?.(modulo)) ? ("operacao" as const) : null;
  }

  async function paradoDaFonte(contexto: Contexto, modulo: string, fonte: FonteDeBusca) {
    for (const area of [modulo, ...(fonte.requerModulos ?? [])]) {
      const motivo = await parado(contexto, area);
      if (motivo) return motivo;
    }
    return null;
  }

  async function candidatos(
    contexto: Contexto,
    tipo: string,
    termos: readonly string[],
    limite: number,
  ) {
    let consulta = tabelas(contexto)
      .selectFrom("search_entries")
      .select("entity_id")
      .where("owner_id", "=", contexto.titular)
      .where("entity_type", "=", tipo);
    for (const termo of termos) consulta = consulta.where("words", "like", `% ${termo}%`);
    const noTitulo = sql<boolean>`${sql.join(
      termos.map((termo) => sql`title_words LIKE ${`% ${termo}%`}`),
      sql` AND `,
    )}`;
    const linhas = await consulta
      .orderBy(noTitulo, "desc")
      .orderBy("changed_at", "desc")
      .orderBy("entity_id", "desc")
      .limit(FOLGA * (limite + 1))
      .execute();
    return linhas.map(({ entity_id }) => entity_id as Id);
  }

  async function nomeDeOndeE(contexto: Contexto, tipo: string, lidos: readonly Id[]) {
    const nomes = new Map<Id, string>();
    for (const { modulo, declaracao } of origens) {
      if (declaracao.tipo !== undefined && declaracao.tipo !== tipo) continue;
      if (!lidos.length || (await parado(contexto, modulo))) continue;
      for (const [id, nome] of await declaracao.ler(contexto, lidos)) nomes.set(id, nome);
    }
    return nomes;
  }

  /** O que o índice ainda deve à pessoa: trabalho na fila, ou página da montagem que falhou. */
  async function situacaoDoIndice(contexto: Contexto) {
    const doTitular = tabelas(contexto)
      .selectFrom("jobs")
      .select("kind")
      .where("owner_id", "=", contexto.titular)
      .where("kind", "=", "busca")
      .limit(1);
    const pendente = await doTitular
      .where("status", "in", ["pending", "running"])
      .executeTakeFirst();
    const falha = await doTitular
      .where("status", "=", "failed")
      .where(daMontagem)
      .executeTakeFirst();
    const reunioes = await tabelas(contexto)
      .selectFrom("jobs")
      .select("status")
      .where("owner_id", "=", contexto.titular)
      .where("kind", "=", "reunioes")
      .where("entity_type", "=", "transcricao")
      .where("status", "in", ["pending", "running", "failed"])
      .execute();
    return {
      preparando:
        Boolean(pendente) ||
        reunioes.some(({ status }) => status === "pending" || status === "running"),
      incompleta: Boolean(falha) || reunioes.some(({ status }) => status === "failed"),
    };
  }

  const buscar: Consulta<{ termo: string; grupo?: string | undefined }, RespostaDaBusca> = {
    soNoAplicativo: true,
    entradaNoCorpo: true,
    entrada: filtroDaBusca,
    async carregar(contexto, { termo, grupo }) {
      const termos = palavrasDoTermo(termo);
      const resposta: RespostaDaBusca = {
        grupos: [],
        desativados: [],
        preparando: false,
        incompleta: false,
      };
      if (!termos.length) return resposta;
      const nomesDeFora: string[] = [];
      for (const { modulo, declaracao } of fora) {
        if (!(await parado(contexto, modulo))) nomesDeFora.push(declaracao.nome);
      }
      if (nomesDeFora.length) resposta.fora = [...new Set(nomesDeFora)];
      const limite = grupo ? POR_GRUPO_AMPLIADO : POR_GRUPO;
      for (const { modulo, declaracao: fonte } of fontes.values()) {
        if (grupo && fonte.tipo !== grupo) continue;
        if (!contexto.alcanca?.(fonte)) continue;
        const por = await paradoDaFonte(contexto, modulo, fonte);
        if (por) {
          resposta.desativados.push({ nome: fonte.grupo, por });
          continue;
        }
        const apontados = fonte.candidatos
          ? await fonte.candidatos(contexto, termos, FOLGA * (limite + 1))
          : await candidatos(contexto, fonte.tipo, termos, limite);
        // O que saiu da fonte, ou não casa mais, fica de fora, diga o índice o que disser.
        const achados = ordenar(await fonte.ler(contexto, apontados), termos);
        if (!achados.length) continue;
        const mostrados = achados.slice(0, limite);
        const nomes = await nomeDeOndeE(
          contexto,
          fonte.tipo,
          mostrados.map(({ id }) => id as Id),
        );
        resposta.grupos.push({
          tipo: fonte.tipo,
          nome: fonte.grupo,
          destino: fonte.destino,
          mais: achados.length > limite,
          itens: mostrados.map((item) => {
            const origem = [item.origem, nomes.get(item.id as Id)].filter(Boolean).join(" · ");
            return {
              ...resultado({ ...item, origem: origem || null }, termos),
              ...(item.documento ? { documento: item.documento } : {}),
              ...(item.endereco ? { endereco: item.endereco } : {}),
              ...(item.periodo ? { periodo: item.periodo } : {}),
            };
          }),
        });
      }
      return Object.assign(resposta, await situacaoDoIndice(contexto));
    },
    montar: (resposta) => resposta,
  };

  const buscasRecentes: Consulta<Record<string, never>, RespostaDosRecentes> = {
    soNoAplicativo: true,
    entrada: semEntrada,
    async carregar(contexto) {
      const linhas = await tabelas(contexto)
        .selectFrom("search_recents")
        .select(["entity_type", "entity_id"])
        .where("owner_id", "=", contexto.titular)
        .orderBy("opened_at", "desc")
        .orderBy("id", "desc")
        .limit(RECENTES)
        .execute();
      const lidos = new Map<
        string,
        { titulo: string; documento?: Id; endereco?: string; periodo?: string }
      >();
      for (const [tipo, { modulo, declaracao: fonte }] of fontes) {
        const doTipo = linhas.filter((linha) => linha.entity_type === tipo);
        if (
          !doTipo.length ||
          !contexto.alcanca?.(fonte) ||
          (await paradoDaFonte(contexto, modulo, fonte))
        )
          continue;
        const itens = await fonte.ler(
          contexto,
          doTipo.map((linha) => linha.entity_id as Id),
        );
        for (const item of itens) lidos.set(`${tipo}:${item.id}`, item);
      }
      return {
        itens: linhas.flatMap(({ entity_type, entity_id }) => {
          const item = lidos.get(`${entity_type}:${entity_id}`);
          const fonte = fontes.get(entity_type)?.declaracao;
          return item === undefined || !fonte
            ? []
            : [
                {
                  tipo: entity_type,
                  grupo: fonte.grupo,
                  destino: fonte.destino,
                  id: entity_id,
                  titulo: item.titulo,
                  ...(item.documento ? { documento: item.documento } : {}),
                  ...(item.endereco ? { endereco: item.endereco } : {}),
                  ...(item.periodo ? { periodo: item.periodo } : {}),
                },
              ];
        }),
      };
    },
    montar: (resposta) => resposta,
  };

  /** Cada abertura é um registro novo que toma o lugar do anterior do mesmo item. */
  const aberto: Entidade = {
    tipo: "busca_abertura",
    async ler(contexto, id) {
      const linha = await tabelas(contexto)
        .selectFrom("search_recents")
        .select(["version", "entity_type", "entity_id", "opened_at"])
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .executeTakeFirst();
      return linha
        ? {
            versao: linha.version,
            campos: { record_type: linha.entity_type, record_id: linha.entity_id },
            alteradoEm: instante(new Date(linha.opened_at).toISOString()),
            canal: "web",
          }
        : null;
    },
    async inserir(contexto, id, { versao, campos, agora }) {
      const { record_type, record_id } = abertura.parse(campos);
      const { titular } = contexto;
      await tabelas(contexto)
        .insertInto("search_recents")
        .values({
          owner_id: titular,
          id,
          version: versao,
          entity_type: record_type,
          entity_id: record_id,
          opened_at: agora,
        })
        .onConflict((conflito) =>
          conflito
            .columns(["owner_id", "entity_type", "entity_id"])
            .doUpdateSet({ id, opened_at: agora }),
        )
        .execute();
      // Só os dez últimos ficam guardados.
      await sql`
        DELETE FROM search_recents WHERE owner_id = ${titular} AND id NOT IN (
          SELECT id FROM search_recents WHERE owner_id = ${titular}
           ORDER BY opened_at DESC, id DESC LIMIT ${RECENTES})
      `.execute(contexto.banco);
    },
    async atualizar() {
      throw new Error("A abertura não se edita.");
    },
    async remover() {
      throw new Error("A abertura sai com o registro.");
    },
  };

  const registrarAbertura: ComandoComImpedimento = {
    soNoAplicativo: true,
    operacao: "criar",
    entidade: aberto,
    campos: abertura,
    /** Só se lembra o que o pedido pode ver e que existe agora. */
    async impedimento(contexto, _id, campos) {
      const { record_type, record_id } = abertura.parse(campos);
      const fonte = fontes.get(record_type);
      const existe =
        fonte &&
        contexto.alcanca?.(fonte.declaracao) &&
        !(await paradoDaFonte(contexto, fonte.modulo, fonte.declaracao)) &&
        (await fonte.declaracao.ler(contexto, [identificador(record_id)])).length > 0;
      return existe
        ? null
        : { code: "registro_indisponivel", message: "Este registro não está mais disponível." };
    },
  };

  const recentesNaCopia = parteDaContaPorId(
    "acessados_recentemente",
    (contexto) =>
      tabelas(contexto)
        .selectFrom("search_recents")
        .select(["id", "entity_type", "entity_id", "opened_at"])
        .where("owner_id", "=", contexto.titular),
    "id",
    {
      leitura: {
        titulo: "Acessados recentemente na busca",
        arquivo: "acessados-recentemente",
        omitir: ["id"],
        campos: {
          entity_type: { rotulo: "Tipo" },
          entity_id: { rotulo: "Identificador do registro" },
          opened_at: { rotulo: "Aberto em", formato: "instante" },
        },
      },
    },
  );

  return definirServidor({
    id: "busca",
    desativacao: {
      desativavel: false,
      motivo: "A busca faz parte do aplicativo.",
      foraDaLista: true,
    },
    inventario,
    comandos: { registrarAbertura, salvarAtalhos },
    consultas: { buscar, buscasRecentes, atalhos },
    // Quem muda o registro não conhece a busca: o comando grava o trabalho para ela. A fonte com
    // `candidatos` é consultada direto na tabela dela: o trabalho não teria o que fazer, e um
    // lote grande travaria o contador uma vez por linha.
    acompanha: [...fontes.values()]
      .filter(({ declaracao }) => !declaracao.candidatos)
      .map(({ declaracao }) => declaracao.acompanhaTipo ?? declaracao.tipo),
    trabalho: trabalhoDoIndice(
      new Map([...fontes].map(([tipo, { declaracao }]) => [tipo, declaracao])),
      ids,
    ),
    dadosDaConta: {
      partes: [recentesNaCopia],
      leitura: {
        atalhos_do_teclado: {
          titulo: "Atalhos de teclado trocados",
          arquivo: "atalhos-do-teclado",
          campos: { combos: { rotulo: "Combinação por comando" } },
        },
      },
      async exportar(contexto) {
        // O índice fica de fora: é derivado e se refaz dos originais.
        const trocas = await lerAtalhos(contexto);
        return {
          acessados_recentemente: await tabelas(contexto)
            .selectFrom("search_recents")
            .select(["entity_type", "entity_id", "opened_at"])
            .where("owner_id", "=", contexto.titular)
            .orderBy("opened_at", "desc")
            .execute(),
          atalhos_do_teclado: trocas ? [{ combos: trocas.combos }] : [],
        };
      },
      async excluirDoTitular(contexto) {
        for (const tabela of ["search_entries", "search_recents", "shortcut_choices"] as const) {
          await tabelas(contexto)
            .deleteFrom(tabela)
            .where("owner_id", "=", contexto.titular)
            .execute();
        }
      },
    },
  });
}
