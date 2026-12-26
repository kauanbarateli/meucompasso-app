/** O registro das telas do app de Mac: módulo novo entra com uma linha. */
import { useCliente } from "@app/cliente/interface";
import { MeuPerfil, useMinhaConta } from "@app/conta/interface";
import {
  type BlocoDoPainel,
  BlocoRegistrado,
  CabecalhoDoPainel,
  Painel,
  type SecaoDeAjustes,
  type TelaRegistrada,
} from "@app/painel/interface";
import { blocoDeTarefasDeHoje, ContadorDeTarefas } from "@app/tarefas/interface";
import { createElement } from "react";

export const BLOCOS: readonly BlocoDoPainel[] = [blocoDeTarefasDeHoje];

const TelaPainel = () => {
  const { dados, erro } = useMinhaConta();
  const { relogio } = useCliente();
  return createElement(
    "div",
    null,
    createElement(CabecalhoDoPainel, {
      pessoa: dados?.fuso ? { ...dados, fuso: dados.fuso } : null,
      agora: relogio.agora(),
      erro: Boolean(erro || (dados && !dados.fuso)),
    }),
    createElement(Painel, { blocos: BLOCOS }),
  );
};

const TelaTarefas = () =>
  createElement(
    "div",
    { className: "painel" },
    createElement("h1", { tabIndex: -1 }, "Tarefas"),
    createElement(BlocoRegistrado, { registro: blocoDeTarefasDeHoje }),
  );

export const SECOES: readonly SecaoDeAjustes[] = [
  { id: "perfil", titulo: "Meu perfil", Secao: MeuPerfil },
];

export const TELAS: readonly TelaRegistrada[] = [
  { id: "painel", titulo: "Painel", endereco: "/", icone: "painel", Tela: TelaPainel },
  {
    id: "tarefas",
    titulo: "Tarefas",
    endereco: "/tarefas",
    icone: "tarefas",
    Tela: TelaTarefas,
    Contador: ContadorDeTarefas,
  },
];
