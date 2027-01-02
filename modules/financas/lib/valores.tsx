/** "Ocultar valores" e "Mostrar valores": a mesma preferência da conta em qualquer tela. */
import { useCliente } from "@app/cliente/interface";
import { Botao, Icone } from "@app/ui";
import { createContext, type ReactNode, useContext } from "react";
import type { ExtratoLido, MesLido, PrevisaoLida } from "../contrato.ts";
import { useEnvio } from "./envio.ts";

/** Não deixe o texto dos controles no documento quando a tela por trás perder acesso. */
export const ProtecaoDaJanela = createContext<{ protection: ReactNode; hide: ReactNode }>({
  protection: null,
  hide: null,
});

// A ponte entrega os bytes em base64. Cancelar o seletor não altera a escolha atual.
export type StatementPicker = () => Promise<{ name: string; content: string } | null>;
export const StatementOnMac = createContext<StatementPicker | null>(null);
export const useStatementPicker = () => useContext(StatementOnMac);

export function BotaoDeValores({
  naJanela = false,
  oculto,
  versao,
  aoMudar,
}: {
  oculto: boolean;
  versao: number;
  naJanela?: boolean;
  /** Recebe o estado novo, já gravado. */
  aoMudar: (oculto: boolean) => void;
}) {
  const { dados: porta } = useCliente();
  const { enviar, enviando, falha } = useEnvio();
  async function mudar() {
    const feito = await enviar({
      command: "mudarValoresOcultos",
      entity_id: porta.conta,
      observed_version: versao,
      changes: { hidden: { seen: oculto, next: !oculto } },
    });
    if (feito) aoMudar(!oculto);
  }
  return (
    <>
      <Botao
        variante="suave"
        className={naJanela ? "" : "botao-icone"}
        aria-label={
          naJanela ? "Mostrar valores e continuar" : oculto ? "Mostrar valores" : "Ocultar valores"
        }
        disabled={enviando}
        onClick={() => void mudar()}
      >
        <Icone nome={oculto ? "eye-off" : "eye"} tamanho={17} />
        {naJanela && "Mostrar valores e continuar"}
      </Botao>
      {falha && (
        <span role="alert" className="erro">
          {falha}
        </span>
      )}
    </>
  );
}

/* Ao ocultar, os números saem da memória da tela na hora, antes da releitura. */
const coberta = <Linha extends { valor: number | null }>(linha: Linha) => ({
  ...linha,
  valor: null,
});

export const cobrirMes = (mes: MesLido): MesLido => ({
  ...mes,
  oculto: true,
  versaoDaPreferencia: mes.versaoDaPreferencia + 1,
  contas: [],
  vencidas: [],
  aPagar: null,
  vencidasAPagar: null,
});

export const cobrirExtrato = (extrato: ExtratoLido): ExtratoLido => ({
  ...extrato,
  oculto: true,
  versaoDaPreferencia: extrato.versaoDaPreferencia + 1,
  saldo: null,
  resultado: null,
  lancamentos: [],
  contasBancarias: extrato.contasBancarias.map((conta) => ({
    ...conta,
    saldo: null,
    saldoInicial: null,
  })),
});

export const cobrirPrevisao = (previsao: PrevisaoLida): PrevisaoLida => ({
  ...previsao,
  oculto: true,
  versaoDaPreferencia: previsao.versaoDaPreferencia + 1,
  aReceber: null,
  aPagar: null,
  receber: [],
});

export const cobrirPainel = <
  Painel extends {
    oculto: boolean;
    versaoDaPreferencia: number;
    saldo: number | null;
    linhas: { valor: number | null }[];
  },
>(
  painel: Painel,
): Painel => ({
  ...painel,
  oculto: true,
  versaoDaPreferencia: painel.versaoDaPreferencia + 1,
  saldo: null,
  linhas: painel.linhas.map(coberta),
});
