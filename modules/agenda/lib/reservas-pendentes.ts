import {
  criarOperacao,
  FalhaDeDados,
  type FontesDaOperacao,
  type PortaDeDados,
  type Recibo,
} from "@app/cliente/dados";
import type { HorarioComHora } from "../dominio.ts";

interface PedidoDeReserva {
  readonly horario: HorarioComHora;
  enviar(): Promise<Recibo>;
}

const porConta = new WeakMap<PortaDeDados, Map<string, PedidoDeReserva>>();

export const avisoDaReservaIncerta =
  "Ainda não sabemos se o horário foi reservado. Tente confirmar novamente.";

export function reservaPendente(dados: PortaDeDados, tarefa: string) {
  return porConta.get(dados)?.get(tarefa);
}

export function prepararReserva(
  cliente: FontesDaOperacao & { dados: PortaDeDados },
  tarefa: string,
  horario: HorarioComHora,
): PedidoDeReserva {
  const { dados } = cliente;
  let pedidos = porConta.get(dados);
  if (!pedidos) {
    pedidos = new Map();
    porConta.set(dados, pedidos);
  }
  const conta = pedidos;
  const anterior = conta.get(tarefa);
  if (anterior) return anterior;

  const operacao = criarOperacao(
    {
      command: "criarReserva",
      entity_id: cliente.ids.novo(),
      observed_version: null,
      changes: { task_id: { next: tarefa }, quando: { next: horario } },
    },
    cliente,
  );
  let envio: Promise<Recibo> | undefined;
  let incerto = false;
  function retirar() {
    if (conta.get(tarefa) === pedido) conta.delete(tarefa);
  }
  const pedido = {
    horario,
    enviar() {
      // Duas janelas compartilham o envio em curso. Sem recibo, o próximo envio leva o mesmo envelope.
      envio ??= Promise.resolve()
        .then(() => dados.enviar(operacao))
        .then(
          (recibo) => {
            retirar();
            return recibo;
          },
          (erro: unknown) => {
            incerto ||= !(erro instanceof FalhaDeDados) || erro.codigo === "sem_resposta";
            if (!incerto) retirar();
            envio = undefined;
            throw erro;
          },
        );
      return envio;
    },
  };
  conta.set(tarefa, pedido);
  return pedido;
}
