import {
  type DiaCivil,
  type Fuso,
  type Instante,
  intervaloDoDia,
  paredeDe,
  somarDias,
} from "@app/base/tempo";
import { Botao, Icone, type NomeIcone } from "@app/ui";
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import { type Categoria, distribuirHorarios, ocorrenciasNoDia } from "../dominio.ts";
import { feriadoNacional } from "./calendario.ts";
import { Participantes } from "./participantes.tsx";
import {
  categoriaDoHorario,
  diaPorExtenso,
  escreverHora,
  faixaEscrita,
  type HorarioDaSemana,
  minutoDaParede,
  nomesDasCategorias,
  type PosicaoNaSemana,
  type Semana,
} from "./semana.ts";
import type { Vista } from "./visoes.tsx";

const icones: Record<Categoria, NomeIcone> = {
  meetings: "perfil",
  work: "lista",
  study: "capelo",
  personal: "pegadas",
};
const diasCurtos = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" });
const mesesCurtos = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" });
const escala = 64 / 60;
const fimDoDia = 24 * 60;
const meiasHoras = Array.from({ length: 48 }, (_, indice) => indice * 30);
type Trecho = ReturnType<typeof ocorrenciasNoDia<HorarioDaSemana>>[number];

type Abrir = {
  criar: (posicao: PosicaoNaSemana, acionador: HTMLElement) => void;
  abrir: (ocorrencia: HorarioDaSemana, acionador: HTMLElement) => void;
  mover: (ocorrencia: HorarioDaSemana, posicao: PosicaoNaSemana, acionador: HTMLElement) => void;
};

function chave({ event_id, original_date, external }: HorarioDaSemana) {
  return `${event_id}-${external?.original ?? original_date}`;
}

function horaDoTrecho(instante: Instante, dia: DiaCivil, fuso: Fuso) {
  const local = paredeDe(instante, fuso);
  return local.slice(0, 10) > dia ? fimDoDia : minutoDaParede(local);
}

export function LegendaDaAgenda() {
  return (
    <ul className="agenda-legenda" aria-label="Categorias da Agenda">
      {Object.entries(nomesDasCategorias).map(([categoria, nome]) => (
        <li key={categoria} data-categoria={categoria}>
          {nome}
        </li>
      ))}
    </ul>
  );
}

