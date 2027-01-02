/** Filmes e séries: o bloco da Biblioteca e as janelas de cadastro, progresso e edição. */

import type { Comando, Recibo } from "@app/cliente/dados";
import { useCliente, useJanelaComRascunho } from "@app/cliente/interface";
import {
  avisoSemConcluir,
  BarraDeProgresso,
  Bloco,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  Lista,
  PerguntaDeDescarte,
} from "@app/ui";
import {
  type ComponentType,
  type FormEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { LivroLido } from "../contrato.ts";
import { LIMITES, novaSerie, novoFilme, type ObraAssistida } from "../contrato.ts";
import { MOTIVOS, recusaDoEpisodio, recusaDoMinuto, SITUACOES, type Situacao } from "./assistir.ts";
import { useEnvioDeLeitura } from "./cliente.ts";
import { EscolhaDeCapa } from "./escolha-de-capa.tsx";
import {
  type Escolha,
  EstadoDaFoto,
  useEnvioDaFoto,
  useEscolha,
  usePortaDaFoto,
} from "./foto-livro.tsx";

const NOMES: Record<Situacao, string> = {
  quero_ver: "Quero ver",
  em_andamento: "Em andamento",
  concluido: "Concluído",
  abandonado: "Abandonado",
};

export const nomeDaSituacao = (situacao: Situacao, tipo: "book" | "series" | "film") =>
  tipo === "book" && situacao === "quero_ver" ? "Quero ler" : NOMES[situacao];

/** O que a janela de edição precisa, de livro, série ou filme. */
export interface ObraEditavel {
  livro?: LivroLido;
  buscaDeCapas?: boolean;
  id: string;
  version: number;
  kind: "book" | "series" | "film";
  title: string;
  status: Situacao | null;
  situacao: Situacao;
  release_year?: number | null;
  season_episodes?: (number | null)[] | null;
  duration_minutes?: number | null;
}

export type AcaoDeVideo = { acionador: HTMLButtonElement } & (
  | { tipo: "cadastrar" }
  | { tipo: "progresso" | "fim"; obra: ObraAssistida }
  | { tipo: "editar"; obra: ObraEditavel }
);

/** O que dá para desfazer logo depois: um registro de progresso ou a exclusão de uma obra. */
export interface Desfazivel {
  tipo: "registro" | "obra" | "vinculo";
  id: string;
  versao: number;
}

const tipoDeObra = { series: "Série", film: "Filme" } as const;

/** Encaixe junto de cada série e filme. Quem monta o aplicativo diz o que entra. */
export type NoVideo = ComponentType<{ obra: { id: string; tipo: "series" | "film" } }>;

export function descricaoDoVideo(obra: ObraAssistida) {
  if (obra.kind === "film") return `${obra.minuto ?? 0} de ${obra.duration_minutes} minutos`;
  const temporada = `${obra.temporada}ª temporada`;
  if (obra.proximo?.temporada === obra.temporada) {
    const total = obra.totalDaTemporada === null ? "" : ` de ${obra.totalDaTemporada}`;
    return `${temporada} · Próximo episódio ${obra.proximo.episodio}${total}`;
  }
  return `${temporada} concluída`;
}

export const assistir = (
  obra: ObraAssistida,
  id: string,
  medida: { season: number | null; episode: number | null; minute: number | null },
  confirmouVolta = false,
): Comando => ({
  command: "registrarAssistido",
  entity_id: id,
  observed_version: null,
  changes: {
    work_id: { next: obra.id },
    season: { next: medida.season },
    episode: { next: medida.episode },
    minute: { next: medida.minute },
    confirmed_rewind: { next: confirmouVolta },
  },
});

export const mudarSituacao = (obra: ObraEditavel, status: Situacao): Comando => ({
  command: "alterarObra",
  entity_id: obra.id,
  observed_version: obra.version,
  changes: { status: { seen: obra.status, next: status } },
});

export function CapaDeVideo({ obra }: { obra: ObraAssistida }) {
  const cor = Number.parseInt(obra.id.slice(-4), 16) % 6;
  return (
    <span className="biblioteca-capa biblioteca-capa--video" data-cor={cor} aria-hidden="true">
      <span>{obra.title}</span>
      <small className="biblioteca-etiqueta">
        <Icone nome={obra.kind === "series" ? "serie" : "filme"} tamanho={14} />
        {tipoDeObra[obra.kind]}
      </small>
    </span>
  );
}

export function FilmesESeries({
  obras,
  ocupado,
  abrir,
  marcar,
  concluir,
  className = "",
  noVideo: NoVideo,
  abrirNotas,
}: {
  obras: ObraAssistida[];
  ocupado: boolean;
  abrir: (acao: AcaoDeVideo) => void;
  marcar: (obra: ObraAssistida, acionador: HTMLButtonElement) => void;
  concluir: (obra: ObraAssistida) => void;
  className?: string;
  noVideo?: NoVideo | undefined;
  /** Sem ela, as notas não estão ao alcance, e o botão não aparece. */
  abrirNotas?: ((obra: string, acionador: HTMLButtonElement) => void) | undefined;
}) {
  return (
    <Bloco titulo="Filmes e séries" icone="clapperboard" className={className}>
      <Lista role="list" aria-label="Filmes e séries" className="biblioteca-videos">
        {obras.map((obra) => {
          const concluida = obra.situacao === "concluido";
          const proximo = obra.proximo?.temporada === obra.temporada ? obra.proximo : null;
          return (
            <li key={obra.id} className="biblioteca-video" data-obra={obra.id} tabIndex={-1}>
              <CapaDeVideo obra={obra} />
              <div className="biblioteca-video-dados">
                <h3>{obra.title}</h3>
                <p>{descricaoDoVideo(obra)}</p>
                {obra.percentual !== null && (
                  <BarraDeProgresso
                    aria-label={`Progresso de ${obra.title}`}
                    valor={obra.percentual}
                    total={100}
                  />
                )}
                <p className="biblioteca-video-situacao">
                  {[
                    tipoDeObra[obra.kind],
                    obra.release_year,
                    nomeDaSituacao(obra.situacao, obra.kind),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <div className="biblioteca-video-acoes">
                  {obra.kind === "series" && !concluida && (
                    <Botao
                      variante="horizonte"
                      carregando={ocupado}
                      onClick={({ currentTarget }) =>
                        proximo
                          ? marcar(obra, currentTarget)
                          : abrir({ tipo: "fim", obra, acionador: currentTarget })
                      }
                    >
                      {proximo
                        ? `Marcar episódio ${proximo.episodio} como visto`
                        : "Escolher o que vem agora"}
                    </Botao>
                  )}
                  {obra.kind === "film" && !concluida && obra.minuto === obra.duration_minutes && (
                    <Botao variante="horizonte" carregando={ocupado} onClick={() => concluir(obra)}>
                      Concluir o filme
                    </Botao>
                  )}
                  <Botao
                    variante="texto"
                    aria-label={`Atualizar progresso de ${obra.title}`}
                    onClick={({ currentTarget }) =>
                      abrir({ tipo: "progresso", obra, acionador: currentTarget })
                    }
                  >
                    Atualizar progresso
                  </Botao>
                  <Botao
                    variante="texto"
                    aria-label={`Editar ${obra.title}`}
                    onClick={({ currentTarget }) =>
                      abrir({ tipo: "editar", obra, acionador: currentTarget })
                    }
                  >
                    Editar
                  </Botao>
                  {abrirNotas && (
                    <Botao
                      variante="texto"
                      aria-label={`Notas de ${obra.title}`}
                      onClick={({ currentTarget }) => abrirNotas(obra.id, currentTarget)}
                    >
                      Notas
                    </Botao>
                  )}
                </div>
                {NoVideo && <NoVideo obra={{ id: obra.id, tipo: obra.kind }} />}
              </div>
            </li>
          );
        })}
      </Lista>
    </Bloco>
  );
}

const inteiro = (texto: string) => (/^\d+$/.test(texto.trim()) ? Number(texto) : null);

export interface Janela {
  alvo: AcaoDeVideo;
  retorno: RefObject<HTMLElement | null>;
  fechou: () => void;
  conferirFoto?: () => void;
  /** Chamada com o que foi aplicado, para a tela avisar, oferecer o desfazer e reler. */
  salvou: (recibo: Recibo, comando: Comando) => void;
}

/** A moldura das janelas: envio, erro, descarte do rascunho e fechamento. */
export function Moldura({
  alvo,
  retorno,
  fechou,
  salvou,
  titulo,
  montar,
  rotuloDeSalvar,
  confirmacao,
  mudouCapa,
  conferirFoto,
  capaPrivada,
  previousPhoto,
  children,
}: Omit<Janela, "alvo"> & {
  alvo: { acionador: HTMLButtonElement };
  titulo: string;
  /** Devolve o comando ou o motivo de não haver um. */
  montar: (voltaConfirmada: boolean) => Comando | string;
  rotuloDeSalvar?: string | undefined;
  confirmacao?: string | undefined;
  mudouCapa?: boolean;
  previousPhoto?: string | null | undefined;
  capaPrivada?: { livro: LivroLido; foto: Extract<Escolha, { tipo: "foto" }>["foto"] } | undefined;
  children: (enviar: (comando: Comando) => Promise<void>) => ReactNode;
}) {
  const prefixo = useId();
  const janela = useRef<HTMLDialogElement>(null);
  const { enviar, enviando, pendente } = useEnvioDeLeitura();
  const foto = useEnvioDaFoto();
  const port = usePortaDaFoto();
  const [erro, setErro] = useState<string>();
  const [voltar, setVoltar] = useState(false);
  const botaoDeConfirmar = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (janela.current && !janela.current.open) janela.current.showModal();
  }, []);
  useEffect(() => {
    if (voltar) botaoDeConfirmar.current?.focus();
  }, [voltar]);
  // Apenas o valor inicial é capturado: a comparação lê os controles na hora da saída.
  const valoresIniciais = useRef<Map<string, string> | null>(null);
  const valores = useCallback(() => {
    const controles =
      janela.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
        'input:not([type="file"]), textarea, select',
      ) ?? [];
    return new Map(
      Array.from(controles, (controle): [string, string] => [
        controle.labels?.[0]?.textContent?.trim() ||
          controle.getAttribute("aria-label") ||
          controle.id,
        controle instanceof HTMLInputElement &&
        (controle.type === "checkbox" || controle.type === "radio")
          ? String(controle.checked)
          : controle.value,
      ]),
    );
  }, []);
  useLayoutEffect(() => {
    valoresIniciais.current = valores();
  }, [valores]);
  const protecao = useJanelaComRascunho({
    dialogoRef: janela,
    ocupado: () => pendente.current || foto.enviando.current,
    mudou: () => {
      if (foto.tentativa) return false;
      if (mudouCapa) return true;
      const inicial = valoresIniciais.current;
      if (!inicial) return false;
      const atuais = valores();
      return (
        atuais.size !== inicial.size || [...atuais].some(([id, valor]) => inicial.get(id) !== valor)
      );
    },
    aoFechar: () => {
      if (foto.tentativa) conferirFoto?.();
      fechou();
    },
  });
  const { fechar: pedirFechamento, finalizar } = protecao;

  function enviarFoto(version: number) {
    if (!capaPrivada) return;
    const { livro } = capaPrivada;
    foto.iniciar(
      capaPrivada.foto,
      {
        id: livro.id,
        version,
        photo_id: livro.photo_id ?? null,
        cover_id: livro.cover_id ?? null,
        pending_photo_id: livro.pending_photo_id ?? null,
      },
      false,
      () => protecao.salvo(),
    );
  }
  async function mandar(comando: Comando) {
    if (foto.tentativa || foto.enviando.current || pendente.current) return;
    setErro(undefined);
    if (capaPrivada && !Object.keys(comando.changes).length) {
      enviarFoto(capaPrivada.livro.version);
      return;
    }
    try {
      const recibo = await enviar(comando);
      if (!recibo) return;
      if (recibo.result === "applied") {
        if (capaPrivada && recibo.version !== null) {
          enviarFoto(recibo.version);
          return;
        }
        if (previousPhoto && comando.changes.cover_id && port?.local && port.nativa?.remover) {
          // Só a foto vista ao abrir o editor. A ponte recusa se outra já entrou.
          foto.enviando.current = true;
          try {
            await port.nativa.remover(comando.entity_id, previousPhoto);
          } catch {
            conferirFoto?.();
            setErro("A foto mudou ou não pôde ser removida. Feche e confira a capa atual.");
            return;
          } finally {
            foto.enviando.current = false;
          }
        }
        salvou(recibo, comando);
        protecao.salvo();
      } else if (recibo.code === MOTIVOS.confirmarVolta) {
        setVoltar(true);
      } else if (recibo.result === "conflict") {
        setErro("Isto mudou em outro aparelho. Feche, confira e tente de novo.");
      } else {
        setErro(recibo.message ?? "Não foi possível salvar. Confira os campos.");
      }
    } catch (causa) {
      setErro(
        avisoSemConcluir("Não foi possível salvar. Confira a conexão e tente de novo.", causa),
      );
    }
  }

  function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const comando = montar(voltar);
    if (typeof comando === "string") setErro(comando);
    else void mandar(comando);
  }

  return (
    <Dialogo
      ref={janela}
      acionador={alvo.acionador}
      focoAlternativoRef={retorno}
      aria-labelledby={`${prefixo}-titulo`}
      className="biblioteca-dialogo biblioteca-dialogo--video"
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechamento();
      }}
      onClose={finalizar}
    >
      <form noValidate onSubmit={salvar} onChange={() => setVoltar(false)}>
        <DialogoCabecalho>
          <h2 id={`${prefixo}-titulo`}>{titulo}</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            aria-disabled={enviando}
            onClick={pedirFechamento}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        {protecao.perguntando && (
          <DialogoCorpo>
            <PerguntaDeDescarte
              continuarRef={protecao.continuarRef}
              continuar={protecao.continuar}
              descartar={protecao.descartar}
            />
          </DialogoCorpo>
        )}
        {foto.tentativa && (
          <DialogoCorpo>
            <EstadoDaFoto tentativa={foto.tentativa} />
          </DialogoCorpo>
        )}
        <DialogoCorpo
          hidden={protecao.perguntando || Boolean(foto.tentativa)}
          inert={enviando && mudouCapa !== undefined}
        >
          {children(mandar)}
          {voltar && <p role="alert">{confirmacao}</p>}
          {erro && <p role="alert">{erro}</p>}
        </DialogoCorpo>
        <DialogoRodape hidden={protecao.perguntando || Boolean(foto.tentativa)}>
          <Botao variante="texto" className="dialogo-cancelar" onClick={pedirFechamento}>
            Cancelar
          </Botao>
          {voltar ? (
            <Botao type="submit" ref={botaoDeConfirmar} variante="horizonte" carregando={enviando}>
              Confirmar volta
            </Botao>
          ) : (
            rotuloDeSalvar && (
              <Botao
                type="submit"
                className="dialogo-salvar"
                variante="horizonte"
                carregando={enviando}
              >
                {rotuloDeSalvar}
              </Botao>
            )
          )}
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}

