"use client";

/**
 * O que a tela diz a mais quando o serviço está no ambiente de uso. Quem decide é o servidor, a
 * cada pedido: a tela só repete.
 */
import { CaixaDeEmailDaMaquina } from "@app/conta/interface";
import { createContext, type ReactNode, useContext } from "react";
import "./ambiente-de-uso.css";

const Contexto = createContext(false);

export function AmbienteDeUso({ ligado, children }: { ligado: boolean; children: ReactNode }) {
  return (
    <Contexto value={ligado}>
      <CaixaDeEmailDaMaquina value={ligado ? "/uso/caixa" : null}>{children}</CaixaDeEmailDaMaquina>
    </Contexto>
  );
}

export function AvisoDoCofreDeTeste() {
  return useContext(Contexto) ? (
    <p className="aviso-do-cofre-de-teste" role="note">
      Só para teste. Não guarde senha de verdade ainda.
    </p>
  ) : null;
}

export function AvisoDeEnsaioDasConexoes() {
  return useContext(Contexto) ? (
    <p className="aviso-de-ensaio-das-conexoes" role="note">
      Ensaio: as conexões daqui são simuladas, sem conta de verdade.
    </p>
  ) : null;
}