function Compromisso({
  lista = false,
  ocorrencia,
  fuso,
  compacto,
  estilo,
  abrir,
  mover,
  anunciar,
}: {
  ocorrencia: HorarioDaSemana;
  fuso: Fuso;
  lista?: boolean;
  compacto?: boolean;
  estilo?: { topo: string; altura: string; faixa: number; faixas: number };
  abrir: Abrir["abrir"];
  mover: Abrir["mover"];
  anunciar: (texto: string) => void;
}) {
  const [movimento, setMovimento] = useState<{
    posicao: PosicaoNaSemana;
    ocorrencia: HorarioDaSemana;
  } | null>(null);
  const horario = faixaEscrita(ocorrencia, fuso);
  const categoria = categoriaDoHorario(ocorrencia);
  const simultaneo = (estilo?.faixas ?? 1) > 1;
  const local = paredeDe(ocorrencia.starts_at, fuso);
  const dia = local.slice(0, 10) as DiaCivil;
  const diaInteiro = ocorrencia.schedule.time === null;
  const horarioVisivel = (compacto || lista) && !diaInteiro ? horario.slice(0, 5) : horario;

  const dataVisivel = lista ? (
    <time dateTime={dia}>
      {diasCurtos.format(new Date(dia)).replace(".", "")} · {Number(dia.slice(8))}{" "}
      {mesesCurtos.format(new Date(dia)).replace(".", "")}
    </time>
  ) : null;

  function moverPeloTeclado(evento: KeyboardEvent<HTMLButtonElement>) {
    const tecla = evento.key;
    if (ocorrencia.external && (tecla === " " || tecla.startsWith("Arrow"))) return;
    if (tecla === " " && !evento.repeat) {
      evento.preventDefault();
      if (movimento) {
        mover(movimento.ocorrencia, movimento.posicao, evento.currentTarget);
        setMovimento(null);
        anunciar("");
      } else {
        setMovimento({ ocorrencia, posicao: { dia, minuto: minutoDaParede(local) } });
        anunciar(
          `${ocorrencia.title} selecionado. Use as setas para mover, Espaço para confirmar ou Escape para devolver.`,
        );
      }
      return;
    }
    if (movimento && tecla === "Escape") {
      evento.preventDefault();
      setMovimento(null);
      anunciar("Movimento cancelado.");
      return;
    }
    if (movimento && tecla.startsWith("Arrow")) {
      evento.preventDefault();
      const deslocamento = tecla === "ArrowLeft" ? -1 : tecla === "ArrowRight" ? 1 : 0;
      const passo = diaInteiro ? 0 : tecla === "ArrowUp" ? -15 : tecla === "ArrowDown" ? 15 : 0;
      const destino = {
        dia: somarDias(movimento.posicao.dia, deslocamento),
        minuto: Math.min(fimDoDia - 1, Math.max(0, movimento.posicao.minuto + passo)),
      };
      setMovimento({ ...movimento, posicao: destino });
      anunciar(
        `${diaPorExtenso(destino.dia)}${diaInteiro ? "" : `, ${escreverHora(destino.minuto)}`}`,
      );
      return;
    }
    if (!movimento && tecla.startsWith("Arrow")) {
      const regiao = evento.currentTarget.closest("[data-eventos-visiveis]");
      const itens = [
        ...(regiao?.querySelectorAll<HTMLButtonElement>("button.agenda-evento") ?? []),
      ].filter((botao) => botao.getClientRects().length);
      const atual = itens.indexOf(evento.currentTarget);
      const passo = tecla === "ArrowLeft" || tecla === "ArrowUp" ? -1 : 1;
      const proximo = itens[atual + passo];
      if (proximo) {
        evento.preventDefault();
        proximo.focus();
      }
    }
  }

  if (ocorrencia.busy) {
    return (
      <div
        className="agenda-evento agenda-ocupado"
        data-curto={compacto || undefined}
        style={{
          "--agenda-topo": estilo?.topo,
          "--agenda-altura": estilo?.altura,
          "--agenda-faixa": estilo?.faixa,
          "--agenda-faixas": estilo?.faixas,
        }}
      >
        {lista && <Icone nome="permissao" />}
        <strong>{!lista && <Icone nome="permissao" />} Ocupado</strong>
        {dataVisivel}
        <span className="agenda-hora-evento">{horarioVisivel}</span>
      </div>
    );
  }

  const descricao = ocorrencia.has_description ? ", com descrição" : "";
  return (
    <button
      type="button"
      className="agenda-evento"
      // Os blocos coloridos usam a paleta de fundo forte com texto branco nos dois temas.
      data-mc-theme={!lista && ocorrencia.external?.response !== "recusado" ? "claro" : undefined}
      data-categoria={ocorrencia.category}
      data-recusado={ocorrencia.external?.response === "recusado" || undefined}
      data-curto={compacto || undefined}
      data-simultaneo={simultaneo || undefined}
      style={{
        "--agenda-topo": estilo?.topo,
        "--agenda-altura": estilo?.altura,
        "--agenda-faixa": estilo?.faixa,
        "--agenda-faixas": estilo?.faixas,
      }}
      data-movendo={Boolean(movimento) || undefined}
      aria-label={`${ocorrencia.title}, ${horario}, ${lista ? `${diaPorExtenso(dia)}, ` : ""}${categoria}${descricao}${ocorrencia.external ? `, ${ocorrencia.external.response === "sem_resposta" ? "Sem resposta" : ocorrencia.external.response}, ${ocorrencia.external.sources.map((origem) => origem.connection_label).join(", ")}` : ""}`}
      title={`${ocorrencia.title} · ${horario} · ${categoria}${descricao}`}
      aria-keyshortcuts={
        ocorrencia.external ? undefined : "Space ArrowLeft ArrowRight ArrowUp ArrowDown Escape"
      }
      onClick={(evento) => abrir(ocorrencia, evento.currentTarget)}
      onKeyDown={moverPeloTeclado}
      onBlur={() => setMovimento(null)}
    >
      {lista && <Icone nome="calendario" />}
      <strong>
        {!simultaneo && !lista && (
          <Icone nome={ocorrencia.task_id ? "calendario-marcado" : icones[ocorrencia.category]} />
        )}
        {ocorrencia.title}
        {ocorrencia.external?.response === "recusado" && " · Recusado"}
      </strong>
      <span className="agenda-hora-evento">{horarioVisivel}</span>
      {dataVisivel}
      {lista && <Icone nome="avancar" />}
      {ocorrencia.external && !lista && !compacto && (
        <Participantes ocorrencia={ocorrencia} limite={4} />
      )}
      {!compacto && !lista && (
        <span className="agenda-detalhes">
          {categoria}
          {ocorrencia.external &&
            ` · ${ocorrencia.external.response === "sem_resposta" ? "Sem resposta" : ocorrencia.external.response} · ${ocorrencia.external.sources.map((origem) => origem.connection_label).join(", ")}`}
          {ocorrencia.has_description && <Icone nome="lista-simples" />}
        </span>
      )}
    </button>
  );
}

