import { createContext } from "react";

/**
 * O serviço não tem por onde mandar e-mail: nenhuma tela promete mensagem. Quem sabe é o
 * servidor; sem quem diga, a tela segue como se houvesse envio, e a recusa dele é que avisa.
 */
export const SemEnvioDeEmail = createContext(false);
