/**
 * O que as telas leem deste Mac: as tarefas trazidas, como a lista de Tarefas as mostra, e a
 * anotação particular de cada uma. As regras são as de `servidor.ts` e `anotacao.ts`. Uma diferença
 * pedida para o app local: tarefa de conta que saiu, ou que perdeu o acesso, fica na lista e é
 * marcada como desatualizada.
 */
import { identificador } from "@app/base/identificadores";
import { diaCivilDe, type Instante, instante } from "@app/base/tempo";
import type { ComandoLocal, ConsultaLocal, LeituraDaArea, Momento } from "@app/sync/area";
import type { OrigemNoApp } from "@app/tarefas/local";
import { z } from "zod";
import { semEntrada } from "../contrato.ts";
import { agruparSituacao } from "../dominio.ts";
import {
  type ContaDoClickUp,
  type ContasDoClickUp,
  gravar,
  type ItemDoCatalogo,
  ler,
  type SituacaoNoMac,
  type TarefaNoMac,
  TIPOS,
  todos,
} from "./registros.ts";
import { usavel } from "./sincronia.ts";

/** De que conexão vale a cópia da tarefa: a que ainda consulta, se alguma o faz. */
export function acessoDaTarefa(tarefa: TarefaNoMac, contas: readonly ContaDoClickUp[]) {
  const conexoes = Object.keys(tarefa.acessos).sort();
  const viva = conexoes.find((id) => contas.some((conta) => conta.id === id && usavel(conta)));
  const conexao = viva ?? conexoes[0];
  const dados = conexao ? tarefa.acessos[conexao]?.dados : undefined;
  return conexao && dados ? { conexao, dados, viva: viva !== undefined } : null;
}

/** Só endereço do próprio ClickUp vira link. */
export function enderecoDoClickUp(valor: string | null): string | null {
  let url: URL;
  try {
    url = new URL(valor ?? "");
  } catch {
    return null;
  }
  return url.protocol === "https:" &&
    (url.hostname === "clickup.com" || url.hostname.endsWith(".clickup.com")) &&
    !url.username &&
    !url.password
    ? url.href
    : null;
}

/** A origem manda o instante em milissegundos, em texto. */
export function instanteDaOrigem(valor: string | null): Instante | null {
  if (valor === null || !/^\d{1,15}$/.test(valor)) return null;
  try {
    return instante(new Date(Number(valor)).toISOString());
  } catch {
    return null;
  }
}

export function tarefasDoClickUp(
  leitura: LeituraDaArea,
  contas: ContasDoClickUp,
  { fuso }: Momento,
) {
  const conhecidas = contas.listar(leitura);
  const grupos = new Map(
    todos<SituacaoNoMac>(leitura, TIPOS.situacao).map(({ campos }) => [
      JSON.stringify([campos.conexao, campos.workspace, campos.original_status]),
      campos.local_group,
    ]),
  );
  const catalogo = new Map(
    todos<ItemDoCatalogo>(leitura, TIPOS.catalogo).map(({ campos }) => [
      JSON.stringify([campos.conexao, campos.workspace, campos.kind, campos.external_id]),
      campos,
    ]),
  );
  return todos<TarefaNoMac>(leitura, TIPOS.tarefa).flatMap(({ id, versao, campos }) => {
    const acesso = acessoDaTarefa(campos, conhecidas);
    if (!acesso) return [];
    const { conexao, dados, viva } = acesso;
    const no = (tipo: ItemDoCatalogo["kind"], externo: string) =>
      catalogo.get(JSON.stringify([conexao, campos.workspace, tipo, externo]));
    const status =
      grupos.get(JSON.stringify([conexao, campos.workspace, dados.situacao])) ??
      agruparSituacao(dados.tipo);
    const prazo = instanteDaOrigem(dados.prazo);
    const desatualizada =
      !viva || dados.falha === "sem_acesso" || no("workspace", campos.workspace)?.no_access;
    return [
      {
        conexao,
        workspace: campos.workspace,
        externo: campos.externo,
        dados,
        tarefa: {
          id: identificador(id),
          version: versao,
          title: dados.titulo,
          description: dados.descricao,
          due_on: prazo ? diaCivilDe(prazo, fuso) : null,
          status,
          completed_at: status === "done" ? instanteDaOrigem(dados.fechadaEm) : null,
        },
        situacaoOriginal: dados.situacao,
        detalhe: {
          space: no("space", dados.espaco)?.name ?? "",
          list: no("list", dados.lista)?.name ?? "",
          url: enderecoDoClickUp(dados.url),
          ...(desatualizada && { outdated: true }),
        },
      },
    ];
  });
}

