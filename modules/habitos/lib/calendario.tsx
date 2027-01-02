import { type DiaCivil, diaCivil, somarDias } from "@app/base/tempo";
import { Botao, Icone } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import {
  type AparenciaDoPersonagem,
  type IconeDoHabito,
  type LinhasDaRotina,
  origemDoDia,
  type Rotina,
  segundaDaSemana,
} from "../dominio.ts";
import { Enseada, Personagem } from "./ilustracoes.tsx";
import { LegendaDoMes, Mes } from "./mes.tsx";
import { IconeDoHabito as Desenho } from "./pecas.tsx";
import { JanelaDaRotina } from "./personagem.tsx";
import { nomeDoDia, nomeDoMes, registros } from "./textos.ts";

export function Setas({
  periodo,
  rotulo,
  anterior,
  proximo,
}: {
  rotulo?: string | undefined;
  periodo: "semana" | "mês" | "ano";
  anterior?: (() => void) | undefined;
  proximo?: (() => void) | undefined;
}) {
  return (
    <span className="habito-setas">
      <button
        type="button"
        aria-label={`${periodo} anterior`}
        disabled={!anterior}
        onClick={anterior}
      >
        <Icone nome="voltar" tamanho={18} />
      </button>
      {rotulo && <span className="habito-periodo">{rotulo}</span>}
      <button
        type="button"
        aria-label={`${periodo} seguinte`}
        disabled={!proximo}
        onClick={proximo}
      >
        <Icone nome="avancar" tamanho={18} />
      </button>
    </span>
  );
}

const primeiro = (dia: DiaCivil) => diaCivil(`${dia.slice(0, 7)}-01`);
const proximoMes = (dia: DiaCivil) => primeiro(somarDias(primeiro(dia), 31));
const mesAnterior = (dia: DiaCivil) => primeiro(somarDias(primeiro(dia), -1));

function resumoDoMes(inicio: DiaCivil, linhas: LinhasDaRotina) {
  const contagens = new Map<DiaCivil, number>();
  for (const habito of linhas.habitos) {
    for (const dia of new Set([...habito.marcas, ...(habito.estudo ?? [])])) {
      if (dia.slice(0, 7) === inicio.slice(0, 7)) contagens.set(dia, (contagens.get(dia) ?? 0) + 1);
    }
  }
  const dias: Rotina["mes"]["dias"] = [];
  const fim = proximoMes(inicio);
  let total = 0;
  for (let dia = inicio; dia < fim; dia = somarDias(dia, 1)) {
    const quantidade = contagens.get(dia) ?? 0;
    total += quantidade;
    dias.push({ dia, registros: quantidade, futuro: dia > linhas.hoje });
  }
  return { registros: total, dias };
}

export function Calendario({
  rotina,
  linhas,
  verSemana,
}: {
  rotina: Rotina;
  linhas: LinhasDaRotina;
  verSemana: (segunda: DiaCivil) => void;
}) {
  const [mes, mudarMes] = useState<DiaCivil | null>(null);
  const [dia, verDia] = useState<{ data: DiaCivil; alvo: HTMLElement } | null>(null);
  const [ano, verAno] = useState<{ valor: number; alvo: HTMLElement } | null>(null);
  const atual = primeiro(rotina.hoje);
  const inicio = mes && mes < atual ? mes : atual;
  const resumo = inicio === atual ? rotina.mes : resumoDoMes(inicio, linhas);
  const titulo = nomeDoMes(inicio);
  const anoAtual = Number(atual.slice(0, 4));
  const datas = dia
    ? linhas.habitos.flatMap((h) => {
        const origem = origemDoDia(new Set(h.marcas), new Set(h.estudo), dia.data);
        return origem ? [{ ...h, origem }] : [];
      })
    : [];
  return (
    <section className="habitos-mes">
      <div className="habito-tarja">
        <h2 aria-label={titulo}>{titulo.replace(" de ", " ")}</h2>
        <Setas
          periodo="mês"
          anterior={() => mudarMes(mesAnterior(inicio))}
          proximo={inicio < atual ? () => mudarMes(proximoMes(inicio)) : undefined}
        />
      </div>
      <div className="habito-papel">
        <Mes
          mes={resumo}
          hoje={rotina.hoje}
          titulo={titulo}
          verDia={(data, alvo) => verDia({ data, alvo })}
        />
      </div>
      <div className="habito-rodape">
        <button
          type="button"
          className="habito-link"
          aria-label={`${registros(resumo.registros)} no mês, ver histórico anual`}
          onClick={(e) => verAno({ valor: Number(inicio.slice(0, 4)), alvo: e.currentTarget })}
        >
          {registros(resumo.registros)} no mês <Icone nome="avancar" tamanho={14} />
        </button>
        <LegendaDoMes />
      </div>
      {dia && (
        <JanelaDaRotina
          acionador={dia.alvo}
          fechar={() => verDia(null)}
          titulo={nomeDoDia(dia.data)}
          rodape={
            <Botao
              variante="horizonte"
              onClick={() => {
                verSemana(segundaDaSemana(dia.data));
                verDia(null);
              }}
            >
              Ver esta semana
            </Botao>
          }
        >
          {!datas.length && <p>Nenhum registro neste dia.</p>}
          {datas.map((h) => (
            <p key={h.id} className="habito-resumo">
              <Desenho habito={h} />
              {h.nome} ·{" "}
              {h.origem === "manual"
                ? "À mão"
                : h.origem === "ambos"
                  ? "À mão e por Estudos"
                  : "Estudos"}
            </p>
          ))}
        </JanelaDaRotina>
      )}
      {ano && (
        <JanelaDaRotina titulo="Histórico anual" acionador={ano.alvo} fechar={() => verAno(null)}>
          <div className="habito-tarja">
            <strong>{ano.valor}</strong>
            <Setas
              periodo="ano"
              anterior={() => verAno({ ...ano, valor: ano.valor - 1 })}
              proximo={
                ano.valor < anoAtual ? () => verAno({ ...ano, valor: ano.valor + 1 }) : undefined
              }
            />
          </div>
          <div className="habito-ano">
            {Array.from({ length: 12 }, (_, i) => {
              const data = diaCivil(`${ano.valor}-${String(i + 1).padStart(2, "0")}-01`);
              const total =
                data === atual
                  ? rotina.mes.registros
                  : data < atual
                    ? resumoDoMes(data, linhas).registros
                    : null;
              return (
                <button
                  type="button"
                  key={data}
                  disabled={data > atual}
                  onClick={(e) => {
                    mudarMes(data);
                    e.currentTarget.closest("dialog")?.close();
                  }}
                >
                  <strong>{nomeDoMes(data).split(" ")[0]}</strong>
                  {total !== null && registros(total)}
                </button>
              );
            })}
          </div>
        </JanelaDaRotina>
      )}
    </section>
  );
}

