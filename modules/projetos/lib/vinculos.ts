/** Os vínculos com registros de outros módulos: comandos e leituras. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import type {
  Campos,
  ComandoComImpedimento,
  Consulta,
  Contexto,
  Entidade,
  Impedimento,
  ModuloNoServidor,
  RegistroVinculado,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  itensPedidos,
  novoVinculo,
  refazimentoDeVinculo,
  registroPedido,
  registrosPedidos,
  VINCULOS,
} from "../contrato.ts";
import { projetoGuardado, projetosVivos } from "./leitura.ts";
import { tabelas } from "./tabelas.ts";
import { reunirVinculaveis, type Vinculavel } from "./vinculaveis.ts";

const momento = (quando: Date | string) => instante(new Date(quando).toISOString());
/** Reservado ao aplicativo: as leituras trazem títulos de outros módulos. */
const RESERVADO = { soNoAplicativo: true } as const;

const recusas = {
  projeto: { code: "projeto_indisponivel", message: "Este projeto não está disponível." },
  // De outra conta, inexistente ou excluído: a mesma resposta.
  registro: { code: "registro_indisponivel", message: "Este registro não está disponível." },
  repetido: { code: "ja_vinculado", message: "Este registro já está no projeto." },
} satisfies Record<string, Impedimento>;

const linhas = (contexto: Contexto) =>
  tabelas(contexto)
    .selectFrom("project_links")
    .select([
      "id",
      "version",
      "project_id",
      "kind",
      "target_id",
      "removed_at",
      "changed_at",
      "changed_channel",
    ])
    .where("owner_id", "=", contexto.titular);

const guardado = (contexto: Contexto, id: Id) =>
  linhas(contexto).where("id", "=", id).executeTakeFirst();

/** O vínculo que já ocupa o par, se houver. */
const ocupado = (contexto: Contexto, projeto: string, tipo: string, alvo: string) =>
  linhas(contexto)
    .where("project_id", "=", projeto)
    .where("kind", "=", tipo)
    .where("target_id", "=", alvo)
    .where("removed_at", "is", null)
    .executeTakeFirst();

async function projetoAberto(contexto: Contexto, id: string) {
  const lido = await projetoGuardado(contexto, id as Id);
  return Boolean(lido && !lido.deleted_at && !lido.archived);
}

