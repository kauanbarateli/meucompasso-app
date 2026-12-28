/** Detalhes e ações dos cartões; os totais aparecem no resumo do mês. */
import { formatarReais } from "@app/base/dinheiro";
import { Botao, Icone } from "@app/ui";
import type { CartaoLido, CartoesLidos } from "../contrato.ts";
import { dataPorExtenso, nomeDoMes } from "./textos.ts";

export type AbrirDoCartao =
  | { de: "cartao"; cartao: CartaoLido | null }
  | { de: "compra"; cartao: string | null }
  | { de: "faturas"; cartao: CartaoLido };

function fraseDaProxima({ proxima }: CartaoLido, { hoje, oculto }: CartoesLidos) {
  if (oculto) return "Valores ocultos";
  if (!proxima) return "Nada em aberto";
  const vence = proxima.vence < hoje ? "venceu em" : "vence em";
  const vencidas = proxima.vencidas
    ? `, mais ${formatarReais(proxima.vencidas)} de faturas vencidas`
    : "";
  return `Fatura de ${nomeDoMes(proxima.mes)}, ${vence} ${dataPorExtenso(proxima.vence)}: ${formatarReais(proxima.aberto ?? 0)}${vencidas}`;
}

/** De que cartão e de que mês é o desconto. */
function fraseDoDesconto({ cartoes, oculto }: CartoesLidos) {
  if (oculto) return "Mostre os valores para ver o saldo.";
  const com = cartoes.flatMap(({ nome, proxima }) =>
    proxima ? [`${nome} (${nomeDoMes(proxima.mes)}${proxima.vencidas ? " e vencidas" : ""})`] : [],
  );
  return com.length
    ? `Desconta o que falta da próxima fatura: ${com.join(", ")}.`
    : "Nenhuma fatura em aberto.";
}

export function Cartoes({
  lido,
  falhou,
  reler,
  abrir,
}: {
  lido?: CartoesLidos | undefined;
  falhou: boolean;
  reler: () => void;
  abrir: (janela: AbrirDoCartao, acionador: HTMLElement) => void;
}) {
  if (falhou) {
    return (
      <section className="bloco" aria-label="Cartões" role="alert">
        <p>Não foi possível carregar os cartões.</p>
        <Botao variante="contorno" onClick={reler}>
          Tentar de novo
        </Botao>
      </section>
    );
  }
  // Sem cartão, não há faixa.
  if (!lido?.cartoes.length) return null;
  return (
    <section className="bloco cartoes-faixa" aria-label="Cartões">
      <div>
        <h3>
          <Icone nome="credit-card" tamanho={16} /> Cartões
        </h3>
        <ul className="cartoes-lista">
          {lido.cartoes.map((cartao) => (
            <li key={cartao.id}>
              <strong>{cartao.nome}</strong>
              <span>{fraseDaProxima(cartao, lido)}</span>
              {cartao.credito ? (
                <span>Crédito para a próxima fatura: {formatarReais(cartao.credito)}</span>
              ) : null}
              <span className="cartoes-acoes">
                <Botao
                  variante="suave"
                  aria-label={`Ver faturas de ${cartao.nome}`}
                  onClick={(e) => abrir({ de: "faturas", cartao }, e.currentTarget)}
                >
                  Ver faturas
                </Botao>
                <Botao
                  variante="texto"
                  aria-label={`Editar o cartão ${cartao.nome}`}
                  onClick={(e) => abrir({ de: "cartao", cartao }, e.currentTarget)}
                >
                  Editar
                </Botao>
              </span>
            </li>
          ))}
        </ul>
        <Botao
          variante="suave"
          onClick={(e) => abrir({ de: "compra", cartao: null }, e.currentTarget)}
        >
          Compra no cartão
        </Botao>
      </div>
      <div>
        <p className="cartoes-apoio">{fraseDoDesconto(lido)}</p>
      </div>
    </section>
  );
}
