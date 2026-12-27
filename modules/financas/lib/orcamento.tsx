/** O orçamento do mês em Finanças (MC19-02): o que resta, a barra e as categorias. */

import { formatarReais } from "@app/base/dinheiro";
import { useJanelaAberta } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto, Icone, type NomeIcone } from "@app/ui";
import { type ExtratoLido, type MesDoOrcamento, respostaDoOrcamento } from "../contrato.ts";
import type { CategoriaDeGasto } from "../dominio.ts";
import { Barra } from "./barra.tsx";
import type { Desfazivel } from "./janela.tsx";
import { JanelaDeLimites } from "./janela-de-orcamento.tsx";
import { useLeituraDaSecao } from "./leitura-da-secao.ts";
import { Coberto } from "./quantia.tsx";
import { nomeDaCategoria } from "./textos-de-gastos.ts";

/** As três categorias do quadro têm ícone e cor próprios; as outras, o padrão. */
const APARENCIA: Partial<Record<CategoriaDeGasto, { icone: NomeIcone; tom: string }>> = {
  moradia: { icone: "house", tom: "horizonte" },
  educacao: { icone: "capelo", tom: "estudo" },
  alimentacao: { icone: "talheres", tom: "confirmado" },
};
const PADRAO = { icone: "recibo", tom: "horizonte" } as const;

/** "R$ 720,00 livres" ou "R$ 100,00 acima do limite". */
export const fraseDoQueResta = (usado: number, limite: number) =>
  usado > limite
    ? `${formatarReais(usado - limite)} acima do limite`
    : `${formatarReais(limite - usado)} livres`;

interface Aberta {
  orcamento: MesDoOrcamento;
  mes: string;
  copiar: boolean;
  acionador: HTMLElement;
}

export function Orcamento({
  mes,
  extrato,
  aoMudar,
}: {
  mes: string;
  extrato: ExtratoLido;
  aoMudar: (desfazivel: Desfazivel) => void;
}) {
  const { oculto, lido, falhou, tentar } = useLeituraDaSecao(
    "orcamentoDoMes",
    mes,
    (resposta) => respostaDoOrcamento.parse(resposta),
    extrato,
  );
  // O que a janela mostra é o que estava na tela ao abrir: uma releitura não o troca.
  const janela = useJanelaAberta<Aberta>();
  const orcamento = lido?.mes === mes ? lido.orcamento : null;
  const coberto = oculto || lido?.oculto === true;
  const abrir = (copiar: boolean, acionador: HTMLElement) => {
    if (orcamento) janela.abrir({ orcamento, mes, copiar, acionador });
  };

  return (
    <Bloco titulo="Orçamento do mês" icone="carteira" className="orcamento">
      {coberto ? (
        <Coberto />
      ) : orcamento ? (
        <>
          {orcamento.limite > 0 ? (
            <Acompanhamento orcamento={orcamento} />
          ) : (
            <p>Defina um limite para acompanhar o mês.</p>
          )}
          <div className="orcamento-acoes">
            <Botao variante="suave" onClick={(evento) => abrir(false, evento.currentTarget)}>
              {orcamento.limite > 0 ? "Editar limites" : "Definir limites"}
            </Botao>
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
      {!coberto &&
        janela.montar((aberta, fechar) => (
          <JanelaDeLimites
            mes={aberta.mes}
            orcamento={aberta.orcamento}
            copiar={aberta.copiar}
            acionador={aberta.acionador}
            aoFechar={fechar}
            aoMudar={aoMudar}
          />
        ))}
    </Bloco>
  );
}

function Acompanhamento({ orcamento }: { orcamento: MesDoOrcamento }) {
  const { gasto, limite, porcentagem, linhas } = orcamento;
  return (
    <>
      <div className="orcamento-resumo" role="status">
        <p className="financas-grande">{fraseDoQueResta(gasto, limite)}</p>
        <p className="orcamento-usado">{porcentagem}% usados</p>
      </div>
      <Barra usado={gasto} limite={limite} />
      <p className="orcamento-apoio">
        {formatarReais(gasto)} de {formatarReais(limite)}
      </p>
      <ul className="orcamento-linhas">
        {linhas.map((linha) => {
          const { icone, tom } = (linha.categoria && APARENCIA[linha.categoria]) || PADRAO;
          return (
            <li key={linha.categoria ?? "sem-categoria"} className={`orcamento-linha--${tom}`}>
              <Icone nome={icone} tamanho={18} />
              <span>{nomeDaCategoria(linha.categoria)}</span>
              <span className="orcamento-apoio">
                {linha.limite === null
                  ? `${formatarReais(linha.gasto)} · sem limite`
                  : `${formatarReais(linha.gasto)} de ${formatarReais(linha.limite)}`}
              </span>
              {linha.limite !== null && <Barra usado={linha.gasto} limite={linha.limite} />}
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