function JanelaDeProgresso({ obra, ...janela }: Janela & { obra: ObraAssistida }) {
  const prefixo = useId();
  const { ids } = useCliente();
  const [novoId] = useState(() => ids.novo());
  const filme = obra.kind === "film";
  const inicial = {
    temporada: String(obra.proximo?.temporada ?? obra.temporada ?? 1),
    medida: String(filme ? (obra.minuto ?? 0) : (obra.proximo?.episodio ?? (obra.vistos ?? 0) + 1)),
  };
  const [temporada, setTemporada] = useState(inicial.temporada);
  const [medida, setMedida] = useState(inicial.medida);

  const frase = () => {
    if (filme) return `Você vai voltar do minuto ${obra.minuto} para o ${inteiro(medida)}.`;
    return `Você vai voltar do episódio ${obra.vistos} da ${obra.temporada}ª temporada para o ${Number(medida) - 1} da ${inteiro(temporada)}ª.`;
  };

  function montar(voltaConfirmada: boolean): Comando | string {
    const valor = inteiro(medida);
    if (filme) {
      if (valor === null) return "Informe o minuto em número inteiro.";
      const recusa = recusaDoMinuto({
        duracao: obra.duration_minutes as number,
        minuto: valor,
        anterior: null,
        confirmouVolta: true,
      });
      if (recusa) return recusa.mensagem;
      return assistir(
        obra,
        novoId,
        { season: null, episode: null, minute: valor },
        voltaConfirmada,
      );
    }
    const numero = inteiro(temporada);
    if (numero === null || numero < 1) return "Informe a temporada, a partir de 1.";
    if (valor === null || valor < 1) return "Informe o próximo episódio, a partir de 1.";
    const recusa = recusaDoEpisodio({
      temporadas: obra.season_episodes ?? [],
      destino: { temporada: numero, episodio: valor - 1 },
      anterior: null,
      confirmouVolta: true,
    });
    if (recusa) return recusa.mensagem;
    return assistir(
      obra,
      novoId,
      { season: numero, episode: valor - 1, minute: null },
      voltaConfirmada,
    );
  }

  return (
    <Moldura
      {...janela}
      titulo="Atualizar progresso"
      montar={montar}
      rotuloDeSalvar="Salvar progresso"
      confirmacao={frase()}
    >
      {() => (
        <>
          <h3>{obra.title}</h3>
          <p>
            {filme
              ? `Filme · ${obra.duration_minutes} minutos`
              : `Série · Temporada ${obra.temporada}`}
          </p>
          <Campo
            id={`${prefixo}-medida`}
            rotulo={filme ? "Minuto atual" : "Próximo episódio"}
            inputMode="numeric"
            autoComplete="off"
            value={medida}
            onChange={(evento) => setMedida(evento.currentTarget.value)}
          />
          {!filme && (
            <Campo
              id={`${prefixo}-temporada`}
              rotulo="Temporada"
              inputMode="numeric"
              autoComplete="off"
              value={temporada}
              onChange={(evento) => setTemporada(evento.currentTarget.value)}
            />
          )}
        </>
      )}
    </Moldura>
  );
}

