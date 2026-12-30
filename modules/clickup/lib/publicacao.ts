/** Propostas usam a mesma operação confirmada; nenhum texto sai ao montar a proposta. */
import type { Id } from "@app/base/identificadores";
import { instanteDaParede } from "@app/base/tempo";
import {
  lerConfiguracaoDaListaClickUp,
  lerPessoasDaTarefaClickUp,
} from "@app/conectores/clickup/publicacao";
import type { TransporteClickUp } from "@app/conectores/clickup/tarefas";
import {
  type Campos,
  type ComandoComImpedimento,
  type Contexto,
  consultaDeFora,
  type Entidade,
} from "@app/servidor/modulo";
import { z } from "zod";
import { tarefaRecebida } from "../contrato.ts";
import type { PortasDaAlteracao } from "./alteracao.ts";

const externo = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const nomes = z.array(z.string().min(1).max(200)).max(100).nullable();
const comentario = z.strictObject({
  task_id: z.uuid(),
  text: z.string().min(1).max(50_000),
  notify_all: z.boolean(),
  responsaveis_avisados: nomes.optional(),
  acompanhantes_avisados: nomes.optional(),
});
const criacao = z.strictObject({
  list_id: z.uuid(),
  title: z
    .string()
    .min(1)
    .max(200)
    .refine((v) => v.trim().length > 0),
  description: z.string().max(50_000),
  assignees: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[1-9][0-9]{0,14}$/),
        name: z.string().min(1).max(200),
      }),
    )
    .max(100),
  due_on: z.iso.date().nullable(),
  acompanhantes_avisados: nomes.optional(),
  responsaveis_da_lista: nomes.optional(),
  fields: z
    .array(
      z.strictObject({
        id: externo,
        name: z.string().min(1).max(200),
        label: z
          .union([z.string().min(1).max(200), z.array(z.string().min(1).max(200)).max(100)])
          .optional(),
        value: z.union([
          z.string().max(10_000),
          z.number().finite(),
          z.boolean(),
          z.array(z.string().min(1).max(100)).max(100),
        ]),
      }),
    )
    .max(100),
});

async function destino(contexto: Contexto, portas: PortasDaAlteracao, id: string) {
  const lista = await contexto.banco
    .selectFrom("clickup_catalog")
    .select(["connection_id", "workspace_id", "space_id", "external_id", "name"])
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", id)
    .where("kind", "=", "list")
    .executeTakeFirst();
  if (!lista || !(await portas.autorizadas(contexto)).includes(lista.connection_id)) return null;
  const conexao = lista.connection_id as Id;
  const conta = await portas.contaQueAltera(contexto, conexao);
  if (!conta || !externo.safeParse(lista.external_id).success) return null;
  const espaco = await contexto.banco
    .selectFrom("clickup_catalog")
    .select("name")
    .where("owner_id", "=", contexto.titular)
    .where("connection_id", "=", conexao)
    .where("workspace_id", "=", lista.workspace_id)
    .where("kind", "=", "space")
    .where("external_id", "=", lista.space_id)
    .executeTakeFirst();
  return {
    conexao,
    conta,
    lista: lista.external_id as string,
    nome: [espaco?.name, lista.name].filter(Boolean).join(" / "),
  };
}

async function tarefa(contexto: Contexto, portas: PortasDaAlteracao, id: string) {
  const autorizadas = await portas.autorizadas(contexto);
  if (!autorizadas.length) return null;
  const linhas = await contexto.banco
    .selectFrom("clickup_task_links as l")
    .innerJoin("clickup_task_access as a", (j) =>
      j.onRef("a.owner_id", "=", "l.owner_id").onRef("a.task_id", "=", "l.id"),
    )
    .select(["l.external_id", "l.workspace_id", "a.connection_id", "a.content"])
    .where("l.owner_id", "=", contexto.titular)
    .where("l.id", "=", id)
    .where("a.connection_id", "in", [...autorizadas])
    .orderBy("a.connection_id")
    .execute();
  for (const linha of linhas) {
    const conexao = linha.connection_id as Id;
    const conta = await portas.contaQueAltera(contexto, conexao);
    const lida = tarefaRecebida.safeParse(linha.content);
    if (!conta || !lida.success || !externo.safeParse(linha.external_id).success) continue;
    const catalogo = await contexto.banco
      .selectFrom("clickup_catalog")
      .select(["kind", "external_id", "name"])
      .where("owner_id", "=", contexto.titular)
      .where("connection_id", "=", conexao)
      .where("workspace_id", "=", linha.workspace_id)
      .execute();
    const nome = (tipo: string, externo: string) =>
      catalogo.find((i) => i.kind === tipo && i.external_id === externo)?.name;
    return {
      conexao,
      conta,
      externo: linha.external_id as string,
      titulo: lida.data.titulo,
      nome:
        [nome("space", lida.data.espaco), nome("list", lida.data.lista)]
          .filter(Boolean)
          .join(" / ") || "ClickUp",
    };
  }
  return null;
}

