/** O orçamento do mês em Finanças (MC19-02): o que resta, a barra e as categorias. */

import { formatarReais } from "@app/base/dinheiro";
import { Botao, Esqueleto, Icone, type NomeIcone } from "@app/ui";
import { type ExtratoLido, type MesDoOrcamento, respostaDoOrcamento } from "../contrato.ts";
import type { CategoriaDeGasto } from "../dominio.ts";
import { Barra } from "./barra.tsx";
import { useLeituraDaSecao } from "./leitura-da-secao.ts";
import { Coberto } from "./quantia.tsx";
import { nomeDaCategoria } from "./textos-de-gastos.ts";

const ICONES: Partial<Record<CategoriaDeGasto, NomeIcone>> = {
  moradia: "house",
  educacao: "capelo",
  alimentacao: "talheres",
};

/** "R$ 720,00 livres" ou "R$ 100,00 acima do limite". */
export const fraseDoQueResta = (usado: number, limite: number) =>
  usado > limite
    ? `${formatarReais(usado - limite)} acima do limite`
    : `${formatarReais(limite - usado)} livres`;

export interface AbertaDoOrcamento {
  orcamento: MesDoOrcamento;
  mes: string;
  copiar: boolean;
  acionador: HTMLElement;
}

/** O cabeçalho e as duas colunas usam a mesma leitura, mesmo ao mudar de seção. */
export function useOrcamento(extrato: ExtratoLido | undefined) {
  const mes = extrato?.mes ?? null;
  const { oculto, lido, falhou, tentar } = useLeituraDaSecao(
    "orcamentoDoMes",
    mes,
    (resposta) => respostaDoOrcamento.parse(resposta),
    extrato,
  );
  const coberto = oculto || lido?.oculto === true;
  const orcamento = !coberto && lido?.mes === mes ? lido.orcamento : null;
  return { orcamento, coberto, falhou, tentar };
}

export function Orcamento({
  leitura,
  abrir,
  detalhado,
}: {
  leitura: ReturnType<typeof useOrcamento>;
  abrir: (copiar: boolean, acionador: HTMLElement) => void;
  detalhado: boolean;
}) {
  const { coberto, orcamento, falhou, tentar } = leitura;
  return (
    <section className="bloco orcamento" aria-label="Orçamento do mês">
      {coberto ? (
        <Coberto />
      ) : orcamento ? (
        <>
          {orcamento.limite > 0 ? (
            <Acompanhamento orcamento={orcamento} detalhado={detalhado} />
          ) : (
            <p>Defina um limite para acompanhar o mês.</p>
          )}
          <div className="orcamento-acoes">
            {!detalhado && (
              <Botao variante="suave" onClick={(evento) => abrir(false, evento.currentTarget)}>
                {orcamento.limite > 0 ? "Editar limites" : "Definir limites"}
              </Botao>
            )}
            {Object.keys(orcamento.anterior).length > 0 && (
              <Botao variante="texto" onClick={(evento) => abrir(true, evento.currentTarget)}>
                Copiar do mês anterior
              </Botao>
            )}
          </div>
          <p className="orcamento-apoio">
            Compra parcelada pesa no mês do pagamento, e não no da compra.
          </p>
        </>
      ) : falhou ? (
        <div role="alert">
          <p>Não foi possível carregar o orçamento.</p>
          <Botao variante="contorno" onClick={tentar}>
            Tentar de novo
          </Botao>
        </div>
      ) : (
        <Esqueleto rotulo="Carregando o orçamento…" />
      )}
    </section>
  );
}

function Acompanhamento({
  orcamento,
  detalhado,
}: {
  orcamento: MesDoOrcamento;
  detalhado: boolean;
}) {
  const { gasto, limite, porcentagem, linhas } = orcamento;
  return (
    <>
      <div className="orcamento-resumo" role="status">
        <p className="financas-apoio">
          <strong className={detalhado ? "financas-grande" : undefined}>
            {formatarReais(gasto)}
          </strong>{" "}
          de {formatarReais(limite)}
        </p>
        <p className="orcamento-usado">{porcentagem}% usados</p>
      </div>
      <Barra usado={gasto} limite={limite} />
      <p className="orcamento-apoio">{fraseDoQueResta(gasto, limite)}</p>
      <ul className="orcamento-linhas">
        {linhas.map((linha) => {
          const icone = (linha.categoria && ICONES[linha.categoria]) || "recibo";
          return (
            <li key={linha.categoria ?? "sem-categoria"}>
              <Icone nome={icone} tamanho={18} />
              <span>{nomeDaCategoria(linha.categoria)}</span>
              <span className="orcamento-valor">
                {linha.limite === null
                  ? `${formatarReais(linha.gasto)} · sem limite`
                  : `${formatarReais(linha.gasto)} de ${formatarReais(linha.limite)}`}
              </span>
              {linha.limite !== null && linha.gasto > linha.limite && (
                <span className="orcamento-excesso">
                  {fraseDoQueResta(linha.gasto, linha.limite)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function PorCategoria({ orcamento }: { orcamento: MesDoOrcamento }) {
  return (
    <section className="orcamento-categorias">
      <h2>Por categoria</h2>
      {orcamento.linhas.length === 0 && <p>Nenhum gasto ou limite neste mês.</p>}
      <ul className="orcamento-linhas">
        {orcamento.linhas.map((linha) => {
          const icone = (linha.categoria && ICONES[linha.categoria]) || "recibo";
          return (
            <li key={linha.categoria ?? "sem-categoria"}>
              <Icone nome={icone} tamanho={18} />
              <span>
                {nomeDaCategoria(linha.categoria)}
                <span className="orcamento-apoio">
                  {linha.porcentagem === null ? "Sem limite" : `${linha.porcentagem}% do limite`}
                </span>
              </span>
              <strong className="orcamento-valor">{formatarReais(linha.gasto)}</strong>
              {linha.limite !== null && <Barra usado={linha.gasto} limite={linha.limite} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
