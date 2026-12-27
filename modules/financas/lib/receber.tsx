/** A previsão do mês: o que se espera receber e pagar, à parte do que já aconteceu. */
import { Bloco } from "@app/ui";
import type { PrevisaoLida } from "../contrato.ts";
import { Linhas } from "./linha.tsx";
import { Coberto, Quantia } from "./quantia.tsx";
import { nomeDoMes } from "./textos.ts";

export function Previsao({
  dados,
  abrir,
}: {
  dados: PrevisaoLida;
  abrir: (id: string, acionador: HTMLElement) => void;
}) {
  const rotulo = `Previsão de ${nomeDoMes(dados.mes)}`;
  return (
    <Bloco titulo={rotulo} icone="calendar-days" className="financas-do-mes">
      {dados.oculto ? (
        <Coberto />
      ) : (
        <>
          <p>É previsão: não entra no saldo nem no resultado antes de acontecer.</p>
          <h4>A receber</h4>
          {dados.receber.length ? (
            <Linhas
              contas={dados.receber}
              hoje={dados.hoje}
              abrir={abrir}
              rotulo="A receber"
              receber
            />
          ) : (
            <p>Nenhum valor a receber neste mês.</p>
          )}
          <p className="financas-total">
            <span>Falta receber</span>
            <strong>
              <Quantia valor={dados.aReceber} />
            </strong>
          </p>
          <p className="financas-total">
            <span>Falta pagar, com as vencidas</span>
            <strong>
              <Quantia valor={dados.aPagar} />
            </strong>
          </p>
        </>
      )}
    </Bloco>
  );
}
