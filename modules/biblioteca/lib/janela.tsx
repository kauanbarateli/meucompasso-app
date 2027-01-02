import { type Comando, FalhaDeDados, type Recibo } from "@app/cliente/dados";
import { useCliente, useJanelaComRascunho } from "@app/cliente/interface";
import {
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  PerguntaDeDescarte,
} from "@app/ui";
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { CODIGOS, LIMITES, type LivroLido, novoLivro, type RegistroLido } from "../contrato.ts";
import { CapaImpressa } from "./capa-impressa.tsx";
import { medidas, useEnvioDeLeitura } from "./cliente.ts";
import { EscolhaDeCapa } from "./escolha-de-capa.tsx";
import { EstadoDaFoto, useEnvioDaFoto, useEscolha } from "./foto-livro.tsx";
import { mostrarDiaDoRegistro, mostrarMinutos, mostrarNumero } from "./livro.tsx";

export type AcaoDeLeitura = { acionador: HTMLButtonElement } & (
  | { tipo: "livro" }
  | { tipo: "leitura"; livro: LivroLido }
  | { tipo: "corrigir" | "excluir"; livro: LivroLido; registro: RegistroLido }
);

const TITULOS = {
  livro: "Adicionar livro",
  leitura: "Registrar leitura",
  corrigir: "Corrigir registro",
  excluir: "Excluir registro",
};
const ACOES = {
  livro: "Adicionar ao painel",
  leitura: "Salvar leitura",
  corrigir: "Salvar correção",
  excluir: "Excluir registro",
};
const dizer = (valor: number | null | undefined) => (valor == null ? "" : String(valor));
const alteracao = (seen: unknown, next: unknown) => ({ seen, next });

