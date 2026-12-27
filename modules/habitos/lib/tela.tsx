/** A tela Hábitos: a semana, o mês, a meta e os arquivados. */
// biome-ignore-all lint/a11y/noRedundantRoles: a tabela se reorganiza no estreito, e sem os papéis escritos há navegador que deixa de anunciá-la como tabela.
import { criarOperacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemConcluir,
  Bloco,
  Botao,
  Esqueleto,
  Icone,
  TelaEstado,
} from "@app/ui";
import { useEffect, useId, useRef, useState } from "react";
import type { HabitoNaRotina, Rotina } from "../dominio.ts";
import { PRECISA_DE_INTERNET, useHabitosNoMac } from "./escrita-no-mac.tsx";
import { EditarHabito, NovoHabito, useAbertura } from "./janelas.tsx";
import { Mes } from "./mes.tsx";
import {
  Avisos,
  CaixaDoDia,
  IconeDoHabito,
  LegendaDoEstudo,
  type Marcar,
  Pendencias,
  SemLeitura,
} from "./pecas.tsx";
import {
  comecaEm,
  diaAbreviado,
  ICONE,
  intervaloDaSemana,
  nomeDoMes,
  numeroDoDia,
  registros,
  textoDaSequencia,
  vezesPorSemana,
} from "./textos.ts";
import { useRotina } from "./usar-rotina.ts";

