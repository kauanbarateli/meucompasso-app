import { Botao, Icone } from "@app/ui";
import type { MouseEventHandler, ReactNode } from "react";
import type { LivroLido } from "../contrato.ts";
import { CapaImpressa } from "./capa-impressa.tsx";

const numero = new Intl.NumberFormat("pt-BR");
const percentual = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

const dataCurta = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "UTC",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

export const mostrarNumero = (valor: number) => numero.format(valor);
export const mostrarDiaDoRegistro = (dia: string) =>
  dataCurta.format(new Date(`${dia}T00:00:00.000Z`));

export function mostrarMinutos(minutos: number) {
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  if (horas === 0) return `${mostrarNumero(minutos)} min`;
  return `${mostrarNumero(horas)}h${resto ? ` ${mostrarNumero(resto)} min` : ""}`;
}

export function Capa({ livro }: { livro: LivroLido }) {
  const cor = Number.parseInt(livro.id.slice(-4), 16) % 6;
  return (
    <span className="biblioteca-capa" data-cor={cor} aria-hidden="true">
      <span>{livro.title}</span>
      {livro.author && <small>{livro.author}</small>}
    </span>
  );
}

export function LivroAtual({
  livro,
  pequeno = false,
  detalhes = false,
  registrar,
  acaoExtra,
}: {
  livro: LivroLido;
  acaoExtra?: ReactNode;
  pequeno?: boolean;
  detalhes?: boolean;
  registrar: MouseEventHandler<HTMLButtonElement>;
}) {
  const { pagina, percentual: fracao, minutos, lido } = livro.progresso;
  const total = livro.page_count;
  const posicao = lido
    ? "Lido"
    : pagina === null
      ? null
      : (pequeno ? "Pág. " : "Página ") +
        mostrarNumero(pagina) +
        (total === null ? "" : ` de ${mostrarNumero(total)}`);
  return (
    <div className={pequeno ? "biblioteca-livro biblioteca-livro--painel" : "biblioteca-livro"}>
      {(pequeno || detalhes) && (
        <button
          className="biblioteca-botao-capa"
          type="button"
          aria-label={`Registrar leitura de ${livro.title}`}
          onClick={registrar}
        >
          {pequeno ? <Capa livro={livro} /> : <CapaImpressa livro={livro} />}
        </button>
      )}
      <div className="biblioteca-livro-dados">
        <p className="biblioteca-livro-titulo">{livro.title}</p>
        {livro.author && <p className="biblioteca-livro-autor">{livro.author}</p>}
        {livro.edition && !pequeno && <p className="biblioteca-livro-edicao">{livro.edition}</p>}
        <div className="biblioteca-medidas">
          {(posicao || (!pequeno && fracao !== null)) && (
            <div className="biblioteca-posicao">
              {posicao && <span>{posicao}</span>}
              {fracao !== null && <strong>{`${percentual.format(fracao)}%`}</strong>}
            </div>
          )}
          {fracao !== null && (
            <progress aria-label="Progresso de leitura" value={fracao} max={100} />
          )}
          {(minutos > 0 || pagina === null) && (
            <p className="biblioteca-minutos">
              {!pequeno && <Icone nome="relogio-leitura" tamanho={16} />}
              {mostrarMinutos(minutos) + (pequeno ? " lidos" : " de leitura")}
            </p>
          )}
        </div>
        {!detalhes && (
          <div className="biblioteca-acoes-leitura">
            <Botao
              variante={pequeno ? "suave" : "contorno"}
              className="biblioteca-registrar"
              onClick={registrar}
            >
              <Icone nome={pequeno ? "biblioteca" : "mais"} tamanho={16} /> Registrar leitura
            </Botao>
            {acaoExtra}
          </div>
        )}
      </div>
    </div>
  );
}
