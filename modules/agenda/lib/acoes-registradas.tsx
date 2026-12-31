import { relatarFalhaDeRenderizacao } from "@app/cliente/diagnostico";
import { Component, type ComponentType, createContext, type ReactNode, useContext } from "react";

export interface EventoParaAcao {
  id: string;
  inicio: string;
  titulo: string;
  fontes: readonly { calendario: string; ocorrencia: string }[];
  fontesCompletas: boolean;
  semInternet: boolean;
  abrirDestino: (destino: { tela: string; parametro: string; id: string }) => void;
}
export interface AcaoRegistradaDoEvento {
  id: string;
  Acao: ComponentType<{ evento: EventoParaAcao }>;
}
const AcoesDaAgenda = createContext<readonly AcaoRegistradaDoEvento[]>([]);
export function ProvedorDeAcoesDaAgenda({
  acoes,
  children,
}: {
  acoes: readonly AcaoRegistradaDoEvento[];
  children: ReactNode;
}) {
  return <AcoesDaAgenda.Provider value={acoes}>{children}</AcoesDaAgenda.Provider>;
}
export function useAcoesDaAgenda() {
  return useContext(AcoesDaAgenda);
}
/** Uma ação quebrada não impede a leitura do compromisso. */
export class LimiteDaAcaoDoEvento extends Component<{ children: ReactNode }, { falhou: boolean }> {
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
