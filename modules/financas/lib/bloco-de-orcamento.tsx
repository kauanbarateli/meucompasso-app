/** O bloco "Orçamento" do Painel (quadro 3-359): quanto do mês já foi usado. */

import type { Fuso } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone } from "@app/ui";
import { respostaDoOrcamento } from "../contrato.ts";
import { Barra } from "./barra.tsx";
import { motivoDaFalha, semInternet, validar } from "./leitura-da-tela.ts";
import { fraseDoQueResta } from "./orcamento.tsx";
import { Coberto } from "./quantia.tsx";
import { nomeDoMes } from "./textos.ts";

const CONSULTA = "orcamentoDoMes";
const TITULO = "Orçamento";
const ENDERECO = "/financas";
const useDoMes = () => useConsulta(CONSULTA, { validar: validar(respostaDoOrcamento) });

/** Sem botão de ocultar: segue a preferência da conta, que se muda no bloco de Finanças. */
export function OrcamentoDoPainel() {
  const { dados, erro, tentarDeNovo } = useDoMes();
  const { navegacao } = useCliente();
  const acessoNegado = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  const mostrar = dados && !semInternet(erro) && !acessoNegado ? dados : null;
  const orcamento = mostrar?.oculto ? null : mostrar?.orcamento;

  return (
    <Bloco
      titulo={TITULO}
      icone="carteira"
      className="orcamento-do-painel"
      acao={
        <a
          href={ENDERECO}
          className="botao botao--suave botao-icone"
          aria-label="Ver o orçamento"
          onClick={(evento) => {
            if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey) return;
            evento.preventDefault();
            navegacao.irPara(ENDERECO);
          }}
        >
          <Icone nome="seta-diagonal" tamanho={17} />
        </a>
      }
    >
      {mostrar ? (
        <>
          {erro ? <p role="status">Não foi possível atualizar.</p> : null}
          {!orcamento ? (
            <Coberto />
          ) : orcamento.porcentagem === null ? (
            <p>Defina um limite para acompanhar o mês.</p>
          ) : (
            <>
              <p className="orcamento-resumo">
                <span>Orçamento de {nomeDoMes(mostrar.mes)}</span>
                <strong>{orcamento.porcentagem}%</strong>
              </p>
              <Barra usado={orcamento.gasto} limite={orcamento.limite} />
              <p className="orcamento-apoio">
                {fraseDoQueResta(orcamento.gasto, orcamento.limite)}
              </p>
            </>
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
        <Esqueleto rotulo="Carregando o orçamento…" />
      )}
    </Bloco>
  );
}

/** O registro leva a leitura que o Painel acompanha sem conhecer finanças. */
function useLeituraDoBloco() {
  const { dados, demorado, tentarDeNovo, atualizadoEm } = useDoMes();
  return {
    disponivel: Boolean(dados),
    fuso: (dados?.fuso ?? null) as Fuso | null,
    demorado,
    tentarDeNovo,
    atualizadoEm,
  };
}

export const blocoDeOrcamento = {
  id: "orcamento",
  modulo: "financas",
  titulo: TITULO,
  Bloco: OrcamentoDoPainel,
  lugar: { coluna: "estreita" as const, ordem: 5 },
  acompanhamento: { consulta: CONSULTA, useLeitura: useLeituraDoBloco },
};
