/**
 * O ClickUp no app local do Mac (ADR 0153). As regras são as da conta; o que muda é onde rodam:
 * neste Mac, com o app aberto, e a rede é a porta que o Swift cumpre. A conta conectada é de
 * Conexões, entregue por quem monta o app.
 */
import type { AreaDeFora, AreaLocal, EscritaDaArea } from "@app/sync/area";
import { z } from "zod";
import { criarAlteracaoLocal } from "./lib/alteracao-local.ts";
import { criarBuscaLocal } from "./lib/busca-local.ts";
import { consultasDeTarefas, origemDoClickUp } from "./lib/consultas-locais.ts";
import { criarOperacoesLocais, type OperacaoNoMac } from "./lib/operacoes-locais.ts";
import { criarPublicacaoLocal } from "./lib/publicacao-local.ts";
import {
  type DependenciasDoClickUp,
  gravar,
  type ItemDoCatalogo,
  ler,
  type TarefaNoMac,
  TIPOS,
  todos,
} from "./lib/registros.ts";
import { criarSincronia } from "./lib/sincronia.ts";

export type { ConectoresDoClickUp } from "./lib/conectores.ts";
export type { ContaDoClickUp, ContasDoClickUp, DependenciasDoClickUp } from "./lib/registros.ts";

const troca = z.object({ add: z.array(z.string()), rem: z.array(z.string()) });

export function montarClickUpNoApp(deps: DependenciasDoClickUp) {
  const acordar = () => void sincronia.acordar();

  /** O ClickUp confirmou a mudança: a cópia do que mudou é lida de novo. */
  function aoConcluir(escrita: EscritaDaArea, operacao: OperacaoNoMac) {
    const { kind, connection_id: conexao, content } = operacao;
    if (!content) return;
    if (kind === "tarefa.criar") {
      const lista = todos<ItemDoCatalogo>(escrita, TIPOS.catalogo).find(
        ({ campos }) =>
          campos.conexao === conexao &&
          campos.kind === "list" &&
          campos.external_id === content.target,
      );
      if (lista) sincronia.recarregar(escrita, conexao, lista.campos.workspace);
      return;
    }
    if (kind !== "tarefa.alterar") return;
    for (const { id } of todos<TarefaNoMac>(escrita, TIPOS.tarefa)) {
      const tarefa = ler<TarefaNoMac>(escrita, TIPOS.tarefa, id);
      if (!tarefa || tarefa.campos.externo !== content.target) continue;
      const meu = tarefa.campos.acessos[conexao];
      if (!meu) continue;
      const pessoas = content.changes.find((mudanca) => mudanca.field === "responsaveis");
      const eu = meu.dados.participantes?.identidade;
      const saida = pessoas?.after ? troca.parse(JSON.parse(pessoas.after)) : null;
      if (eu && saida?.rem.includes(eu) && !saida.add.includes(eu)) {
        // A lista é a das tarefas atribuídas à pessoa: a que ela deixou sai já.
        const { [conexao]: _, ...acessos } = tarefa.campos.acessos;
        gravar(escrita, TIPOS.tarefa, id, { ...tarefa.campos, acessos });
        sincronia.recarregar(escrita, conexao, tarefa.campos.workspace);
      } else gravar(escrita, TIPOS.tarefa, id, { ...tarefa.campos, conferir: conexao });
    }
  }

  const operacoes = criarOperacoesLocais(deps, { acordar, aoConcluir });
  const alteracao = criarAlteracaoLocal(deps, operacoes, acordar);
  const sincronia = criarSincronia(deps, [operacoes.fonte, alteracao.fonte]);
  const tarefas = consultasDeTarefas(deps.contas);
  const publicacao = criarPublicacaoLocal(deps, operacoes, sincronia.cota);
  const busca = criarBuscaLocal(deps, sincronia.cota);

  const area: AreaLocal = {
    consultas: {
      ...sincronia.consultas,
      ...tarefas.consultas,
      ...operacoes.consultas,
      ...publicacao.consultas,
    },
    comandos: {
      ...sincronia.comandos,
      ...tarefas.comandos,
      ...operacoes.comandos,
      ...alteracao.comandos,
      ...publicacao.comandos,
    },
  };

  const deFora: AreaDeFora = {
    consultas: {
      ...alteracao.consultasDeFora,
      ...publicacao.consultasDeFora,
      ...busca,
      /** Do app, uma vez por abertura: entrega o armazém ao que roda sozinho. */
      abrirClickUp: {
        entrada: z.strictObject({}),
        async responder(acesso) {
          sincronia.abrir(acesso);
          return { aberto: true };
        },
      },
    },
    comandos: {},
  };

  return {
    area,
    deFora,
    origem: origemDoClickUp(deps.contas),
    sincronia,
    /** A desconexão tira o filtro e o que esperava; as tarefas e as anotações ficam. */
    desligar(escrita: EscritaDaArea, conexao: string) {
      sincronia.esquecerConexao(escrita, conexao);
      operacoes.desligarConexao(escrita, conexao, deps.agora());
    },
  };
}
