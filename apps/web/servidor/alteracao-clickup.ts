import { finalizarRascunhoGmail } from "@app/arquivos/servidor";
/**
 * A alteração de tarefa no ClickUp, ligada à operação externa confirmada (ADR 0109): o conector
 * com a credencial da conexão, a porta das operações e a releitura depois que a origem confirma.
 */

import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { identificador } from "@app/base/identificadores";
import { fuso, type Instante } from "@app/base/tempo";
import {
  ALTERAR_TAREFAS,
  reconferirTarefa,
  retirarAcessoDelegado,
  TIPO_DA_ALTERACAO,
} from "@app/clickup/servidor";
import { criarConectorClickUp } from "@app/conectores/clickup/escrita";
import type { TransporteClickUp } from "@app/conectores/clickup/tarefas";
import type { Conector } from "@app/conectores/operacao";
import type { criarConexoes, Provedor } from "@app/conexoes/servidor";
import { conexoesParaIa } from "@app/conexoes/servidor";
import { concluirDelegacao } from "@app/projetos/servidor";
import type { Banco } from "@app/servidor/banco";
import { exigirModuloLigado, type Interruptores } from "@app/servidor/interruptores";
import {
  type Contexto,
  type ModuloNoServidor,
  type Transacao,
  travarContadorDeMudancas,
} from "@app/servidor/modulo";
import { type AvisarQuemPropos, criarOperacoes } from "@app/servidor/operacoes";

/** Desligar a conta cancela o que esperava confirmação, e quem propôs fica sabendo (ADR 0127). */
export function avisandoNaDesconexao<P extends Provedor>(
  provedor: P,
  avisar: AvisarQuemPropos,
  /** Depois de apagada a cópia: o que foi proposto sobre ela e nem tinha operação. */
  depois: (contexto: Parameters<NonNullable<Provedor["apagarConteudo"]>>[0]) => Promise<void>,
): P {
  return {
    ...provedor,
    apagarConteudo: async (contexto, alvo) => {
      await provedor.apagarConteudo?.(contexto, { ...alvo, avisar });
      await depois(contexto);
    },
  };
}

export function ligarAlteracaoDoClickUp(fontes: {
  /** O banco da fila. */
  banco: Pick<Banco, "comoPessoa" | "lerComoPessoa">;
  conexoes: Pick<ReturnType<typeof criarConexoes>, "comAcessoDoConector">;
  portasDaCarga?: NonNullable<Parameters<typeof reconferirTarefa>[4]>;
  /** Sem transporte, o ClickUp não existe neste ambiente. */
  transportar: TransporteClickUp | undefined;
  outrosConectores?: readonly Conector[];
  chave: string;
  conectoresExtras?: readonly Conector[];
  aoConcluirExtra?(
    contexto: Contexto,
    operacao: {
      id: import("@app/base/identificadores").Id;
      tipo: string;
      conta: import("@app/base/identificadores").Id;
      alvo: string;
    },
  ): Promise<void>;
  ids: GeradorDeIds;
  agora(): Instante;
  relogio?: (banco: Transacao) => Promise<Instante>;
  interruptores?: Pick<Interruptores, "exigirModulo">;
  /** O módulo do ClickUp, que nasce depois desta ligação. */
  area(): Pick<ModuloNoServidor, "id" | "desativacao">;
}) {
  const { banco, conexoes, transportar, ids } = fontes;
  const conector =
    transportar &&
    criarConectorClickUp({
      transportar,
      async comAcesso(titular, conexao, usar) {
        const dono = identificador(titular);
        const ler = <T>(consulta: (contexto: Contexto) => Promise<T>) =>
          banco.lerComoPessoa(dono, (transacao) =>
            consulta({
              banco: transacao,
              titular: dono,
              fuso: fuso("UTC"),
              agora: fontes.agora(),
            }),
          );
        try {
          // Área que a pessoa desativou depois de confirmar: nada sai.
          await ler((contexto) =>
            exigirModuloLigado(fontes.interruptores, fontes.area(), contexto),
          );
        } catch {
          return false;
        }
        const alvo = { conexao: identificador(conexao), permissao: ALTERAR_TAREFAS };
        return conexoes.comAcessoDoConector(ler, alvo, (acesso) => usar(acesso));
      },
    });
  const operacoes = criarOperacoes({
    banco,
    conectores: [
      ...(conector ? [conector] : []),
      ...(fontes.conectoresExtras ?? []),
      ...(fontes.outrosConectores ?? []),
    ],
    chave: fontes.chave,
    ids,
    ...(fontes.relogio && { relogio: fontes.relogio }),
    podeEncerrarSemEfeito: (tipo) => tipo === "gmail.enviar",
    async aoConcluirManualmente(contexto, { tipo, alvo }) {
      if (tipo === "gmail.enviar") await finalizarRascunhoGmail(contexto, identificador(alvo));
    },
    async aoConcluir(contexto, { id, tipo, conta, alvo }) {
      if (tipo === "gmail.enviar") await finalizarRascunhoGmail(contexto, identificador(alvo));
      await fontes.aoConcluirExtra?.(contexto, { id, tipo, conta, alvo });
      if (tipo !== TIPO_DA_ALTERACAO) return;
      await travarContadorDeMudancas(contexto);
      const delegacao = await concluirDelegacao(contexto, id);
      if (delegacao?.saiu) {
        await retirarAcessoDelegado(contexto, ids, delegacao.tarefa, delegacao.conexao);
      } else {
        await reconferirTarefa(contexto, ids, conta, alvo, fontes.portasDaCarga);
      }
    },
  });
  return {
    operacoes,
    /** Como a pessoa reconhece a conta. Nulo: a conexão não permite alterar. */
    async contaQueAltera(contexto: Contexto, conexao: string) {
      const conta = (await conexoesParaIa(contexto)).find((item) => item.id === conexao);
      return conta?.servico === "clickup" && conta.permissoes.includes(ALTERAR_TAREFAS)
        ? conta.rotulo
        : null;
    },
  };
}
