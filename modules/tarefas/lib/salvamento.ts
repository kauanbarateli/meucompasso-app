/**
 * O salvar de uma tarefa nova, do primeiro clique até haver recibo. Sem resposta, reenvia a
 * mesma operação; se a pessoa mudou o texto nesse meio tempo, a diferença vira uma edição do
 * mesmo registro. Assim a rede que cai depois do envio nunca deixa duas tarefas.
 *
 * Depois de recarregar, só sobra o identificador da tarefa. Criar de novo com ele é seguro: o
 * serviço não aceita identificador usado. Se o envio antigo chegou nesse meio tempo, o que ele
 * gravou não é trocado: com o mesmo título, é a tarefa confirmada; com outro, quem chama avisa,
 * e o próximo salvar cria outra. Se o antigo chegar depois, é recusado.
 *
 * "Hoje" e "Amanhã" só viram um dia quando a operação é montada. Reenviar não muda o dia.
 */

import type { Id } from "@app/base/identificadores";
import { diaCivilDe, type Fuso } from "@app/base/tempo";
import {
  type Comando,
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type FontesDaOperacao,
  type Operacao,
  type PortaDeDados,
  type Recibo,
} from "@app/cliente/dados";
import { type EscolhaDePrazo, prazoDaEscolha, type Tarefa } from "../dominio.ts";
import { mesmoTitulo } from "./titulo.ts";

type CamposDaTarefa = Pick<Tarefa, "title" | "description" | "due_on">;

/** O que a janela pede: o prazo ainda é a escolha, não o dia. */
export type PedidoDaTarefa = Pick<Tarefa, "title" | "description"> & { escolha: EscolhaDePrazo };

/** O serviço respondeu com recibo e não aplicou. O texto já vem pronto para a pessoa. */
export class SalvamentoRecusado extends Error {}

/** O envio de antes tinha chegado, com outro título. Nada deste foi gravado. */
export class AntigaJaSalva extends Error {
  readonly tarefa: Tarefa;

  constructor(tarefa: Tarefa) {
    super("O envio anterior já tinha chegado.");
    this.tarefa = tarefa;
  }
}

interface Montado {
  campos: CamposDaTarefa;
  escolha: EscolhaDePrazo;
}

interface Confirmado extends Montado {
  versao: number;
}

function proximo(id: string, visto: Confirmado | null, campos: CamposDaTarefa): Comando | null {
  if (!visto) {
    const changes = Object.fromEntries(
      Object.entries(campos).map(([campo, next]) => [campo, { next }]),
    );
    return { command: "criarTarefa", entity_id: id, observed_version: null, changes };
  }
  const changes = Object.fromEntries(
    Object.entries(campos)
      .map(([campo, next]) => [campo, { seen: visto.campos[campo as keyof CamposDaTarefa], next }])
      .filter(([, mudanca]) => {
        const { seen, next } = mudanca as { seen: unknown; next: unknown };
        return seen !== next;
      }),
  );
  if (!Object.keys(changes).length) return null;
  return { command: "editarTarefa", entity_id: id, observed_version: visto.versao, changes };
}

/** O que guarda o identificador de um envio sem recibo, para sobreviver ao recarregar. */
export interface Pendencia {
  aoEnviar(tarefa: Id): void;
  aoTerminar(): void;
}

export function criarSalvamento(
  identificador: Id,
  porta: PortaDeDados,
  fontes: FontesDaOperacao,
  pendencia: Pendencia,
  /** O identificador já foi enviado antes de recarregar. */
  retomado = false,
) {
  let id = identificador;
  let deAntes = retomado;
  let confirmado: Confirmado | null = null;
  let pendente:
    | (Montado & { operacao: Operacao; emDuvida: boolean; tocados: Set<keyof CamposDaTarefa> })
    | null = null;

  /** O que o envio de antes deixou gravado, se ainda existe. */
  async function antiga(): Promise<Tarefa | null> {
    try {
      return (await porta.consultar("detalheDaTarefa", { id })) as Tarefa;
    } catch (erro) {
      if (erro instanceof FalhaDeDados && erro.codigo === "nao_encontrado") return null;
      throw erro;
    }
  }

  return async function salvar(
    { title, description, escolha }: PedidoDaTarefa,
    fuso: Fuso,
  ): Promise<Tarefa> {
    for (;;) {
      if (!pendente) {
        // O que já foi gravado com a mesma escolha continua no dia em que foi gravado.
        const due_on =
          confirmado?.escolha === escolha
            ? confirmado.campos.due_on
            : prazoDaEscolha(escolha, diaCivilDe(fontes.relogio.agora(), fuso));
        const campos = { title, description, due_on };
        const comando = proximo(id, confirmado, campos);
        // Nada a mandar só acontece com o que já está gravado.
        if (!comando && confirmado) {
          pendencia.aoTerminar();
          return { ...confirmado.campos, id, version: confirmado.versao, status: "open" };
        }
        const operacao = criarOperacao(comando as Comando, fontes);
        pendente = { operacao, campos, escolha, emDuvida: false, tocados: new Set() };
      }
      pendencia.aoEnviar(id);
      // Uma recusa definitiva não deixou efeito; a próxima tentativa monta o texto atual.
      let recibo: Recibo;
      try {
        recibo = await porta.enviar(pendente.operacao);
      } catch (erro) {
        if (erro instanceof FalhaGuardadaNaFila) {
          pendente.emDuvida = true;
          if (erro.entityId !== pendente.operacao.entity_id)
            throw new FalhaDeDados("copia_mudou", "Confira a tarefa antes de salvar.");
          const due_on =
            pendente.escolha === escolha
              ? pendente.campos.due_on
              : prazoDaEscolha(escolha, diaCivilDe(fontes.relogio.agora(), fuso));
          const campos = { title, description, due_on };
          // Conserva os campos que esta janela alterou, inclusive se voltou ao valor
          // inicial depois de uma gravação cuja resposta se perdeu.
          for (const campo of Object.keys(campos) as (keyof CamposDaTarefa)[]) {
            if (campos[campo] !== pendente.campos[campo]) pendente.tocados.add(campo);
          }
          if (!porta.corrigirEnvioGuardado)
            throw new FalhaDeDados("falha_local", "Não foi possível guardar a correção.");
          const alterados = Object.fromEntries(
            [...pendente.tocados].map((campo) => [campo, campos[campo]]),
          );
          await porta.corrigirEnvioGuardado(pendente.operacao, alterados);
        } else if (
          erro instanceof FalhaDeDados &&
          ["sem_permissao", "modulo_desativado", "invalido"].includes(erro.codigo)
        ) {
          // Uma recusa posterior não desfaz a dúvida de um envio anterior.
          if (!pendente.emDuvida) pendente = null;
        } else {
          pendente.emDuvida = true;
        }
        throw erro;
      }
      const enviado: Montado = pendente;
      pendente = null;
      if (recibo.result !== "applied" || recibo.version === null) {
        if (deAntes && !confirmado) {
          const gravada = await antiga();
          deAntes = false;
          // O identificador é da tarefa antiga, ou foi gasto: o que se escreveu agora é outra.
          id = fontes.ids.novo();
          if (!gravada) continue;
          pendencia.aoTerminar();
          if (mesmoTitulo(title, gravada.title)) return gravada;
          throw new AntigaJaSalva(gravada);
        }
        pendencia.aoTerminar();
        throw new SalvamentoRecusado(recibo.message ?? "A tarefa mudou em outro lugar.");
      }
      confirmado = { campos: enviado.campos, escolha: enviado.escolha, versao: recibo.version };
    }
  };
}
