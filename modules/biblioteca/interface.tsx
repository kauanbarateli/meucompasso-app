"use client";

import { type Comando, FalhaDeDados, type Recibo } from "@app/cliente/dados";
import { substituirEndereco, useCliente } from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  type Aviso,
  avisoSemConcluir,
  Bloco,
  Botao,
  Esqueleto,
  Icone,
  Lista,
  PilhaAvisos,
  TelaEstado,
  tituloSemServico,
} from "@app/ui";
import {
  type ComponentType,
  type MouseEventHandler,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  type NotasDasObras,
  type ObraAssistida,
  type ResumoBiblioteca,
  respostaNotasDasObras,
} from "./contrato.ts";
import {
  consultaDoBloco,
  erroDeLeitura,
  useBiblioteca,
  useEnvioDeLeitura,
  useEstante,
  useHistorico,
  useLeituraAtual,
  useNotasDasObras,
} from "./lib/cliente.ts";
import { Prateleira, prateleiras, VoltarAEstante } from "./lib/estante.tsx";
import { ObrasExcluidas } from "./lib/excluidas.tsx";
import { type AcaoDeLeitura, JanelaBiblioteca } from "./lib/janela.tsx";
import { LeituraCronometrada } from "./lib/leitura-cronometrada.tsx";
import { LivroAtual, mostrarDiaDoRegistro, mostrarMinutos, mostrarNumero } from "./lib/livro.tsx";
import {
  type AcaoDeVideo,
  assistir,
  type Desfazivel,
  FilmesESeries,
  JanelaDeVideo,
  mudarSituacao,
  type NoVideo,
  nomeDaSituacao,
} from "./lib/video.tsx";
import "./lib/biblioteca.css";

export { ObrasDaNota, type TrechoDaNota } from "./lib/notas-da-obra.tsx";

import {
  BlocoDaNota,
  JanelaDeNotas,
  type ObraComNotas,
  type TrechoDaNota,
} from "./lib/notas-da-obra.tsx";

// A leitura em andamento exige o aceite da política de privacidade 3.
const CRONOMETRO_DE_LEITURA = true;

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
      titulo={
        proibido
          ? "Sem permissão"
          : semRede
            ? tituloSemServico("Sem conexão")
            : "Biblioteca indisponível"
      }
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

/** O botão do bloco não repete o nome do que está no alto da Biblioteca. */
const ADICIONAR_A_LEITURA = "Adicionar livro à leitura atual";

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
      aria-label={ADICIONAR_A_LEITURA}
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
          <p>Qual livro você está lendo?</p>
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

const DESFAZER = {
  registro: {
    comando: "desfazerAssistido",
    mudancas: { deleted: { seen: false, next: true } },
    pergunta: "Progresso salvo.",
    feito: "Progresso desfeito.",
  },
  obra: {
    comando: "desfazerExclusaoDeObra",
    mudancas: { deleted: { seen: true, next: false } },
    pergunta: "Obra excluída.",
    feito: "Obra restaurada.",
  },
  vinculo: {
    comando: "religarNotaAObra",
    mudancas: { removed: { seen: true, next: false } },
    pergunta: "Nota desligada.",
    feito: "Nota ligada de novo.",
  },
} as const;

export function Biblioteca({
  semConta,
  ...props
}: Parameters<typeof Shelf>[0] & { semConta?: boolean }) {
  const [trash, showTrash] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (semConta && trash)
    return (
      <ObrasExcluidas
        back={() => {
          showTrash(false);
          requestAnimationFrame(() => trigger.current?.focus());
        }}
      />
    );
  return (
    <Shelf
      {...props}
      trashButton={
        semConta ? (
          <Botao ref={trigger} variante="texto" onClick={() => showTrash(true)}>
            Excluídas
          </Botao>
        ) : undefined
      }
    />
  );
}