function JanelaDeFim({ obra, ...janela }: Janela & { obra: ObraAssistida }) {
  const prefixo = useId();
  const { ids } = useCliente();
  const [novoId] = useState(() => ids.novo());
  const [episodios, setEpisodios] = useState("");
  const temporada = obra.temporada ?? 1;
  const cadastradas = obra.season_episodes ?? [];
  const haProxima = temporada < cadastradas.length;

  function cadastrar(): Comando | string {
    const total = episodios.trim() === "" ? null : inteiro(episodios);
    if (episodios.trim() !== "" && (total === null || total < 1)) {
      return "Informe quantos episódios a temporada tem, ou deixe em branco.";
    }
    return {
      command: "alterarObra",
      entity_id: obra.id,
      observed_version: obra.version,
      changes: {
        season_episodes: { seen: obra.season_episodes, next: [...cadastradas, total] },
      },
    };
  }

  return (
    <Moldura
      {...janela}
      titulo={`Fim da ${temporada}ª temporada`}
      montar={cadastrar}
      rotuloDeSalvar={haProxima ? undefined : "Cadastrar próxima temporada"}
    >
      {(enviar) => (
        <>
          <h3>{obra.title}</h3>
          <p>O que vem agora?</p>
          {haProxima ? (
            <Botao
              variante="horizonte"
              onClick={() =>
                void enviar(
                  assistir(obra, novoId, { season: temporada + 1, episode: 0, minute: null }),
                )
              }
            >
              {`Começar a ${temporada + 1}ª temporada`}
            </Botao>
          ) : (
            <Campo
              id={`${prefixo}-episodios`}
              rotulo={`Episódios da ${temporada + 1}ª temporada (opcional)`}
              inputMode="numeric"
              autoComplete="off"
              value={episodios}
              onChange={(evento) => setEpisodios(evento.currentTarget.value)}
            />
          )}
          <Botao variante="contorno" onClick={() => void enviar(mudarSituacao(obra, "concluido"))}>
            Concluir a série
          </Botao>
        </>
      )}
    </Moldura>
  );
}

