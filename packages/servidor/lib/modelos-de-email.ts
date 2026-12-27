/**
 * O assunto e o texto de cada mensagem. O nome do produto vem de `produto.json`; o link e o
 * código entram à parte, e nunca no assunto.
 */
import { lerProduto } from "@app/base/produto";

export type TipoDeEmail =
  | "confirmacao"
  | "troca"
  | "recuperacao"
  | "disputa"
  | "senha_trocada"
  | "seguranca"
  | "email_trocado"
  | "aviso"
  | "exclusao";

type Modelo = (nome: string, prazo?: string) => { assunto: string; texto: string };

const MODELOS: Record<TipoDeEmail, Modelo> = {
  exclusao: (nome, prazo) => ({
    assunto: `Pedido de exclusão da sua conta no ${nome}`,
    texto: `Recebemos o pedido de exclusão da sua conta. Ela será apagada ${prazo ? `em ${prazo}` : "em sete dias"}. Para desistir, entre antes disso e escolha Desistir da exclusão. Se não lembra a senha, peça a recuperação na tela de entrada. Se não foi você, peça a recuperação da senha, entre com a senha nova e desista.`,
  }),
  aviso: () => ({
    assunto: "Você tem um aviso no aplicativo",
    texto: "Abra o aplicativo para ver seu aviso.",
  }),
  confirmacao: (nome) => ({
    assunto: `Confirme seu e-mail no ${nome}`,
    texto:
      "Abra o link ou digite o código no aparelho em que sua conta está aberta. O código vale por uma hora. Não compartilhe o código com ninguém. Se não pediu, ignore esta mensagem.",
  }),
  troca: (nome) => ({
    assunto: `Confirme seu novo e-mail no ${nome}`,
    texto:
      "Abra o link ou digite o código no aparelho em que sua conta está aberta. O código vale por uma hora. Não compartilhe o código com ninguém. Se não pediu, ignore esta mensagem.",
  }),
  recuperacao: (nome) => ({
    assunto: `Recupere a senha da sua conta no ${nome}`,
    texto:
      "Use o link em até uma hora. Se você não pediu a recuperação, pode ignorar esta mensagem.",
  }),
  disputa: (nome) => ({
    assunto: `Recuperação do endereço no ${nome}`,
    texto:
      "Abra o link para escolher como continuar. Ele vale por uma hora. Se não pediu, ignore esta mensagem.",
  }),
  email_trocado: (nome) => ({
    assunto: `O e-mail da sua conta no ${nome} mudou`,
    texto:
      "O endereço da sua conta foi alterado. Se você não reconhece esta alteração, procure atendimento.",
  }),
  seguranca: (nome) => ({
    assunto: `Alteração de segurança na sua conta no ${nome}`,
    texto:
      "Uma ação de segurança foi realizada na sua conta. Se você não a reconhece, entre no aplicativo e revise sua segurança.",
  }),
  senha_trocada: (nome) => ({
    assunto: `A senha da sua conta no ${nome} foi trocada`,
    texto:
      "Outras sessões foram encerradas. Se você não reconhece esta troca, peça uma recuperação.",
  }),
};

/** Sem quebra de linha: o nome vem de um arquivo, e assunto e remetente viram cabeçalho. */
export const emUmaLinha = (texto: string) => texto.replace(/[\r\n\u2028\u2029]+/g, " ").trim();

export const nomeDoRemetente = () => emUmaLinha(lerProduto().nome);

export function modeloDeEmail(tipo: TipoDeEmail, { prazo }: { prazo?: string } = {}) {
  const { assunto, texto } = MODELOS[tipo](nomeDoRemetente(), prazo);
  return { assunto: emUmaLinha(assunto), texto };
}
