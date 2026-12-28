/**
 * Sem "use client": o registro das seções é montado também no servidor, que não pode chamar
 * função de um arquivo de cliente.
 */
import type { ComponentType } from "react";
import { RetomarEmAjustes } from "./onboarding.tsx";

/** A mesma seção de Ajustes nas duas cascas, com o caminho de volta por cima. */
export function comRetomada(Secao: ComponentType) {
  return () => (
    <>
      <RetomarEmAjustes />
      <Secao />
    </>
  );
}