function MaisHorarios({
  trechos,
  rotulo,
  ...props
}: {
  trechos: Trecho[];
  rotulo: string;
} & Pick<Parameters<typeof Compromisso>[0], "fuso" | "abrir" | "mover" | "anunciar">) {
  return (
    <details className="agenda-mais">
      <summary aria-label={`mais ${trechos.length} compromissos, ${rotulo}`}>
        mais {trechos.length}
      </summary>
      <ul>
        {trechos.map(({ ocorrencia }) => (
          <li key={chave(ocorrencia)}>
            <Compromisso ocorrencia={ocorrencia} {...props} />
          </li>
        ))}
      </ul>
    </details>
  );
}

function HorariosDoDia({
  trechos,
  dia,
  fuso,
  ...props
}: {
  trechos: Trecho[];
  dia: DiaCivil;
  fuso: Fuso;
} & Pick<Parameters<typeof Compromisso>[0], "abrir" | "mover" | "anunciar">) {
  const faixas = distribuirHorarios(trechos);
  const ocultas = new Map<number, Trecho[]>();
  let comecoDoGrupo = 0;
  let fimDoGrupo = "";
  for (const faixa of faixas) {
    if (faixa.inicio >= fimDoGrupo) comecoDoGrupo = horaDoTrecho(faixa.inicio, dia, fuso);
    if (faixa.fim > fimDoGrupo) fimDoGrupo = faixa.fim;
    if (faixa.coluna !== null) continue;
    const grupo = ocultas.get(comecoDoGrupo) ?? [];
    grupo.push(faixa);
    ocultas.set(comecoDoGrupo, grupo);
  }
  return (
    <>
      {faixas.map(({ ocorrencia, inicio, fim, coluna, colunas }, indice) => {
        if (coluna === null) return null;
        const comeco = horaDoTrecho(inicio, dia, fuso);
        const vizinho = faixas.slice(indice + 1).find((faixa) => faixa.coluna === coluna);
        const disponivel =
          (vizinho ? horaDoTrecho(vizinho.inicio, dia, fuso) - comeco : fimDoDia - comeco) * escala;
        const duracao = (horaDoTrecho(fim, dia, fuso) - comeco) * escala;
        const altura = Math.max(1, Math.min(disponivel, Math.max(24, duracao - 4)));
        return (
          <Compromisso
            key={chave(ocorrencia)}
            ocorrencia={ocorrencia}
            fuso={fuso}
            compacto={altura < 42}
            estilo={{
              topo: `${comeco * escala}px`,
              altura: `${altura}px`,
              faixa: coluna,
              faixas: colunas,
            }}
            {...props}
          />
        );
      })}
      {[...ocultas].map(([minuto, grupo]) => (
        <div
          key={minuto}
          className="agenda-sobrepostos"
          style={{ "--agenda-topo": `${minuto * escala}px` }}
        >
          <MaisHorarios trechos={grupo} rotulo={escreverHora(minuto)} fuso={fuso} {...props} />
        </div>
      ))}
    </>
  );
}