function RegistroParaExcluir({ visto, atual }: { visto: RegistroLido; atual: RegistroLido }) {
  const pagina = (valor: number | null) =>
    valor === null ? "sem página anotada" : mostrarNumero(valor);
  const minutos = (valor: number | null) =>
    valor === null ? "sem tempo anotado" : mostrarMinutos(valor);
  const medidas = [
    {
      rotulo: "Dia",
      antes: mostrarDiaDoRegistro(visto.read_on),
      agora: mostrarDiaDoRegistro(atual.read_on),
    },
    { rotulo: "Página", antes: pagina(visto.page), agora: pagina(atual.page) },
    { rotulo: "Minutos", antes: minutos(visto.minutes), agora: minutos(atual.minutes) },
  ];
  return (
    <dl className="biblioteca-registro-a-excluir">
      {medidas.map(({ rotulo, antes, agora }) => (
        <div key={rotulo}>
          <dt>{rotulo}</dt>
          <dd>
            <span>{agora}</span>
            {antes !== agora && (
              <small className="biblioteca-valor-anterior">Antes, {antes}.</small>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function JanelaBiblioteca({
  alvo,
  retorno,
  fechou,
  conferirEnvio,
  salvou,
  buscaDeCapas,
  atualizeRegistro,
}: {
  alvo: AcaoDeLeitura;
  retorno: RefObject<HTMLElement | null>;
  fechou: (conferir: boolean) => void;
  conferirEnvio: () => Promise<unknown>;
  salvou: (recibo: Recibo, acao: AcaoDeLeitura) => void;
  buscaDeCapas?: boolean;
  atualizeRegistro?: (id: string) => Promise<RegistroLido | undefined>;
}) {
  const { ids, aceitesConfirmados = 0 } = useCliente();
  const [novoId, setNovoId] = useState(() => ids.novo());
  const [registroSalvo, setRegistroSalvo] = useState(false);
  const aguardaNovaLeitura = useRef(false);
  const registroOriginal = "registro" in alvo ? alvo.registro : undefined;
  const [registro, setRegistro] = useState(registroOriginal);
  const [titulo, setTitulo] = useState("");
  const [autor, setAutor] = useState("");
  const capa = useEscolha();
  const foto = useEnvioDaFoto();
  const [edicao, setEdicao] = useState("");
  const [pagina, setPagina] = useState(dizer(registroOriginal?.page));
  const [total, setTotal] = useState("");
  const [minutos, setMinutos] = useState(dizer(registroOriginal?.minutes));
  const [erro, setErro] = useState<{
    campo?: "titulo" | "pagina" | "total" | "minutos";
    texto: string;
    aceitePendente?: boolean;
  }>();
  const [confirmar, setConfirmar] = useState(false);
  const [conflito, setConflito] = useState(false);
  const [conferindo, setConferindo] = useState(false);
  const confirmacao = useRef<HTMLButtonElement>(null);
  const fecharBotao = useRef<HTMLButtonElement>(null);
  const janela = useRef<HTMLDialogElement>(null);
  const relendo = useRef(false);
  const houveConflito = useRef(false);
  const semRecibo = useRef<string | null>(null);
  const prefixo = useId();
  const { enviar, enviando, pendente } = useEnvioDeLeitura();
  const livro = "livro" in alvo ? alvo.livro : undefined;
  const novaObra = alvo.tipo === "livro";
  const apagando = alvo.tipo === "excluir";
  const ocupado = () => pendente.current || relendo.current || foto.enviando.current;
  const esperando = enviando || conferindo;
  const textoIncerto =
    alvo.tipo === "leitura"
      ? "O registro pode já ter sido salvo. Tente de novo sem mudar os campos ou feche a janela para conferir."
      : "A alteração pode já ter sido salva. Tente de novo sem mudar os campos ou feche a janela para conferir.";
  const protecao = useJanelaComRascunho({
    dialogoRef: janela,
    ocupado,
    mudou: () => {
      const ler = (nome: string, alternativa: string) =>
        janela.current?.querySelector<HTMLInputElement>(`[id$="-${nome}"]`)?.value ?? alternativa;
      if (alvo.tipo === "excluir" || foto.tentativa) return false;
      const paginaAtual = ler("pagina", pagina);
      const minutosAtuais = ler("minutos", minutos);
      if (alvo.tipo === "corrigir")
        return paginaAtual !== dizer(registro?.page) || minutosAtuais !== dizer(registro?.minutes);
      if (alvo.tipo === "leitura") return Boolean(paginaAtual || minutosAtuais);
      return Boolean(
        capa.escolha ||
          ler("titulo", titulo) ||
          ler("autor", autor) ||
          ler("edicao", edicao) ||
          paginaAtual ||
          ler("total", total),
      );
    },
    aoFechar: () =>
      fechou(semRecibo.current !== null || houveConflito.current || Boolean(foto.tentativa)),
  });
  const { fechar: pedirFechamento, finalizar } = protecao;
  useEffect(() => {
    if (janela.current && !janela.current.open) janela.current.showModal();
  }, []);
  useEffect(() => {
    if (confirmar) confirmacao.current?.focus();
  }, [confirmar]);

  // Aceitos os textos com a janela aberta, o aviso sai e o foco vai a quem salva. Nada é salvo
  // sozinho.
  const botaoDeSalvar = useRef<HTMLButtonElement>(null);
  const aceitesVistos = useRef(aceitesConfirmados);
  useEffect(() => {
    if (aceitesVistos.current === aceitesConfirmados) return;
    aceitesVistos.current = aceitesConfirmados;
    if (!erro?.aceitePendente) return;
    setErro(undefined);
    (confirmacao.current ?? botaoDeSalvar.current)?.focus();
  }, [aceitesConfirmados, erro]);

  function editar(set: (valor: string) => void, valor: string) {
    set(valor);
    if (aguardaNovaLeitura.current) {
      aguardaNovaLeitura.current = false;
      setRegistroSalvo(false);
    }
    setErro(semRecibo.current ? { texto: textoIncerto } : undefined);
    if (!semRecibo.current) setConfirmar(false);
  }

  function montarComando(voltaConfirmada: boolean): Comando | undefined {
    const { pagina: page, minutos: minutes } = medidas(pagina, minutos);
    const pageCount = medidas("", total).minutos;
    const totalDoLivro = novaObra ? pageCount : livro?.page_count;
    const invalido = (campo: NonNullable<NonNullable<typeof erro>["campo"]>, texto: string) => {
      setErro({ campo, texto });
      janela.current?.querySelector<HTMLElement>(`[id="${prefixo}-${campo}"]`)?.focus();
      return undefined;
    };
    if (!apagando && Number.isNaN(page))
      return invalido("pagina", "Informe uma página inteira, a partir de zero.");
    if (novaObra && Number.isNaN(pageCount))
      return invalido("total", "Informe um total inteiro maior que zero.");
    if (!novaObra && !apagando && Number.isNaN(minutes))
      return invalido("minutos", "Informe minutos inteiros, a partir de 1.");
    if (!apagando && page !== null && totalDoLivro != null && page > totalDoLivro) {
      return invalido("pagina", "A página não pode passar do total do livro.");
    }
    if (novaObra) {
      if (!titulo.trim()) return invalido("titulo", "Informe o título do livro.");
      const campos = {
        title: titulo.trim(),
        author: autor.trim() || null,
        edition: edicao.trim() || null,
        initial_page: page,
        ...(capa.escolha?.tipo === "internet" && buscaDeCapas
          ? { cover_id: capa.escolha.numero }
          : {}),
        page_count: pageCount,
      };
      if (!novoLivro.safeParse(campos).success) {
        setErro({ texto: "Confira o título, o autor e a edição." });
        return undefined;
      }
      return {
        command: "criarLivro",
        entity_id: novoId,
        observed_version: null,
        changes: Object.fromEntries(
          Object.entries(campos).map(([campo, next]) => [campo, { next }]),
        ),
      };
    }
    if (!apagando && page === null && minutes === null) {
      return invalido("pagina", "Preencha a página, os minutos ou os dois.");
    }
    if (!registro && livro) {
      return {
        command: "registrarLeitura",
        entity_id: novoId,
        observed_version: null,
        changes: {
          work_id: { next: livro.id },
          page: { next: page },
          minutes: { next: minutes },
          confirmed_rewind: { next: voltaConfirmada },
        },
      };
    }
    if (!registro) return undefined;
    const changes: Comando["changes"] = {};
    if (apagando) {
      changes.deleted = alteracao(false, true);
      changes.page = alteracao(registro.page, registro.page);
      changes.minutes = alteracao(registro.minutes, registro.minutes);
    } else {
      if (page !== registro.page) changes.page = alteracao(registro.page, page);
      if (minutes !== registro.minutes) changes.minutes = alteracao(registro.minutes, minutes);
      if (!Object.keys(changes).length) {
        setErro({ texto: "Altere a página ou os minutos para salvar a correção." });
        return undefined;
      }
    }
    if (voltaConfirmada) changes.confirmed_rewind = alteracao(false, true);
    return {
      command: apagando ? "excluirRegistroDeLeitura" : "corrigirRegistroDeLeitura",
      entity_id: registro.id,
      observed_version: registro.version,
      changes,
    };
  }

  async function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (
      ocupado() ||
      foto.tentativa ||
      conflito ||
      protecao.perguntando ||
      aguardaNovaLeitura.current
    )
      return;
    const voltaConfirmada =
      confirmar &&
      confirmacao.current !== null &&
      "submitter" in evento.nativeEvent &&
      evento.nativeEvent.submitter === confirmacao.current;
    const comando = montarComando(voltaConfirmada);
    if (!comando) {
      if (semRecibo.current) setErro({ texto: textoIncerto });
      return;
    }
    const chave = JSON.stringify(comando);
    if (semRecibo.current && semRecibo.current !== chave) {
      setErro({ texto: textoIncerto });
      return;
    }
    setErro(undefined);
    try {
      if (semRecibo.current) {
        relendo.current = true;
        setConferindo(true);
        try {
          await conferirEnvio();
        } finally {
          relendo.current = false;
          setConferindo(false);
        }
      }
      const recibo = await enviar(comando);
      if (!recibo) return;
      if (recibo.code === "indisponivel") {
        semRecibo.current = chave;
        setErro({ texto: textoIncerto });
        return;
      }
      semRecibo.current = null;
      if (recibo.result === "applied") {
        houveConflito.current = false;
        if (novaObra && capa.escolha?.tipo === "foto" && recibo.version !== null) {
          foto.iniciar(
            capa.escolha.foto,
            {
              id: recibo.entity_id,
              version: recibo.version,
              photo_id: null,
              pending_photo_id: null,
            },
            true,
            () => {
              salvou(recibo, alvo);
              protecao.salvo();
            },
          );
          return;
        }
        salvou(recibo, alvo);
        if (alvo.tipo === "corrigir" && registro) {
          const { pagina: page, minutos: minutes } = medidas(pagina, minutos);
          setRegistro({ ...registro, page, minutes, version: recibo.version ?? registro.version });
          setPagina(dizer(page));
          setMinutos(dizer(minutes));
          setConfirmar(false);
          protecao.salvo();
        } else {
          if (alvo.tipo === "leitura") {
            // Se a casca segurar a janela, os campos já pertencem a outro registro.
            aguardaNovaLeitura.current = true;
            setRegistroSalvo(true);
            setNovoId(ids.novo());
            setPagina("");
            setMinutos("");
            setConfirmar(false);
          }
          protecao.salvo();
        }
      } else if (recibo.code === CODIGOS.confirmarVolta) {
        setConfirmar(true);
      } else if (recibo.result === "conflict") {
        houveConflito.current = true;
        setConflito(true);
        setConfirmar(false);
      } else {
        setConfirmar(false);
        setErro({
          ...(recibo.code === CODIGOS.paginaAcimaDoTotal ? { campo: "pagina" as const } : {}),
          texto: recibo.message ?? "Não foi possível salvar. Confira a leitura.",
        });
      }
    } catch (falha) {
      if (
        falha instanceof FalhaDeDados &&
        (falha.codigo === "sem_resposta" || falha.codigo === "indisponivel")
      ) {
        semRecibo.current = chave;
        setErro({ texto: textoIncerto });
      } else {
        setErro({
          texto: falha instanceof Error ? falha.message : "Não foi possível salvar. Tente de novo.",
          aceitePendente: falha instanceof FalhaDeDados && falha.codigo === "aceite_pendente",
        });
      }
    }
  }

  async function lerVersao() {
    if (!registro || !atualizeRegistro || ocupado()) return;
    relendo.current = true;
    setConferindo(true);
    try {
      const atual = await atualizeRegistro(registro.id);
      if (!atual) {
        setErro({
          texto: "Não foi possível localizar a versão atual. Feche e confira o histórico.",
        });
        return;
      }
      if (pagina === dizer(registro.page)) setPagina(dizer(atual.page));
      if (minutos === dizer(registro.minutes)) setMinutos(dizer(atual.minutes));
      setRegistro(atual);
      setConflito(false);
      setErro({
        texto: apagando
          ? "Versão atual carregada. Confira os valores antes de excluir."
          : "Versão atual carregada. Confira os campos antes de salvar.",
      });
    } finally {
      relendo.current = false;
      setConferindo(false);
    }
  }

  const campoNumero = (
    campo: "pagina" | "total" | "minutos",
    rotulo: string,
    valor: string,
    set: (valor: string) => void,
  ) => (
    <Campo
      id={`${prefixo}-${campo}`}
      rotulo={rotulo}
      inputMode="numeric"
      autoComplete="off"
      value={valor}
      onChange={(evento) => editar(set, evento.currentTarget.value)}
      erro={erro?.campo === campo ? erro.texto : undefined}
      readOnly={esperando}
    />
  );

  return (
    <Dialogo
      ref={janela}
      acionador={alvo.acionador}
      focoAlternativoRef={retorno}
      aria-labelledby={`${prefixo}-titulo-janela`}
      className={`biblioteca-dialogo biblioteca-dialogo--${alvo.tipo}`}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechamento();
      }}
      onClose={finalizar}
    >
      <form noValidate onSubmit={salvar}>
        <DialogoCabecalho>
          <h2 id={`${prefixo}-titulo-janela`}>{TITULOS[alvo.tipo]}</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            ref={fecharBotao}
            aria-label="Fechar"
            onClick={pedirFechamento}
            aria-disabled={esperando}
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
        <DialogoCorpo hidden={protecao.perguntando || Boolean(foto.tentativa)}>
          {registroSalvo && <p role="status">Leitura registrada.</p>}
          {novaObra && (
            <Campo
              id={`${prefixo}-titulo`}
              rotulo="Título"
              required
              value={titulo}
              readOnly={esperando}
              maxLength={LIMITES.titulo}
              erro={erro?.campo === "titulo" ? erro.texto : undefined}
              onChange={(evento) => editar(setTitulo, evento.currentTarget.value)}
            />
          )}
          {livro && alvo.tipo === "leitura" && (
            <div className="biblioteca-dialogo-livro">
              <CapaImpressa livro={livro} />
              <div>
                <h3>{livro.title}</h3>
                {livro.progresso.pagina !== null && (
                  <p>{`Você parou na página ${mostrarNumero(livro.progresso.pagina)}.`}</p>
                )}
                {livro.progresso.minutos > 0 && (
                  <p>{`${mostrarMinutos(livro.progresso.minutos)} de leitura até agora`}</p>
                )}
              </div>
            </div>
          )}
          {!apagando && (
            <div className="biblioteca-dois-campos">
              {campoNumero(
                "pagina",
                novaObra ? "Página atual" : "Página em que parou",
                pagina,
                setPagina,
              )}
              {novaObra
                ? campoNumero("total", "Total de páginas", total, setTotal)
                : campoNumero("minutos", "Minutos lidos", minutos, setMinutos)}
            </div>
          )}
          <p>
            {apagando
              ? "A página e os minutos do livro serão recalculados."
              : novaObra
                ? "Você também pode acompanhar só o tempo de leitura."
                : "Preencha um ou os dois campos."}
          </p>
          {novaObra && (
            <div className="biblioteca-dois-campos">
              <Campo
                id={`${prefixo}-autor`}
                rotulo="Autor"
                value={autor}
                maxLength={LIMITES.autor}
                readOnly={esperando}
                onChange={(evento) => editar(setAutor, evento.currentTarget.value)}
              />
              <Campo
                id={`${prefixo}-edicao`}
                rotulo="Edição"
                value={edicao}
                maxLength={LIMITES.edicao}
                readOnly={esperando}
                onChange={(evento) => editar(setEdicao, evento.currentTarget.value)}
              />
            </div>
          )}
          {novaObra && (
            <EscolhaDeCapa
              owner={novoId}
              titulo={titulo}
              autor={autor}
              {...capa}
              busca={buscaDeCapas === true}
              ocupado={esperando}
            />
          )}
          {apagando && registro && registroOriginal && (
            <RegistroParaExcluir visto={registroOriginal} atual={registro} />
          )}
          {confirmar && <p role="alert">O livro vai voltar páginas. Confirme para continuar.</p>}
          {conflito && (
            <p role="alert">
              {apagando
                ? "Este registro mudou em outro aparelho. Confira a versão atual antes de excluir."
                : "Este registro mudou em outro aparelho. Confira a versão atual antes de salvar."}
            </p>
          )}
          {conflito && atualizeRegistro && (
            <Botao variante="contorno" carregando={conferindo} onClick={() => void lerVersao()}>
              Carregar versão atual
            </Botao>
          )}
          {erro && !erro.campo && (
            <p role="alert">
              {erro.texto}
              {erro.aceitePendente && (
                <>
                  {" "}
                  <a href="/aceite" target="_blank" rel="noopener noreferrer">
                    Ler e aceitar os textos
                  </a>
                </>
              )}
            </p>
          )}
        </DialogoCorpo>
        <DialogoRodape hidden={Boolean(foto.tentativa)}>
          <Botao
            variante="texto"
            className="dialogo-cancelar"
            aria-disabled={esperando || protecao.perguntando}
            disabled={protecao.perguntando}
            onClick={pedirFechamento}
          >
            Cancelar
          </Botao>
          {confirmar ? (
            <Botao
              type="submit"
              ref={confirmacao}
              variante="horizonte"
              carregando={esperando}
              disabled={protecao.perguntando}
            >
              Confirmar volta
            </Botao>
          ) : (
            <Botao
              ref={botaoDeSalvar}
              type="submit"
              className="dialogo-salvar"
              variante={alvo.tipo === "excluir" ? "perigo" : novaObra ? "principal" : "horizonte"}
              carregando={esperando}
              disabled={conflito || protecao.perguntando || registroSalvo}
            >
              {ACOES[alvo.tipo]}
            </Botao>
          )}
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}
