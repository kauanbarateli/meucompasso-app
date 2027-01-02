/**
 * Comentar e criar tarefa a partir deste Mac, com as regras de `publicacao.ts`: montar a proposta
 * não envia texto nenhum, e o envio é a operação confirmada.
 */
import { type Fuso, instanteDaParede } from "@app/base/tempo";
import {
  type ComandoLocal,
  type ConsultaDeFora,
  type ConsultaLocal,
  FalhaDaArea,
  type LeituraDaArea,
  type Momento,
} from "@app/sync/area";
import { z } from "zod";
import { tarefaRecebida } from "../contrato.ts";
import type { Transportar } from "./conectores.ts";
import { conteudoCabe, type Operacoes, type TipoDeOperacao } from "./operacoes-locais.ts";
import { type Cota, criarChamada } from "./porta-local.ts";
import {
  ALTERAR_TAREFAS,
  type DependenciasDoClickUp,
  type ItemDoCatalogo,
  ler,
  type TarefaNoMac,
  TIPOS,
  todos,
} from "./registros.ts";
import { usavel } from "./sincronia.ts";

const PRAZO_MS = 10_000;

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

const recusado = {
  code: "sem_permissao",
  message: "A conexão ou o destino não permite esta ação.",
};

export function criarPublicacaoLocal(
  deps: DependenciasDoClickUp,
  operacoes: Pick<Operacoes, "propor" | "emAberto">,
  cota: Cota,
) {
  const queAlteram = (leitura: LeituraDaArea) =>
    deps.contas
      .listar(leitura)
      .filter((conta) => usavel(conta) && conta.permissoes.includes(ALTERAR_TAREFAS));

  const catalogo = (leitura: LeituraDaArea) =>
    todos<ItemDoCatalogo>(leitura, TIPOS.catalogo).map(({ id, campos }) => ({ id, ...campos }));

  /** Uma lista escolhida no catálogo, se a conexão dela permite criar. */
  function destino(leitura: LeituraDaArea, id: string) {
    const itens = catalogo(leitura);
    const lista = itens.find((item) => item.id === id && item.kind === "list");
    const conta = lista && queAlteram(leitura).find((c) => c.id === lista.conexao);
    if (!lista || !conta || !externo.safeParse(lista.external_id).success) return null;
    const espaco = itens.find(
      (item) =>
        item.kind === "space" &&
        item.conexao === lista.conexao &&
        item.workspace === lista.workspace &&
        item.external_id === lista.space_id,
    );
    return {
      conexao: lista.conexao,
      conta: conta.rotulo,
      lista: lista.external_id,
      nome: [espaco?.name, lista.name].filter(Boolean).join(" / "),
    };
  }

  /** A tarefa por uma conexão que permita publicar nela. */
  function tarefa(leitura: LeituraDaArea, id: string) {
    const registro = ler<TarefaNoMac>(leitura, TIPOS.tarefa, id)?.campos;
    if (!registro || !externo.safeParse(registro.externo).success) return null;
    for (const conta of queAlteram(leitura).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const lida = tarefaRecebida.safeParse(registro.acessos[conta.id]?.dados);
      if (!lida.success) continue;
      const itens = catalogo(leitura).filter(
        (item) => item.conexao === conta.id && item.workspace === registro.workspace,
      );
      const nome = (tipo: ItemDoCatalogo["kind"], externo: string) =>
        itens.find((item) => item.kind === tipo && item.external_id === externo)?.name;
      return {
        conexao: conta.id,
        conta: conta.rotulo,
        externo: registro.externo,
        titulo: lida.data.titulo,
        nome:
          [nome("space", lida.data.espaco), nome("list", lida.data.lista)]
            .filter(Boolean)
            .join(" / ") || "ClickUp",
      };
    }
    return null;
  }

  const ocupado = (
    leitura: LeituraDaArea,
    tipo: TipoDeOperacao,
    alvo: string,
    { agora }: Momento,
  ) =>
    operacoes
      .emAberto(leitura, tipo, agora)
      .some((item) => item.alvo === alvo && item.situacao !== "proposed");

  function montarComentario(leitura: LeituraDaArea, campos: unknown, momento: Momento) {
    const pedido = comentario.parse(campos);
    const local = tarefa(leitura, pedido.task_id);
    if (!local || !pedido.text.trim()) return null;
    if (ocupado(leitura, "comentario.criar", local.externo, momento)) return null;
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

  const prazoDoDia = (dia: string, fuso: Fuso) => instanteDaParede(`${dia}T12:00`, fuso);

  function montarCriacao(leitura: LeituraDaArea, campos: unknown, momento: Momento) {
    const pedido = criacao.parse(campos);
    const lista = destino(leitura, pedido.list_id);
    const prazo = pedido.due_on ? prazoDoDia(pedido.due_on, momento.fuso) : null;
    if (
      (pedido.due_on !== null && prazo === null) ||
      !lista ||
      new Set(pedido.assignees.map((m) => m.id)).size !== pedido.assignees.length ||
      new Set(pedido.fields.map((f) => f.id)).size !== pedido.fields.length ||
      pedido.assignees.some((m) => !Number.isSafeInteger(Number(m.id)))
    )
      return null;
    if (ocupado(leitura, "tarefa.criar", lista.lista, momento)) return null;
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

  const semUso = () => {
    throw new Error("A proposta não é editada nem excluída.");
  };

  function comando(
    tipo: Exclude<TipoDeOperacao, "tarefa.alterar">,
    campos: z.ZodType,
    montar: typeof montarComentario,
    sigilosos: readonly string[],
  ): ComandoLocal {
    return {
      operacao: "criar",
      campos: campos as unknown as NonNullable<ComandoLocal["campos"]>,
      sigilosos,
      impedimento(leitura, _id, valores, momento) {
        const proposta = montar(leitura, valores, momento);
        if (!proposta) return recusado;
        return conteudoCabe(proposta.conteudo)
          ? null
          : { code: "invalido", message: "O texto é grande demais para enviar daqui." };
      },
      entidade: {
        tipo: TIPOS.operacao,
        ler(leitura, id, { agora }) {
          return leitura.registro(TIPOS.operacao, id)
            ? { versao: 1, campos: {}, alteradoEm: agora, canal: "trabalho" }
            : null;
        },
        inserir(escrita, id, { campos: valores, agora, fuso, canal }) {
          const proposta = montar(escrita, valores, { agora, fuso });
          if (!proposta) throw new Error("A proposta deixou de valer.");
          const { conexao: connection_id, conteudo: content } = proposta;
          operacoes.propor(escrita, id, { kind: tipo, connection_id, content }, agora, canal);
        },
        atualizar: semUso,
        remover: semUso,
      },
    };
  }

  const pendentePublicacaoClickUp: ConsultaLocal<
    { tipo: "comentario" | "criacao"; alvo: string },
    unknown
  > = {
    entrada: z.strictObject({ tipo: z.enum(["comentario", "criacao"]), alvo: z.uuid() }),
    carregar(leitura, { tipo, alvo }, { agora }) {
      const naOrigem =
        tipo === "comentario" ? tarefa(leitura, alvo)?.externo : destino(leitura, alvo)?.lista;
      const abertas = operacoes.emAberto(
        leitura,
        tipo === "comentario" ? "comentario.criar" : "tarefa.criar",
        agora,
      );
      return { operacao: abertas.find((item) => item.alvo === naOrigem)?.id ?? null };
    },
    montar: (dados) => dados,
  };

  const destinosCriacaoClickUp: ConsultaLocal<Record<string, never>, unknown> = {
    entrada: z.strictObject({}),
    carregar(leitura, _entrada, { fuso }) {
      const listas = catalogo(leitura)
        .filter((item) => item.kind === "list")
        .flatMap(({ id }) => {
          const lida = destino(leitura, id);
          return lida ? [{ id, conta: lida.conta, destino: lida.nome }] : [];
        });
      return { listas, fuso };
    },
    montar: (dados) => dados,
  };

  /** Uma leitura na hora, pela porta, com o mesmo teto das outras. */
  async function naOrigem<T>(
    conta: string,
    pedir: (pedido: { acesso: string; sinal: AbortSignal; transportar: Transportar }) => Promise<T>,
  ): Promise<T> {
    const chamada = criarChamada(deps.porta, cota, conta);
    try {
      return await pedir({
        acesso: "-",
        sinal: AbortSignal.timeout(PRAZO_MS),
        transportar: chamada.transportar,
      });
    } catch {
      if (chamada.falha === "sem_internet")
        throw new FalhaDaArea("sem_internet", "Sem internet. Conecte-se e tente de novo.");
      throw new FalhaDaArea("servico_indisponivel", "O ClickUp não respondeu. Tente de novo.");
    }
  }

  const contaNaOrigem = (leitura: LeituraDaArea, conexao: string) =>
    deps.contas.listar(leitura).find((c) => c.id === conexao)?.conta;

  const pessoasComentarioClickUp: ConsultaDeFora<{ tarefa: string }> = {
    entrada: z.strictObject({ tarefa: z.uuid() }),
    async responder(acesso, { tarefa: id }) {
      const lida = await acesso.transacao((leitura) => {
        const local = tarefa(leitura, id);
        const conta = local && contaNaOrigem(leitura, local.conexao);
        return local && conta ? { ...local, numero: conta } : null;
      });
      if (!lida) return null;
      const pessoas = await naOrigem(lida.numero, (pedido) =>
        deps.conectores.lerPessoasDaTarefa({ ...pedido, tarefa: lida.externo }),
      );
      return { ...pessoas, conta: lida.conta };
    },
  };

  const configuracaoCriacaoClickUp: ConsultaDeFora<{ lista: string }> = {
    entrada: z.strictObject({ lista: z.uuid() }),
    async responder(acesso, { lista }) {
      const lida = await acesso.transacao((leitura) => {
        const local = destino(leitura, lista);
        const conta = local && contaNaOrigem(leitura, local.conexao);
        return local && conta ? { ...local, numero: conta } : null;
      });
      if (!lida) return null;
      const configuracao = await naOrigem(lida.numero, (pedido) =>
        deps.conectores.lerConfiguracaoDaLista({ ...pedido, lista: lida.lista }),
      );
      return { conta: lida.conta, destino: lida.nome, ...configuracao };
    },
  };

  return {
    consultas: {
      pendentePublicacaoClickUp: pendentePublicacaoClickUp as ConsultaLocal,
      destinosCriacaoClickUp: destinosCriacaoClickUp as ConsultaLocal,
    },
    consultasDeFora: {
      pessoasComentarioClickUp: pessoasComentarioClickUp as ConsultaDeFora,
      configuracaoCriacaoClickUp: configuracaoCriacaoClickUp as ConsultaDeFora,
    },
    comandos: {
      proporComentarioClickUp: comando("comentario.criar", comentario, montarComentario, [
        "text",
        "responsaveis_avisados",
        "acompanhantes_avisados",
      ]),
      proporCriacaoClickUp: comando("tarefa.criar", criacao, montarCriacao, [
        "title",
        "description",
        "assignees",
        "fields",
        "acompanhantes_avisados",
        "responsaveis_da_lista",
      ]),
    },
  };
}
