/** O resumo do mês e a lista dos lançamentos. */
import { formatarReais, somar } from "@app/base/dinheiro";
import { Bloco, Botao, Icone, type NomeIcone } from "@app/ui";
import type { ReactNode } from "react";
import type { CartoesLidos, ExtratoLido, LancamentoLido } from "../contrato.ts";
import { ROTULOS_DAS_CATEGORIAS } from "../dominio.ts";
import { Coberto, Quantia } from "./quantia.tsx";
import { diaCurto, diaDoMes, mesAbreviado } from "./textos.ts";
import { BotaoDeValores } from "./valores.tsx";

export function Resumo({
  extrato,
  cartoes,
  spending,
  firstBank,
  cartoesFalharam,
  aoMudar,
}: {
  extrato: ExtratoLido;
  cartoes?: CartoesLidos | undefined;
  spending?: ReactNode;
  firstBank?: ReactNode;
  cartoesFalharam: boolean;
  aoMudar: (oculto: boolean) => void;
}) {
  const { resultado, oculto } = extrato;
  const efetivos = oculto ? [] : extrato.lancamentos.filter((linha) => !linha.previsto);
  const total = (tipo: "entrada" | "saida") =>
    oculto
      ? null
      : somar(efetivos.filter((linha) => linha.tipo === tipo).map((linha) => linha.valor));
  const valorDoCartao = (valor: number | null | undefined, semSaldo = false) => {
    if (oculto) return <Quantia valor={null} />;
    if (cartoesFalharam) return "Indisponível";
    if (!cartoes) return "Carregando…";
    if (semSaldo && !cartoes.temContasBancarias) return "Sem saldo";
    return <Quantia valor={valor ?? null} />;
  };
  return (
    <section className="bloco financas-resumo" aria-label="Resumo do mês">
      <div className={spending ? "financas-saldos" : undefined}>
        <div className="financas-resumo-titulo">
          <h3>Saldo em contas</h3>
          <BotaoDeValores oculto={oculto} versao={extrato.versaoDaPreferencia} aoMudar={aoMudar} />
        </div>
        <p className="financas-grande">
          {oculto || extrato.temContasBancarias ? (
            <Quantia valor={oculto ? null : extrato.saldo} />
          ) : (
            "Sem saldo"
          )}
        </p>
        {spending}
      </div>
      {firstBank}
      {!oculto && extrato.saldo !== null && extrato.hoje.startsWith(extrato.mes) && (
        <Historico saldo={extrato.saldo} hoje={extrato.hoje} efetivos={efetivos} />
      )}
      <div className="financas-movimento">
        <div>
          <h3>Entradas</h3>
          <strong>
            <Quantia valor={total("entrada")} />
          </strong>
        </div>
        <div>
          <h3>Saídas</h3>
          <strong>
            <Quantia valor={total("saida")} />
          </strong>
        </div>
        <div>
          <h3>No mês</h3>
          <strong>
            <Quantia valor={oculto ? null : resultado} />
          </strong>
        </div>
      </div>
      <div className="financas-fatura">
        <div>
          <h3>Fatura do cartão</h3>
          {valorDoCartao(cartoes?.faltaPagar)}
        </div>
        <div>
          <h3>Saldo após a fatura</h3>
          {valorDoCartao(cartoes?.saldoApos, true)}
        </div>
      </div>
    </section>
  );
}

/** O saldo informado é o de hoje. Só o mês atual permite recuar dia a dia pelo próprio extrato. */
function Historico({
  saldo,
  hoje,
  efetivos,
}: {
  saldo: number;
  hoje: string;
  efetivos: readonly LancamentoLido[];
}) {
  const fim = diaDoMes(hoje);
  if (fim < 2) return null;
  const movimento = new Map<number, number>();
  for (const linha of efetivos) {
    if (!linha.conta || linha.tipo === "transferencia") continue;
    const dia = diaDoMes(linha.dia);
    movimento.set(
      dia,
      somar([movimento.get(dia) ?? 0, linha.tipo === "entrada" ? linha.valor : -linha.valor]),
    );
  }
  const saldos = [saldo];
  let valor = saldo;
  for (let dia = fim; dia > 1; dia--) {
    valor = somar([valor, -(movimento.get(dia) ?? 0)]);
    saldos.unshift(valor);
  }
  const minimo = Math.min(...saldos);
  const maximo = Math.max(...saldos);
  const altura = (n: number) =>
    maximo === minimo ? 50 : 90 - 80 * ((n - minimo) / (maximo - minimo));
  const pontos = saldos.map((n, i) => `${(i * 590) / (fim - 1)},${altura(n)}`).join(" ");
  return (
    <figure className="financas-historico">
      <svg
        viewBox="0 0 600 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Saldo em contas do dia 1 até hoje. Menor saldo ${formatarReais(minimo)}. Maior saldo ${formatarReais(maximo)}.`}
      >
        <polygon points={`0,100 ${pontos} 590,100`} fill="var(--mc-acao-suave)" />
        <line x2="600" y1="40" y2="40" stroke="currentColor" />
        <line x2="600" y1="80" y2="80" stroke="currentColor" />
        <polyline
          points={pontos}
          fill="none"
          stroke="currentColor"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <circle cx="590" cy={altura(saldo)} r="5" fill="currentColor" />
      </svg>
      <figcaption>
        <span>1 {mesAbreviado(hoje)}</span>
        {fim > 2 && (
          <span>
            {Math.ceil(fim / 2)} {mesAbreviado(hoje)}
          </span>
        )}
        <span>Hoje</span>
      </figcaption>
    </figure>
  );
}

