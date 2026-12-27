/** O registro das telas do app de Mac: módulo novo entra com uma linha. */
import { useCliente } from "@app/cliente/interface";
import { MeuPerfil, useMinhaConta } from "@app/conta/interface";
import {
  type BlocoDoPainel,
  CabecalhoDoPainel,
  Painel,
  type ReferenciaDaLeitura,
  type SecaoDeAjustes,
  type TelaRegistrada,
} from "@app/painel/interface";
import { blocoDeTarefasDeHoje, ContadorDeTarefas, ListaDeTarefas } from "@app/tarefas/interface";
import { Bloco, Botao } from "@app/ui";
import { createContext, createElement, useContext } from "react";

const ReferenciaDoPainel = createContext<ReferenciaDaLeitura | null>(null);
export const ProvedorDaReferenciaDoPainel = ReferenciaDoPainel.Provider;

const acompanhamento = blocoDeTarefasDeHoje.acompanhamento;
export const BLOCOS: readonly BlocoDoPainel[] = [
  {
    ...blocoDeTarefasDeHoje,
    acompanhamento: {
      ...acompanhamento,
      useLeitura() {
        const referencia = useContext(ReferenciaDoPainel);
        return { ...acompanhamento.useLeitura(), referencia };
      },
    },
  },
];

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

const TelaTarefas = () => createElement(ListaDeTarefas);

const ConexoesNoMac = () => (
  <Bloco titulo="Contas e conexões" icone="plug">
    <p id="conexoes-no-navegador">Para conectar um serviço, abra Ajustes no navegador.</p>
    <Botao variante="contorno" disabled aria-describedby="conexoes-no-navegador">
      Conectar serviço pelo navegador
    </Botao>
  </Bloco>
);

export const SECOES: readonly SecaoDeAjustes[] = [
  {
    id: "perfil",
    modulo: "conta",
    titulo: "Meu perfil",
    icone: "perfil",
    endereco: "/ajustes/perfil",
    lugar: { coluna: "estreita", ordem: 1 },
    precisaDeInternet: false,
    Secao: MeuPerfil,
  },
  {
    id: "conexoes",
    modulo: "conexoes",
    titulo: "Contas e conexões",
    icone: "plug",
    endereco: "/ajustes/conexoes",
    lugar: { coluna: "larga", ordem: 1 },
    precisaDeInternet: false,
    Secao: ConexoesNoMac,
  },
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
