/**
 * Com a chave da cópia trancada, o armazém deste Mac não abre, e o serviço continua respondendo.
 * Os motores leem a fila depois da resposta: sem esta camada, a resposta se perderia junto.
 */

import { FalhaDeDados, type Operacao, type PortaDeDados } from "@app/cliente/dados";
import { semServico } from "./envio-guardado.ts";

/** Há alteração guardada, ou não se sabe: nada passa na frente dela. */
const COM_FILA = "copia_trancada_com_fila";
/** O pedido saiu e a resposta não voltou: pode ter sido salvo. */
const SEM_CONFIRMACAO = "copia_trancada_sem_confirmacao";

export const copiaTrancada = (erro: unknown): erro is FalhaDeDados =>
  erro instanceof FalhaDeDados &&
  [COM_FILA, SEM_CONFIRMACAO, "copia_trancada"].includes(erro.codigo);

const comFila = () =>
  new FalhaDeDados(
    COM_FILA,
    "Não foi salvo: há alterações guardadas neste Mac esperando para sair. Resolva o aviso da cópia e salve de novo. Seu texto continua aqui.",
  );

/**
 * Fica por fora de todos os motores: eles dividem o mesmo armazém, e a regra vale para todos.
 *
 * - Ler: vale a resposta do serviço. O aviso da casca diz o que ainda não saiu.
 * - Salvar sem nada na fila: vai direto ao serviço.
 * - Salvar com algo na fila, ou sem saber: não sai. Passaria na frente do que é mais antigo.
 *
 * O que não saiu vai também para `aoImpedir`: um formulário aberto por cima cobre o aviso da
 * casca, e fechá-lo para chegar ao botão perderia o texto.
 */
export function atenderComACopiaTrancada<Porta extends PortaDeDados>(
  composta: Porta,
  servico: PortaDeDados,
  lerArmazem: () => Promise<unknown>,
  aoImpedir: (motivo: string, semConfirmacao: boolean) => void = () => {},
): Porta {
  /** Outra falha do armazém não é daqui: quem a mostra é o motor do pedido. */
  const tranca = () =>
    lerArmazem().then(
      () => null,
      (erro: unknown) => (copiaTrancada(erro) ? erro : null),
    );

  async function direto(operacao: Operacao) {
    try {
      return await servico.enviar(operacao);
    } catch (erro) {
      if (!semServico(erro)) throw erro;
      throw new FalhaDeDados(
        SEM_CONFIRMACAO,
        "Não deu para confirmar se foi salvo: o serviço não respondeu e a cópia deste Mac está trancada. Resolva o aviso da cópia e confira antes de salvar de novo. Seu texto continua aqui.",
      );
    }
  }

  async function enviar(operacao: Operacao) {
    // Conferido antes: há motor que manda ao serviço sem abrir o armazém.
    let falha = await tranca();
    if (!falha) {
      try {
        return await composta.enviar(operacao);
      } catch (erro) {
        if (!copiaTrancada(erro)) throw erro;
        falha = erro;
      }
    }
    if (falha.codigo === COM_FILA) throw comFila();
    return direto(operacao);
  }

  return {
    ...composta,
    async consultar(nome, parametros, opcoes) {
      try {
        return await composta.consultar(nome, parametros, opcoes);
      } catch (erro) {
        if (!copiaTrancada(erro)) throw erro;
        try {
          return await servico.consultar(nome, parametros, opcoes);
        } catch (falha) {
          // Sem o serviço, o que falta é a cópia: a tela diz o motivo que a pessoa resolve.
          throw semServico(falha) ? erro : falha;
        }
      }
    },
    async enviar(operacao) {
      try {
        return await enviar(operacao);
      } catch (erro) {
        if (copiaTrancada(erro)) aoImpedir(erro.message, erro.codigo === SEM_CONFIRMACAO);
        throw erro;
      }
    },
  } as Porta;
}
