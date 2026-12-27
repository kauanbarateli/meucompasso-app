/** Os vínculos com registros de outros módulos: comandos e leituras. */
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import {
  type Campos,
  type Canal,
  type ComandoComImpedimento,
  type Consulta,
  type Contexto,
  consultaDeForaPeloEndereco,
  type Entidade,
  type Impedimento,
  type Ler,
  type ModuloNoServidor,
  type RegistroVinculado,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import {
  itensPedidos,
  novoVinculo,
  refazimentoDeVinculo,
  registroPedido,
  registrosPedidos,
  semEntrada,
  VINCULOS,
} from "../contrato.ts";
import { projetoGuardado, projetosVivos } from "./leitura.ts";
import { montarEscolha, montarGrupos, montarProjetosDoRegistro } from "./montagem.ts";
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

  /** O registro deste tipo mora num serviço de fora, e o banco não diz tudo dele. */
  const moraFora = (nome: string) => Boolean(tipos().get(nome)?.lerNaOrigem);

  const vincularRegistro: ComandoComImpedimento = {
    ...RESERVADO,
    acaoUtil: true,
    operacao: "criar",
    entidade: vinculo,
    campos: novoVinculo,
    async conferirAntes(ler, gravar, _id, campos) {
      const { kind, target } = novoVinculo.parse(campos);
      const tipo = await ler(async (contexto) => tipoDe(contexto, kind));
      return (await tipo?.lerNaOrigem?.(ler, gravar, [target]))?.get(target);
    },
    async impedimento(contexto: Contexto, _id: Id, campos: Campos, conferido?: unknown) {
      const { project, kind, target } = novoVinculo.parse(campos);
      if (!(await projetoAberto(contexto, project))) return recusas.projeto;
      const lido = (await lerDoTipo(contexto, kind, [target]))(target);
      if ("indisponivel" in lido) return recusas.registro;
      // O que mora fora também precisa ter respondido na origem.
      const daOrigem = conferido as RegistroVinculado | undefined;
      if (moraFora(kind) && (!daOrigem || "indisponivel" in daOrigem)) return recusas.registro;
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

  /** As ligações do projeto, ou nulo se ele não existe para este titular. */
  async function ligacoes(contexto: Contexto, projeto: string) {
    const lido = await projetoGuardado(contexto, projeto as Id);
    if (!lido || lido.deleted_at) return null;
    return linhas(contexto)
      .where("project_id", "=", projeto)
      .where("removed_at", "is", null)
      .orderBy("created_at")
      .orderBy("id")
      .execute();
  }

  async function itensGravados(contexto: Contexto, projeto: string, inteiro?: string) {
    const ligados = await ligacoes(contexto, projeto);
    if (!ligados) return null;
    const grupos = await montarGrupos(ligados, tipos(), inteiro, async (nome, alvos) => {
      const ler = await lerDoTipo(contexto, nome, alvos as Id[]);
      return (alvo) => ler(alvo as Id);
    });
    return {
      grupos: grupos.map((grupo) =>
        moraFora(grupo.tipo) ? { ...grupo, deFora: true as const } : grupo,
      ),
    };
  }

  async function itensDaOrigem(ler: Ler, gravar: Ler, projeto: string, inteiro?: string) {
    const lido = await ler(async (contexto) => {
      const ligados = await ligacoes(contexto, projeto);
      if (!ligados) return null;
      const alcancados = [...tipos().keys()].filter((nome) => tipoDe(contexto, nome));
      return {
        ligados: ligados.filter(({ kind }) => moraFora(kind)),
        alcancados: new Set(alcancados),
      };
    });
    if (!lido) return null;
    const grupos = await montarGrupos(lido.ligados, tipos(), inteiro, async (nome, alvos) => {
      const tipo = lido.alcancados.has(nome) ? tipos().get(nome) : undefined;
      const lidos = await tipo?.lerNaOrigem?.(ler, gravar, alvos as Id[]);
      return (alvo) => (lidos ? (lidos.get(alvo as Id) ?? APAGADO) : SEM_ACESSO);
    });
    return { grupos };
  }

  /**
   * Os itens de um projeto, agrupados por tipo. Cada grupo é uma página própria. Sem `fora`, só o
   * banco responde, e a tela nunca espera um serviço para mostrar o resto: o que mora fora vem
   * marcado, e a tela o pede de novo.
   */
  const itensDoProjeto: Consulta<
    { id: string; tipo?: string | undefined; fora?: "sim" | undefined },
    never
  > = consultaDeForaPeloEndereco<{
    id: string;
    tipo?: string | undefined;
    fora?: "sim" | undefined;
  }>({
    ...RESERVADO,
    entrada: itensPedidos,
    deFora(ler, { id, tipo, fora }, _contar, gravar) {
      return fora
        ? itensDaOrigem(ler, gravar, id, tipo)
        : ler((contexto) => itensGravados(contexto, id, tipo));
    },
  });

  /** Para escolher, no projeto, o tipo e depois o registro. */
  const registrosVinculaveis: Consulta<{ id: string; tipo?: string | undefined }, never> =
    consultaDeForaPeloEndereco<{ id: string; tipo?: string | undefined }>({
      ...RESERVADO,
      entrada: registrosPedidos,
      async deFora(ler, { id, tipo }, _contar, gravar) {
        const gravado = await ler(async (contexto) => {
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
          return { alcancados, escolhido, lidos, ligados };
        });
        if (!gravado) return null;
        const { alcancados, escolhido, ligados } = gravado;
        let { lidos } = gravado;
        if (escolhido?.lerNaOrigem) {
          const origem = await escolhido.lerNaOrigem(
            ler,
            gravar,
            lidos.map((um) => um.id),
          );
          // Recusado pela origem, sai da escolha. Sem resposta, fica sem o nome, e a lista diz.
          lidos = lidos.flatMap((guardado): (typeof gravado)["lidos"] => {
            const dado = origem.get(guardado.id);
            if (!dado) return [];
            if (!("indisponivel" in dado))
              return [{ id: guardado.id, titulo: dado.titulo, situacao: dado.situacao }];
            return dado.semResposta ? [{ ...guardado, situacao: "O Google não respondeu" }] : [];
          });
        }
        return montarEscolha(alcancados, escolhido?.tipo ?? null, lidos, ligados);
      },
    });

  /** Do lado do registro: os projetos em que ele está e os que ainda pode entrar. */
  const projetosDoRegistro: Consulta<
    { tipo: string; alvo: string },
    ReturnType<typeof montarProjetosDoRegistro> | null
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
      return montarProjetosDoRegistro(await projetosVivos(contexto), ligacoes);
    },
    montar: (lidos) => lidos,
  };

  const materiaisRecentes = consultaDeForaPeloEndereco({
    ...RESERVADO,
    entrada: semEntrada,
    async deFora(ler, _entrada, _contar, gravar) {
      const candidatos = await ler(async (contexto) => {
        const linhas = await tabelas(contexto)
          .selectFrom("project_links as l")
          .innerJoin("projects as p", (join) =>
            join.onRef("p.owner_id", "=", "l.owner_id").onRef("p.id", "=", "l.project_id"),
          )
          .select(["l.id", "l.kind", "l.target_id", "p.name as projeto"])
          .where("l.owner_id", "=", contexto.titular)
          .where("l.removed_at", "is", null)
          .where("p.deleted_at", "is", null)
          .where("p.archived", "=", false)
          .orderBy("l.created_at", "desc")
          .orderBy("l.id", "desc")
          .execute();
        const porTipo = Map.groupBy(linhas, (linha) => linha.kind);
        const leituras = new Map<string, ReadonlyMap<Id, RegistroVinculado>>();
        for (const [nome, grupo] of porTipo) {
          const tipo = tipoDe(contexto, nome);
          if (tipo)
            leituras.set(
              nome,
              await tipo.ler(
                contexto,
                grupo.map((linha) => linha.target_id as Id),
              ),
            );
        }
        return linhas.map((linha) => ({
          linha,
          tipo: tipoDe(contexto, linha.kind),
          lido: leituras.get(linha.kind)?.get(linha.target_id as Id),
        }));
      });
      const materiais = [];
      for (const { linha, tipo, lido } of candidatos) {
        if (!tipo || !lido || "indisponivel" in lido) continue;
        let atual = lido;
        if (tipo.lerNaOrigem) {
          const fora = await tipo.lerNaOrigem(ler, gravar, [linha.target_id as Id]);
          const confirmado = fora.get(linha.target_id as Id);
          if (!confirmado || "indisponivel" in confirmado) continue;
          atual = confirmado;
        }
        materiais.push({
          id: linha.id,
          projeto: linha.projeto,
          origem: tipo.titulo,
          icone: tipo.icone,
          titulo: atual.titulo,
          destino: atual.destino,
        });
        if (materiais.length === 3) break;
      }
      return { materiais };
    },
  });

  return {
    comandos: { vincularRegistro, desvincularRegistro, refazerVinculo },
    consultas: { itensDoProjeto, registrosVinculaveis, projetosDoRegistro, materiaisRecentes },
  };
}

/** O chamador já validou os registros que cria na mesma transação. */
export async function registrarVinculosCriados(
  contexto: Contexto,
  vinculos: readonly { id: Id; project: Id; kind: string; target: Id; canal: Canal }[],
) {
  for (const vinculo of vinculos) {
    if (!(await projetoAberto(contexto, vinculo.project))) throw new Error("Projeto indisponível.");
    await tabelas(contexto)
      .insertInto("project_links")
      .values({
        owner_id: contexto.titular,
        id: vinculo.id,
        version: 1,
        project_id: vinculo.project,
        kind: vinculo.kind,
        target_id: vinculo.target,
        removed_at: null,
        created_at: contexto.agora,
        changed_at: contexto.agora,
        changed_channel: vinculo.canal,
      })
      .execute();
    await sql`INSERT INTO used_identifiers (owner_id, entity_type, entity_id)
      VALUES (${contexto.titular}, 'vinculo_de_projeto', ${vinculo.id})`.execute(contexto.banco);
  }
}
