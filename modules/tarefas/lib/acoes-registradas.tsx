import { relatarFalhaDeRenderizacao } from "@app/cliente/diagnostico";
import { Component, type ComponentType, type ReactNode } from "react";
import type { Tarefa } from "../dominio.ts";

export interface AcaoRegistradaDaTarefa {
  id: string;
  Acao: ComponentType<{ tarefa: Pick<Tarefa, "id" | "title"> }>;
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