function RotinaDaSemana({
  rotina,
  marcar,
  editar,
  semInternet,
}: {
  rotina: Rotina;
  marcar: Marcar;
  editar: (habito: HabitoNaRotina, acionador: HTMLElement) => void;
  /** O identificador da frase que explica o botão parado, quando falta internet. */
  semInternet: string | undefined;
}) {
  const dias = rotina.habitos[0]?.dias ?? [];
  const resumo = `${rotina.marcadosHoje} de ${rotina.habitosHoje} ${rotina.habitosHoje === 1 ? "hábito" : "hábitos"} hoje`;
  return (
    <Bloco
      titulo="Rotina da semana"
      icone="calendario-marcado"
      className="habitos-rotina"
      contador={intervaloDaSemana(dias.map(({ dia }) => dia))}
      acao={
        <span className="habitos-hoje">
          <span>{resumo}</span>
          <progress
            value={rotina.marcadosHoje}
            max={Math.max(rotina.habitosHoje, 1)}
            aria-label={resumo}
          />
        </span>
      }
    >
      <div className="habitos-rolagem">
        <table role="table" className="habitos-tabela" aria-label="Rotina da semana">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col" className="habitos-coluna-nome">
                Hábito e frequência
              </th>
              {dias.map(({ dia }) => (
                <th
                  key={dia}
                  role="columnheader"
                  scope="col"
                  className={dia === rotina.hoje ? "habitos-coluna--hoje" : undefined}
                  aria-current={dia === rotina.hoje ? "date" : undefined}
                >
                  <span className="habitos-dia">{diaAbreviado(dia)}</span>
                  <span className="habitos-numero">{numeroDoDia(dia)}</span>
                </th>
              ))}
              <th role="columnheader" scope="col" className="habitos-coluna-sequencia">
                <span className="habito-sequencia-conteudo">Sequência</span>
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rotina.habitos.map((habito) => (
              <tr role="row" key={habito.id}>
                <th role="rowheader" scope="row">
                  <span className="habito-nome">
                    <IconeDoHabito habito={habito} />
                    <span className="habito-titulo">
                      <button
                        type="button"
                        className="habito-editar"
                        aria-label={`${habito.nome}: editar`}
                        aria-describedby={semInternet}
                        disabled={Boolean(semInternet)}
                        onClick={(evento) => editar(habito, evento.currentTarget)}
                      >
                        {habito.nome}
                      </button>
                      <span className="habito-frequencia">{vezesPorSemana(habito.meta)}</span>
                    </span>
                  </span>
                </th>
                {habito.dias.map((dia) => (
                  <td role="cell" key={dia.dia}>
                    <CaixaDoDia
                      habito={habito}
                      dia={dia}
                      hoje={rotina.hoje}
                      podeMudar
                      marcar={marcar}
                    />
                  </td>
                ))}
                <td
                  role="cell"
                  className={
                    habito.comecaEm
                      ? "habito-sequencia habito-sequencia--estreia"
                      : "habito-sequencia"
                  }
                >
                  <span className="habito-sequencia-conteudo">
                    {habito.pausado ? (
                      <>
                        <Icone nome="pausa" tamanho={18} />
                        Pausado
                      </>
                    ) : habito.comecaEm ? (
                      comecaEm(habito.comecaEm)
                    ) : (
                      <>
                        <Icone nome="chama" tamanho={18} />
                        {textoDaSequencia(habito.sequencia)}
                      </>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LegendaDoEstudo habitos={rotina.habitos} />
    </Bloco>
  );
}

function MetaDaSemana({ rotina }: { rotina: Rotina }) {
  const { percentual, feitos, total } = rotina.meta;
  const resumo = `${feitos} de ${total} registros`;
  return (
    <Bloco
      titulo="Meta semanal"
      icone="alvo"
      className="habitos-meta"
      acao={percentual !== null && <strong className="habitos-percentual">{percentual}%</strong>}
    >
      {percentual === null ? (
        <p>
          {rotina.habitos.every(({ resultado }) => resultado === "pausada")
            ? "Sem meta nesta semana: os hábitos estão pausados."
            : "Sem meta nesta semana."}
        </p>
      ) : (
        <>
          <p className="habitos-total">{resumo}</p>
          <progress
            className="habitos-meta-barra"
            value={feitos}
            max={total}
            aria-label={`Meta da semana: ${resumo}`}
          />
        </>
      )}
      <ul>
        {rotina.habitos.map((habito) => (
          <li key={habito.id}>
            <Icone nome={ICONE[habito.icone].desenho} tamanho={18} />
            <span className="habito-meta-nome">{habito.nome}</span>
            <progress
              className={`habito-barra habito-barra--${habito.icone}`}
              value={Math.min(habito.feitas, habito.meta)}
              max={habito.meta}
              aria-hidden="true"
            />
            <span className="habito-contagem">
              {habito.resultado === "pausada"
                ? "Pausado"
                : habito.resultado === "por_comecar" && habito.comecaEm
                  ? comecaEm(habito.comecaEm)
                  : `${habito.feitas} de ${habito.meta}`}
            </span>
          </li>
        ))}
      </ul>
    </Bloco>
  );
}

export function TelaHabitos() {
  // Cada abertura guarda quem a pediu: é para onde o foco volta.
  const {
    aberta: criando,
    abrir: criar,
    encerrar: encerrarCriacao,
  } = useAbertura<{ acionador: HTMLElement }>();
  const {
    aberta: editando,
    abrir: editar,
    encerrar: encerrarEdicao,
  } = useAbertura<{ habito: HabitoNaRotina; acionador: HTMLElement }>();
  const {
    rotina,
    erro,
    semPermissao,
    tentarDeNovo,
    revalidar,
    falha,
    marcar,
    pendencias,
    mudancas,
  } = useRotina();
  const motivo = useId();
  const semInternet = useHabitosNoMac().semInternet ? motivo : undefined;
  const desarquivar = useDesarquivar(revalidar);
  const focarArquivado = useFocoNoArquivado(Boolean(editando), rotina);
  const nada = rotina && !rotina.habitos.length && !rotina.arquivados.length;
  const semana = rotina?.habitos[0]?.dias.map(({ dia }) => dia);

  return (
    <div className="painel habitos">
      <header className="habitos-cabecalho">
        <div>
          <h1 tabIndex={-1}>Hábitos</h1>
          {semana && <p>Semana de {intervaloDaSemana(semana)}</p>}
        </div>
        <AcaoDoCabecalho />
        {rotina && (
          <Botao
            variante="horizonte"
            data-comando="habitos.novo"
            aria-describedby={semInternet}
            disabled={Boolean(semInternet)}
            onClick={(evento) => criar({ acionador: evento.currentTarget })}
          >
            <Icone nome="mais" tamanho={18} />
            Novo hábito
          </Botao>
        )}
      </header>
      {!rotina && erro && (
        <SemLeitura titulo="Hábitos" semPermissao={semPermissao} tentarDeNovo={tentarDeNovo} />
      )}
      {!rotina && !erro && (
        <Bloco titulo="Rotina da semana">
          <Esqueleto rotulo="Carregando hábitos…" />
        </Bloco>
      )}
      {rotina && (
        <>
          <Avisos
            falha={falha ?? desarquivar.falha}
            desatualizado={Boolean(erro)}
            tentarDeNovo={tentarDeNovo}
            mudancas={mudancas}
          />
          {semInternet && (
            <p id={semInternet} className="habitos-desatualizados">
              Para criar, editar ou arquivar: {PRECISA_DE_INTERNET.toLowerCase()}
            </p>
          )}
          <Pendencias {...pendencias} />
          {nada && (
            <TelaEstado
              titulo="Nenhum hábito ainda"
              descricao="Crie um hábito, escolha quantas vezes por semana e marque os dias."
              icone="lista"
            />
          )}
          {rotina.habitos.length > 0 && (
            <div className="habitos-blocos">
              <RotinaDaSemana
                rotina={rotina}
                marcar={marcar}
                editar={(habito, acionador) => editar({ habito, acionador })}
                semInternet={semInternet}
              />
              <Bloco
                titulo={nomeDoMes(rotina.hoje)}
                icone="calendario"
                className="habitos-mes"
                contador={`${registros(rotina.mes.registros)} no mês`}
              >
                <Mes mes={rotina.mes} hoje={rotina.hoje} titulo={nomeDoMes(rotina.hoje)} />
              </Bloco>
              <MetaDaSemana rotina={rotina} />
            </div>
          )}
          {rotina.arquivados.length > 0 && (
            <Bloco titulo="Arquivados" className="habitos-arquivados">
              <ul>
                {rotina.arquivados.map((habito) => (
                  <li key={habito.id}>
                    <IconeDoHabito habito={habito} />
                    <span className="habito-arquivado-nome">{habito.nome}</span>
                    <Botao
                      id={idDeDesarquivar(habito.id)}
                      variante="contorno"
                      aria-label={`Desarquivar ${habito.nome}`}
                      aria-describedby={semInternet}
                      disabled={Boolean(semInternet)}
                      carregando={desarquivar.enviando === habito.id}
                      onClick={() => void desarquivar.enviar(habito.id, habito.version)}
                    >
                      Desarquivar
                    </Botao>
                  </li>
                ))}
              </ul>
            </Bloco>
          )}
        </>
      )}
      {criando && (
        <NovoHabito
          key={criando.abertura}
          acionador={criando.acionador}
          aoMudar={() => void revalidar()}
          aoFechar={() => encerrarCriacao(criando.abertura)}
        />
      )}
      {editando && (
        <EditarHabito
          key={editando.abertura}
          habito={editando.habito}
          acionador={editando.acionador}
          aoMudar={() => void revalidar()}
          aoArquivar={() => focarArquivado(editando.habito.id, editando.acionador)}
          aoFechar={() => encerrarEdicao(editando.abertura)}
        />
      )}
    </div>
  );
}

const idDeDesarquivar = (id: string) => `desarquivar-${id}`;

/**
 * Arquivar tira da tela a linha de quem abriu a janela, e o foco cairia no corpo da página.
 * Ele vai para o Desarquivar do mesmo hábito, a menos que a pessoa já o tenha posto em outro lugar.
 */
function useFocoNoArquivado(janelaAberta: boolean, rotina: unknown) {
  const pendente = useRef<{ id: string; acionador: HTMLElement } | null>(null);
  // Sem lista de dependências: a janela e a releitura terminam em qualquer ordem.
  useEffect(() => {
    if (!pendente.current || janelaAberta || !rotina) return;
    const { id, acionador } = pendente.current;
    const botao = document.getElementById(idDeDesarquivar(id));
    if (!botao) return;
    pendente.current = null;
    const foco = document.activeElement;
    if (foco === document.body || foco === acionador) botao.focus();
  });
  return (id: string, acionador: HTMLElement) => {
    pendente.current = { id, acionador };
  };
}

function useDesarquivar(revalidar: () => Promise<void>) {
  const { dados: porta, ids, relogio } = useCliente();
  const [enviando, setEnviando] = useState<string | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  return {
    enviando,
    falha,
    async enviar(id: string, versao: number) {
      if (enviando) return;
      setEnviando(id);
      setFalha(null);
      try {
        const recibo = await porta.enviar(
          criarOperacao(
            {
              command: "desarquivarHabito",
              entity_id: id,
              observed_version: versao,
              changes: { archived: { seen: true, next: false } },
            },
            { ids, relogio },
          ),
        );
        if (recibo.result !== "applied") setFalha("Este hábito mudou em outro lugar.");
      } catch (causa) {
        setFalha(
          avisoSemConcluir(
            "Não foi possível desarquivar. Confira a conexão e tente de novo.",
            causa,
          ),
        );
      } finally {
        await revalidar();
        setEnviando(null);
      }
    },
  };
}
