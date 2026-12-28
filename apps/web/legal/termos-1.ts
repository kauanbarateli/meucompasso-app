/** Enquanto for rascunho, pode ser reescrita. Revisada, não muda: vira a versão seguinte. */
import type { VersaoDeTexto } from "./versao.ts";

export default {
  documento: "termos",
  numero: 1,
  data: "2026-12-26",
  pedeNovoAceite: true,
  rascunho: true,
  titulo: "Termos de uso",
  secoes: [
    {
      titulo: "O que é",
      paragrafos: [
        "O {produto} é um aplicativo para organizar a sua vida pessoal. Hoje ele guarda as suas tarefas e mostra as do dia.",
        "Hoje usar é gratuito.",
      ],
    },
    {
      titulo: "A sua conta",
      paragrafos: [
        "A conta é sua e de uma pessoa só. Não passe a sua senha para ninguém.",
        "Informe um e-mail que seja seu.",
        "Quando o serviço envia e-mail, você pode pedir na tela de entrada um link para trocar a senha, e ele chega ao e-mail confirmado da conta. Enquanto o serviço não envia e-mail, não há como recuperar a senha: guarde-a bem.",
      ],
    },
    {
      titulo: "O que você escreve",
      paragrafos: [
        "O que você escreve continua sendo seu. O serviço usa só para mostrar, organizar e guardar para você.",
      ],
    },
    {
      titulo: "O que não pode",
      itens: [
        "Usar o serviço para prejudicar outra pessoa ou para algo contra a lei.",
        "Tentar acessar a conta ou os dados de outra pessoa.",
        "Sobrecarregar o serviço de propósito ou tentar contornar a proteção dele.",
      ],
    },
    {
      titulo: "O que esperar do serviço",
      paragrafos: [
        "O {produto} está em construção. Ele pode mudar, falhar ou ficar fora do ar. Não prometemos que funcione o tempo todo.",
        "Guarde em outro lugar o que você não pode perder.",
      ],
    },
    {
      titulo: "Sair",
      paragrafos: [
        "Você pode parar de usar quando quiser. Para excluir a conta, use Excluir minha conta em Ajustes, confirmando a senha: a conta fica suspensa por sete dias e, nesse prazo, você pode desistir. Se a opção não aparecer em Ajustes, peça pelo contato.",
      ],
    },
    {
      titulo: "Quando estes termos mudam",
      paragrafos: [
        "Cada mudança vira uma versão nova, com número e data. As versões antigas continuam abertas, cada uma no seu endereço.",
        "Quando a mudança precisar do seu aceite, o aplicativo pede antes de você continuar.",
      ],
    },
  ],
} satisfies VersaoDeTexto;
