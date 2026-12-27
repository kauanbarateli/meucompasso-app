"use client";

import { FalhaDeDados } from "@app/cliente/dados";
import {
  type Aviso,
  Bloco,
  Botao,
  Esqueleto,
  Icone,
  Lista,
  PilhaAvisos,
  TelaEstado,
} from "@app/ui";
import {
  type ComponentType,
  type MouseEventHandler,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { ResumoBiblioteca } from "./contrato.ts";
import {
  consultaDoBloco,
  erroDeLeitura,
  useBiblioteca,
  useEnvioDeLeitura,
  useHistorico,
  useLeituraAtual,
} from "./lib/cliente.ts";
import { type AcaoDeLeitura, JanelaBiblioteca } from "./lib/janela.tsx";
import { LivroAtual, mostrarDiaDoRegistro, mostrarMinutos, mostrarNumero } from "./lib/livro.tsx";
import "./lib/biblioteca.css";

const diaCurto = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short" });
const dataCompleta = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
});
const diaDoMes = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", day: "numeric" });
const data = (dia: string) => new Date(`${dia}T00:00:00.000Z`);

function FalhaNaBiblioteca({ erro, reler }: { erro: unknown; reler: () => void }) {
  const proibido = erro instanceof FalhaDeDados && erro.codigo === "sem_permissao";
  const semRede = erro instanceof FalhaDeDados && erro.codigo === "sem_resposta";
  return (
    <TelaEstado
      titulo={proibido ? "Sem permissão" : semRede ? "Sem conexão" : "Biblioteca indisponível"}
      icone={proibido ? "permissao" : semRede ? "offline" : "erro"}
      descricao={erroDeLeitura(erro)}
    >
      {!proibido && (
        <Botao variante="contorno" onClick={reler}>
          Tentar de novo
        </Botao>
      )}
    </TelaEstado>
  );
}

function AvisoDeReleitura({
  origem,
  erro,
  reler,
}: {
  origem: "A Biblioteca" | "A leitura atual" | "O histórico";
  erro: unknown;
  reler: () => void;
}) {
  return (
    <div className="biblioteca-releitura">
      <p role="status">A atualização falhou. {origem} mostra os últimos dados disponíveis.</p>
      {!(erro instanceof FalhaDeDados && erro.codigo === "sem_permissao") && (
        <Botao variante="contorno" onClick={reler}>
          Tentar atualizar
        </Botao>
      )}
    </div>
  );
}

function Adicionar({
  alvo,
  abrir,
}: {
  alvo: RefObject<HTMLButtonElement | null>;
  abrir: MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <Botao
      ref={alvo}
      variante="texto"
      className="biblioteca-adicionar"
      aria-label="Adicionar livro"
      onClick={abrir}
    >
      <Icone nome="mais" tamanho={18} />
    </Botao>
  );
}

function Avisos({
  origem,
  aviso,
  dispensar,
}: {
  origem: RefObject<HTMLElement | null>;
  aviso: Aviso | null;
  dispensar: () => void;
}) {
  return <PilhaAvisos origemRef={origem} avisos={aviso ? [aviso] : []} dispensar={dispensar} />;
}

function LeituraAtual() {
  const leitura = useLeituraAtual();
  const livro = leitura.dados?.livro ?? null;
  const retorno = useRef<HTMLButtonElement>(null);
  const aberturas = useRef(0);
  const [acao, setAcao] = useState<(AcaoDeLeitura & { abertura: number }) | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const proximoAviso = useRef(0);
  const abrirJanela = (nova: AcaoDeLeitura) => setAcao({ ...nova, abertura: ++aberturas.current });
  const abrir: MouseEventHandler<HTMLButtonElement> = ({ currentTarget }) =>
    abrirJanela({ tipo: "livro", acionador: currentTarget });
  const salvou = (_recibo: unknown, feita: AcaoDeLeitura) => {
    void leitura.revalidar();
    setAviso({
      id: ++proximoAviso.current,
      texto: feita.tipo === "livro" ? "Livro adicionado." : "Leitura salva.",
      tipo: "sucesso",
    });
  };
  return (
    <Bloco
      titulo="Leitura atual"
      icone="biblioteca"
      className="biblioteca-painel"
      acao={livro ? <Adicionar alvo={retorno} abrir={abrir} /> : undefined}
    >
      {leitura.dados && leitura.erro && (
        <AvisoDeReleitura
          origem="A leitura atual"
          erro={leitura.erro}
          reler={leitura.tentarDeNovo}
        />
      )}
      {!leitura.dados && leitura.erro ? (
        <FalhaNaBiblioteca erro={leitura.erro} reler={leitura.tentarDeNovo} />
      ) : !leitura.dados ? (
        <Esqueleto rotulo="Carregando leitura atual" />
      ) : livro ? (
        <LivroAtual
          livro={livro}
          pequeno
          registrar={({ currentTarget }) =>
            abrirJanela({ tipo: "leitura", livro, acionador: currentTarget })
          }
        />
      ) : (
        <div className="biblioteca-vazio">
          <p>Adicione um livro para acompanhar sua leitura.</p>
          <Botao ref={retorno} variante="suave" onClick={abrir}>
            <Icone nome="mais" tamanho={16} /> Adicionar livro
          </Botao>
        </div>
      )}
      <Avisos origem={retorno} aviso={aviso} dispensar={() => setAviso(null)} />
      {acao && (
        <JanelaBiblioteca
          key={acao.abertura}
          alvo={acao}
          retorno={retorno}
          fechou={(conferir) => {
            setAcao((atual) => (atual === acao ? null : atual));
            if (conferir) void leitura.revalidar();
          }}
          conferirEnvio={leitura.revalidar}
          salvou={salvou}
        />
      )}
    </Bloco>
  );
}

