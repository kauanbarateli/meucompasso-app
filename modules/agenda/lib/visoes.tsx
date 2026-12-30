import { type DiaCivil, somarDias } from "@app/base/tempo";
import { Botao, Grupo, Icone } from "@app/ui";
import type { KeyboardEvent } from "react";
import { diasDoMes, feriadoNacional, mudarMes, type ResumoDaAgenda } from "./calendario.ts";
import { diaCurto, diaPorExtenso, faixaEscrita, mesDaSemana } from "./semana.ts";

export type Vista = "Mês" | "Semana" | "Dia";
type Navegar = (dia: DiaCivil, foco: string) => void;

const semanaCurta = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

export function Calendario({
  resumo,
  dia,
  selecionar,
  feriados,
  mini = false,
}: {
  resumo: ResumoDaAgenda;
  dia: DiaCivil;
  selecionar: Navegar;
  feriados: boolean;
  mini?: boolean;
}) {
  const dias = diasDoMes(dia);
  const parcial = !mini && dias.some((data) => !resumo.disponivel(data));
  const foco = mini ? "mini" : "mes";
  function mover(evento: KeyboardEvent<HTMLButtonElement>, data: DiaCivil) {
    const passo: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const quantidade = passo[evento.key];
    if (quantidade === undefined) return;
    evento.preventDefault();
    selecionar(somarDias(data, quantidade), foco);
  }
  return (
    <section
      className={mini ? "agenda-mini" : "agenda-mes"}
      aria-label={mini ? "Minicalendário" : "Calendário mensal"}
    >
      {mini && (
        <div className="agenda-mini-topo">
          <h2>{mesDaSemana(dia)}</h2>
          <Botao
            variante="texto"
            className="botao-icone"
            aria-label="Mês anterior no minicalendário"
            data-foco-agenda="mini-voltar"
            onClick={() => selecionar(mudarMes(dia, -1), "mini-voltar")}
          >
            <Icone nome="voltar" tamanho={16} />
          </Botao>
          <Botao
            variante="texto"
            className="botao-icone"
            aria-label="Próximo mês no minicalendário"
            data-foco-agenda="mini-avancar"
            onClick={() => selecionar(mudarMes(dia, 1), "mini-avancar")}
          >
            <Icone nome="avancar" tamanho={16} />
          </Botao>
        </div>
      )}
      {parcial && (
        <p className="agenda-cobertura">
          Selecione uma data para ver os compromissos daquela semana.
        </p>
      )}
      <div className="agenda-datas">
        {semanaCurta.map((nome) => (
          <span key={nome} aria-hidden="true">
            {nome}
          </span>
        ))}
        {dias.map((data) => {
          const naSemana = resumo.naSemana(data);
          const feriado = feriados ? feriadoNacional(data) : undefined;
          const quantidade = mini ? undefined : resumo.quantidade(data);
          const nome = mini && naSemana ? diaPorExtenso(data) : `Selecionar ${diaPorExtenso(data)}`;
          const total =
            quantidade === undefined
              ? "Abrir a semana para ver compromissos"
              : quantidade === 1
                ? "1 compromisso"
                : `${quantidade} compromissos`;
          return (
            <button
              key={data}
              type="button"
              tabIndex={data === dia ? 0 : -1}
              aria-current={data === resumo.hoje ? "date" : undefined}
              aria-pressed={data === dia}
              aria-label={[nome, feriado, mini ? null : total].filter(Boolean).join(", ")}
              title={
                !mini && quantidade === undefined
                  ? [feriado, total].filter(Boolean).join(" · ")
                  : feriado
              }
              data-semana={naSemana || undefined}
              data-adjacente={data.slice(0, 7) !== dia.slice(0, 7) || undefined}
              data-foco-agenda={data === dia ? foco : undefined}
              onKeyDown={(e) => mover(e, data)}
              onClick={() => selecionar(data, foco)}
            >
              <time dateTime={data}>{Number(data.slice(8))}</time>
              {feriado && <span className="agenda-feriado">{feriado}</span>}
              {quantidade !== undefined && quantidade > 0 && (
                <span className="agenda-total">{quantidade}</span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function Hoje({ resumo, ver }: { resumo: ResumoDaAgenda; ver: () => void }) {
  const { proximos } = resumo;
  if (!proximos)
    return (
      <section className="agenda-hoje" aria-label="Hoje">
        <Botao variante="texto" onClick={ver}>
          <Icone nome="voltar" tamanho={14} />
          Voltar a hoje
        </Botao>
      </section>
    );
  return (
    <section className="agenda-hoje" aria-label="Próximos compromissos de hoje">
      <div className="agenda-mini-topo">
        <h2>Hoje</h2>
        <Botao variante="texto" onClick={ver}>
          Ver dia
          <Icone nome="avancar" tamanho={14} />
        </Botao>
      </div>
      {proximos.length ? (
        <ol>
          {proximos.map(({ ocorrencia }) => (
            <li
              key={`${ocorrencia.event_id}-${ocorrencia.external?.original ?? ocorrencia.original_date}`}
              data-categoria={ocorrencia.busy ? undefined : ocorrencia.category}
            >
              <span title={ocorrencia.title}>{ocorrencia.title}</span>
              <span>{faixaEscrita(ocorrencia, resumo.fuso)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p>
          {resumo.limitado
            ? "Nenhum próximo horário entre os exibidos."
            : "Sem outros compromissos hoje."}
        </p>
      )}
    </section>
  );
}

const legendas = {
  Dia: ["Dia anterior", "Próximo dia"],
  Semana: ["Semana anterior", "Próxima semana"],
  Mês: ["Mês anterior", "Próximo mês"],
} as const;

export function NavegacaoDaAgenda({
  dia,
  hoje,
  vista,
  selecionar,
  mudarVista,
  intervalo,
}: {
  dia: DiaCivil;
  hoje: DiaCivil;
  vista: Vista;
  selecionar: Navegar;
  mudarVista: (vista: Vista) => void;
  intervalo: string;
}) {
  const [anterior, proxima] = legendas[vista];
  const deslocar = (passo: 1 | -1) =>
    selecionar(
      vista === "Mês" ? mudarMes(dia, passo) : somarDias(dia, passo * (vista === "Semana" ? 7 : 1)),
      passo === 1 ? "avancar" : "voltar",
    );
  return (
    <div className="agenda-barra">
      <div aria-live="polite" aria-atomic="true">
        <h2>{mesDaSemana(dia)}</h2>
        <p>
          {vista === "Dia"
            ? diaCurto(dia)
            : vista === "Mês"
              ? `Compromissos de ${intervalo}`
              : intervalo}
        </p>
      </div>
      <div className="agenda-navegacao">
        <Botao
          variante="texto"
          aria-label={anterior}
          data-foco-agenda="voltar"
          onClick={() => deslocar(-1)}
        >
          <Icone nome="voltar" />
        </Botao>
        <Botao variante="texto" data-foco-agenda="hoje" onClick={() => selecionar(hoje, "hoje")}>
          Hoje
        </Botao>
        <Botao
          variante="texto"
          aria-label={proxima}
          data-foco-agenda="avancar"
          onClick={() => deslocar(1)}
        >
          <Icone nome="avancar" />
        </Botao>
      </div>
      <Grupo className="agenda-vistas" aria-label="Vista da Agenda">
        {(["Mês", "Semana", "Dia"] as const).map((nome) => (
          <Botao
            variante="texto"
            key={nome}
            aria-pressed={vista === nome}
            data-foco-agenda={nome}
            onClick={() => mudarVista(nome)}
          >
            {nome}
          </Botao>
        ))}
      </Grupo>
    </div>
  );
}
