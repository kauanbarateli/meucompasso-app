/** Caixa local em memória. Sem rede e sem gravar mensagens no disco ou no diagnóstico. */
export type MensagemDeEmail =
  | {
      tipo: "confirmacao";
      para: string;
      assunto: string;
      texto: string;
      link: string;
      codigo: string;
    }
  | { tipo: "recuperacao"; para: string; assunto: string; texto: string; link: string }
  | { tipo: "disputa"; para: string; assunto: string; texto: string; link: string }
  | { tipo: "email_trocado"; para: string; assunto: string; texto: string }
  | { tipo: "senha_trocada"; para: string; assunto: string; texto: string };

export type EnviarEmail = (mensagem: MensagemDeEmail) => void | Promise<void>;

export function simularEnvioDeEmail() {
  const mensagens: { mensagem: MensagemDeEmail; ate: number }[] = [];
  const limpar = () => {
    while (mensagens[0] && mensagens[0].ate <= Date.now()) mensagens.shift();
  };

  return {
    enviar(mensagem: MensagemDeEmail) {
      limpar();
      mensagens.push({ mensagem, ate: Date.now() + 60 * 60_000 });
      if (mensagens.length > 500) mensagens.shift();
    },
    retirar(para: string) {
      limpar();
      const achadas = mensagens.filter(({ mensagem }) => mensagem.para === para);
      for (const entrada of achadas) mensagens.splice(mensagens.indexOf(entrada), 1);
      return achadas.map(({ mensagem }) => mensagem);
    },
  };
}
