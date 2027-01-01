import { createContext, useContext } from "react";

// A cópia offline da casca com conta também funciona sem rede, mas mantém a fila.
export const SemConta = createContext(false);

export function useSemConta() {
  return useContext(SemConta);
}