function Shelf({
  requestedId,
  trashButton,
  noLivro: NoLivro,
  noVideo: NoVideo,
  trechoDaNota: Trecho,
  criarNota: CriarNota,
}: {
  requestedId?: string | undefined;
  trashButton?: React.ReactNode;
  criarNota?: ComponentType<{ aoFechar: (id: string | null) => void }> | undefined;
  /** Encaixe junto do livro aberto. Quem monta o aplicativo diz o que entra. */
  noLivro?: ComponentType<{ livro: { id: string } }> | undefined;
  /** O mesmo, em cada série e filme. */
  noVideo?: NoVideo | undefined;
  /** O começo da nota ligada, no bloco ao lado dos filmes e séries. */
  trechoDaNota?: TrechoDaNota | undefined;
}) {
  const leitura = useBiblioteca();
  const estante = useEstante();
  const notas = useNotasDasObras();
  const [janelaDeNotas, setJanelaDeNotas] = useState<{
    obra: ObraComNotas;
    notas: NotasDasObras;
    acionador: HTMLButtonElement;
    abertura: number;
    notaInicial?: string;
  }>();
  const [novaNota, setNovaNota] = useState<{
    obra: ObraComNotas;
    acionador: HTMLButtonElement;
    componente: ComponentType<{ aoFechar: (id: string | null) => void }>;
  }>();
  const CriarNotaAberta = novaNota?.componente;
  const { ids, dados: porta, navegacao } = useCliente();
  const navegacaoAtual = useRef(navegacao);
  navegacaoAtual.current = navegacao;
  const [acaoDeVideo, setAcaoDeVideo] = useState<AcaoDeVideo & { abertura: number }>();
  const [desfazivel, setDesfazivel] = useState<Desfazivel>();
  const retorno = useRef<HTMLButtonElement>(null);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const [ficha, setFicha] = useState(false);
  const abrirLivro = useCallback((id: string) => {
    setEscolhido(id);
    setFicha(true);
  }, []);
  useEffect(() => {
    const endereco = new URL(location.href);
    const pedido = endereco.searchParams.get("livro");
    if (!pedido) return;
    endereco.searchParams.delete("livro");
    substituirEndereco(navegacaoAtual.current, endereco);
    abrirLivro(pedido);
  }, [abrirLivro]);
  const tela = useRef<HTMLDivElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // A busca pede uma obra por `?obra=`. O parâmetro é usado uma vez.
  const [pedida, setPedida] = useState<string | null>(requestedId ?? null);
  useEffect(() => {
    const ler = () => {
      const endereco = new URL(location.href);
      const obra = endereco.searchParams.get("obra");
      if (!obra) return;
      endereco.searchParams.delete("obra");
      substituirEndereco(navegacaoAtual.current, endereco);
      setPedida(obra);
    };
    ler();
    window.addEventListener("popstate", ler);
    return () => window.removeEventListener("popstate", ler);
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
  const selecionado = dados?.livros.find(({ id }) => id === escolhido);
  const livro = selecionado ?? dados?.livros.find(({ id }) => id === dados.leituraAtual);
  const detalhes = ficha && selecionado;
  const semLivro = Boolean(dados && escolhido && !selecionado);
  useEffect(() => {
    if (semLivro && !ficha) setEscolhido(null);
  }, [semLivro, ficha]);
  const { emLeitura, restantes } = prateleiras(dados?.livros ?? [], estante.dados);
  const fichaAnterior = useRef<string | null>(null);
  const livroAberto = ficha ? escolhido : null;
  useEffect(() => {
    const anterior = fichaAnterior.current;
    fichaAnterior.current = livroAberto;
    if (livroAberto) titulo.current?.focus();
    else if (anterior) {
      const exemplares = tela.current?.querySelectorAll<HTMLButtonElement>("[data-livro]") ?? [];
      const origem = [...exemplares].find((botao) => botao.dataset.livro === anterior);
      (origem ?? retorno.current ?? titulo.current)?.focus();
    }
  }, [livroAberto]);
  const historico = useHistorico(livro?.id ?? null);
  const { enviar, enviando } = useEnvioDeLeitura();
  const avisar = (texto: string, tipo: Aviso["tipo"] = "sucesso") =>
    setAviso({ id: ++proximoAviso.current, texto, tipo });
  const abrirJanela = (nova: AcaoDeLeitura) => setAcao({ ...nova, abertura: ++aberturas.current });
  const abrir: MouseEventHandler<HTMLButtonElement> = ({ currentTarget }) =>
    abrirJanela({ tipo: "livro", acionador: currentTarget });
  const abrirVideo = (nova: AcaoDeVideo) =>
    setAcaoDeVideo({ ...nova, abertura: ++aberturas.current });
  // Livro vira a leitura mostrada; série e filme recebem o foco onde estão.
  useEffect(() => {
    if (!pedida || !dados || !estante.dados) return;
    if (estante.dados.livros.some(({ id }) => id === pedida)) {
      setPedida(null);
      abrirLivro(pedida);
      return;
    }
    if (ficha) {
      setFicha(false);
      return;
    }
    const obras = tela.current?.querySelectorAll<HTMLElement>("[data-obra]") ?? [];
    const alvo = [...obras].find((obra) => obra.dataset.obra === pedida);
    // A estante em cache pode anteceder a obra; a releitura volta a tentar quando ela chegar.
    if (!alvo) return;
    setPedida(null);
    alvo.focus();
  }, [pedida, dados, estante.dados, ficha, abrirLivro]);
  const videos = estante.dados?.obras ?? [];
  const doLivro = estante.dados?.livros.find(({ id }) => id === livro?.id);
  const relerTudo = () =>
    Promise.all([leitura.revalidar(), estante.revalidar(), notas.revalidar(), historico.reler()]);

  const comNotas = (id: string): ObraComNotas | undefined => {
    const video = videos.find((obra) => obra.id === id);
    if (video) {
      return {
        id,
        titulo: video.title,
        kind: video.kind,
        page_count: null,
        season_episodes: video.season_episodes,
      };
    }
    const doCatalogo = dados?.livros.find((item) => item.id === id);
    return (
      doCatalogo && {
        id,
        titulo: doCatalogo.title,
        kind: "book",
        page_count: doCatalogo.page_count,
        season_episodes: null,
      }
    );
  };
  const abrirNotas = (id: string, acionador: HTMLButtonElement) => {
    const obra = comNotas(id);
    if (obra && notas.dados)
      setJanelaDeNotas({ obra, notas: notas.dados, acionador, abertura: ++aberturas.current });
  };
  // A nota do livro aberto; sem nenhuma, a ligada por último a qualquer obra.
  const ligacoes = notas.dados?.ligacoes ?? [];
  const emFoco =
    ligacoes.find(({ obra }) => obra.id === livro?.id) ?? (detalhes ? undefined : ligacoes[0]);

  /** O que acontece depois de um comando de série, filme ou obra ser aplicado. */
  function guardouVideo(recibo: Recibo, comando: Comando) {
    void relerTudo();
    const versao = recibo.version;
    if (versao === null) return;
    if (comando.command === "registrarAssistido") {
      setDesfazivel({ tipo: "registro", id: recibo.entity_id, versao });
    } else if (comando.command === "excluirObra") {
      setDesfazivel({ tipo: "obra", id: recibo.entity_id, versao });
    } else if (comando.command === "desligarNotaDaObra") {
      setDesfazivel({ tipo: "vinculo", id: recibo.entity_id, versao });
    } else {
      avisar(
        comando.command === "ligarNotaAObra"
          ? "Nota ligada."
          : comando.command === "alterarObra"
            ? "Obra atualizada."
            : "Obra adicionada.",
      );
    }
  }

  async function mandarVideo(comando: Comando) {
    try {
      const recibo = await enviar(comando);
      if (!recibo) return false;
      if (recibo.result !== "applied") {
        avisar(recibo.message ?? "Não foi possível salvar. Confira e tente de novo.", "erro");
        void relerTudo();
        return false;
      }
      guardouVideo(recibo, comando);
      return true;
    } catch (causa) {
      avisar(
        avisoSemConcluir("Não foi possível salvar. Confira a conexão e tente de novo.", causa),
        "erro",
      );
      return false;
    }
  }

  async function marcar(obra: ObraAssistida, acionador: HTMLButtonElement) {
    const proximo = obra.proximo;
    if (!proximo) return;
    const marcado = await mandarVideo(
      assistir(obra, ids.novo(), {
        season: proximo.temporada,
        episode: proximo.episodio,
        minute: null,
      }),
    );
    // O último da temporada abre a escolha do que vem agora; concluir é decisão da pessoa.
    if (marcado && proximo.episodio === obra.totalDaTemporada) {
      await estante.revalidar();
      const atual = estante.ler()?.obras.find(({ id }) => id === obra.id);
      if (atual) abrirVideo({ tipo: "fim", obra: atual, acionador });
    }
  }

  async function desfazerNaEstante() {
    if (!desfazivel) return;
    const { tipo, id, versao } = desfazivel;
    const desfez = await mandarVideo({
      command: DESFAZER[tipo].comando,
      entity_id: id,
      observed_version: versao,
      changes: DESFAZER[tipo].mudancas,
    });
    if (!desfez) return;
    setDesfazivel(undefined);
    avisar(DESFAZER[tipo].feito);
    retorno.current?.focus();
  }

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
    } catch (causa) {
      avisar(
        avisoSemConcluir("Não foi possível desfazer. Confira a conexão e tente de novo.", causa),
        "erro",
      );
    }
  }

  const novaNotaDoLivro = livro && CriarNota && (
    <Botao
      variante="suave"
      onClick={({ currentTarget }) => {
        const obra = comNotas(livro.id);
        if (obra) setNovaNota({ obra, acionador: currentTarget, componente: CriarNota });
      }}
    >
      Nova nota
    </Botao>
  );
  const registrar: MouseEventHandler<HTMLButtonElement> = ({ currentTarget }) => {
    if (livro) abrirJanela({ tipo: "leitura", livro, acionador: currentTarget });
  };
  const quantidade = dados?.livros.length ?? 0;
  const resumo = quantidade
    ? `${mostrarNumero(quantidade)} ${quantidade === 1 ? "livro" : "livros"}${estante.dados ? ` · ${mostrarNumero(emLeitura.length)} em leitura` : ""}`
    : null;

  return (
    <div className="biblioteca-tela" ref={tela}>
      <header
        className="biblioteca-titulo"
        data-sem-acoes={leitura.erro && !detalhes ? "" : undefined}
      >
        <div>
          {ficha && dados && (
            <VoltarAEstante
              voltar={() => setFicha(false)}
              livroRemovido={semLivro && !acaoDeVideo && !acao && !janelaDeNotas && !novaNota}
            />
          )}
          <h1 ref={titulo} tabIndex={-1}>
            {detalhes ? "Detalhes do livro" : "Biblioteca"}
          </h1>
          {!detalhes && resumo && <p>{resumo}</p>}
        </div>
        {trashButton ?? <AcaoDoCabecalho />}
        {CRONOMETRO_DE_LEITURA && dados && quantidade > 0 && (
          <LeituraCronometrada
            livros={dados.livros}
            inicial={livro?.id ?? dados.livros[0]?.id ?? ""}
            aoRegistrar={(id) => {
              if (!detalhes) setEscolhido(id);
              void relerTudo();
              avisar("Leitura salva.");
            }}
          />
        )}
        {detalhes ? (
          <Botao ref={retorno} onClick={registrar}>
            <Icone nome="mais" tamanho={16} /> Registrar leitura
          </Botao>
        ) : (
          <>
            <Botao ref={retorno} onClick={abrir} disabled={!dados || Boolean(leitura.erro)}>
              <Icone nome="mais" tamanho={16} /> Adicionar livro
            </Botao>
            <Botao
              variante="contorno"
              disabled={!dados || Boolean(leitura.erro)}
              onClick={({ currentTarget }) =>
                abrirVideo({ tipo: "cadastrar", acionador: currentTarget })
              }
            >
              <Icone nome="mais" tamanho={16} /> Adicionar filme ou série
            </Botao>
          </>
        )}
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
          {desfazivel && (
            <div className="biblioteca-desfazer biblioteca-largura-toda">
              <span role="status">{DESFAZER[desfazivel.tipo].pergunta}</span>
              <Botao
                variante="contorno"
                carregando={enviando}
                onClick={() => void desfazerNaEstante()}
              >
                Desfazer
              </Botao>
            </div>
          )}

          <div className="biblioteca-coluna-estante">
            {detalhes ? (
              <LivroAtual livro={detalhes} detalhes registrar={registrar} />
            ) : quantidade ? (
              <>
                <Prateleira titulo="Continue lendo" itens={emLeitura} abrir={abrirLivro} destaque />
                <Prateleira
                  titulo={emLeitura.length ? "Próximos na estante" : "Livros"}
                  itens={restantes}
                  abrir={abrirLivro}
                />
              </>
            ) : (
              <div className="biblioteca-vazio">
                <Icone nome="biblioteca" />
                <p>Nenhum livro na estante.</p>
                <Botao variante="contorno" aria-label={ADICIONAR_A_LEITURA} onClick={abrir}>
                  <Icone nome="mais" tamanho={16} /> Adicionar livro
                </Botao>
              </div>
            )}
            {livro && (
              <Bloco titulo="Histórico de leitura" className="biblioteca-historico">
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
          </div>
          <div className="biblioteca-coluna-estante">
            {livro && (
              <section className="biblioteca-atual">
                <h2>
                  {detalhes
                    ? "Organização"
                    : livro.id === dados.leituraAtual
                      ? "Última leitura"
                      : "Livro selecionado"}
                </h2>
                <div className="biblioteca-resumo">
                  {detalhes ? (
                    novaNotaDoLivro
                  ) : (
                    <LivroAtual livro={livro} acaoExtra={novaNotaDoLivro} registrar={registrar} />
                  )}
                  {doLivro && (
                    <p className="biblioteca-situacao">
                      <span>{nomeDaSituacao(doLivro.situacao, "book")}</span>
                      <Botao
                        variante="texto"
                        aria-label={`Editar ${livro.title}`}
                        onClick={({ currentTarget }) =>
                          abrirVideo({
                            tipo: "editar",
                            obra: {
                              ...doLivro,
                              kind: "book",
                              title: livro.title,
                              livro,
                              buscaDeCapas: dados.busca_de_capas === true,
                            },
                            acionador: currentTarget,
                          })
                        }
                      >
                        Editar
                      </Botao>
                      {notas.dados && (
                        <Botao
                          variante="texto"
                          aria-label={`Notas de ${livro.title}`}
                          onClick={({ currentTarget }) => abrirNotas(livro.id, currentTarget)}
                        >
                          Notas
                        </Botao>
                      )}
                    </p>
                  )}

                  {NoLivro && <NoLivro key={livro.id} livro={{ id: livro.id }} />}
                </div>
              </section>
            )}
            {emFoco && (
              <BlocoDaNota
                ligacao={emFoco}
                total={ligacoes.filter(({ obra }) => obra.id === emFoco.obra.id).length}
                trecho={Trecho}
                abrirTodas={(acionador) => abrirNotas(emFoco.obra.id, acionador)}
              />
            )}
            {!detalhes && <RitmoDeLeitura semana={dados.semana} />}
          </div>
          {!detalhes && (
            <>
              {!estante.dados && Boolean(estante.erro) && (
                <Bloco titulo="Filmes e séries" className="biblioteca-largura-toda">
                  <FalhaNaBiblioteca erro={estante.erro} reler={estante.tentarDeNovo} />
                </Bloco>
              )}
              {videos.length > 0 && (
                <FilmesESeries
                  obras={videos}
                  noVideo={NoVideo}
                  ocupado={enviando}
                  abrirNotas={notas.dados ? abrirNotas : undefined}
                  abrir={abrirVideo}
                  marcar={(obra, acionador) => void marcar(obra, acionador)}
                  concluir={(obra) => void mandarVideo(mudarSituacao(obra, "concluido"))}
                  className="biblioteca-largura-toda"
                />
              )}
            </>
          )}
        </div>
      )}
      <Avisos origem={retorno} aviso={aviso} dispensar={() => setAviso(null)} />
      {novaNota && CriarNotaAberta && (
        <CriarNotaAberta
          aoFechar={(id) => {
            const anterior = novaNota;
            setNovaNota(undefined);
            if (!id) return;
            void porta
              .consultar("notasDasObras")
              .then((valor) => {
                const lidas = respostaNotasDasObras.parse(valor);
                setJanelaDeNotas({
                  obra: anterior.obra,
                  acionador: anterior.acionador,
                  notas: lidas,
                  notaInicial: id,
                  abertura: ++aberturas.current,
                });
              })
              .catch(() =>
                avisar("Nota salva. Abra Notas para encontrá-la e ligue-a à obra depois.", "erro"),
              );
          }}
        />
      )}
      {janelaDeNotas && (
        <JanelaDeNotas
          key={janelaDeNotas.abertura}
          alvo={janelaDeNotas}
          obra={janelaDeNotas.obra}
          notas={janelaDeNotas.notas}
          notaInicial={janelaDeNotas.notaInicial}
          retorno={retorno}
          fechou={() => setJanelaDeNotas((atual) => (atual === janelaDeNotas ? undefined : atual))}
          salvou={guardouVideo}
        />
      )}
      {acaoDeVideo && (
        <JanelaDeVideo
          key={acaoDeVideo.abertura}
          alvo={acaoDeVideo}
          retorno={retorno}
          fechou={() => setAcaoDeVideo((atual) => (atual === acaoDeVideo ? undefined : atual))}
          salvou={guardouVideo}
          conferirFoto={() => void relerTudo()}
        />
      )}
      {acao && (
        <JanelaBiblioteca
          key={acao.abertura}
          alvo={acao}
          retorno={retorno}
          fechou={(conferir) => {
            setAcao((atual) => (atual === acao ? null : atual));
            if (conferir) {
              if (acao.tipo === "livro") void estante.revalidar();
              void leitura.revalidar();
              void historico.reler();
            }
          }}
          conferirEnvio={() => Promise.all([leitura.revalidar(), historico.reler()])}
          buscaDeCapas={dados?.busca_de_capas === true}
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
            void estante.revalidar();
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

export {
  type PortaDeCapaDeLivro,
  type PortaNativaDeCapaDeLivro,
  ProvedorDeCapaDeLivro,
} from "./lib/foto-livro.tsx";
export { primeiroLivro } from "./lib/primeiro-acesso.ts";