export function consultasDaPublicacao(portas: PortasDaAlteracao, transportar: TransporteClickUp) {
  return {
    pendentePublicacaoClickUp: {
      soNoAplicativo: true as const,
      capacidadeDoAplicativo: "clickup.anotacoes",
      entrada: z.strictObject({ tipo: z.enum(["comentario", "criacao"]), alvo: z.uuid() }),
      async carregar(
        contexto: Contexto,
        entrada: { tipo: "comentario" | "criacao"; alvo: string },
      ) {
        const local =
          entrada.tipo === "comentario"
            ? await tarefa(contexto, portas, entrada.alvo)
            : await destino(contexto, portas, entrada.alvo);
        const alvo =
          entrada.tipo === "comentario" && local && "externo" in local
            ? local.externo
            : local && "lista" in local
              ? local.lista
              : null;
        const abertas = await portas.operacoes.emAberto(
          contexto,
          entrada.tipo === "comentario" ? "comentario.criar" : "tarefa.criar",
        );
        return {
          operacao: abertas.find((item) => item.alvo === alvo)?.id ?? null,
        };
      },
      montar: (resultado: { operacao: string | null }) => resultado,
    },
    destinosCriacaoClickUp: {
      soNoAplicativo: true as const,
      capacidadeDoAplicativo: "clickup.anotacoes",
      entrada: z.strictObject({}),
      async carregar(contexto: Contexto) {
        const conexoes = await portas.autorizadas(contexto);
        if (!conexoes.length) return { listas: [], fuso: contexto.fuso };
        const listas = await contexto.banco
          .selectFrom("clickup_catalog")
          .select("id")
          .where("owner_id", "=", contexto.titular)
          .where("connection_id", "in", [...conexoes])
          .where("kind", "=", "list")
          .execute();
        const saida = [];
        for (const lista of listas) {
          const lida = await destino(contexto, portas, lista.id);
          if (lida) saida.push({ id: lista.id, conta: lida.conta, destino: lida.nome });
        }
        return { listas: saida, fuso: contexto.fuso };
      },
      montar: (resultado: {
        listas: { id: string; conta: string; destino: string }[];
        fuso: string;
      }) => resultado,
    },
    pessoasComentarioClickUp: consultaDeFora<{ tarefa: string }>({
      soNoAplicativo: true,
      capacidadeDoAplicativo: "clickup.anotacoes",
      entrada: z.strictObject({ tarefa: z.uuid() }),
      async deFora(ler, { tarefa: id }) {
        const lida = await ler((contexto) => tarefa(contexto, portas, id));
        if (!lida) return null;
        const resultado: { pessoas: Awaited<ReturnType<typeof lerPessoasDaTarefaClickUp>> | null } =
          { pessoas: null };
        const chamou = await portas.comAcessoDoConector(
          ler,
          { conexao: lida.conexao, permissao: "alterar_tarefas" },
          async (acesso) => {
            resultado.pessoas = await lerPessoasDaTarefaClickUp({
              acesso,
              tarefa: lida.externo,
              transportar,
              sinal: AbortSignal.timeout(10_000),
            });
          },
        );
        return chamou && resultado.pessoas ? { ...resultado.pessoas, conta: lida.conta } : null;
      },
    }),
    configuracaoCriacaoClickUp: consultaDeFora<{ lista: string }>({
      soNoAplicativo: true,
      capacidadeDoAplicativo: "clickup.anotacoes",
      entrada: z.strictObject({ lista: z.uuid() }),
      async deFora(ler, { lista }) {
        const lida = await ler((contexto) => destino(contexto, portas, lista));
        if (!lida) return null;
        const resultado: {
          configuracao: Awaited<ReturnType<typeof lerConfiguracaoDaListaClickUp>> | null;
        } = { configuracao: null };
        const chamou = await portas.comAcessoDoConector(
          ler,
          { conexao: lida.conexao, permissao: "alterar_tarefas" },
          async (acesso) => {
            resultado.configuracao = await lerConfiguracaoDaListaClickUp({
              acesso,
              lista: lida.lista,
              transportar,
              sinal: AbortSignal.timeout(10_000),
            });
          },
        );
        return chamou && resultado.configuracao
          ? { conta: lida.conta, destino: lida.nome, ...resultado.configuracao }
          : null;
      },
    }),
  };
}

