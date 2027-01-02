import { createContext, useContext } from "react";

/** A janela troca de área sem alterar o endereço nem o histórico do site. */
export const EstudosNoMac = createContext<{ abrirProjeto: (id: string) => void } | null>(null);
export const useEstudosNoMac = () => useContext(EstudosNoMac);
