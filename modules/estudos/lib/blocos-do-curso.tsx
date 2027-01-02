"use client";

import { type DiaCivil, diaCivil, type Fuso, somarDias } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta, useDiaDeHoje, useJanelaAberta } from "@app/cliente/interface";
import { avisoSemServico, Botao, Icone } from "@app/ui";
import { useEffect, useMemo, useState } from "react";
import type { z } from "zod";
import type { estadoDoCurso } from "../contrato.ts";
import { fraseDaProva, inicioDaSemana, resumoDaSemana } from "../dominio.ts";
import { useEstudosNoMac } from "./no-mac.tsx";
import { tituloDaSessao } from "./plano.ts";
import { type PlanoGuardado, planoGuardado, type SessaoGuardada } from "./plano-contrato.ts";
import { estadoDaSessao } from "./sessao-contrato.ts";
import { JanelaDaSessao, SessaoDoPlano } from "./sessao-tela.tsx";

type Curso = z.infer<typeof estadoDoCurso>;
type Linha = { id: string; version: number; state: string; deleted?: boolean };
type Detalhe = { id: string; plano: PlanoGuardado };
type Prova = { nome: string; data: DiaCivil | null } | null;
type Proxima = {
  plano: string;
  sessao: SessaoGuardada;
  materia: Curso["subjects"][number];
  titulo: string;
};
const dataCurta = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const dataLonga = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});
const escreverDia = (dia: string) => dataCurta.format(new Date(`${dia}T12:00:00Z`));
const hora = (minuto: number) =>
  `${String(Math.floor(minuto / 60)).padStart(2, "0")}:${String(minuto % 60).padStart(2, "0")}`;

