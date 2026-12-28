/** O que se propõe nas Finanças: registrar um pagamento. Nenhum dinheiro é movimentado. */
import { identificador } from "@app/base/identificadores";
import { diaCivil, diaCivilDe } from "@app/base/tempo";
import type { AcaoProponivel } from "@app/servidor/modulo";
import { z } from "zod";
import { recusaDoPagamento } from "../dominio.ts";
import { contasDoTitular } from "./leitura.ts";
import { preferenciaDeValores } from "./privacidade.ts";

const entrada = z.strictObject({ conta: z.uuid(), pago_em: z.iso.date() });

async function contaAPagar(contexto: Parameters<AcaoProponivel["conferir"]>[0], id: string) {
  const [conta] = await contasDoTitular(contexto, { ids: [identificador(id)] });
  return conta && conta.sentido === "pagar" ? conta : null;
}

/** Só o assistente propõe: não há permissão de agente para dinheiro. */
export const registrarPagamentoProposto: AcaoProponivel = {
  nome: "financas.registrar_pagamento",
  risco: "financeira",
  descricao:
    "Registrar que uma conta a pagar já foi paga, em um dia. Não paga nada: só dá baixa no registro.",
  entrada,
  registros: (recebida) => [identificador(entrada.parse(recebida).conta)],
  async conferir(contexto, recebida, opcoes) {
    const { conta: id, pago_em } = entrada.parse(recebida);
    // A confirmação recusaria: a proposta nem nasce.
    const futuro = recusaDoPagamento(diaCivil(pago_em), diaCivilDe(contexto.agora, contexto.fuso));
    if (futuro) return { recusa: { code: "pagamento_no_futuro", message: futuro } };
    const conta = await contaAPagar(contexto, id);
    if (!conta) return { recusa: { code: "nao_encontrado", message: "Conta não encontrada." } };
    if (conta.pagaEm) return { recusa: { code: "ja_paga", message: "Esta conta já está paga." } };
    const oculto = !opcoes?.revelar && (await preferenciaDeValores(contexto)).oculto;
    return {
      chave: `financas.registrar_pagamento:${conta.id}`,
      resumo: {
        titulo: `Registrar pagamento: ${conta.nome}`,
        destino: "Finanças",
        // A proposta não leva conta bancária: o mesmo aviso da janela de pagamento.
        consequencia:
          "Sem conta bancária, entra no gasto do mês e não muda saldo. Nenhum dinheiro é movimentado.",
        campos: [
          { rotulo: "Nome", texto: conta.nome },
          { rotulo: "Vencimento", dia: conta.vencimento },
          oculto
            ? { rotulo: "Valor", oculto: true }
            : { rotulo: "Valor", centavos: conta.valorCadastrado },
          { rotulo: "Data do pagamento", dia: pago_em },
        ],
        fonte: { titulo: conta.nome, destino: `/financas?conta=${conta.id}` },
      },
    };
  },
  async comando(contexto, _id, recebida) {
    const { conta: id, pago_em } = entrada.parse(recebida);
    const conta = await contaAPagar(contexto, id);
    if (!conta) throw new Error("Conta indisponível.");
    return {
      comando: "pagarConta",
      entityId: conta.id,
      observedVersion: conta.version,
      changes: {
        paid_on: { seen: null, next: pago_em },
        amount_cents: { seen: conta.valorCadastrado, next: conta.valorCadastrado },
      },
    };
  },
};