/** Contas bancárias e suas ações não alongam o resumo. */
export function ContasBancarias({
  extrato,
  adicionarBanco,
  editarBanco,
}: {
  extrato: ExtratoLido;
  adicionarBanco: (acionador: HTMLElement) => void;
  editarBanco: (id: string, acionador: HTMLElement) => void;
}) {
  return (
    <Bloco titulo="Contas bancárias" icone="carteira">
      {extrato.oculto ? (
        <Coberto />
      ) : (
        <ul className="financas-bancos">
          {extrato.contasBancarias.map((conta) => (
            <li key={conta.id}>
              <Botao variante="texto" onClick={(e) => editarBanco(conta.id, e.currentTarget)}>
                {conta.nome}: <Quantia valor={conta.saldo} />
              </Botao>
            </li>
          ))}
        </ul>
      )}
      <Botao variante="suave" onClick={(e) => adicionarBanco(e.currentTarget)}>
        Adicionar conta bancária
      </Botao>
    </Bloco>
  );
}

function desenho(lancamento: LancamentoLido): NomeIcone {
  if (lancamento.tipo === "transferencia") return "transferencia";
  if (lancamento.tipo === "entrada") return "entrada";
  if (lancamento.categoria === "moradia") return "house";
  if (lancamento.categoria === "alimentacao") return "talheres";
  return lancamento.categoria === "educacao" ? "capelo" : "recibo";
}

export function Lancamentos({
  extrato,
  importar,
  abrir,
}: {
  extrato: ExtratoLido;
  importar: (acionador: HTMLElement) => void;
  abrir: (lancamento: LancamentoLido, acionador: HTMLElement) => void;
}) {
  const banco = new Map(extrato.contasBancarias.map(({ id, nome }) => [id, nome]));
  return (
    <Bloco
      titulo="Lançamentos recentes"
      className="financas-lancamentos"
      acao={
        <Botao variante="texto" onClick={(e) => importar(e.currentTarget)}>
          Importar extrato
        </Botao>
      }
    >
      {extrato.oculto ? (
        <Coberto />
      ) : extrato.lancamentos.length === 0 ? (
        <p>Nenhum lançamento neste mês.</p>
      ) : (
        <ul className="financas-linhas" aria-label="Lançamentos do mês">
          {extrato.lancamentos.map((lancamento) => {
            const entre = lancamento.tipo === "transferencia";
            const detalhes = [
              lancamento.previsto ? "Previsto" : null,
              entre
                ? `de ${banco.get(lancamento.conta ?? "")} para ${banco.get(lancamento.destino ?? "")}`
                : lancamento.categoria
                  ? ROTULOS_DAS_CATEGORIAS[lancamento.categoria]
                  : "Sem categoria",
              diaCurto(lancamento.dia, extrato.hoje),
              entre ? null : (banco.get(lancamento.conta ?? "") ?? "Sem conta bancária"),
              lancamento.daBaixa ? "Conta a pagar" : null,
            ];
            return (
              <li key={lancamento.id}>
                <button
                  type="button"
                  className="financas-linha financas-linha--lancamento"
                  onClick={(e) => abrir(lancamento, e.currentTarget)}
                >
                  <span className="financas-placa">
                    <Icone nome={desenho(lancamento)} tamanho={18} />
                  </span>
                  <span className="financas-nome">
                    <span>{lancamento.descricao}</span>
                    <span className="financas-situacao">
                      {detalhes.filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span
                    className={`financas-valor${lancamento.tipo === "entrada" ? " financas-ganho" : ""}`}
                  >
                    <Quantia
                      valor={lancamento.tipo === "saida" ? -lancamento.valor : lancamento.valor}
                      sinal={lancamento.tipo === "entrada"}
                    />
                  </span>
                  <Icone nome="avancar" tamanho={16} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Bloco>
  );
}
