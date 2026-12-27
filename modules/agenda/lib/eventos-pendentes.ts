import {
  type Comando,
  criarOperacao,
  type FontesDaOperacao,
  type PortaDeDados,
  type Recibo,
} from "@app/cliente/dados";
import { avisoSemServico } from "@app/ui";
import type { Rascunho } from "./edicao.ts";
import { envioIncerto } from "./falhas-de-envio.ts";

interface PedidoDeEvento {
  readonly rascunho: Rascunho;
  enviar(): Promise<Recibo>;
}

// Uma criação sem recibo pertence ao cliente montado, mesmo quando a janela é fechada.
const porConta = new WeakMap<PortaDeDados, PedidoDeEvento>();

export const avisoDoEventoIncerto = avisoSemServico(
  "Ainda não chegou a confirmação. A Agenda precisa de internet para enviar novamente.",
  undefined,
  "Ainda não chegou a confirmação.",
);

export function eventoPendente(dados: PortaDeDados) {
  return porConta.get(dados);
}

export function prepararEvento(
  cliente: FontesDaOperacao & { dados: PortaDeDados },
  comando: Comando,
  rascunho: Rascunho,
): PedidoDeEvento {
  const { dados } = cliente;
  const anterior = porConta.get(dados);
  if (anterior) return anterior;

  const operacao = criarOperacao(comando, cliente);
  let envio: Promise<Recibo> | undefined;
  let incerto = false;

  function retirar() {
    if (porConta.get(dados) === pedido) porConta.delete(dados);
  }

  const pedido = {
    rascunho,
    enviar() {
      envio ??= Promise.resolve()
        .then(() => dados.enviar(operacao))
        .then(
          (recibo) => {
            retirar();
            return recibo;
          },
          (erro: unknown) => {
            incerto ||= envioIncerto(erro);
            if (!incerto) retirar();
            envio = undefined;
            throw erro;
          },
        );
      return envio;
    },
  };
  porConta.set(dados, pedido);
  return pedido;
}
