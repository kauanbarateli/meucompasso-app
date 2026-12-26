/** O registro é reunido pelas cascas, sem importações de módulos no Painel. */

import { acaoDeReservarTempo, blocoDaAgenda, telaDaAgenda } from "@app/agenda/interface";
import { Biblioteca, blocoDeLeituraAtual } from "@app/biblioteca/interface";
import { useCliente } from "@app/cliente/interface";
import { MeuPerfil, useMinhaConta } from "@app/conta/interface";
import {
  type BlocoDoPainel,
  CabecalhoDoPainel,
  Painel,
  type TelaRegistrada,
} from "@app/painel/interface";
import {
  type AcaoRegistradaDaTarefa,
  blocoDeTarefasDeHoje,
  ContadorDeTarefas,
  ListaDeTarefas,
} from "@app/tarefas/interface";
import { createElement } from "react";
import { blocoDoDrive, DriveWeb } from "./drive-web.tsx";
import { ENDERECOS } from "./enderecos.ts";

export const BLOCOS: readonly BlocoDoPainel[] = [
  blocoDeTarefasDeHoje,
  blocoDoDrive,
  blocoDeLeituraAtual,
  blocoDaAgenda,
];
export const ACOES_DAS_TAREFAS: readonly AcaoRegistradaDaTarefa[] = [acaoDeReservarTempo];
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
export const SECOES = [{ id: "perfil", titulo: "Meu perfil", Secao: MeuPerfil }];
export const TELAS: readonly TelaRegistrada[] = [
  { id: "painel", titulo: "Painel", endereco: ENDERECOS.painel, icone: "painel", Tela: TelaPainel },
  {
    id: "tarefas",
    titulo: "Tarefas",
    endereco: ENDERECOS.tarefas,
    icone: "tarefas",
    Tela: TelaTarefas,
    Contador: ContadorDeTarefas,
  },
  telaDaAgenda,
  {
    id: "biblioteca",
    titulo: "Biblioteca",
    endereco: ENDERECOS.biblioteca,
    icone: "biblioteca",
    Tela: Biblioteca,
  },
  { id: "drive", titulo: "Drive", endereco: ENDERECOS.drive, icone: "drive", Tela: DriveWeb },
];