/** Um campo por temporada; vazio quer dizer que o total não é conhecido. */
function Temporadas({ valores, mudar }: { valores: string[]; mudar: (valores: string[]) => void }) {
  const prefixo = useId();
  return (
    <fieldset className="biblioteca-temporadas">
      <legend>Episódios por temporada</legend>
      {valores.map((valor, indice) => (
        <Campo
          // biome-ignore lint/suspicious/noArrayIndexKey: a posição é a própria temporada.
          key={indice}
          id={`${prefixo}-${indice}`}
          rotulo={`${indice + 1}ª temporada (opcional)`}
          inputMode="numeric"
          autoComplete="off"
          value={valor}
          onChange={(evento) =>
            mudar(valores.map((v, i) => (i === indice ? evento.currentTarget.value : v)))
          }
        />
      ))}
      <Botao
        variante="texto"
        disabled={valores.length >= LIMITES.temporadas}
        onClick={() => mudar([...valores, ""])}
      >
        <Icone nome="mais" tamanho={16} /> Adicionar temporada
      </Botao>
    </fieldset>
  );
}

const lerTemporadas = (valores: string[]) =>
  valores.map((valor) => (valor.trim() === "" ? null : (inteiro(valor) ?? 0)));

function JanelaDeCadastro(janela: Janela) {
  const prefixo = useId();
  const { ids } = useCliente();
  const [novoId] = useState(() => ids.novo());
  const [tipo, setTipo] = useState<"series" | "film">("series");
  const [titulo, setTitulo] = useState("");
  const [ano, setAno] = useState("");
  const [temporadas, setTemporadas] = useState([""]);
  const [temporada, setTemporada] = useState("1");
  const [vistos, setVistos] = useState("0");
  const [duracao, setDuracao] = useState("");
  const [minuto, setMinuto] = useState("");

  function montar(): Comando | string {
    if (!titulo.trim()) return "Informe o título.";
    const release_year = ano.trim() === "" ? null : (inteiro(ano) ?? 0);
    const comum = { title: titulo.trim(), release_year };
    const campos =
      tipo === "series"
        ? {
            ...comum,
            season_episodes: lerTemporadas(temporadas),
            season: inteiro(temporada) ?? 0,
            episode: inteiro(vistos) ?? -1,
          }
        : {
            ...comum,
            duration_minutes: inteiro(duracao) ?? 0,
            initial_minute: minuto.trim() === "" ? null : (inteiro(minuto) ?? -1),
          };
    const lido = (tipo === "series" ? novaSerie : novoFilme).safeParse(campos);
    if (!lido.success) {
      return tipo === "series"
        ? "Confira o ano, as temporadas e onde você está, em números inteiros."
        : "Confira o ano, a duração e o minuto, em números inteiros.";
    }
    const recusa =
      "season_episodes" in campos
        ? recusaDoEpisodio({
            temporadas: campos.season_episodes,
            destino: { temporada: campos.season, episodio: campos.episode },
            anterior: null,
            confirmouVolta: false,
          })
        : campos.initial_minute === null
          ? null
          : recusaDoMinuto({
              duracao: campos.duration_minutes,
              minuto: campos.initial_minute,
              anterior: null,
              confirmouVolta: false,
            });
    if (recusa) return recusa.mensagem;
    return {
      command: tipo === "series" ? "criarSerie" : "criarFilme",
      entity_id: novoId,
      observed_version: null,
      changes: Object.fromEntries(Object.entries(campos).map(([nome, next]) => [nome, { next }])),
    };
  }

  const numero = (id: string, rotulo: string, valor: string, mudar: (valor: string) => void) => (
    <Campo
      id={`${prefixo}-${id}`}
      rotulo={rotulo}
      inputMode="numeric"
      autoComplete="off"
      value={valor}
      onChange={(evento) => mudar(evento.currentTarget.value)}
    />
  );

  return (
    <Moldura
      {...janela}
      titulo="Adicionar filme ou série"
      montar={montar}
      rotuloDeSalvar="Adicionar"
    >
      {() => (
        <>
          <CampoEscolha
            id={`${prefixo}-tipo`}
            rotulo="Tipo"
            value={tipo}
            onChange={(evento) =>
              setTipo(evento.currentTarget.value === "film" ? "film" : "series")
            }
          >
            <option value="series">Série</option>
            <option value="film">Filme</option>
          </CampoEscolha>
          <Campo
            id={`${prefixo}-titulo-obra`}
            rotulo="Título"
            required
            maxLength={LIMITES.titulo}
            value={titulo}
            onChange={(evento) => setTitulo(evento.currentTarget.value)}
          />
          {numero("ano", "Ano (opcional)", ano, setAno)}
          {tipo === "series" ? (
            <>
              <Temporadas valores={temporadas} mudar={setTemporadas} />
              <div className="biblioteca-dois-campos">
                {numero("temporada", "Temporada em que você está", temporada, setTemporada)}
                {numero("vistos", "Episódios já vistos dela", vistos, setVistos)}
              </div>
            </>
          ) : (
            <div className="biblioteca-dois-campos">
              {numero("duracao", "Duração em minutos", duracao, setDuracao)}
              {numero("minuto", "Minuto atual (opcional)", minuto, setMinuto)}
            </div>
          )}
        </>
      )}
    </Moldura>
  );
}

