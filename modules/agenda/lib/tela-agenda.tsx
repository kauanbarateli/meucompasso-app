import { lerProduto } from "@app/base/produto";
import { type DiaCivil, diaCivilDe, type Fuso, fuso, instante, somarDias } from "@app/base/tempo";
import { type Comando, criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useJanelaAberta } from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  Botao,
  Esqueleto,
  Grupo,
  Icone,
  Selecao,
  TelaEstado,
  tituloSemServico,
} from "@app/ui";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAbertura } from "./abertura.ts";
import { resumoDaAgenda, semOcupados } from "./calendario.ts";
import { CriarGoogle } from "./criar-google.tsx";
import { DetalheExterno } from "./detalhe-externo.tsx";
import type { JanelaAberta } from "./edicao.ts";
import { eventoPendente } from "./eventos-pendentes.ts";
import { EventosExcluidos } from "./excluidas.tsx";
import { envioIncerto } from "./falhas-de-envio.ts";
import { FiltroGoogle } from "./filtro-google.tsx";
import { GradeDaSemana, LegendaDaAgenda } from "./grade.tsx";
import { JanelaDaAgenda, type NoEvento } from "./janela-evento.tsx";
import { useAgendaLocal } from "./local.tsx";
import {
  confirmarEnvioDoFiltro,
  mascararFiltro,
  passaNaMascara,
  reconhecerFiltroLido,
  useMascaraDoFiltro,
} from "./mascara-filtro.ts";
import { usePeriodosDaAgenda } from "./mes.ts";
import { AvisoDaAgendaNoMac, useAgendaNoMac } from "./no-mac.tsx";
import { faltaRespostaDaAgenda, type HorarioDaSemana, useSemanaDaAgenda } from "./semana.ts";
import { Calendario, Hoje, NavegacaoDaAgenda, useVistaDaAgenda } from "./visoes.tsx";

const ENDERECO = "/agenda";

let aberturaDoPainel: { conta: string; ocorrencia: HorarioDaSemana } | null = null;
export function solicitarAberturaDoPainel(conta: string, ocorrencia: HorarioDaSemana) {
  aberturaDoPainel = { conta, ocorrencia };
}

const fusoDoAparelho = () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone);

