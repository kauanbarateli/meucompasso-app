/** Gastos por semana e por mês (MC19-01): o total escrito, as barras, a tabela e as categorias. */
import { formatarReais } from "@app/base/dinheiro";
import { useCliente } from "@app/cliente/interface";
import { Bloco, Botao, Esqueleto } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import {
  type DiaDeGastosLido,
  type ExtratoLido,
  type GastosLidos,
  respostaDoDiaDeGastos,
  respostaDosGastos,
  type SomaDosGastos,
} from "../contrato.ts";
import { degrauDaEscala, PERIODOS, type Periodo } from "../dominio.ts";
import { Moldura } from "./moldura.tsx";
import { Coberto } from "./quantia.tsx";
import { diaCurto, diaDoMes } from "./textos.ts";
import {
  degrauEscrito,
  diaPorExtenso,
  fraseDaComparacao,
  fraseDoTotal,
  nomeDaCategoria,
  porcentagemEscrita,
  rotuloDoDia,
} from "./textos-de-gastos.ts";

const ROTULOS: Record<Periodo, string> = { semana: "Semana", mes: "Mês" };

type Abrir = (dia: string, acionador: HTMLElement) => void;

/**
 * A leitura do período escolhido. Um extrato novo é a tela dizendo que algo mudou; oculto, os
 * números saem da memória na hora, e mostrar faz um pedido novo.
 */
function useGastos(periodo: Periodo, extrato: ExtratoLido) {
  const { dados: porta } = useCliente();
  const [estado, setEstado] = useState<{ lido?: GastosLidos; falhou?: boolean }>({});
  const [volta, setVolta] = useState(0);
  const { oculto } = extrato;
  // biome-ignore lint/correctness/useExhaustiveDependencies: o extrato e a volta pedem de novo.
  useEffect(() => {
    if (oculto) {
      setEstado({});
      return;
    }
    let vale = true;
    porta
      .consultar("gastosDoPeriodo", { periodo })
      .then((resposta) => {
        if (vale) setEstado({ lido: respostaDosGastos.parse(resposta) });
      })
      .catch(() => {
        // Sem leitura nova, nenhum número antigo fica.
        if (vale) setEstado({ falhou: true });
      });
    return () => {
      vale = false;
    };
  }, [porta, periodo, extrato, volta]);
  const lido = !oculto && estado.lido?.periodo === periodo ? estado.lido : undefined;
  return {
    oculto: oculto || lido?.oculto === true,
    hoje: lido?.hoje ?? extrato.hoje,
    gastos: lido?.gastos ?? null,
    falhou: estado.falhou === true,
    tentar: () => {
      setEstado({});
      setVolta((atual) => atual + 1);
    },
  };
}

export function Gastos({ extrato }: { extrato: ExtratoLido }) {
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [emTabela, setEmTabela] = useState(false);
  const [aberto, setAberto] = useState<{ dia: string; acionador: HTMLElement } | null>(null);
  const { oculto, hoje, gastos, falhou, tentar } = useGastos(periodo, extrato);
  const abrir: Abrir = (dia, acionador) => setAberto({ dia, acionador });
  const comparacao = gastos && fraseDaComparacao(periodo, gastos);

  return (
    <Bloco
      titulo="Gastos acumulados"
      icone="chart-column"
      className="gastos"
      acao={
        <fieldset className="gastos-periodo">
          <legend className="leitor">Período</legend>
          {PERIODOS.map((opcao) => (
            <button
              key={opcao}
              type="button"
              aria-pressed={periodo === opcao}
              onClick={() => setPeriodo(opcao)}
            >
              {ROTULOS[opcao]}
            </button>
          ))}
        </fieldset>
      }
    >
      {oculto ? (
        <Coberto />
      ) : gastos ? (
        <div className={gastos.total ? "gastos-corpo" : undefined}>
          <div>
            <div className="gastos-resumo" role="status">
              <p className="financas-grande">{formatarReais(gastos.total)}</p>
              <p>
                {fraseDoTotal(periodo, gastos)} {comparacao}
              </p>
            </div>
            {/* Sem gasto no período, não há barra nem tabela. */}
            {gastos.total > 0 && (
              <>
                {emTabela ? (
                  <Tabela gastos={gastos} hoje={hoje} abrir={abrir} />
                ) : (
                  <Grafico periodo={periodo} gastos={gastos} abrir={abrir} />
                )}
                <Botao variante="suave" onClick={() => setEmTabela((antes) => !antes)}>
                  {emTabela ? "Ver o gráfico" : "Ver em tabela"}
                </Botao>
              </>
            )}
          </div>
          {gastos.total > 0 && <Categorias categorias={gastos.categorias} />}
        </div>
      ) : falhou ? (
        <div role="alert">
          <p>Não foi possível carregar os gastos.</p>
          <Botao variante="contorno" onClick={tentar}>
            Tentar de novo
          </Botao>
        </div>
      ) : (
        <Esqueleto rotulo="Carregando os gastos…" />
      )}
      {aberto && (
        <JanelaDoDia
          dia={aberto.dia}
          acionador={aberto.acionador}
          aoFechar={() => setAberto(null)}
        />
      )}
    </Bloco>
  );
}