export const origemDoClickUp = (contas: ContasDoClickUp): OrigemNoApp => ({
  id: "clickup",
  nome: "ClickUp",
  listar: (leitura, momento) =>
    tarefasDoClickUp(leitura, contas, momento).map(({ tarefa, situacaoOriginal, detalhe }) => ({
      tarefa,
      situacaoOriginal,
      detalhe,
    })),
});

export function consultasDeTarefas(contas: ContasDoClickUp) {
  /** `conectado` diz à tela se vale oferecer a busca. */
  const tarefasClickUp: ConsultaLocal<Record<string, never>, unknown> = {
    entrada: semEntrada,
    carregar: (leitura, _entrada, momento) => ({
      conectado: contas.listar(leitura).some(usavel),
      tarefas: tarefasDoClickUp(leitura, contas, momento).map((item) => ({
        id: item.tarefa.id,
        version: item.tarefa.version,
        workspace_id: item.workspace,
        external_id: item.externo,
        connection_id: item.conexao,
        content: item.dados,
      })),
    }),
    montar: (dados) => dados,
  };

  /** O vínculo sobrevive à desconexão: a anotação particular também. */
  const anotacaoClickUp: ConsultaLocal<{ tarefa: string }, unknown> = {
    entrada: z.strictObject({ tarefa: z.uuid() }),
    carregar(leitura, { tarefa }, { fuso }) {
      if (!ler(leitura, TIPOS.tarefa, tarefa)) return null;
      const nota = ler<{ text: string }>(leitura, TIPOS.anotacao, tarefa);
      return { id: tarefa, version: nota?.versao ?? 1, text: nota?.campos.text ?? "", fuso };
    },
    montar: (dados) => dados,
  };

  const texto = z.strictObject({ text: z.string().max(50_000) });
  const semExcluir = () => {
    throw new Error("A anotação não é excluída por pedido.");
  };
  const salvarAnotacaoClickUp: ComandoLocal = {
    operacao: "editar",
    campos: texto,
    sigilosos: ["text"],
    entidade: {
      tipo: TIPOS.anotacao,
      ler(leitura, id, momento) {
        if (!ler(leitura, TIPOS.tarefa, id)) return null;
        const nota = ler<{ text: string; changed_at: Instante; changed_channel: string }>(
          leitura,
          TIPOS.anotacao,
          id,
        );
        return {
          versao: nota?.versao ?? 1,
          campos: { text: nota?.campos.text ?? "" },
          alteradoEm: nota?.campos.changed_at ?? momento.agora,
          canal: nota?.campos.changed_channel ?? "trabalho",
        };
      },
      atualizar(escrita, id, alteracao) {
        const { text } = texto.parse(alteracao.campos);
        const campos = { text, changed_at: alteracao.agora, changed_channel: alteracao.canal };
        gravar(escrita, TIPOS.anotacao, id, campos, alteracao.versao);
      },
      inserir: () => {
        throw new Error("A anotação é de uma tarefa que já existe.");
      },
      remover: semExcluir,
    },
  };

  return {
    consultas: {
      tarefasClickUp: tarefasClickUp as ConsultaLocal,
      anotacaoClickUp: anotacaoClickUp as ConsultaLocal,
    },
    comandos: { salvarAnotacaoClickUp },
  };
}
