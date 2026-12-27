/** Uma conta a pagar na lista do mês e no Painel: dia, nome, situação e valor. */
import { Icone } from "@app/ui";
import type { LinhaDaConta } from "../contrato.ts";
import { Quantia } from "./quantia.tsx";
import { diaDoMes, mesAbreviado, situacao } from "./textos.ts";

export function Linhas({
  contas,
  hoje,
  abrir,
  rotulo,
  receber = false,
}: {
  contas: readonly LinhaDaConta[];
  hoje: string;
  abrir: (id: string, acionador: HTMLElement) => void;
  rotulo: string;
  receber?: boolean;
}) {
  return (
    <ul className="financas-linhas" aria-label={rotulo}>
      {contas.map((conta) => {
        const { tom, texto } = situacao(conta, hoje, receber);
        return (
          <li key={conta.id}>
            <button
              type="button"
              className={`financas-linha financas-linha--${tom}`}
              onClick={(evento) => abrir(conta.id, evento.currentTarget)}
            >
              <span className="financas-data">
                <span>{mesAbreviado(conta.vencimento).toUpperCase()}</span>
                <strong>{diaDoMes(conta.vencimento)}</strong>
              </span>
              <span className="financas-nome">
                <span>{conta.nome}</span>
                <span className="financas-situacao">
                  <Icone nome={tom === "paga" ? "concluido" : "sino"} tamanho={14} />
                  {texto}
                </span>
              </span>
              <span className="financas-valor">
                <Quantia valor={conta.valor} />
              </span>
              <Icone nome="avancar" tamanho={16} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