function useAcompanhamento() {
  const leitura = useLeituraAtual();
  return {
    disponivel: Boolean(leitura.dados),
    fuso: leitura.dados?.fuso ?? null,
    demorado: leitura.demorado,
    atualizadoEm: leitura.atualizadoEm,
    tentarDeNovo: leitura.tentarDeNovo,
  };
}

export const blocoDeLeituraAtual = {
  id: "leitura-atual",
  modulo: "biblioteca",
  titulo: "Leitura atual",
  Bloco: LeituraAtual,
  lugar: { coluna: "estreita", ordem: 2 } as const,
  acompanhamento: { consulta: consultaDoBloco, useLeitura: useAcompanhamento },
};

function RitmoDeLeitura({ semana }: { semana: ResumoBiblioteca["semana"] }) {
  const tabela = useId();
  const [tabelaAberta, setTabelaAberta] = useState(false);
  const maior = Math.max(1, ...semana.dias.map((dia) => dia.minutos));
  const inicio = data(semana.inicio);
  const fim = data(semana.fim);
  const de =
    inicio.getUTCMonth() === fim.getUTCMonth()
      ? diaDoMes.format(inicio)
      : dataCompleta.format(inicio);
  return (
    <Bloco
      titulo="Ritmo de leitura"
      icone="ritmo-leitura"
      className="biblioteca-ritmo"
      contador={`${de} a ${dataCompleta.format(fim)}`}
    >
      <div className="biblioteca-ritmo-resumo">
        <strong>{mostrarMinutos(semana.minutos)}</strong>
        <span>
          {mostrarNumero(semana.diasDeLeitura) +
            (semana.diasDeLeitura === 1 ? " dia de leitura" : " dias de leitura")}
        </span>
      </div>
      <div className="biblioteca-grafico-cabecalho">
        <span>Minutos por dia</span>
        <Botao
          variante="texto"
          aria-expanded={tabelaAberta}
          aria-controls={tabela}
          onClick={() => setTabelaAberta(!tabelaAberta)}
        >
          {tabelaAberta ? "Ocultar tabela" : "Ver em tabela"}
        </Botao>
      </div>
      <div className="biblioteca-grafico" aria-hidden="true">
        {semana.dias.map(({ dia, minutos, temRegistro }) => (
          <div className="biblioteca-coluna" data-hoje={dia === semana.hoje} key={dia}>
            <div className="biblioteca-altura">
              <div
                className="biblioteca-barra"
                data-tempo={minutos > 0}
                data-registro={temRegistro}
                style={{ "--biblioteca-altura": `${(minutos / maior) * 74}%` }}
              >
                {minutos > 0 && (
                  <span className="biblioteca-barra-valor">{mostrarNumero(minutos)}</span>
                )}
              </div>
            </div>
            <span>{diaCurto.format(data(dia)).replace(".", "")}</span>
          </div>
        ))}
      </div>
      <p className="biblioteca-ultima">
        <Icone nome="tempo-leitura" tamanho={17} /> <span>Última sessão</span>
        <strong>{semana.ultimaSessao === null ? "—" : mostrarMinutos(semana.ultimaSessao)}</strong>
      </p>
      <div className="biblioteca-tabela" id={tabela} hidden={!tabelaAberta}>
        <table>
          <caption className="leitor">Minutos por dia da semana</caption>
          <thead>
            <tr>
              <th scope="col">Dia</th>
              <th scope="col">Tempo</th>
            </tr>
          </thead>
          <tbody>
            {semana.dias.map(({ dia, minutos, temRegistro }) => (
              <tr key={dia} tabIndex={0} data-hoje={dia === semana.hoje}>
                <th scope="row">
                  {dataCompleta.format(data(dia))}
                  {dia === semana.hoje && <span className="leitor"> (hoje)</span>}
                </th>
                <td>
                  {minutos > 0
                    ? mostrarMinutos(minutos)
                    : temRegistro
                      ? "Sem tempo anotado"
                      : "Sem registro"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Bloco>
  );
}

export function Biblioteca({
  noLivro: NoLivro,
}: {
  /** Encaixe junto do livro aberto. Quem monta o aplicativo diz o que entra. */
  noLivro?: ComponentType<{ livro: { id: string } }> | undefined;
}) {
  const leitura = useBiblioteca();
  const retorno = useRef<HTMLButtonElement>(null);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  useEffect(() => {
    const endereco = new URL(location.href);
    const pedido = endereco.searchParams.get("livro");
    if (!pedido) return;
    endereco.searchParams.delete("livro");
    history.replaceState(history.state, "", endereco);
    setEscolhido(pedido);
  }, []);
  const aberturas = useRef(0);
  const [acao, setAcao] = useState<(AcaoDeLeitura & { abertura: number }) | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const proximoAviso = useRef(0);
  const [excluido, setExcluido] = useState<{ id: string; versao: number }>();
  const botaoDesfazer = useRef<HTMLButtonElement>(null);
  const levarFocoAoDesfazer = useRef(false);
  useEffect(() => {
    if (!acao && excluido && levarFocoAoDesfazer.current) {
      levarFocoAoDesfazer.current = false;
      botaoDesfazer.current?.focus();
    }
  }, [acao, excluido]);
  const dados = leitura.dados;
  const livro = dados?.livros.find(({ id }) => id === (escolhido ?? dados.leituraAtual));
  const historico = useHistorico(livro?.id ?? null);
  const { enviar, enviando } = useEnvioDeLeitura();
  const avisar = (texto: string, tipo: Aviso["tipo"] = "sucesso") =>
    setAviso({ id: ++proximoAviso.current, texto, tipo });
  const abrirJanela = (nova: AcaoDeLeitura) => setAcao({ ...nova, abertura: ++aberturas.current });
  const abrir: MouseEventHandler<HTMLButtonElement> = ({ currentTarget }) =>
    abrirJanela({ tipo: "livro", acionador: currentTarget });

  async function desfazer() {
    if (!excluido) return;
    try {
      const recibo = await enviar({
        command: "desfazerExclusaoDeLeitura",
        entity_id: excluido.id,
        observed_version: excluido.versao,
        changes: {
          deleted: { seen: true, next: false },
          confirmed_rewind: { seen: false, next: true },
        },
      });
      if (!recibo) return;
      if (recibo.result !== "applied") {
        avisar(recibo.message ?? "Não foi possível desfazer a exclusão.", "erro");
        return;
      }
      setExcluido(undefined);
      void leitura.revalidar();
      void historico.reler();
      avisar("Registro restaurado.");
      retorno.current?.focus();
    } catch {
      avisar("Não foi possível desfazer. Confira a conexão e tente de novo.", "erro");
    }
  }

  return (
    <div className="biblioteca-tela">
      <header className="biblioteca-titulo">
        <h1 tabIndex={-1}>Biblioteca</h1>
      </header>
      {dados && leitura.erro && (
        <AvisoDeReleitura origem="A Biblioteca" erro={leitura.erro} reler={leitura.tentarDeNovo} />
      )}
      {!dados && leitura.erro ? (
        <FalhaNaBiblioteca erro={leitura.erro} reler={leitura.tentarDeNovo} />
      ) : !dados ? (
        <Esqueleto rotulo="Carregando Biblioteca" />
      ) : (
        <div className="biblioteca-grade">
          <Bloco
            titulo="Leitura atual"
            icone="biblioteca"
            className="biblioteca-atual"
            acao={livro ? <Adicionar alvo={retorno} abrir={abrir} /> : undefined}
          >
            {livro ? (
              <>
                <LivroAtual
                  livro={livro}
                  registrar={({ currentTarget }) =>
                    abrirJanela({ tipo: "leitura", livro, acionador: currentTarget })
                  }
                />
                {NoLivro && <NoLivro key={livro.id} livro={{ id: livro.id }} />}
              </>
            ) : (
              <div className="biblioteca-vazio">
                <p>Adicione um livro para acompanhar sua leitura.</p>
                <Botao ref={retorno} variante="horizonte" onClick={abrir}>
                  <Icone nome="mais" tamanho={16} /> Adicionar livro
                </Botao>
              </div>
            )}
          </Bloco>
          <RitmoDeLeitura semana={dados.semana} />
          {livro && (
            <Bloco
              titulo="Histórico de leitura"
              className="biblioteca-largura-toda"
              icone="biblioteca"
            >
              {excluido && (
                <div className="biblioteca-desfazer">
                  <span role="status">Registro excluído.</span>
                  <Botao
                    ref={botaoDesfazer}
                    className="biblioteca-acao-historico"
                    variante="contorno"
                    carregando={enviando}
                    onClick={() => void desfazer()}
                  >
                    Desfazer
                  </Botao>
                </div>
              )}
              {historico.disponivel && Boolean(historico.erro) && (
                <AvisoDeReleitura
                  origem="O histórico"
                  erro={historico.erro}
                  reler={() => void historico.reler()}
                />
              )}
              {!historico.disponivel && historico.erro ? (
                <FalhaNaBiblioteca erro={historico.erro} reler={() => void historico.reler()} />
              ) : !historico.disponivel && historico.carregando ? (
                <Esqueleto rotulo="Carregando histórico" />
              ) : historico.registros.length ? (
                <Lista role="list" aria-label="Registros de leitura" className="biblioteca-lista">
                  {historico.registros.map((registro) => (
                    <li key={registro.id}>
                      <time dateTime={registro.read_on}>
                        {mostrarDiaDoRegistro(registro.read_on)}
                      </time>
                      <span>
                        {registro.page === null
                          ? "Sem página anotada"
                          : `Página ${mostrarNumero(registro.page)}`}
                      </span>
                      <span>
                        {registro.minutes === null
                          ? "Sem tempo anotado"
                          : mostrarMinutos(registro.minutes)}
                      </span>
                      <div>
                        <Botao
                          variante="texto"
                          onClick={({ currentTarget }) =>
                            abrirJanela({
                              tipo: "corrigir",
                              livro,
                              registro,
                              acionador: currentTarget,
                            })
                          }
                        >
                          Corrigir
                        </Botao>
                        <Botao
                          variante="texto"
                          onClick={({ currentTarget }) =>
                            abrirJanela({
                              tipo: "excluir",
                              livro,
                              registro,
                              acionador: currentTarget,
                            })
                          }
                        >
                          Excluir
                        </Botao>
                      </div>
                    </li>
                  ))}
                </Lista>
              ) : (
                <p>Nenhum registro de leitura para este livro.</p>
              )}
              {historico.mais && !historico.erro && (
                <Botao
                  variante="contorno"
                  carregando={historico.carregando}
                  onClick={() => void historico.verMais()}
                >
                  Ver mais
                </Botao>
              )}
            </Bloco>
          )}
          {dados.livros.length > 1 && (
            <Bloco titulo="Livros" className="biblioteca-largura-toda">
              <Lista role="list" className="biblioteca-lista" aria-label="Livros">
                {dados.livros.map((item) => (
                  <li key={item.id}>
                    <Botao
                      variante="texto"
                      aria-pressed={livro?.id === item.id}
                      onClick={() => setEscolhido(item.id)}
                    >
                      {item.title}
                    </Botao>
                    {item.author && <span>{item.author}</span>}
                    {item.progresso.pagina !== null && (
                      <span>{`Página ${mostrarNumero(item.progresso.pagina)}`}</span>
                    )}
                  </li>
                ))}
              </Lista>
            </Bloco>
          )}
        </div>
      )}
      <Avisos origem={retorno} aviso={aviso} dispensar={() => setAviso(null)} />
      {acao && (
        <JanelaBiblioteca
          key={acao.abertura}
          alvo={acao}
          retorno={retorno}
          fechou={(conferir) => {
            setAcao((atual) => (atual === acao ? null : atual));
            if (conferir) {
              void leitura.revalidar();
              void historico.reler();
            }
          }}
          conferirEnvio={() => Promise.all([leitura.revalidar(), historico.reler()])}
          atualizeRegistro={historico.lerRegistro}
          salvou={(recibo, feita) => {
            if (feita.tipo === "excluir" && recibo.version !== null) {
              levarFocoAoDesfazer.current = true;
              setExcluido({ id: recibo.entity_id, versao: recibo.version });
            } else {
              avisar(
                feita.tipo === "livro"
                  ? "Livro adicionado."
                  : feita.tipo === "corrigir"
                    ? "Registro corrigido."
                    : "Leitura salva.",
              );
            }
            void leitura.revalidar().then(() => {
              if (
                feita.tipo === "livro" &&
                leitura.ler()?.livros.some(({ id }) => id === recibo.entity_id)
              ) {
                setEscolhido(recibo.entity_id);
              }
            });
            if (feita.tipo !== "livro") void historico.reler();
          }}
        />
      )}
    </div>
  );
}