/** Resumos do curso usam os horários atuais da Agenda e os registros reais da cópia ou serviço. */
export function BlocosDoCurso({
  id,
  curso,
  fuso,
  prova,
  ocupado,
  concluirAula,
}: {
  id: string;
  curso: Curso;
  fuso: Fuso | null;
  prova: Prova;
  ocupado: boolean;
  concluirAula: (materia: string, aula: string) => void;
}) {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const hoje = useDiaDeHoje(fuso);
  const planos = useConsulta<{ items: Linha[] }>("planos", { mudaComDia: false });
  const registros = useConsulta<{ items: Linha[] }>("sessoesDeEstudo", { mudaComDia: false });
  const ligacoes = useConsulta<{ items: { id: string; habit_id: string | null }[] }>(
    "ligacoesDeHabito",
    { mudaComDia: false },
  );
  const [revisao, setRevisao] = useState(0);
  const [detalhes, setDetalhes] = useState<{ planos: Detalhe[]; erro: unknown } | null>(null);
  const janela = useJanelaAberta<Proxima & { acionador: HTMLElement }>();
  const doCurso = useMemo(
    () =>
      (planos.dados?.items ?? []).flatMap((linha) => {
        if (linha.deleted) return [];
        try {
          const lido = planoGuardado.parse(JSON.parse(linha.state));
          return lido.course_id === id ? [{ id: linha.id, version: linha.version }] : [];
        } catch {
          return [];
        }
      }),
    [planos.dados, id],
  );
  useEffect(() => {
    void revisao;
    if (!planos.dados) return;
    let ativa = true;
    setDetalhes(null);
    void Promise.all(
      doCurso.map(async (linha) => {
        const lido = await cliente.dados.consultar("planoDeEstudos", { id: linha.id });
        if (!lido || typeof lido !== "object") throw new Error("Plano indisponível");
        const { version: _, ...estado } = lido as PlanoGuardado & { version: number };
        return { id: linha.id, plano: planoGuardado.parse(estado) };
      }),
    )
      .then((items) => {
        if (ativa) setDetalhes({ planos: items, erro: null });
      })
      .catch((erro: unknown) => {
        if (ativa) setDetalhes({ planos: [], erro });
      });
    return () => {
      ativa = false;
    };
  }, [cliente.dados, planos.dados, doCurso, revisao]);
  const erro =
    planos.erro ??
    registros.erro ??
    detalhes?.erro ??
    (!fuso ? new Error("Fuso indisponível") : null);
  const carregando = !erro && (!planos.dados || !registros.dados || !detalhes || !hoje);
  const dados = (registros.dados?.items ?? []).flatMap((linha) => {
    try {
      const estado = estadoDaSessao.parse(JSON.parse(linha.state));
      return estado.course_id === id ? [{ id: linha.id, estado }] : [];
    } catch {
      return [];
    }
  });
  const inicio = hoje ? inicioDaSemana(hoje) : null;
  const fim = inicio ? somarDias(inicio, 7) : null;
  const todas = (detalhes?.planos ?? []).flatMap(({ id: plano, plano: dadosDoPlano }) => {
    const materia = curso.subjects.find((item) => item.id === dadosDoPlano.subject_id);
    if (!materia) return [];
    const nomes = new Map(materia.lessons.map((aula) => [aula.id, aula.name]));
    return dadosDoPlano.sessions.map((sessao) => ({
      plano,
      sessao,
      materia,
      titulo: tituloDaSessao(
        {
          data: diaCivil(sessao.date),
          inicio: sessao.start,
          minutos: sessao.minutes,
          tipo: sessao.kind,
          aulaId: sessao.lesson_id,
          parte: sessao.part,
          partes: sessao.parts,
        },
        materia.name,
        nomes,
      ),
    }));
  });
  const alvo =
    inicio && fim ? todas.filter(({ sessao }) => sessao.date >= inicio && sessao.date < fim) : [];
  const diasDoAlvo = new Set(alvo.map(({ sessao }) => sessao.date)).size;
  const minutosDoAlvo = alvo.reduce((soma, { sessao }) => soma + sessao.minutes, 0);
  const realizado = inicio
    ? resumoDaSemana(
        dados.flatMap(({ id: registro, estado }) =>
          estado.minutes === null
            ? []
            : [
                {
                  id: registro,
                  dia: diaCivil(estado.day),
                  minutos: estado.minutes,
                  desfeita: estado.status !== "concluida",
                },
              ],
        ),
        inicio,
      )
    : null;
  const concluidas = new Set(
    dados
      .filter(({ estado }) => estado.status === "concluida")
      .map(({ estado }) => estado.planned_id),
  );
  const proximas = todas
    .filter(
      ({ sessao, materia }) =>
        hoje &&
        sessao.date >= hoje &&
        !concluidas.has(sessao.id) &&
        (sessao.kind !== "aula" ||
          !materia.lessons.find((aula) => aula.id === sessao.lesson_id)?.completed),
    )
    .sort((a, b) => a.sessao.date.localeCompare(b.sessao.date) || a.sessao.start - b.sessao.start)
    .slice(0, 4);
  const aulasPlanejadas = new Set(
    todas.flatMap(({ sessao }) =>
      sessao.kind === "aula" && sessao.lesson_id ? [sessao.lesson_id] : [],
    ),
  );
  const aulasSemPlano = curso.subjects
    .flatMap((materia) =>
      materia.lessons
        .filter((aula) => !aula.completed && !aulasPlanejadas.has(aula.id))
        .map((aula) => ({ materia, aula })),
    )
    .slice(0, 4 - proximas.length);
  const habito = ligacoes.dados?.items.some((item) => item.id === id && item.habit_id);
  const avisoDeErro = local
    ? "Não foi possível ler os planos ou as sessões."
    : erro instanceof FalhaDeDados && erro.codigo === "sem_permissao"
      ? "Você não tem permissão para ver os planos ou as sessões."
      : cliente.semInternet || (erro instanceof FalhaDeDados && erro.codigo === "sem_internet")
        ? avisoSemServico("Sem internet. Confira a conexão e tente de novo.")
        : erro instanceof FalhaDeDados && erro.codigo === "sem_resposta"
          ? avisoSemServico("Sem resposta. Confira a conexão e tente de novo.")
          : !fuso
            ? "Não foi possível identificar o fuso da conta."
            : "Não foi possível carregar os planos ou as sessões.";
  const tentar = () => {
    planos.tentarDeNovo();
    registros.tentarDeNovo();
    setRevisao((atual) => atual + 1);
  };
  return (
    <>
      <section className="estudos-proximas" aria-labelledby="estudos-proximas-titulo">
        <header>
          <h2 id="estudos-proximas-titulo">
            <Icone nome="calendario" /> Aulas e revisões
          </h2>
          <Botao
            variante="texto"
            aria-label="Ver agenda"
            onClick={() => cliente.navegacao.irPara("/agenda")}
          >
            <Icone nome="abrir" />
          </Botao>
        </header>
        {carregando && <p role="status">Carregando aulas e revisões…</p>}
        {erro && (
          <p role="alert">
            {avisoDeErro}{" "}
            <Botao variante="texto" onClick={tentar}>
              Tentar novamente
            </Botao>
          </p>
        )}
        {!carregando && !erro && proximas.length === 0 && aulasSemPlano.length === 0 && (
          <p>Nenhuma aula ou revisão planejada.</p>
        )}
        {!carregando && !erro && (proximas.length > 0 || aulasSemPlano.length > 0) && (
          <ul>
            {proximas.map((item, indice) => (
              <li key={item.sessao.id}>
                {(indice === 0 || proximas[indice - 1]?.sessao.date !== item.sessao.date) && (
                  <h3>
                    {item.sessao.date === hoje ? "Hoje, " : ""}
                    {escreverDia(item.sessao.date)}
                  </h3>
                )}
                <Botao
                  variante="texto"
                  className="estudos-proxima"
                  onClick={(evento) => janela.abrir({ ...item, acionador: evento.currentTarget })}
                >
                  <span>{hora(item.sessao.start)}</span>
                  <span className="estudos-proxima-icone">
                    <Icone nome={item.sessao.kind === "aula" ? "capelo" : "livro"} />
                  </span>
                  <span>
                    <strong>{item.titulo}</strong>
                    <small>
                      {item.materia.name} · {item.sessao.minutes} min
                    </small>
                  </span>
                  <Icone nome="avancar" />
                </Botao>
              </li>
            ))}
            {aulasSemPlano.map(({ materia, aula }, indice) => (
              <li key={aula.id}>
                {indice === 0 && <h3>Sem horário</h3>}
                <Botao
                  variante="texto"
                  className="estudos-proxima"
                  aria-label={`Concluir ${aula.name}`}
                  disabled={ocupado}
                  onClick={() => concluirAula(materia.id, aula.id)}
                >
                  <span>—</span>
                  <span className="estudos-proxima-icone">
                    <Icone nome="capelo" />
                  </span>
                  <span>
                    <strong>{aula.name}</strong>
                    <small>
                      {materia.name} · {aula.minutes} min
                    </small>
                  </span>
                  <span>Concluir</span>
                </Botao>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="estudos-meta" aria-labelledby="estudos-meta-titulo">
        <header>
          <h2 id="estudos-meta-titulo">
            <Icone nome="alvo" /> Meta semanal
          </h2>
          {habito && (
            <Botao
              variante="texto"
              aria-label="Ver hábito de estudo"
              onClick={() => cliente.navegacao.irPara("/habitos")}
            >
              <Icone nome="abrir" />
            </Botao>
          )}
        </header>
        {carregando && <p role="status">Carregando meta semanal…</p>}
        {erro && (
          <p role="alert">
            {avisoDeErro}{" "}
            <Botao variante="texto" onClick={tentar}>
              Tentar novamente
            </Botao>
          </p>
        )}
        {!carregando && !erro && detalhes?.planos.length === 0 && <p>Sem plano de estudos.</p>}
        {!carregando && !erro && !!detalhes?.planos.length && realizado && inicio && fim && (
          <>
            <div className="estudos-meta-linha">
              <strong>
                {realizado.dias} de {diasDoAlvo} {diasDoAlvo === 1 ? "dia" : "dias"}
              </strong>
              <span>
                {escreverDia(inicio)} a {escreverDia(somarDias(fim, -1))}
              </span>
            </div>
            <p>
              {realizado.minutos} de {minutosDoAlvo} minutos estudados
            </p>
            {diasDoAlvo > 0 ? (
              <div className="bloco-cabecalho estudos-meta-progresso">
                <progress
                  aria-label="Dias estudados na semana"
                  max={diasDoAlvo}
                  value={Math.min(realizado.dias, diasDoAlvo)}
                />
              </div>
            ) : (
              <p>Nenhuma sessão planejada nesta semana.</p>
            )}
          </>
        )}
        <div className="estudos-prova">
          <h3>Próxima prova</h3>
          {prova?.data && fuso ? (
            <p>
              {prova.nome} · {dataLonga.format(new Date(`${prova.data}T12:00:00Z`))} ·{" "}
              {fraseDaProva(prova.data, cliente.relogio.agora(), fuso)}
            </p>
          ) : (
            <p>Nenhuma prova próxima.</p>
          )}
        </div>
      </section>
      {janela.montar((item, fechar) => (
        <JanelaDaSessao
          titulo={item.titulo}
          curso={curso.name}
          descricao={item.materia.subject}
          revisao={item.sessao.kind !== "aula"}
          minutos={item.sessao.minutes}
          acionador={item.acionador}
          fechar={fechar}
        >
          {(aoAlterar, pedirFechamento, aoOcupar, concluir, registrado) => (
            <SessaoDoPlano
              curso={id}
              materia={item.materia.id}
              plano={item.plano}
              planejada={item.sessao}
              fuso={fuso}
              modoJanela
              aoFechar={concluir}
              aoAlterarRascunho={aoAlterar}
              aoPedirFechamento={pedirFechamento}
              aoAlterarOcupacao={aoOcupar}
              aoRegistrado={registrado}
            />
          )}
        </JanelaDaSessao>
      ))}
    </>
  );
}
