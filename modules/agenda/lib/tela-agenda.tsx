import { type DiaCivil, diaCivilDe, type Fuso, fuso, instante, somarDias } from "@app/base/tempo";
import { type Comando, criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useJanelaAberta } from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  Botao,
  Esqueleto,
  Icone,
  TelaEstado,
  tituloSemServico,
} from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { ocorrenciasNoDia } from "../dominio.ts";
import { useAbertura } from "./abertura.ts";
import { CriarGoogle } from "./criar-google.tsx";
import { DetalheExterno } from "./detalhe-externo.tsx";
import type { JanelaAberta } from "./edicao.ts";
import { eventoPendente } from "./eventos-pendentes.ts";
import { envioIncerto } from "./falhas-de-envio.ts";
import { FiltroGoogle } from "./filtro-google.tsx";
import { GradeDaSemana, LegendaDaAgenda } from "./grade.tsx";
import { JanelaDaAgenda, type NoEvento } from "./janela-evento.tsx";
import {
  confirmarEnvioDoFiltro,
  mascararFiltro,
  reconhecerFiltroLido,
  useMascaraDoFiltro,
} from "./mascara-filtro.ts";
import { AvisoDaAgendaNoMac, useAgendaNoMac } from "./no-mac.tsx";
import {
  diaCurto,
  diaPorExtenso,
  faltaRespostaDaAgenda,
  type HorarioDaSemana,
  mesDaSemana,
  useSemanaDaAgenda,
} from "./semana.ts";

const ENDERECO = "/agenda";

let aberturaDoPainel: { conta: string; ocorrencia: HorarioDaSemana } | null = null;
export function solicitarAberturaDoPainel(conta: string, ocorrencia: HorarioDaSemana) {
  aberturaDoPainel = { conta, ocorrencia };
}

const fusoDoAparelho = () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone);

