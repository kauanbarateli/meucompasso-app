/** O bloco "Finanças" do Painel: o saldo e as contas que faltam, com as vencidas primeiro. */
import type { Fuso } from "@app/base/tempo";
import { useCliente, useConsulta, useEsquecer } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone } from "@app/ui";
import { useState } from "react";
import { respostaDoPainel } from "../contrato.ts";
import { useDesfazer } from "./desfazer.tsx";
import { JanelaDaConta } from "./janela.tsx";
import { motivoDaFalha, semInternet, validar } from "./leitura-da-tela.ts";
import { Linhas } from "./linha.tsx";
import { Quantia } from "./quantia.tsx";
import { BotaoDeValores, cobrirPainel } from "./valores.tsx";

const CONSULTA = "contasDoPainel";
const TITULO = "Finanças";
const LISTA = "Contas a pagar";
const ENDERECO = "/financas";
const useContas = () => useConsulta(CONSULTA, { validar: validar(respostaDoPainel) });

export function ContasAPagarDoPainel() {
  const { dados, erro, tentarDeNovo, revalidar, alterar } = useContas();
  const { navegacao } = useCliente();
  const esquecer = useEsquecer();
  const [janela, setJanela] = useState<{ id: string | null; acionador: HTMLElement } | null>(null);
  const { guardar, aviso } = useDesfazer(() => void revalidar());
  const abrir = (id: string | null, acionador: HTMLElement) => setJanela({ id, acionador });
  const mostrar = dados && !semInternet(erro) ? dados : null;

  return (
    <>
      <Bloco
        titulo={TITULO}
        icone="carteira"
        className="financas-do-painel"
        acao={
          <>
            {mostrar && (
              <BotaoDeValores
                oculto={mostrar.oculto}
                versao={mostrar.versaoDaPreferencia}
                aoMudar={(oculto) => {
                  // Os números saem da memória antes da releitura.
                  if (oculto) alterar(cobrirPainel);
                  // O orçamento segue a mesma preferência.
                  void esquecer(["orcamentoDoMes"]);
                  void revalidar();
                }}
              />
            )}
            <Botao
              variante="suave"
              className="botao-icone"
              aria-label="Adicionar conta"
              onClick={(evento) => abrir(null, evento.currentTarget)}
            >
              <Icone nome="mais" tamanho={17} />
            </Botao>
            <a
              href={ENDERECO}
              className="botao botao--suave botao-icone"
              aria-label="Ver finanças"
              onClick={(evento) => {
                // Com tecla de abrir em outra aba, quem decide é o navegador.
                if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey) return;
                evento.preventDefault();
                navegacao.irPara(ENDERECO);
              }}
            >
              <Icone nome="seta-diagonal" tamanho={17} />
            </a>
          </>
        }
      >
        {aviso}
        {mostrar ? (
          <>
            {erro ? <p role="status">Não foi possível atualizar.</p> : null}
            <p className="financas-situacao">Saldo em contas</p>
            {/* Três estados: sem saldo, zero e oculto. */}
            <p className="financas-grande">
              {mostrar.temContasBancarias ? <Quantia valor={mostrar.saldo} /> : "Sem saldo"}
            </p>
            <h4>{LISTA}</h4>
            {mostrar.linhas.length ? (
              <Linhas contas={mostrar.linhas} hoje={mostrar.hoje} abrir={abrir} rotulo={LISTA} />
            ) : (
              <p>Nenhuma conta a pagar.</p>
            )}
            {mostrar.faltam > 0 && (
              <p>
                {mostrar.faltam === 1
                  ? "Falta mais 1 conta a pagar."
                  : `Faltam mais ${mostrar.faltam} contas a pagar.`}
              </p>
            )}
          </>
        ) : erro ? (
          <>
            <p role="status">{motivoDaFalha(erro)}</p>
            <Botao variante="contorno" onClick={tentarDeNovo}>
              Tentar de novo
            </Botao>
          </>
        ) : (
          <Esqueleto rotulo="Carregando as contas a pagar…" />
        )}
      </Bloco>
      {janela && (
        <JanelaDaConta
          key={janela.id ?? "nova"}
          id={janela.id}
          acionador={janela.acionador}
          aoFechar={() => setJanela(null)}
          reler={() => void revalidar()}
          aoMudar={(desfazivel) => {
            guardar(desfazivel ?? null);
            void revalidar();
          }}
        />
      )}
    </>
  );
}

/** O registro leva a leitura que o Painel acompanha sem conhecer finanças. */
function useLeituraDoBloco() {
  const { dados, demorado, tentarDeNovo, atualizadoEm } = useContas();
  return {
    disponivel: Boolean(dados),
    fuso: (dados?.fuso ?? null) as Fuso | null,
    demorado,
    tentarDeNovo,
    atualizadoEm,
  };
}

export const blocoDeContasAPagar = {
  id: "financas",
  titulo: TITULO,
  Bloco: ContasAPagarDoPainel,
  lugar: { coluna: "larga" as const, ordem: 2 },
  acompanhamento: { consulta: CONSULTA, useLeitura: useLeituraDoBloco },
};
