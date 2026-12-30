import { relatarFalhaDeRenderizacao } from "@app/cliente/diagnostico";
import { Component, type ComponentType, type ReactNode } from "react";
import type { Tarefa } from "../dominio.ts";

export interface AcaoRegistradaDaTarefa {
  id: string;
  origens?: readonly string[];
  /** `caminho` entra na linha da origem, ao lado do nome dela. */
  posicao?: "rodape" | "caminho";
  somenteOrigem?: boolean;
  somenteConcluida?: boolean;
  Acao: ComponentType<{
    tarefa: Pick<Tarefa, "id" | "title"> & Partial<Pick<Tarefa, "source">>;
    aposFechar?: ((acao: () => void) => void) | undefined;
    contexto?: "painel" | undefined;
  }>;
}

/** O que outro módulo põe na barra da tela Tarefas, registrado pela montagem. */
export interface AcaoRegistradaDaBarra {
  id: string;
  Acao: ComponentType;
}

/**
 * Uma coluna a mais na Lista. `useValor` é chamado uma vez pela lista inteira e devolve o texto de
 * cada tarefa, para quem registra não ler uma vez por linha.
 */
export interface ColunaRegistradaDaTarefa {
  titulo: string;
  useValor: () => (tarefa: string) => string;
  /** Um desenho antes do texto, como a miniatura do projeto (21-1054). */
  useMiniatura?: () => (tarefa: string) => ReactNode;
}

/** A falha de uma ação registrada não impede que se leia ou edite a tarefa. */
export class LimiteDaAcaoRegistrada extends Component<
  { children: ReactNode },
  { falhou: boolean }
> {
  override state = { falhou: false };

  static getDerivedStateFromError() {
    return { falhou: true };
  }
  override componentDidCatch() {
    relatarFalhaDeRenderizacao();
  }

  override render() {
    return this.state.falhou ? null : this.props.children;
  }
}