/** Barras em pares, o período anterior à esquerda. Cada dia é um botão. */
function Grafico({
  periodo,
  gastos,
  abrir,
}: {
  periodo: Periodo;
  gastos: SomaDosGastos;
  abrir: Abrir;
}) {
  const degrau = degrauDaEscala(
    Math.max(...gastos.dias.map((d) => Math.max(d.acumulado, d.anterior?.acumulado ?? 0))),
  );
  const parte = (valor: number) => (valor * 100) / (degrau * 3);
  const quantos = gastos.dias.length;
  // Com muitos dias, o eixo diz o primeiro, de cinco em cinco e hoje; a tabela diz todos.
  const escrito = (dia: string, posicao: number) =>
    quantos <= 10 ||
    posicao === 0 ||
    posicao === quantos - 1 ||
    (diaDoMes(dia) % 5 === 0 && quantos - 1 - posicao >= 2);
  return (
    <figure className={`gastos-grafico gastos-grafico--${periodo}`}>
      <div className="gastos-plano">
        <ul className="gastos-guias" aria-hidden="true">
          {[3, 2, 1, 0].map((vezes) => (
            <li key={vezes}>
              <span>{degrauEscrito(degrau * vezes)}</span>
            </li>
          ))}
        </ul>
        <ol className="gastos-dias" aria-label="Gasto acumulado, dia a dia">
          {gastos.dias.map((d, posicao) => (
            <li key={d.dia}>
              <button
                type="button"
                aria-label={rotuloDoDia(d)}
                onClick={(evento) => abrir(d.dia, evento.currentTarget)}
              >
                <span className="gastos-barras">
                  {d.anterior && d.anterior.acumulado > 0 && (
                    <span
                      className="gastos-anterior"
                      style={{ "--gastos-altura": parte(d.anterior.acumulado) }}
                    />
                  )}
                  {d.acumulado > 0 && (
                    <span
                      className="gastos-atual"
                      style={{ "--gastos-altura": parte(d.acumulado) }}
                    />
                  )}
                </span>
                <span className="gastos-rotulo">
                  {escrito(d.dia, posicao) ? diaDoMes(d.dia) : ""}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <figcaption>
        <span className="gastos-legenda">
          <span className="gastos-amostra gastos-anterior" aria-hidden="true" />
          Período anterior (à esquerda)
        </span>
        <span className="gastos-legenda">
          <span className="gastos-amostra gastos-atual" aria-hidden="true" />
          Este período (à direita)
        </span>
        <span className="gastos-unidade">Valores em reais</span>
      </figcaption>
    </figure>
  );
}

/** Os mesmos números das barras, dia a dia. */
function Tabela({ gastos, hoje, abrir }: { gastos: SomaDosGastos; hoje: string; abrir: Abrir }) {
  return (
    <div className="gastos-rolagem">
      <table className="gastos-tabela">
        <caption className="leitor">Gasto acumulado, dia a dia</caption>
        <thead>
          <tr>
            <th scope="col">Dia</th>
            <th scope="col">No dia</th>
            <th scope="col">Acumulado</th>
            <th scope="col">Período anterior, acumulado</th>
          </tr>
        </thead>
        <tbody>
          {gastos.dias.map((d) => (
            <tr key={d.dia}>
              <th scope="row">
                <Botao variante="texto" onClick={(e) => abrir(d.dia, e.currentTarget)}>
                  {diaCurto(d.dia, hoje)}
                </Botao>
              </th>
              <td>{formatarReais(d.gasto)}</td>
              <td>{formatarReais(d.acumulado)}</td>
              <td>
                {d.anterior
                  ? `${diaCurto(d.anterior.dia, hoje)}: ${formatarReais(d.anterior.acumulado)}`
                  : "Sem este dia"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Categorias({ categorias }: { categorias: SomaDosGastos["categorias"] }) {
  return (
    <div>
      <h4>Por categoria</h4>
      <ul className="gastos-categorias">
        {categorias.map(({ categoria, valor, porcentagem }) => (
          <li key={categoria ?? "sem"}>
            <span>{nomeDaCategoria(categoria)}</span>
            <strong>{formatarReais(valor)}</strong>
            <span className="gastos-parte">
              {valor < 0 ? "estorno" : porcentagemEscrita(porcentagem)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function JanelaDoDia({
  dia,
  acionador,
  aoFechar,
}: {
  dia: string;
  acionador: HTMLElement;
  aoFechar: () => void;
}) {
  const { dados: porta } = useCliente();
  const [estado, setEstado] = useState<{ lido?: DiaDeGastosLido; falhou?: boolean }>({});
  // A janela só lê: nada fica no ar ao fechar.
  const noAr = useRef(false);
  useEffect(() => {
    let vale = true;
    porta
      .consultar("gastosDoDia", { dia })
      .then((resposta) => {
        if (vale) setEstado({ lido: respostaDoDiaDeGastos.parse(resposta) });
      })
      .catch(() => {
        if (vale) setEstado({ falhou: true });
      });
    return () => {
      vale = false;
    };
  }, [porta, dia]);
  const { lido, falhou } = estado;
  return (
    <Moldura
      titulo={`Gastos de ${diaPorExtenso(dia)}`}
      acionador={acionador}
      noAr={noAr}
      aoFechar={aoFechar}
      aoEnviar={() => {}}
      rodape={(fechar) => (
        <Botao variante="suave" onClick={fechar}>
          Voltar
        </Botao>
      )}
    >
      {!lido ? (
        falhou ? (
          <p role="alert">Não foi possível carregar os gastos deste dia.</p>
        ) : (
          <Esqueleto rotulo="Carregando os gastos do dia…" />
        )
      ) : lido.oculto ? (
        <Coberto />
      ) : lido.lancamentos.length === 0 ? (
        <p>Nenhum gasto neste dia.</p>
      ) : (
        <ul className="gastos-categorias" aria-label="Gastos do dia">
          {lido.lancamentos.map((lancamento) => (
            <li key={`${lancamento.id}-${lancamento.categoria}`}>
              <span>{lancamento.descricao}</span>
              <strong>{formatarReais(lancamento.valor)}</strong>
              <span className="gastos-parte">{nomeDaCategoria(lancamento.categoria)}</span>
            </li>
          ))}
        </ul>
      )}
    </Moldura>
  );
}
