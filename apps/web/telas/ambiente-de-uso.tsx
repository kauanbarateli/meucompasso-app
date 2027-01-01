"use client";

/**
 * O que a tela diz a mais quando o serviço está no ambiente de uso. Quem decide é o servidor, a
 * cada pedido: a tela só repete.
 */
import { CaixaDeEmailDaMaquina, SemEnvioDeEmail } from "@app/conta/interface";
import { createContext, type ReactNode, useContext } from "react";
import "./ambiente-de-uso.css";

const Contexto = createContext(false);
const GoogleDeVerdade = createContext(false);

export function AmbienteDeUso({
  ligado,
  google = false,
  semEmail = false,
  children,
}: {
  ligado: boolean;
  /** O `uso:google` ligou o Google de verdade neste ambiente. */
  google?: boolean;
  /** Publicado sem provedor de e-mail. */
  semEmail?: boolean;
  children: ReactNode;
}) {
  return (
    <Contexto value={ligado}>
      <GoogleDeVerdade value={google}>
        <CaixaDeEmailDaMaquina value={ligado ? "/uso/caixa" : null}>
          <SemEnvioDeEmail value={semEmail}>{children}</SemEnvioDeEmail>
        </CaixaDeEmailDaMaquina>
      </GoogleDeVerdade>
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
  const google = useContext(GoogleDeVerdade);
  return useContext(Contexto) ? (
    <p className="aviso-de-ensaio-das-conexoes" role="note">
      {google
        ? "Ensaio: o Google daqui é de verdade, com a sua conta. O ClickUp por chave também: uma alteração confirmada muda o seu ClickUp."
        : "Ensaio: o Google daqui é simulado. O ClickUp por chave é de verdade: uma alteração confirmada muda o seu ClickUp."}
    </p>
  ) : null;
}
