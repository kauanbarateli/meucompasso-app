/** A tabela continua sendo uma tabela quando a grade estreita empilha as linhas. */
// biome-ignore-all lint/a11y/noRedundantRoles: o navegador pode perder os papéis ao aplicar display grid.
import { type DiaCivil, somarDias } from "@app/base/tempo";
import { useCliente } from "@app/cliente/interface";
import { Botao, Icone } from "@app/ui";
import { useState } from "react";
import {
  diasDaSemana,
  diasEm,
  type HabitoNaRotina,
  type LinhasDaRotina,
  montarSemana,
  origemDoDia,
  type Rotina,
  sequencia,
} from "../dominio.ts";
import { Setas } from "./calendario.tsx";
import {
  CaixaDoDia,
  IconeDoHabito,
  LegendaDoEstudo,
  LegendaDosDias,
  type Marcar,
} from "./pecas.tsx";
import { JanelaDaRotina } from "./personagem.tsx";
import {
  comecaEm,
  diaAbreviado,
  intervaloDaSemana,
  metaDita,
  nomeDoDia,
  numeroDoDia,
  registros,
  textoDaSequencia,
} from "./textos.ts";

function historico(rotina: Rotina, linhas: LinhasDaRotina, segunda: DiaCivil): HabitoNaRotina[] {
  const domingo = somarDias(segunda, 6);
  return rotina.habitos.flatMap((h) => {
    const linha = linhas.habitos.find((l) => l.id === h.id);
    if (!linha || linha.inicio > domingo) return [];
    const manuais = new Set(linha.marcas);
    const estudo = new Set(linha.estudo);
    const conjunto = { ...linha, marcas: new Set([...manuais, ...estudo]) };
    const semana = montarSemana(conjunto, segunda, rotina.hoje);
    const dias = semana.dias.map((d) => {
      const origem = origemDoDia(manuais, estudo, d.dia);
      return origem ? { ...d, origem } : d;
    });
    return [
      {
        ...h,
        ...semana,
        dias,
        escolhidos: diasEm(linha, segunda),
        pausado: semana.resultado === "pausada",
        sequencia: sequencia(conjunto, domingo),
      },
    ];
  });
}
function quantidade(h: HabitoNaRotina) {
  const aMais = h.extras;
  return (
    <span className="habito-contagem">
      {h.resultado === "pausada" ? (
        "Pausado"
      ) : h.resultado === "por_comecar" ? (
        "Ainda não começou"
      ) : (
        <>
          <span>
            {Math.min(h.feitas, h.meta)} de {h.meta}
            {h.resultado === "cumprida" && <Icone nome="marcado" tamanho={16} />}
          </span>
          {aMais > 0 && (
            <small>
              +{aMais} {aMais === 1 ? "extra" : "extras"}
            </small>
          )}
        </>
      )}
    </span>
  );
}