function JanelaDeEdicao({ obra, ...janela }: Janela & { obra: ObraEditavel }) {
  const prefixo = useId();
  const salvas = (obra.season_episodes ?? []).map((total) => (total === null ? "" : String(total)));
  const [titulo, setTitulo] = useState(obra.title);
  const capa = useEscolha();
  const privada =
    obra.livro && capa.escolha?.tipo === "foto"
      ? { livro: obra.livro, foto: capa.escolha.foto }
      : undefined;
  const [ano, setAno] = useState(obra.release_year ? String(obra.release_year) : "");
  const [temporadas, setTemporadas] = useState(salvas);
  const [duracao, setDuracao] = useState(
    obra.duration_minutes ? String(obra.duration_minutes) : "",
  );
  const [situacao, setSituacao] = useState<Situacao>(obra.situacao);
  const [excluindo, setExcluindo] = useState(false);

  function mudancas(): Comando["changes"] | string {
    const changes: Comando["changes"] = {};
    const mudou = (nome: string, antes: unknown, depois: unknown) => {
      if (JSON.stringify(antes) !== JSON.stringify(depois)) {
        changes[nome] = { seen: antes, next: depois };
      }
    };
    if (!titulo.trim()) return "Informe o título.";
    mudou("title", obra.title, titulo.trim());
    if (obra.livro && capa.escolha && capa.escolha.tipo !== "foto") {
      const seen = obra.livro.cover_id ?? null;
      const next = capa.escolha.tipo === "internet" ? capa.escolha.numero : null;
      if (seen !== next || obra.livro.photo_id || obra.livro.pending_photo_id)
        changes.cover_id = { seen, next };
    }
    if (obra.kind !== "book") {
      const lido = ano.trim() === "" ? null : inteiro(ano);
      if (ano.trim() !== "" && (lido === null || lido < LIMITES.anoMinimo)) return "Confira o ano.";
      mudou("release_year", obra.release_year ?? null, lido);
    }
    if (obra.kind === "series") {
      const lidas = lerTemporadas(temporadas);
      if (lidas.some((total) => total === 0)) return "Confira os episódios de cada temporada.";
      mudou("season_episodes", obra.season_episodes, lidas);
    }
    if (obra.kind === "film") {
      const lida = inteiro(duracao);
      if (lida === null || lida < 1) return "Informe a duração em minutos.";
      mudou("duration_minutes", obra.duration_minutes, lida);
    }
    if (situacao !== obra.situacao) changes.status = { seen: obra.status, next: situacao };
    return changes;
  }

  function montar(): Comando | string {
    const changes = excluindo ? { deleted: { seen: false, next: true } } : mudancas();
    if (typeof changes === "string") return changes;
    if (!Object.keys(changes).length && !privada) return "Altere algum campo para salvar.";
    return {
      command: excluindo ? "excluirObra" : "alterarObra",
      entity_id: obra.id,
      observed_version: obra.version,
      changes,
    };
  }

  return (
    <Moldura
      {...janela}
      mudouCapa={Boolean(capa.escolha)}
      capaPrivada={excluindo ? undefined : privada}
      previousPhoto={obra.livro?.photo_id}
      titulo={excluindo ? "Excluir obra" : "Editar obra"}
      montar={montar}
      rotuloDeSalvar={excluindo ? "Excluir obra" : "Salvar"}
    >
      {() => (
        <>
          <div hidden={!excluindo}>
            <h3>{obra.title}</h3>
            <p>
              A obra sai da Biblioteca. O vínculo com as notas acaba, e elas continuam em Notas.
            </p>
            <Botao variante="contorno" onClick={() => setExcluindo(false)}>
              Manter a obra
            </Botao>
          </div>
          <div hidden={excluindo}>
            <Campo
              id={`${prefixo}-titulo-obra`}
              rotulo="Título"
              maxLength={LIMITES.titulo}
              value={titulo}
              onChange={(evento) => setTitulo(evento.currentTarget.value)}
            />
            {obra.livro && (
              <EscolhaDeCapa
                titulo={titulo}
                autor={obra.livro.author ?? ""}
                {...capa}
                livro={obra.livro}
                busca={obra.buscaDeCapas === true}
              />
            )}
            {obra.kind !== "book" && (
              <Campo
                id={`${prefixo}-ano`}
                rotulo="Ano (opcional)"
                inputMode="numeric"
                value={ano}
                onChange={(evento) => setAno(evento.currentTarget.value)}
              />
            )}
            {obra.kind === "series" && <Temporadas valores={temporadas} mudar={setTemporadas} />}
            {obra.kind === "film" && (
              <Campo
                id={`${prefixo}-duracao`}
                rotulo="Duração em minutos"
                inputMode="numeric"
                value={duracao}
                onChange={(evento) => setDuracao(evento.currentTarget.value)}
              />
            )}
            <CampoEscolha
              id={`${prefixo}-situacao`}
              rotulo="Situação"
              value={situacao}
              onChange={(evento) => setSituacao(evento.currentTarget.value as Situacao)}
            >
              {SITUACOES.map((valor) => (
                <option key={valor} value={valor}>
                  {nomeDaSituacao(valor, obra.kind)}
                </option>
              ))}
            </CampoEscolha>
            <Botao variante="texto" onClick={() => setExcluindo(true)}>
              Excluir obra
            </Botao>
          </div>
        </>
      )}
    </Moldura>
  );
}

export function JanelaDeVideo(janela: Janela) {
  const { alvo } = janela;
  if (alvo.tipo === "cadastrar") return <JanelaDeCadastro {...janela} />;
  if (alvo.tipo === "progresso") return <JanelaDeProgresso {...janela} obra={alvo.obra} />;
  if (alvo.tipo === "fim") return <JanelaDeFim {...janela} obra={alvo.obra} />;
  return <JanelaDeEdicao {...janela} obra={alvo.obra} />;
}