function TelaAgenda({
  noEvento,
  fusoInicial,
}: {
  noEvento?: NoEvento;
  fusoInicial?: Fuso | null | undefined;
}) {
  const cliente = useCliente();
  const { semInternet } = useAgendaNoMac();
  const [criandoNoGoogle, setCriandoNoGoogle] = useState(false);
  const { dados, erro, reler, irPara } = useSemanaDaAgenda();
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
    if (!dados || !acaoNova.current) return;
    const { ocorrencia } = aberturaDoPainel;
    aberturaDoPainel = null;
    abrirJanela({ modo: "editar", ocorrencia, acionador: acaoNova.current });
  }, [dados, cliente.dados.conta, abrirJanela]);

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

  const codigo = erro instanceof FalhaDeDados ? erro.codigo : null;
  const semConexao = faltaRespostaDaAgenda(erro);
  const avisoDaSemana = erro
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

  const dadosExibidos =
    dados && mascara
      ? {
          ...dados,
          occurrences: dados.occurrences.filter((item) => {
            if (item.busy) return false;
            if (item.external)
              return !item.external.sources.some((origem) =>
                mascara.hidden_connections.includes(origem.connection_id),
              );
            return mascara.own_visible;
          }),
        }
      : dados;
  const compromissosDoDia =
    dadosExibidos && dia
      ? ocorrenciasNoDia(dadosExibidos.occurrences, dia, dadosExibidos.time_zone).length
      : 0;
  const quantidade =
    compromissosDoDia === 1 ? "1 compromisso" : `${compromissosDoDia} compromissos`;

  return (
    <section className="agenda-tela" aria-labelledby="agenda-titulo">
      <header className="agenda-cabecalho">
        <div>
          <h1 id="agenda-titulo">Agenda</h1>
          <p className={dia ? undefined : "agenda-data-reservada"} aria-hidden={!dia}>
            {diaPorExtenso(dia ?? diaCivilDe(agora, fusoInicial ?? fuso("UTC")))}
          </p>
        </div>
        <AcaoDoCabecalho />
        <div className="agenda-cabecalho-acoes">
          <Botao
            ref={acaoNova}
            className="agenda-novo-evento"
            variante="principal"
            disabled={!dia}
            onClick={(evento) => {
              if (!dia) return;
              abrirJanela({
                modo: "nova",
                posicao: { dia, minuto: 480 },
                acionador: evento.currentTarget,
              });
            }}
          >
            <Icone nome="mais" /> Novo evento
          </Botao>
          {dia && dados?.google_write_available && dados.google?.accounts.length ? (
            <Botao disabled={semInternet} onClick={() => setCriandoNoGoogle(true)}>
              Novo evento no Google
            </Botao>
          ) : null}
        </div>
      </header>
      {criandoNoGoogle && dia && dados && (
        <CriarGoogle
          dia={dia}
          fuso={dados.time_zone}
          semRede={semInternet}
          aoFechar={() => setCriandoNoGoogle(false)}
          aoMudar={reler}
        />
      )}
      {aviso && (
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
      {dados && dia ? (
        <>
          <div className="agenda-barra">
            <div className="agenda-navegacao">
              <h2>{mesDaSemana(dia)}</h2>
              <Botao
                variante="texto"
                className="agenda-anterior"
                aria-label="Semana anterior"
                onClick={() => irPara(somarDias(dados.starts_on, -7))}
              >
                <Icone nome="avancar" />
              </Botao>
              <Botao
                variante="texto"
                aria-label="Próxima semana"
                onClick={() => irPara(somarDias(dados.starts_on, 7))}
              >
                <Icone nome="avancar" />
              </Botao>
              <Botao
                variante="contorno"
                onClick={() => {
                  const atual = hoje ?? dados.today;
                  escolherDia(atual);
                  irPara(atual);
                }}
              >
                Hoje
              </Botao>
              {dados.google && (
                <FiltroGoogle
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
              )}
              <p className="agenda-resumo-do-dia">
                {diaCurto(dia)} · {quantidade}
              </p>
            </div>
            <LegendaDaAgenda />
          </div>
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
          {dados.google &&
            dados.google.accounts.length > 0 &&
            dados.starts_on <
              diaCivilDe(instante(dados.google.retention_start), dados.time_zone) && (
              <p role="status">Não há dados do Google anteriores aos últimos 12 meses.</p>
            )}
          {dados.google_series_pending && (
            <p role="status">Alguns compromissos conectados podem não estar completos.</p>
          )}
          {dados.unsupported_time_zone && (
            <p role="status">Um ou mais compromissos não aparecem por terem fuso incompatível.</p>
          )}
          {!dadosExibidos?.occurrences.length && (
            <p className="agenda-semana-vazia">
              {dados.google &&
              !(mascara ?? dados.google.filter).own_visible &&
              dados.google.accounts.every((conta) =>
                (mascara ?? dados.google?.filter)?.hidden_connections.includes(conta.id),
              )
                ? "Nenhuma conta selecionada. Escolha uma conta para ver compromissos."
                : "Nenhum compromisso nesta semana."}
            </p>
          )}
          <GradeDaSemana
            dados={dadosExibidos ?? dados}
            agora={agora}
            diaSelecionado={dia}
            escolherDia={escolherDia}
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
      ) : erro ? (
        <TelaEstado
          titulo={
            codigo === "sem_permissao"
              ? "Sem acesso à Agenda"
              : semConexao
                ? tituloSemServico("Agenda sem internet")
                : "Não foi possível carregar a Agenda"
          }
          descricao={
            codigo === "sem_permissao"
              ? "Seu acesso atual não permite ler a Agenda."
              : semConexao
                ? avisoSemServico("A Agenda precisa de internet para carregar a semana.")
                : "Tente carregar a semana novamente."
          }
          icone={codigo === "sem_permissao" ? "permissao" : "offline"}
        >
          {codigo !== "sem_permissao" && (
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
