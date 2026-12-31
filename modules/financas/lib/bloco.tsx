/** O bloco "Finanças" do Painel: o saldo e as contas que faltam, com as vencidas primeiro. */

import { somar } from "@app/base/dinheiro";
import type { Fuso } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta, useEsquecer, useJanelaAberta } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone } from "@app/ui";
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
  const janela = useJanelaAberta<{ id: string | null; acionador: HTMLElement }>();
  const { guardar, aviso } = useDesfazer(() => void revalidar());
  const abrir = (id: string | null, acionador: HTMLElement) => janela.abrir({ id, acionador });
  // Não deixar um valor anterior chegar ao texto acessível nem durante a releitura.
  const acessoNegado = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  const mostrar = dados && !semInternet(erro) && !acessoNegado ? dados : null;

  // A resposta traz até quatro vencimentos. Uma soma parcial não representa o total.
  const valores =
    mostrar && !mostrar.oculto
      ? mostrar.linhas.flatMap(({ valor }) => (valor === null ? [] : [valor]))
      : [];
  const total =
    mostrar &&
    mostrar.faltam === 0 &&
    valores.length > 0 &&
    valores.length === mostrar.linhas.length
      ? somar(valores)
      : null;
  return (
    <>
      <Bloco
        titulo={TITULO}
        icone="carteira"
        className="financas-do-painel"
        acao={
          <>
            {!mostrar && !erro && (
              <Botao variante="suave" className="botao-icone" disabled aria-hidden="true">
                <Icone nome="eye" tamanho={17} />
              </Botao>
            )}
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
            {!mostrar.temContasBancarias && mostrar.linhas.length === 0 && mostrar.faltam === 0 ? (
              <div className="financas-painel-vazio">
                <p>Qual é a próxima conta?</p>
                <p>Escolha se quer receber um lembrete.</p>
                <Botao variante="suave" onClick={(evento) => abrir(null, evento.currentTarget)}>
                  <Icone nome="mais" tamanho={16} /> Adicionar conta
                </Botao>
              </div>
            ) : (
              <div className="financas-resumo-painel">
                <p className="financas-situacao">Saldo em contas</p>
                {/* Três estados: sem saldo, zero e oculto. */}
                <p className="financas-grande">
                  {mostrar.temContasBancarias ? (
                    <Quantia valor={mostrar.oculto ? null : mostrar.saldo} />
                  ) : (
                    "Sem saldo"
                  )}
                </p>
                <div className="painel-vencimentos">
                  <h4>{LISTA}</h4>
                  {mostrar.faltam === 0 && mostrar.linhas.length > 0 && (
                    <strong>
                      <span className="leitor">Total a pagar </span>
                      <Quantia valor={total} />
                    </strong>
                  )}
                </div>
                {mostrar.linhas.length ? (
                  <Linhas
                    contas={mostrar.oculto ? cobrirPainel(mostrar).linhas : mostrar.linhas}
                    hoje={mostrar.hoje}
                    abrir={abrir}
                    rotulo={LISTA}
                  />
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
              </div>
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
          <Esqueleto
            rotulo="Carregando as contas a pagar…"
            modelo={
              <div className="financas-painel-vazio">
                <p>Qual é a próxima conta?</p>
                <p>Escolha se quer receber um lembrete.</p>
                <Botao variante="suave">
                  <Icone nome="mais" tamanho={16} /> Adicionar conta
                </Botao>
              </div>
            }
          />
        )}
      </Bloco>
      {janela.montar(({ id, acionador }, fechar) => (
        <JanelaDaConta
          mesDeReferencia={dados?.hoje}
          id={id}
          acionador={acionador}
          aoFechar={fechar}
          reler={() => void revalidar()}
          aoMudar={(desfazivel) => {
            guardar(desfazivel ?? null);
            void revalidar();
          }}
        />
      ))}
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
