/**
 * O que um conector entrega para uma conta ser conectada: o endereço de autorização, a troca
 * do código, a renovação e a revogação. Ele só fala com o provedor: quem guarda, decide o que
 * vale e quando chamar de novo é quem o usa.
 *
 * Toda resposta que não está aqui é lançada, e quer dizer "não sei": o que já funciona fica.
 * O texto do provedor nunca sai do conector: só os códigos daqui.
 */

export interface PedidoDeAutorizacao {
  estado: string;
  /** PKCE, sempre: o resumo SHA-256 do verificador, em base64url. */
  desafio: string;
  retorno: string;
  escopos: readonly string[];
  /** Sugestão ao provedor; a identidade só vale após a troca verificada. */
  dicaDeConta?: string;
}

export interface Concessao {
  /** Quem autorizou: `id` é o que o provedor não reaproveita; `rotulo`, como a pessoa a lê. */
  identidade: { id: string; rotulo: string };
  /** O que foi concedido de fato, que pode ser menos do que o pedido. */
  escopos: readonly string[];
  acesso: string;
  renovacao: string | null;
  /** Quanto o acesso vale. Nulo: não vence. */
  validadeSegundos: number | null;
}

export type RespostaDaTroca =
  | ({ situacao: "concedido" } & Concessao)
  | { situacao: "recusado" }
  | ({
      situacao: "identidade_indisponivel";
    } & Pick<Concessao, "acesso" | "renovacao" | "validadeSegundos">);

export type MotivoDoProvedor = "expirada" | "recusada" | "revogada";

export type RespostaDaRenovacao =
  | {
      situacao: "renovado";
      acesso: string;
      /** Nulo: a mesma de antes segue valendo. */
      renovacao: string | null;
      validadeSegundos: number | null;
    }
  | { situacao: "precisa_reconectar"; motivo: MotivoDoProvedor };

export interface Autorizador {
  enderecoDeAutorizacao(pedido: PedidoDeAutorizacao): string;
  trocar(
    pedido: { codigo: string; verificador: string; retorno: string },
    sinal: AbortSignal,
  ): Promise<RespostaDaTroca>;
  renovar(renovacao: string, sinal: AbortSignal): Promise<RespostaDaRenovacao>;
  /** Voltar sem lançar quer dizer que a origem já não aceita esta credencial. */
  revogar(
    credencial: { acesso: string; renovacao: string | null },
    sinal: AbortSignal,
  ): Promise<void>;
}