const titulos: Record<IconeDoHabito, string> = {
  book: "Vela ao vento",
  steps: "Caminho da praia",
  graduation: "Céu aberto",
  sprout: "Farol da Enseada",
  flame: "Sol de verão",
  target: "Maré alta",
};

export function Postais({ rotina, visual }: { rotina: Rotina; visual: AparenciaDoPersonagem }) {
  const [alvo, abrir] = useState<HTMLElement | null>(null);
  const [escolha, selecionar] = useState<string | null>(null);
  const postal = rotina.postais.find((p) => p.habito === escolha);
  const titulo = useRef<HTMLHeadingElement>(null);
  const anterior = useRef<string | null>(null);
  const voltar = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (postal?.habito) titulo.current?.focus();
    else if (anterior.current) {
      voltar.current?.focus();
      anterior.current = null;
    }
  }, [postal?.habito]);
  const ultimo = rotina.postais.at(-1);
  const proximos = rotina.habitos.filter(
    (h) => !h.pausado && !rotina.postais.some((p) => p.habito === h.id),
  );
  return (
    <section className="habito-postais">
      <div className="leitor">
        <h2>Meus postais</h2>
      </div>
      <button
        type="button"
        className="habito-postal habito-papel"
        aria-label="Meus postais, abrir coleção"
        onClick={(e) => abrir(e.currentTarget)}
      >
        <span className="habito-selo-postal">
          <Enseada nivel={ultimo ? 3 : 0} postal={ultimo?.icone} />
        </span>
        <span>
          <strong>{ultimo ? titulos[ultimo.icone] : "O primeiro postal"}</strong>
          {ultimo ? `4 semanas · ${ultimo.nome}` : "Quatro semanas seguidas em um hábito."}
        </span>
        <Icone nome="avancar" tamanho={18} />
      </button>
      {alvo && (
        <JanelaDaRotina
          titulo={postal ? "Seu postal" : "Meus postais"}
          acionador={alvo}
          fechar={() => {
            anterior.current = null;
            selecionar(null);
            abrir(null);
          }}
          rodape={
            <>
              {postal && (
                <Botao variante="contorno" onClick={() => selecionar(null)}>
                  Meus postais
                </Botao>
              )}
              <Botao
                variante="horizonte"
                onClick={(e) => e.currentTarget.closest("dialog")?.close()}
              >
                Fechar
              </Botao>
            </>
          }
        >
          {postal ? (
            <article className="habito-cartao">
              <div className="habito-cena">
                <Enseada nivel={3} postal={postal.icone} />
                <Personagem visual={visual} nivel={3} />
              </div>
              <h3 ref={titulo} tabIndex={-1}>
                {titulos[postal.icone]}
              </h3>
              <p>{postal.nome} · 4 semanas seguidas</p>
              <p>
                {nomeDoDia(postal.dia)} de {postal.dia.slice(0, 4)}
              </p>
            </article>
          ) : (
            <>
              <p>
                Você ganha um postal ao cumprir a meta de um hábito por quatro semanas seguidas. Uma
                pausa preserva a sequência.
              </p>
              {rotina.postais
                .slice()
                .reverse()
                .map((p) => (
                  <button
                    key={p.habito}
                    type="button"
                    className="habito-postal"
                    ref={(el) => {
                      if (p.habito === anterior.current) voltar.current = el;
                    }}
                    aria-label={`Abrir postal de ${p.nome}, ${titulos[p.icone]}, 4 semanas cumpridas`}
                    onClick={() => {
                      anterior.current = p.habito;
                      selecionar(p.habito);
                    }}
                  >
                    <span className="habito-selo-postal">
                      <Enseada nivel={2} postal={p.icone} />
                    </span>
                    <span>
                      <strong>{titulos[p.icone]}</strong>
                      {p.nome} · 4 semanas cumpridas
                    </span>
                    <Icone nome="avancar" tamanho={18} />
                  </button>
                ))}
              {proximos.length > 0 && <h3>A caminho</h3>}
              {proximos.map((h) => (
                <div key={h.id} className="habito-postal">
                  <span className="habito-selo-postal">
                    <Enseada nivel={2} postal={h.icone} />
                  </span>
                  <span>
                    <strong>{titulos[h.icone]}</strong>
                    {h.nome} · {Math.min(4, h.sequencia.semanas)} de 4 semanas
                  </span>
                </div>
              ))}
            </>
          )}
        </JanelaDaRotina>
      )}
    </section>
  );
}