export function Semana({
  rotina,
  linhas,
  segunda,
  ir,
  marcar,
  editar,
  semInternet,
}: {
  rotina: Rotina;
  linhas: LinhasDaRotina;
  segunda: DiaCivil;
  ir: (dia: DiaCivil) => void;
  marcar: Marcar;
  editar: (habito: HabitoNaRotina, acionador: HTMLElement) => void;
  semInternet: string | undefined;
}) {
  const [rever, abrir] = useState<HTMLElement | null>(null);
  const [estudo, explicar] = useState<{
    alvo: HTMLElement;
    dia: DiaCivil;
    habito: HabitoNaRotina;
  } | null>(null);
  const { navegacao } = useCliente();
  const atual = segunda === rotina.segunda;
  const dias = diasDaSemana(segunda);
  const lista = atual ? rotina.habitos : historico(rotina, linhas, segunda);
  const avaliados = lista.filter((h) => h.resultado !== "pausada" && h.resultado !== "por_comecar");
  const cumpridas = avaliados.filter((h) => h.resultado === "cumprida").length;
  const metas = `${cumpridas} de ${avaliados.length} ${avaliados.length === 1 ? "meta cumprida" : "metas cumpridas"}`;
  const extrasDaSemana = lista.reduce((n, h) => n + h.extras, 0);
  const quantidadeDaSemana = lista.reduce((n, h) => n + Math.min(h.feitas, h.meta) + h.extras, 0);
  const periodo = intervaloDaSemana(dias);
  return (
    <section className="habitos-rotina">
      <div className="habito-tarja">
        <h2 tabIndex={-1}>{atual ? "Esta semana" : `Semana de ${periodo}`}</h2>
        {!atual && (
          <button type="button" className="habito-link" onClick={() => ir(rotina.segunda)}>
            Hoje
          </button>
        )}
        <Setas
          periodo="semana"
          rotulo={atual ? periodo : undefined}
          anterior={() => ir(somarDias(segunda, -7))}
          proximo={atual ? undefined : () => ir(somarDias(segunda, 7))}
        />
      </div>
      <div className="habito-papel">
        {atual && (
          <span className="leitor">
            {rotina.marcadosHoje} de {rotina.habitosHoje}{" "}
            {rotina.habitosHoje === 1 ? "hábito" : "hábitos"} hoje
          </span>
        )}
        {lista.length === 0 ? (
          <p>Nenhum hábito nesta semana.</p>
        ) : (
          <table role="table" className="habitos-tabela" aria-label="Rotina da semana">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col" className="habitos-coluna-nome">
                  Hábito
                </th>
                {dias.map((d) => (
                  <th
                    key={d}
                    role="columnheader"
                    scope="col"
                    aria-current={d === rotina.hoje ? "date" : undefined}
                  >
                    {d === rotina.hoje ? "Hoje" : diaAbreviado(d)}
                    <span className="habitos-numero">{numeroDoDia(d)}</span>
                  </th>
                ))}
                <th role="columnheader" scope="col" className="habitos-coluna-meta">
                  Meta
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {lista.map((h) => {
                const original = rotina.habitos.find((item) => item.id === h.id) ?? h;
                return (
                  <tr role="row" key={h.id}>
                    <th role="rowheader" scope="row">
                      <span className="habito-nome">
                        <IconeDoHabito habito={h} />
                        <span className="habito-titulo">
                          <button
                            type="button"
                            className="habito-editar"
                            aria-label={`${h.nome}: editar`}
                            aria-describedby={semInternet}
                            disabled={Boolean(semInternet)}
                            onClick={(e) => editar(original, e.currentTarget)}
                          >
                            {h.nome}
                          </button>
                          <span className="leitor">{metaDita(h)}</span>
                          <span className="habito-sequencia">
                            <span className="habito-sequencia-conteudo">
                              {h.pausado
                                ? "Pausado"
                                : h.comecaEm
                                  ? comecaEm(h.comecaEm)
                                  : textoDaSequencia(h.sequencia) +
                                    (h.sequencia.semanas > 1 ? " seguidas" : "")}
                            </span>
                          </span>
                        </span>
                      </span>
                    </th>
                    {h.dias.map((d) => (
                      <td role="cell" key={d.dia} className="habito-dia-semana">
                        <span aria-hidden="true" className="habito-dia-curto">
                          {d.dia === rotina.hoje ? "Hoje" : diaAbreviado(d.dia)}{" "}
                          <span>{numeroDoDia(d.dia)}</span>
                        </span>
                        <CaixaDoDia
                          habito={h}
                          dia={d}
                          hoje={rotina.hoje}
                          podeMudar
                          marcar={marcar}
                          aoEstudo={(alvo) => explicar({ alvo, habito: h, dia: d.dia })}
                        />
                      </td>
                    ))}
                    <td role="cell" className="habito-meta-linha">
                      <div>
                        {quantidade(h)}
                        <button
                          type="button"
                          aria-label={`Opções de ${h.nome}`}
                          disabled={Boolean(semInternet)}
                          aria-describedby={semInternet}
                          onClick={(e) => editar(original, e.currentTarget)}
                        >
                          <Icone nome="acoes" tamanho={18} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="habito-rodape">
          <span>{metas}</span>
          <button type="button" className="habito-link" onClick={(e) => abrir(e.currentTarget)}>
            Rever a semana <Icone nome="avancar" tamanho={16} />
          </button>
        </div>
      </div>
      <LegendaDoEstudo habitos={lista} />
      <LegendaDosDias habitos={lista} />
      {rever && (
        <JanelaDaRotina titulo="Rever a semana" acionador={rever} fechar={() => abrir(null)}>
          <h3>{periodo}</h3>
          <p>
            {registros(quantidadeDaSemana)} · {metas} · {extrasDaSemana}{" "}
            {extrasDaSemana === 1 ? "extra" : "extras"}
          </p>
          {lista.map((h) => (
            <div key={h.id} className="habito-resumo">
              <IconeDoHabito habito={h} />
              <span>{h.nome}</span>
              {quantidade(h)}
            </div>
          ))}
          {extrasDaSemana > 0 && (
            <p>Os registros extras contam no mês e não substituem a meta de outro hábito.</p>
          )}
        </JanelaDaRotina>
      )}
      {estudo && (
        <JanelaDaRotina
          titulo="Registro de Estudos"
          acionador={estudo.alvo}
          fechar={() => explicar(null)}
          rodape={
            <>
              <Botao
                variante="contorno"
                onClick={(e) => {
                  marcar(estudo.habito.id, estudo.dia, true);
                  e.currentTarget.closest("dialog")?.close();
                }}
              >
                Marcar também à mão
              </Botao>
              <Botao
                variante="horizonte"
                onClick={() => {
                  explicar(null);
                  navegacao.irPara("/estudos");
                }}
              >
                Ir a Estudos
              </Botao>
            </>
          }
        >
          <h3>{estudo.habito.nome}</h3>
          <p>{nomeDoDia(estudo.dia)}</p>
          <p>
            Esta marca veio de uma sessão de Estudos. Para desfazê-la, corrija a sessão em Estudos.
            Marcar também à mão conta o dia uma única vez.
          </p>
        </JanelaDaRotina>
      )}
    </section>
  );
}
