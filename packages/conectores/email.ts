/**
 * A porta de e-mail: o que o aplicativo pede para sair, e o que um provedor responde. A caixa
 * local é o provedor do desenvolvimento: em memória, sem rede e sem gravar mensagens no disco.
 */
export type MensagemDeEmail =
  | {
      tipo: "confirmacao" | "troca";
      para: string;
      assunto: string;
      texto: string;
      link: string;
      codigo: string;
      /** A conta dona, quando o endereço ainda não é o dela: a troca pendente de confirmação. */
      conta?: string;
    }
  | { tipo: "recuperacao"; para: string; assunto: string; texto: string; link: string }
  /** O pedido de exclusão: até quando dá para desistir. */
  | {
      tipo: "exclusao";
      para: string;
      assunto: string;
      texto: string;
      link: string;
      prazo: string;
      conta: string;
    }
  | { tipo: "disputa"; para: string; assunto: string; texto: string; link: string }
  | {
      tipo: "aviso";
      para: string;
      assunto: string;
      texto: string;
      link: string;
      cancelamento: string;
      conta?: string;
      ocorrencia?: string;
    }
  /** Ao endereço que deixou de ser o da conta: quem chama diz de que conta ele era. */
  | { tipo: "email_trocado"; para: string; assunto: string; texto: string; conta: string }
  /** Quem chama diz de quem é: o endereço pode mudar antes de a mensagem ser guardada. */
  | {
      tipo: "senha_trocada" | "seguranca";
      para: string;
      assunto: string;
      texto: string;
      conta: string;
    };

export interface Envio {
  de: { nome: string; endereco: string };
  /**
   * A mesma em toda tentativa de uma mensagem. O provedor que a reconhece não entrega duas vezes;
   * o que não reconhece repete a mensagem quando a resposta do primeiro pedido se perde.
   */
  chave: string;
  /** Cabeçalhos de cancelamento do canal, quando a mensagem os oferece. */
  cabecalhos?: Record<string, string>;
  /** Aborta quando o prazo do envio acaba: o que chegar depois não é esperado. */
  sinal?: AbortSignal;
}

/**
 * Sem resposta, aceito. Na dúvida (fora do ar, sem retorno) o provedor lança, e a mensagem é
 * tentada de novo.
 */
export type RespostaDoProvedor =
  | { situacao: "aceito" }
  /** Não há o que tentar de novo: o endereço não existe. */
  | { situacao: "endereco_recusado" }
  | { situacao: "limite"; esperarSegundos: number };

export type EnviarEmail = (mensagem: MensagemDeEmail) => void | Promise<void>;

export interface ProvedorDeEmail {
  // Sem retorno é aceito: a caixa local e um provedor que só lança.
  enviar(
    mensagem: MensagemDeEmail,
    envio: Envio,
  ): Promise<void> | Promise<RespostaDoProvedor | undefined> | undefined;
}

export function simularEnvioDeEmail() {
  const mensagens: { mensagem: MensagemDeEmail; ate: number }[] = [];
  const limpar = () => {
    while (mensagens[0] && mensagens[0].ate <= Date.now()) mensagens.shift();
  };

  return {
    enviar(mensagem: MensagemDeEmail, _envio?: Envio): Promise<void> | undefined {
      limpar();
      mensagens.push({ mensagem, ate: Date.now() + 60 * 60_000 });
      if (mensagens.length > 500) mensagens.shift();
      return undefined;
    },
    retirar(para: string) {
      limpar();
      const achadas = mensagens.filter(({ mensagem }) => mensagem.para === para);
      for (const entrada of achadas) mensagens.splice(mensagens.indexOf(entrada), 1);
      return achadas.map(({ mensagem }) => mensagem);
    },
  };
}