const vinculo: Entidade = {
  tipo: "vinculo_de_projeto",
  async ler(contexto, id) {
    const lido = await guardado(contexto, id);
    if (!lido || lido.removed_at) return null;
    return {
      versao: lido.version,
      campos: {},
      alteradoEm: momento(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  async inserir(contexto, id, { versao, campos, agora, canal }) {
    await tabelas(contexto)
      .insertInto("project_links")
      .values({
        owner_id: contexto.titular,
        id,
        version: versao,
        project_id: campos.project as string,
        kind: campos.kind as string,
        target_id: campos.target as string,
        removed_at: null,
        created_at: agora,
        changed_at: agora,
        changed_channel: canal,
      })
      .execute();
  },
  async atualizar() {
    throw new Error("O vínculo não se edita: ele se desliga e se refaz.");
  },
  // Só a ligação sai. O original não é tocado.
  async remover(contexto, id) {
    await tabelas(contexto)
      .updateTable("project_links")
      .set({ removed_at: contexto.agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .where("removed_at", "is", null)
      .execute();
  },
};

const vinculoDesligado: Entidade = {
  ...vinculo,
  async ler(contexto, id) {
    const lido = await guardado(contexto, id);
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: { removed: lido.removed_at !== null },
      alteradoEm: momento(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  async atualizar(contexto, id, { versao, agora, canal }) {
    await tabelas(contexto)
      .updateTable("project_links")
      .set({ removed_at: null, version: versao, changed_at: agora, changed_channel: canal })
      .where("owner_id", "=", contexto.titular)
      .where("id", "=", id)
      .execute();
  },
};

/** O que o registro do tipo mostra hoje; sem leitura, foi apagado de vez. */
const APAGADO: RegistroVinculado = { indisponivel: "excluido" };
const SEM_ACESSO: RegistroVinculado = { indisponivel: "sem_acesso" };

export function criarVinculos(modulos: () => readonly ModuloNoServidor[]) {
  let reunidos: ReadonlyMap<string, Vinculavel> | undefined;
  const tipos = () => (reunidos ??= reunirVinculaveis(modulos()));

  /** O tipo que este titular alcança, ou nada. */
  function tipoDe(contexto: Contexto, nome: string) {
    const tipo = tipos().get(nome);
    return tipo && tipo.modulo.liberado?.(contexto.titular) !== false ? tipo : undefined;
  }

  async function lerDoTipo(contexto: Contexto, nome: string, ids: readonly Id[]) {
    const tipo = tipoDe(contexto, nome);
    const lidos = tipo ? await tipo.ler(contexto, ids) : null;
    return (id: Id) => (lidos ? (lidos.get(id) ?? APAGADO) : SEM_ACESSO);
  }

  const vincularRegistro: ComandoComImpedimento = {
    ...RESERVADO,
    acaoUtil: true,
    operacao: "criar",
    entidade: vinculo,
    campos: novoVinculo,
    async impedimento(contexto: Contexto, _id: Id, campos: Campos) {
      const { project, kind, target } = novoVinculo.parse(campos);
      if (!(await projetoAberto(contexto, project))) return recusas.projeto;
      const lido = (await lerDoTipo(contexto, kind, [target]))(target);
      if ("indisponivel" in lido) return recusas.registro;
      return (await ocupado(contexto, project, kind, target)) ? recusas.repetido : null;
    },
  };

  const desvincularRegistro: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "excluir",
    entidade: vinculo,
  };

  const refazerVinculo: ComandoComImpedimento = {
    ...RESERVADO,
    operacao: "editar",
    entidade: vinculoDesligado,
    campos: refazimentoDeVinculo,
    async impedimento(contexto: Contexto, id: Id) {
      const lido = await guardado(contexto, id);
      if (!lido) return recusas.registro;
      if (!(await projetoAberto(contexto, lido.project_id))) return recusas.projeto;
      const outro = await ocupado(contexto, lido.project_id, lido.kind, lido.target_id);
      return outro && outro.id !== id ? recusas.repetido : null;
    },
  };

  /** Os itens de um projeto, agrupados por tipo. Cada grupo é uma página própria. */
  const itensDoProjeto: Consulta<
    { id: string; tipo?: string | undefined },
    Awaited<ReturnType<typeof grupos>> | null
  > = {
    ...RESERVADO,
    entrada: itensPedidos,
    async carregar(contexto, { id, tipo }) {
      const projeto = await projetoGuardado(contexto, id as Id);
      return projeto && !projeto.deleted_at ? grupos(contexto, id, tipo) : null;
    },
    montar: (lidos) => lidos && { grupos: lidos },
  };

  async function grupos(contexto: Contexto, projeto: string, inteiro?: string) {
    const ligados = await linhas(contexto)
      .where("project_id", "=", projeto)
      .where("removed_at", "is", null)
      .orderBy("created_at")
      .orderBy("id")
      .execute();
    const porTipo = new Map<string, typeof ligados>();
    for (const linha of ligados) {
      const doTipo = porTipo.get(linha.kind);
      if (doTipo) doTipo.push(linha);
      else porTipo.set(linha.kind, [linha]);
    }
    // Na ordem em que os tipos foram registrados; o que perdeu o registro vem por último.
    const ordem = [...tipos().keys()].filter((tipo) => porTipo.has(tipo));
    ordem.push(...[...porTipo.keys()].filter((tipo) => !tipos().has(tipo)));
    return Promise.all(
      ordem.map(async (nome) => {
        const todos = porTipo.get(nome) ?? [];
        const pagina = todos.slice(0, nome === inteiro ? VINCULOS.inteiro : VINCULOS.pagina);
        const ler = await lerDoTipo(
          contexto,
          nome,
          pagina.map((linha) => linha.target_id as Id),
        );
        const tipo = tipos().get(nome);
        return {
          tipo: nome,
          titulo: tipo?.titulo ?? "Outros itens",
          icone: tipo?.icone ?? "vinculo",
          total: todos.length,
          itens: pagina.map((linha) => ({
            id: linha.id,
            version: linha.version,
            alvo: linha.target_id,
            ...aparencia(ler(linha.target_id as Id)),
          })),
        };
      }),
    );
  }

  /** Sem acesso ou excluído, nada do original sai daqui: nem o título que ele tinha. */
  const aparencia = (lido: RegistroVinculado) =>
    "indisponivel" in lido
      ? { titulo: null, situacao: null, destino: null, indisponivel: lido.indisponivel }
      : { ...lido, indisponivel: null };

  /** Para escolher, no projeto, o tipo e depois o registro. */
  const registrosVinculaveis: Consulta<
    { id: string; tipo?: string | undefined },
    {
      tipos: { tipo: string; titulo: string }[];
      tipo: string | null;
      registros: { id: Id; titulo: string; situacao: string | null; ligado: boolean }[];
    } | null
  > = {
    ...RESERVADO,
    entrada: registrosPedidos,
    async carregar(contexto, { id, tipo }) {
      const projeto = await projetoGuardado(contexto, id as Id);
      if (!projeto || projeto.deleted_at) return null;
      const alcancados = [...tipos().keys()].flatMap((nome) => tipoDe(contexto, nome) ?? []);
      const escolhido = alcancados.find((um) => um.tipo === tipo) ?? alcancados[0];
      const lidos = escolhido ? await escolhido.listar(contexto, VINCULOS.escolha) : [];
      const ligados = new Set(
        escolhido
          ? (
              await linhas(contexto)
                .where("project_id", "=", id)
                .where("kind", "=", escolhido.tipo)
                .where("removed_at", "is", null)
                .execute()
            ).map((linha) => linha.target_id)
          : [],
      );
      return {
        tipos: alcancados.map((um) => ({ tipo: um.tipo, titulo: um.titulo })),
        tipo: escolhido?.tipo ?? null,
        registros: lidos.map((lido) => ({ ...lido, ligado: ligados.has(lido.id) })),
      };
    },
    montar: (lidos) => lidos,
  };

  /** Do lado do registro: os projetos em que ele está e os que ainda pode entrar. */
  const projetosDoRegistro: Consulta<
    { tipo: string; alvo: string },
    {
      projetos: {
        id: string;
        nome: string;
        arquivado: boolean;
        ligacao: { id: string; version: number } | null;
      }[];
    } | null
  > = {
    ...RESERVADO,
    entrada: registroPedido,
    async carregar(contexto, { tipo, alvo }) {
      const lido = (await lerDoTipo(contexto, tipo, [alvo as Id]))(alvo as Id);
      if ("indisponivel" in lido) return null;
      const ligacoes = new Map(
        (
          await linhas(contexto)
            .where("kind", "=", tipo)
            .where("target_id", "=", alvo)
            .where("removed_at", "is", null)
            .execute()
        ).map((linha) => [linha.project_id, { id: linha.id, version: linha.version }]),
      );
      return {
        projetos: (await projetosVivos(contexto))
          .map(({ id, name, archived }) => ({
            id,
            nome: name,
            arquivado: archived,
            ligacao: ligacoes.get(id) ?? null,
          }))
          .filter((projeto) => !projeto.arquivado || projeto.ligacao),
      };
    },
    montar: (lidos) => lidos,
  };

  return {
    comandos: { vincularRegistro, desvincularRegistro, refazerVinculo },
    consultas: { itensDoProjeto, registrosVinculaveis, projetosDoRegistro },
  };
}