function intervaloDaSemana(inicio: DiaCivil, fimExclusivo: DiaCivil) {
  const fim = somarDias(fimExclusivo, -1);
  const formato = new Intl.DateTimeFormat("pt-BR", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const de =
    inicio.slice(0, 7) === fim.slice(0, 7)
      ? Number(inicio.slice(8))
      : formato.format(new Date(inicio));
  return `${de} a ${formato.format(new Date(fim))}`;
}

function TelaAgenda({ noEvento }: { noEvento?: NoEvento; fusoInicial?: Fuso | null | undefined }) {
  const local = useAgendaLocal();
  const [excluidas, mostrarExcluidas] = useState(false);
  const voltar = useRef<HTMLButtonElement>(null);
  const cliente = useCliente();
  const { semInternet } = useAgendaNoMac();
  const [calendarios, mostrarCalendarios] = useState(false);
  const { vista, mudarVista } = useVistaDaAgenda();
  const [feriados, mostrarFeriados] = useState(true);
  const [atualizacoes, mostrarAtualizacoes] = useState(false);
  const foco = useRef<string | null>(null);
  const [escolhendoDestino, escolherDestino] = useState(false);
  const [criandoNoGoogle, setCriandoNoGoogle] = useState(false);
  const { dados, erro, reler, irPara } = useSemanaDaAgenda();
  const semAcesso = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  const [agora, setAgora] = useState(() => cliente.relogio.agora());
  const [escolha, escolherDia] = useState<DiaCivil | null>(null);
  const mascara = useMascaraDoFiltro(cliente.dados.conta);
  // Quando o serviço já responde com o filtro escolhido, quem manda na grade volta a ser ele.
  useEffect(() => {
    if (mascara && dados?.google)
      reconhecerFiltroLido(cliente.dados.conta, dados.google.filter, dados.google.version);
  }, [cliente.dados.conta, dados, mascara]);
  const externa = useJanelaAberta<{
    ocorrencia: HorarioDaSemana;
    acionador: HTMLElement;
  }>();
  const { atual: janela, abrir: abrirJanela, encerrar } = useAbertura<JanelaAberta>();
  const [aviso, setAviso] = useState<{ texto: string; desfazer?: Comando; erro?: string } | null>(
    null,
  );
  const [restaurando, setRestaurando] = useState(false);
  const operacaoDeDesfazer = useRef<Operacao | null>(null);
  const acaoNova = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!aberturaDoPainel) return;
    if (aberturaDoPainel.conta !== cliente.dados.conta) {
      aberturaDoPainel = null;
      return;
    }
    if (semAcesso || !dados || !acaoNova.current) return;
    const { ocorrencia } = aberturaDoPainel;
    aberturaDoPainel = null;
    abrirJanela({ modo: "editar", ocorrencia, acionador: acaoNova.current });
  }, [dados, cliente.dados.conta, abrirJanela, semAcesso]);

  useEffect(() => {
    const atualizar = () => setAgora(cliente.relogio.agora());
    const id = window.setInterval(atualizar, 60_000);
    window.addEventListener("focus", atualizar);
    return () => {
      window.removeEventListener("focus", atualizar);
      window.clearInterval(id);
    };
  }, [cliente.relogio]);

  async function desfazer() {
    if (!aviso?.desfazer || restaurando) return;
    const operacao = operacaoDeDesfazer.current ?? criarOperacao(aviso.desfazer, cliente);
    operacaoDeDesfazer.current = operacao;
    setRestaurando(true);
    try {
      const recibo = await cliente.dados.enviar(operacao);
      operacaoDeDesfazer.current = null;
      if (recibo.result !== "applied") {
        setAviso({
          texto: aviso.texto,
          erro: recibo.message ?? "Não foi possível desfazer a exclusão.",
        });
        return;
      }
      setAviso({ texto: "Compromisso restaurado." });
      reler();
    } catch (erro) {
      if (envioIncerto(erro)) reler();
      else operacaoDeDesfazer.current = null;
      setAviso({ ...aviso, erro: "Não foi possível confirmar. Tente desfazer de novo." });
    } finally {
      setRestaurando(false);
    }
  }

  const semConexao = !local && faltaRespostaDaAgenda(erro);
  const avisoDaSemana = semAcesso
    ? "Seu acesso atual não permite ler a Agenda."
    : erro
      ? semConexao
        ? avisoSemServico(
            "Não foi possível atualizar a semana. A Agenda precisa de internet para atualizar.",
          )
        : "Não foi possível atualizar a semana."
      : null;
  const hoje = dados ? diaCivilDe(agora, dados.time_zone) : undefined;
  const dentroDaSemana = (dia?: DiaCivil | null): dia is DiaCivil =>
    Boolean(dados && dia && dia >= dados.starts_on && dia < dados.ends_before);
  const dia =
    dados && (dentroDaSemana(escolha) ? escolha : dentroDaSemana(hoje) ? hoje : dados.starts_on);

  const periodos = usePeriodosDaAgenda(semAcesso ? undefined : dados, dia);
  const filtrados =
    dados && mascara
      ? { ...dados, occurrences: dados.occurrences.filter((item) => passaNaMascara(mascara, item)) }
      : dados;
  const dadosExibidos = filtrados && vista === "Mês" ? semOcupados(filtrados) : filtrados;
  // Hoje segue a mesma regra dentro e fora da semana selecionada, inclusive na troca de vista.
  const complemento =
    vista === "Mês"
      ? {
          ...(periodos.mes && { mes: semOcupados(periodos.mes) }),
          ...(periodos.hoje && { hoje: semOcupados(periodos.hoje) }),
        }
      : periodos;
  const resumo =
    dadosExibidos && !semAcesso ? resumoDaAgenda(dadosExibidos, agora, complemento) : undefined;
  const vazio =
    vista === "Semana" ? !dadosExibidos?.occurrences.length : dia && resumo?.quantidade(dia) === 0;
  const filtro = local ? undefined : (mascara ?? dados?.google?.filter);
  const semContas =
    filtro &&
    !filtro.own_visible &&
    dados?.google?.accounts.every((conta) => filtro.hidden_connections.includes(conta.id));
  const podeEscolher = Boolean(
    !local &&
      !semAcesso &&
      !semInternet &&
      dados?.google_write_available &&
      dados.google?.accounts.length,
  );

  function novoEvento(acionador: HTMLButtonElement) {
    if (!dia) return;
    escolherDestino(false);
    abrirJanela({ modo: "nova", posicao: { dia, minuto: 480 }, acionador });
  }
  function selecionar(data: DiaCivil, alvo: string) {
    // A leitura da semana desmonta a grade. Retomar o controle sem roubar o foco de uma janela.
    foco.current = data !== dia || alvo === "Dia" ? alvo : null;
    escolherDia(data);
    if (!dentroDaSemana(data)) irPara(data);
  }
  useLayoutEffect(() => {
    const alvo = foco.current;
    if (!alvo || !dados) return;
    foco.current = null;
    if (semAcesso || janela) return;
    const ativo = document.activeElement;
    if (
      ativo &&
      ativo !== document.body &&
      !ativo.closest(
        ".agenda-tela [data-foco-agenda],.agenda-datas,.agenda-hoje,.agenda-resumo-do-mes",
      )
    )
      return;
    document.querySelector<HTMLElement>(`.agenda-tela [data-foco-agenda="${alvo}"]`)?.focus();
  });
  const recursos = dadosExibidos;
  const atual = resumo?.hoje;

  function voltarHoje() {
    if (!atual) return;
    mudarVista("Dia");
    mostrarCalendarios(false);
    selecionar(atual, "Dia");
  }

  const mostrarLateral = dados && recursos && dia && atual && resumo && !semAcesso && (
    <Botao
      className="agenda-mostrar-calendarios"
      variante="suave"
      aria-controls="agenda-lateral"
      aria-expanded={calendarios}
      onClick={() => mostrarCalendarios(!calendarios)}
    >
      <Icone nome={local ? "calendario" : "ajustes"} />
      {local ? "Calendário" : "Calendários"}
    </Botao>
  );

  if (local && excluidas)
    return (
      <section className="agenda-tela">
        <EventosExcluidos
          voltar={() => {
            mostrarExcluidas(false);
            setAviso(null);
            reler();
            requestAnimationFrame(() => voltar.current?.focus());
          }}
        />
      </section>
    );
  return (
    <section className="agenda-tela" aria-labelledby="agenda-titulo">
      <header className="agenda-cabecalho">
        <div>
          <h1 id="agenda-titulo" tabIndex={local ? -1 : undefined}>
            Agenda
          </h1>
        </div>
        {local ? (
          <>
            {mostrarLateral}
            <Botao variante="texto" ref={voltar} onClick={() => mostrarExcluidas(true)}>
              Excluídas
            </Botao>
          </>
        ) : (
          <AcaoDoCabecalho />
        )}
        <Botao
          ref={acaoNova}
          className="agenda-novo-evento"
          variante="principal"
          disabled={!dia || semAcesso}
          aria-expanded={podeEscolher ? escolhendoDestino : undefined}
          onClick={(evento) => {
            if (podeEscolher) escolherDestino(!escolhendoDestino);
            else novoEvento(evento.currentTarget);
          }}
        >
          <Icone nome="mais" /> Novo evento
        </Botao>
      </header>
      {podeEscolher && escolhendoDestino && (
        <Grupo
          className="agenda-destino"
          onKeyDown={(evento) => {
            if (evento.key !== "Escape") return;
            evento.preventDefault();
            escolherDestino(false);
            acaoNova.current?.focus();
          }}
        >
          <legend>Em qual calendário?</legend>
          <Botao
            variante="contorno"
            onClick={() => {
              const botao = acaoNova.current;
              if (!botao) return;
              botao.focus();
              novoEvento(botao);
            }}
          >
            {lerProduto().nome}
          </Botao>
          <Botao
            variante="contorno"
            onClick={() => {
              acaoNova.current?.focus();
              escolherDestino(false);
              setCriandoNoGoogle(true);
            }}
          >
            Google Agenda
          </Botao>
        </Grupo>
      )}
      {criandoNoGoogle && dia && dados && (
        <CriarGoogle
          dia={dia}
          fuso={dados.time_zone}
          semRede={semInternet}
          aoFechar={() => setCriandoNoGoogle(false)}
          aoMudar={reler}
        />
      )}
      {aviso && !semAcesso && (
        <div className="agenda-aviso">
          <p role="status">{aviso.texto}</p>
          {aviso.desfazer && (
            <Botao variante="texto" onClick={() => void desfazer()} carregando={restaurando}>
              Desfazer
            </Botao>
          )}
          {aviso.erro && <p role="alert">{aviso.erro}</p>}
        </div>
      )}
      {dados && recursos && dia && atual && resumo && !semAcesso ? (
        <>
          {!local && mostrarLateral}
          <div className="agenda-conjunto">
            <aside
              id="agenda-lateral"
              className="agenda-lateral"
              data-aberto={calendarios}
              aria-label="Calendários"
            >
              <Calendario
                mini
                voltarHoje={voltarHoje}
                resumo={resumo}
                dia={dia}
                selecionar={selecionar}
                feriados={feriados}
              />
              <Hoje resumo={resumo} ver={voltarHoje} />
              {!local && (
                <section className="agenda-fontes" aria-label="Calendários visíveis">
                  {dados.google && dados.google.accounts.length > 0 ? (
                    <>
                      <Botao
                        className="agenda-configurar"
                        aria-label={calendarios ? "Atualizações dos calendários" : "Calendários"}
                        variante="texto"
                        aria-expanded={atualizacoes}
                        onClick={() => mostrarAtualizacoes(!atualizacoes)}
                      >
                        <Icone nome="ajustes" tamanho={16} />{" "}
                        {calendarios ? "Atualizações dos calendários" : "Calendários"}
                      </Botao>
                      <FiltroGoogle
                        aberto={atualizacoes}
                        // A caixa mostra a escolha na hora, e a próxima parte dela, não da leitura velha.
                        estado={mascara ? { ...dados.google, filter: mascara } : dados.google}
                        fuso={dados.time_zone}
                        reler={reler}
                        aoFiltrar={(filtro) => mascararFiltro(cliente.dados.conta, filtro)}
                        aoConfirmar={(filtro, versao) =>
                          confirmarEnvioDoFiltro(cliente.dados.conta, filtro, versao)
                        }
                        aoCancelar={() => mascararFiltro(cliente.dados.conta, null)}
                      />
                    </>
                  ) : (
                    <Botao
                      className="agenda-conectar"
                      variante="texto"
                      onClick={() => cliente.navegacao.irPara("/ajustes/conexoes")}
                    >
                      Google · Ajustes <Icone nome="avancar" tamanho={14} /> Conexões
                    </Botao>
                  )}
                  <Selecao
                    rotulo="Feriados nacionais"
                    checked={feriados}
                    onChange={(e) => mostrarFeriados(e.currentTarget.checked)}
                  />
                </section>
              )}
            </aside>
            <div className="agenda-principal">
              <NavegacaoDaAgenda
                dia={dia}
                hoje={atual}
                vista={vista}
                selecionar={selecionar}
                mudarVista={mudarVista}
                intervalo={intervaloDaSemana(dados.starts_on, dados.ends_before)}
              />
              {vista === "Mês" && (
                <Calendario
                  resumo={resumo}
                  dia={dia}
                  selecionar={selecionar}
                  feriados={feriados}
                  intervalo={intervaloDaSemana(dados.starts_on, dados.ends_before)}
                />
              )}
              <AvisoDaAgendaNoMac fuso={dados.time_zone} />
              {avisoDaSemana && !janela && (
                <div className="agenda-aviso">
                  <p role="status">{avisoDaSemana}</p>
                  <Botao variante="texto" onClick={reler}>
                    Tentar novamente
                  </Botao>
                </div>
              )}
              {dados.limited && <p role="status">A semana mostra os primeiros 500 compromissos.</p>}
              {!local &&
                dados.google &&
                dados.google.accounts.length > 0 &&
                dados.starts_on <
                  diaCivilDe(instante(dados.google.retention_start), dados.time_zone) && (
                  <p role="status">Não há dados do Google anteriores aos últimos 12 meses.</p>
                )}
              {!local && dados.google_series_pending && (
                <p role="status">Alguns compromissos conectados podem não estar completos.</p>
              )}
              {dados.unsupported_time_zone && (
                <p role="status">
                  Um ou mais compromissos não aparecem por terem fuso incompatível.
                </p>
              )}
              {vazio && (semContas || vista !== "Mês") && (
                <p className="agenda-semana-vazia">
                  {semContas
                    ? "Nenhuma conta selecionada."
                    : vista === "Semana"
                      ? "Nenhum compromisso nesta semana."
                      : "Nenhum compromisso neste dia."}
                </p>
              )}
              <GradeDaSemana
                key={vista}
                dados={recursos}
                vista={vista}
                selecionado={dia}
                abrirDia={() => {
                  mudarVista("Dia");
                  selecionar(dia, "Dia");
                }}
                semContas={Boolean(semContas)}
                feriados={feriados}
                selecionar={escolherDia}
                agora={agora}
                criar={(posicao, acionador) => abrirJanela({ modo: "nova", posicao, acionador })}
                abrir={(ocorrencia, acionador) => {
                  if (ocorrencia.external) externa.abrir({ ocorrencia, acionador });
                  else abrirJanela({ modo: "editar", ocorrencia, acionador });
                }}
                mover={(ocorrencia, posicao, acionador) => {
                  if (!ocorrencia.external)
                    abrirJanela({ modo: "mover", ocorrencia, posicao, acionador });
                }}
              />
              {vista !== "Mês" && <LegendaDaAgenda />}
            </div>
          </div>
        </>
      ) : erro ? (
        <TelaEstado
          titulo={
            semAcesso
              ? "Sem acesso à Agenda"
              : semConexao
                ? tituloSemServico("Agenda sem internet")
                : "Não foi possível carregar a Agenda"
          }
          descricao={
            semAcesso
              ? "Seu acesso atual não permite ler a Agenda."
              : semConexao
                ? avisoSemServico("A Agenda precisa de internet para carregar a semana.")
                : "Tente carregar a semana novamente."
          }
          icone={semAcesso ? "permissao" : local ? "aviso" : "offline"}
        >
          {!semAcesso && (
            <Botao variante="horizonte" onClick={reler}>
              Tentar novamente
            </Botao>
          )}
          {/* De uma semana que a cópia não tem, o caminho de volta não depende da rede. */}
          {semConexao && (
            <Botao variante="texto" onClick={() => irPara(diaCivilDe(agora, fusoDoAparelho()))}>
              Voltar para esta semana
            </Botao>
          )}
        </TelaEstado>
      ) : (
        <Esqueleto rotulo="Carregando a semana…" />
      )}
      {/* Se o acesso mudar, a semana sai da tela sem desmontar o texto em edição. */}
      {dados && (
        <>
          {externa.montar(({ ocorrencia, acionador }, fechar) => (
            <DetalheExterno
              ocorrencia={ocorrencia}
              acionador={acionador}
              fuso={dados.time_zone}
              versao={dados.google?.version}
              aoAtualizar={reler}
              aoFechar={() => {
                fechar();
                reler();
              }}
            />
          ))}
          {janela && (
            <JanelaDaAgenda
              key={janela.numero}
              noEvento={noEvento}
              janela={janela.dados}
              semana={dados}
              fuso={dados.time_zone}
              focoAlternativo={acaoNova}
              avisoDaSemana={avisoDaSemana}
              aoReler={reler}
              aoFechar={() => {
                encerrar(janela);
                if (janela.dados.modo === "nova" && eventoPendente(cliente.dados)) reler();
              }}
              aoSalvar={(texto, desfazer) => {
                operacaoDeDesfazer.current = null;
                setAviso({ texto, ...(desfazer && { desfazer }) });
                reler();
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

export const telaDaAgenda = {
  id: "agenda",
  endereco: ENDERECO,
  titulo: "Agenda",
  icone: "calendario" as const,
  Tela: TelaAgenda,
};