export function GradeDaSemana({
  dados,
  agora,
  vista,
  selecionado,
  abrirDia,
  semContas,
  selecionar,
  feriados,
  criar,
  abrir,
  mover,
}: Abrir & {
  dados: Semana;
  agora: Instante;
  vista: Vista;
  selecionado: DiaCivil;
  abrirDia: () => void;
  semContas: boolean;
  selecionar: (dia: DiaCivil) => void;
  feriados: boolean;
}) {
  const rolagem = useRef<HTMLDivElement>(null);
  const grade = useRef<HTMLDivElement>(null);
  const [aviso, anunciar] = useState("");
  const [foco, setFoco] = useState({ coluna: 0, linha: 16 });
  const semanal = vista === "Semana";
  const dias = semanal
    ? Array.from({ length: 7 }, (_, indice) => somarDias(dados.starts_on, indice))
    : [selecionado];
  const festas = dias.map((data) => (feriados ? feriadoNacional(data) : undefined));
  const trechos = dias.map((dia) => ocorrenciasNoDia(dados.occurrences, dia, dados.time_zone));
  const trechosInteiros = trechos.map((dia) =>
    dia.filter(({ ocorrencia }) => ocorrencia.schedule.time === null),
  );
  const paredeAtual = paredeDe(agora, dados.time_zone);
  const hoje = paredeAtual.slice(0, 10);
  const primeiro = trechos.flatMap((dia, indice) =>
    dia
      .filter(
        ({ ocorrencia, inicio }) =>
          ocorrencia.schedule.time !== null && ocorrencia.starts_at === inicio,
      )
      .map(({ inicio }) => horaDoTrecho(inicio, dias[indice] ?? selecionado, dados.time_zone)),
  );
  const inicioDaRolagem = Math.min(480, ...primeiro);
  const semana = semanal ? dados.starts_on : selecionado;
  const ultimaSemana = useRef<DiaCivil | null>(null);
  useLayoutEffect(() => {
    const elemento = rolagem.current;
    if (!elemento) return;
    const aoMostrar = () => {
      if (!elemento.clientHeight) {
        ultimaSemana.current = null;
      } else if (ultimaSemana.current !== semana) {
        ultimaSemana.current = semana;
        elemento.scrollTop = inicioDaRolagem * escala;
      }
    };
    aoMostrar();
    const tamanho = new ResizeObserver(aoMostrar);
    tamanho.observe(elemento);
    return () => tamanho.disconnect();
  }, [semana, inicioDaRolagem]);

  const props = { fuso: dados.time_zone, abrir, mover, anunciar };
  // Nem toda semana mantém o mesmo deslocamento em relação a UTC.
  const formatoFuso = new Intl.DateTimeFormat("en", {
    timeZone: dados.time_zone,
    timeZoneName: "shortOffset",
  });
  const fusoEm = (instante: number) =>
    formatoFuso
      .formatToParts(instante)
      .find(({ type }) => type === "timeZoneName")
      ?.value.replace("GMT", "UTC");
  const primeiroFuso = fusoEm(Date.parse(intervaloDoDia(semana, dados.time_zone).inicio));
  const ultimoFuso = fusoEm(
    Date.parse(
      intervaloDoDia(semanal ? dados.ends_before : somarDias(selecionado, 1), dados.time_zone)
        .inicio,
    ) - 1,
  );
  const deslocamento =
    primeiroFuso === ultimoFuso ? primeiroFuso : `${primeiroFuso} → ${ultimoFuso}`;

  function andarPelosHorarios(
    evento: KeyboardEvent<HTMLButtonElement>,
    coluna: number,
    linhaAtual: number,
  ) {
    const tecla = evento.key;
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(tecla)) return;
    evento.preventDefault();
    const dia = Math.min(
      dias.length - 1,
      Math.max(0, coluna + (tecla === "ArrowLeft" ? -1 : tecla === "ArrowRight" ? 1 : 0)),
    );
    const hora = Math.min(
      47,
      Math.max(0, linhaAtual + (tecla === "ArrowUp" ? -1 : tecla === "ArrowDown" ? 1 : 0)),
    );
    grade.current?.querySelector<HTMLButtonElement>(`[data-horario="${dia}-${hora}"]`)?.focus();
  }

  const lista = semanal
    ? dados.occurrences
    : (trechos[0] ?? []).map(({ ocorrencia }) => ocorrencia);
  const porDia = (
    <section className="agenda-dia" aria-label="Compromissos por dia" data-eventos-visiveis>
      {lista.map((ocorrencia) => (
        <Compromisso key={chave(ocorrencia)} lista ocorrencia={ocorrencia} {...props} />
      ))}
    </section>
  );
  const anuncio = (
    <p className="leitor" aria-live="polite">
      {aviso}
    </p>
  );
  if (vista === "Mês")
    return (
      <div className="agenda-resumo-do-mes">
        {anuncio}
        <div className="agenda-mini-topo">
          <h3>{diaPorExtenso(selecionado)}</h3>
          <Botao variante="texto" onClick={abrirDia}>
            Abrir dia <Icone nome="avancar" tamanho={14} />
          </Botao>
        </div>
        {festas[0] ? (
          <p>{festas[0]}</p>
        ) : (
          !semContas && lista.length === 0 && <p>Nenhum compromisso neste dia.</p>
        )}
        {porDia}
      </div>
    );
  const cabecalho = dias.map((dia, indice) => (
    <button
      type="button"
      key={dia}
      aria-label={[`Selecionar ${diaPorExtenso(dia)}`, festas[indice]].filter(Boolean).join(", ")}
      title={festas[indice]}
      aria-pressed={dia === selecionado}
      aria-current={dia === hoje ? "date" : undefined}
      onClick={() => selecionar(dia)}
    >
      <time dateTime={dia}>
        <span>{diasCurtos.format(new Date(dia)).replace(".", "")}</span>
        <strong>{Number(dia.slice(8))}</strong>
      </time>
      {festas[indice] && <span className="agenda-dia-feriado">{festas[indice]}</span>}
    </button>
  ));
  return (
    <>
      {anuncio}
      <section
        className="agenda-grade"
        data-diaria={!semanal || undefined}
        aria-label={semanal ? "Grade semanal" : "Grade diária"}
        ref={grade}
        data-eventos-visiveis
      >
        <div className="agenda-grade-cabecalho">
          <span className="agenda-grade-relogio">
            <span className="leitor">Horários em {dados.time_zone}. </span>
            {deslocamento}
          </span>
          {cabecalho}
        </div>
        {trechosInteiros.some((lista) => lista.length > 0) && (
          <div className="agenda-faixa-inteira">
            <span>Dia inteiro</span>
            {trechosInteiros.map((lista, indice) => (
              <div key={dias[indice]}>
                {lista.slice(0, lista.length > 3 ? 2 : 3).map(({ ocorrencia }) => (
                  <Compromisso
                    key={chave(ocorrencia)}
                    ocorrencia={ocorrencia}
                    compacto
                    {...props}
                  />
                ))}
                {lista.length > 3 && (
                  <MaisHorarios trechos={lista.slice(2)} rotulo="dia inteiro" {...props} />
                )}
              </div>
            ))}
          </div>
        )}
        <div className="agenda-grade-rolagem" ref={rolagem}>
          <div className="agenda-grade-corpo">
            <div className="agenda-horas" aria-hidden="true">
              {meiasHoras
                .filter((minuto) => minuto % 60 === 0)
                .map((minuto) => (
                  <span key={minuto}>{escreverHora(minuto)}</span>
                ))}
            </div>
            {dias.map((dia, coluna) => (
              <div key={dia} className="agenda-coluna-do-dia" data-hoje={dia === hoje || undefined}>
                {meiasHoras.map((minuto, indice) => (
                  <button
                    key={minuto}
                    type="button"
                    className="agenda-horario-livre"
                    data-horario={`${coluna}-${indice}`}
                    aria-label={`Criar evento às ${escreverHora(minuto)}, ${diaPorExtenso(dia)}`}
                    tabIndex={
                      (!semanal || foco.coluna === coluna) && foco.linha === indice ? 0 : -1
                    }
                    onFocus={() => setFoco({ coluna, linha: indice })}
                    onKeyDown={(evento) => andarPelosHorarios(evento, coluna, indice)}
                    onClick={(evento) => criar({ dia, minuto }, evento.currentTarget)}
                  />
                ))}
                {dia === hoje && (
                  <div
                    className="agenda-agora"
                    aria-hidden="true"
                    style={{ "--agenda-topo": `${minutoDaParede(paredeAtual) * escala}px` }}
                  />
                )}
                <HorariosDoDia trechos={trechos[coluna] ?? []} dia={dia} {...props} />
              </div>
            ))}
          </div>
        </div>
      </section>
      {semanal && (
        <div className="agenda-lista-estreita">
          <div className="agenda-grade-cabecalho">{cabecalho}</div>
          {festas.map(
            (nome, i) =>
              nome && (
                <p key={nome}>
                  {diasCurtos.format(new Date(dias[i] ?? selecionado))} · {nome}
                </p>
              ),
          )}
          {porDia}
        </div>
      )}
    </>
  );
}