const recusado = {
  code: "sem_permissao",
  message: "A conexão ou o destino não permite esta ação.",
};
export function comandosDaPublicacao(portas: PortasDaAlteracao) {
  async function montar(
    contexto: Contexto,
    tipo: "comentario.criar" | "tarefa.criar",
    campos: Campos,
  ) {
    if (tipo === "comentario.criar") {
      const pedido = comentario.parse(campos);
      const local = await tarefa(contexto, portas, pedido.task_id);
      if (!local || !pedido.text.trim()) return null;
      const abertas = await portas.operacoes.emAberto(contexto, tipo);
      if (abertas.some((item) => item.alvo === local.externo && item.situacao !== "proposed"))
        return null;
      return {
        conexao: local.conexao,
        conteudo: {
          service: "ClickUp",
          title: local.titulo,
          action: "Publicar comentário",
          account: local.conta,
          target: local.externo,
          destination: local.nome,
          changes: [
            { field: "comentario", before: null, after: pedido.text },
            { field: "notificar", before: null, after: String(pedido.notify_all) },
            {
              field: "avisados",
              before: null,
              after: JSON.stringify({
                responsaveis: pedido.responsaveis_avisados ?? null,
                acompanhantes: pedido.acompanhantes_avisados ?? null,
              }),
            },
          ],
          consequence: pedido.notify_all
            ? "O ClickUp pode avisar todos os participantes. Não há desfazer."
            : "O ClickUp pode avisar quem acompanha a tarefa. Não há desfazer.",
          undoable: false,
          observed_version: null,
        },
      };
    }
    const pedido = criacao.parse(campos);
    const lista = await destino(contexto, portas, pedido.list_id);
    const prazo = pedido.due_on ? instanteDaParede(`${pedido.due_on}T12:00`, contexto.fuso) : null;
    if (
      (pedido.due_on !== null && prazo === null) ||
      !lista ||
      new Set(pedido.assignees.map((m) => m.id)).size !== pedido.assignees.length ||
      new Set(pedido.fields.map((f) => f.id)).size !== pedido.fields.length ||
      pedido.assignees.some((m) => !Number.isSafeInteger(Number(m.id)))
    )
      return null;
    const abertas = await portas.operacoes.emAberto(contexto, tipo);
    if (abertas.some((item) => item.alvo === lista.lista && item.situacao !== "proposed"))
      return null;
    return {
      conexao: lista.conexao,
      conteudo: {
        service: "ClickUp",
        title: pedido.title,
        action: "Criar tarefa",
        account: lista.conta,
        target: lista.lista,
        destination: lista.nome,
        changes: [
          { field: "titulo", before: null, after: pedido.title },
          { field: "descricao", before: null, after: pedido.description },
          {
            field: "responsaveis",
            before: null,
            after: JSON.stringify(pedido.assignees.map((a) => a.id)),
          },
          {
            field: "rotulos",
            before: null,
            after: JSON.stringify(pedido.assignees.map((a) => a.name)),
          },
          ...(prazo === null
            ? []
            : [{ field: "prazo", before: null, after: String(Date.parse(prazo)) }]),
          { field: "campos", before: null, after: JSON.stringify(pedido.fields) },
          {
            field: "avisados",
            before: null,
            after: JSON.stringify({
              responsaveis: [
                ...new Set([
                  ...pedido.assignees.map((a) => a.name),
                  ...(pedido.responsaveis_da_lista ?? []),
                ]),
              ],
              responsaveis_da_lista_conhecidos:
                pedido.responsaveis_da_lista !== null && pedido.responsaveis_da_lista !== undefined,
              acompanhantes: pedido.acompanhantes_avisados ?? null,
            }),
          },
        ],
        consequence: "O ClickUp pode avisar os responsáveis. Não há desfazer.",
        undoable: false,
        observed_version: null,
      },
    };
  }
  function comando(tipo: "comentario.criar" | "tarefa.criar"): ComandoComImpedimento {
    const entidade: Entidade = {
      tipo: tipo === "comentario.criar" ? "comentarioClickUp" : "criacaoTarefaClickUp",
      async ler() {
        return null;
      },
      async inserir(contexto, id, { campos }) {
        const proposta = await montar(contexto, tipo, campos);
        if (!proposta) throw new Error("A proposta deixou de valer.");
        await portas.operacoes.propor(contexto, {
          id,
          tipo,
          provedor: "clickup",
          conta: proposta.conexao,
          conteudo: proposta.conteudo,
        });
      },
      async atualizar() {
        throw new Error("A proposta não é editada.");
      },
      async remover() {
        throw new Error("A proposta não é excluída.");
      },
    };
    return {
      operacao: "criar",
      soNoAplicativo: true,
      capacidadeDoAplicativo: "clickup.escrever",
      campos: tipo === "comentario.criar" ? comentario : criacao,
      sigilosos:
        tipo === "comentario.criar"
          ? ["text", "responsaveis_avisados", "acompanhantes_avisados"]
          : [
              "title",
              "description",
              "assignees",
              "fields",
              "acompanhantes_avisados",
              "responsaveis_da_lista",
            ],
      entidade,
      async impedimento(contexto, _id, campos) {
        return (await montar(contexto, tipo, campos)) ? null : recusado;
      },
    };
  }
  return {
    proporComentarioClickUp: comando("comentario.criar"),
    proporCriacaoClickUp: comando("tarefa.criar"),
  };
}
