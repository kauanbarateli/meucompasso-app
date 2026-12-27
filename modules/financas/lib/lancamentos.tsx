/** O resumo do mês e a lista dos lançamentos. */
import { Bloco, Botao, Icone, type NomeIcone } from "@app/ui";
import type { ExtratoLido, LancamentoLido } from "../contrato.ts";
import { ROTULOS_DAS_CATEGORIAS } from "../dominio.ts";
import { Coberto, Quantia } from "./quantia.tsx";
import { diaCurto, nomeDoMes } from "./textos.ts";
import { BotaoDeValores } from "./valores.tsx";

export function Resumo({
  extrato,
  aPagar,
  aoMudar,
  adicionarBanco,
  editarBanco,
}: {
  extrato: ExtratoLido;
  aPagar: number | null;
  aoMudar: (oculto: boolean) => void;
  adicionarBanco: (acionador: HTMLElement) => void;
  editarBanco: (id: string, acionador: HTMLElement) => void;
}) {
  const { resultado, oculto } = extrato;
  const mes = nomeDoMes(extrato.mes);
  return (
    <section className="bloco financas-resumo" aria-label="Resumo do mês">
      <header className="financas-resumo-acao">
        <BotaoDeValores oculto={oculto} versao={extrato.versaoDaPreferencia} aoMudar={aoMudar} />
      </header>
      <div>
        <h3>Saldo em contas</h3>
        {/* Três estados: sem saldo, zero e oculto. */}
        <p className="financas-grande">
          {extrato.temContasBancarias ? <Quantia valor={extrato.saldo} /> : "Sem saldo"}
        </p>
        <ul className="financas-bancos">
          {extrato.contasBancarias.map((conta) => (
            <li key={conta.id}>
              <Botao variante="texto" onClick={(e) => editarBanco(conta.id, e.currentTarget)}>
                {conta.nome}: <Quantia valor={conta.saldo} />
              </Botao>
            </li>
          ))}
        </ul>
        <Botao variante="suave" onClick={(e) => adicionarBanco(e.currentTarget)}>
          Adicionar conta bancária
        </Botao>
      </div>
      <div>
        <h3>Resultado de {mes}</h3>
        <p className={`financas-grande${!oculto && (resultado ?? 0) > 0 ? " financas-ganho" : ""}`}>
          <Quantia valor={resultado} sinal />
        </p>
      </div>
      <div>
        <h3>A pagar em {mes}</h3>
        <p className="financas-grande">
          <Quantia valor={aPagar} />
        </p>
      </div>
    </section>
  );
}

function desenho(lancamento: LancamentoLido): NomeIcone {
  if (lancamento.tipo === "transferencia") return "transferencia";
  if (lancamento.tipo === "entrada") return "entrada";
  if (lancamento.categoria === "alimentacao") return "talheres";
  return lancamento.categoria === "educacao" ? "capelo" : "recibo";
}

export function Lancamentos({
  extrato,
  novo,
  importar,
  abrir,
}: {
  extrato: ExtratoLido;
  novo: (acionador: HTMLElement) => void;
  importar: (acionador: HTMLElement) => void;
  abrir: (lancamento: LancamentoLido, acionador: HTMLElement) => void;
}) {
  const banco = new Map(extrato.contasBancarias.map(({ id, nome }) => [id, nome]));
  return (
    <Bloco
      titulo="Lançamentos"
      icone="recibo"
      className="financas-lancamentos"
      acao={
        <>
          <Botao variante="suave" onClick={(e) => importar(e.currentTarget)}>
            Importar extrato
          </Botao>
          <Botao variante="suave" onClick={(e) => novo(e.currentTarget)}>
            Novo lançamento
          </Botao>
        </>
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
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Bloco>
  );
}
