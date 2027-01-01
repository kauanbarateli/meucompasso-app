/** A janela "Nova tarefa" e a confirmação "Tarefa salva", no mesmo diálogo. */
import { type DiaCivil, diaCivilDe, type Fuso, somarDias } from "@app/base/tempo";
import { FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import { useCliente, useHistoricoDoDialogo, useProtegerRascunho } from "@app/cliente/interface";
import { AvisoDeRascunho, useRascunhoProtegido } from "@app/cliente/rascunhos-interface";
import {
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
} from "@app/ui";
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { type EscolhaDePrazo, prazoDaEscolha, type Tarefa } from "../dominio.ts";
import { terminarEnvio } from "./retomada.ts";
import { type PedidoDaTarefa, SalvamentoRecusado } from "./salvamento.ts";
import { useSemConta } from "./sem-conta.tsx";
import { mesmoTitulo, recusaDoTitulo } from "./titulo.ts";
import { useSalvamento } from "./usar-salvamento.ts";
import "./lista.css";

const ROTULOS = { hoje: "Hoje", amanha: "Amanhã", sem_data: "Sem data" } as const;

/** O dia civil não tem fuso: escrevê-lo em UTC devolve o mesmo dia. */
const porExtenso = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
});

const escreverDia = (dia: DiaCivil) => porExtenso.format(new Date(`${dia}T00:00:00Z`));

/** O dia gravado, dito em relação a hoje: depois da meia-noite, o "Hoje" de ontem vira data. */
function rotuloDoDia(dia: DiaCivil | null, hoje: DiaCivil) {
  if (dia === null) return ROTULOS.sem_data;
  if (dia === hoje) return ROTULOS.hoje;
  return dia === somarDias(hoje, 1) ? ROTULOS.amanha : escreverDia(dia);
}

export function NovaTarefa({
  fuso,
  prazoInicial = "hoje",
  recuperada = null,
  indisponivel = false,
  motivoIndisponivel,
  salvarNesteMac,
  tarefaInicial,
  motivoDaCorrecao,
  voltar: textoDeVoltar,
  acionador,
  avisoDaSessao,
  retorno,
  aoSalvar,
  aoMudar,
  aoFechar,
}: {
  fuso: Fuso;
  prazoInicial?: EscolhaDePrazo;
  indisponivel?: boolean;
  motivoIndisponivel?: string | undefined;
  salvarNesteMac?:
    | ((pedido: PedidoDaTarefa, fuso: Fuso, manterPrazo: boolean) => Promise<Tarefa>)
    | undefined;
  tarefaInicial?: Tarefa | undefined;
  motivoDaCorrecao?: string | null | undefined;
  /** O que o botão da confirmação diz: depende da tela de onde a janela foi aberta. */
  voltar: "Voltar ao painel" | "Voltar às tarefas";
  /** A tarefa de um envio de antes de recarregar: a janela abre confirmando. */
  recuperada?: Tarefa | null;
  acionador: HTMLButtonElement | null;
  avisoDaSessao?: string | undefined;
  /** Um botão que não sai da tela: recebe o foco se o acionador não estiver disponível. */
  retorno: RefObject<HTMLButtonElement | null>;
  /** Entra no bloco já, antes da releitura: quem abriu a janela pode deixar de existir. */
  aoSalvar: (tarefa: Tarefa) => void;
  /** O que está no serviço pode ter mudado: a tela lê de novo. */
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const semConta = useSemConta();
  const { dados, relogio, aceitesConfirmados = 0 } = useCliente();
  const janela = useRef<HTMLDialogElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const voltar = useRef<HTMLButtonElement>(null);
  const emAndamento = useRef(false);
  const nome = useId();

  const [titulo, setTitulo] = useState(tarefaInicial?.title ?? "");
  const [prazoMudou, setPrazoMudou] = useState(false);
  const [salvaNesteMac, setSalvaNesteMac] = useState(false);
  const caminho = useRef<{ local: typeof salvarNesteMac } | null>(null);
  const [escolha, setEscolha] = useState<EscolhaDePrazo>(prazoInicial);
  const [erroDoTitulo, setErroDoTitulo] = useState<string | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [quedaDeRede, setQuedaDeRede] = useState(false);
  const [aceitePendente, setAceitePendente] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [salva, setSalva] = useState<Tarefa | null>(recuperada);
  useProtegerRascunho(titulo.length > 0 && !salva);
  const protegido = useRascunhoProtegido({
    tela: "nova-tarefa",
    registro: null,
    ativo: !tarefaInicial,
    queda: quedaDeRede,
    atual:
      titulo && !salva && !tarefaInicial
        ? {
            tela: "nova-tarefa",
            registro: null,
            versao: null,
            titulo,
            descricao: "",
            prazo: escolha,
            hora: null,
          }
        : null,
    aoContinuar: (anterior) => {
      setTitulo(anterior.titulo);
      if (anterior.prazo === "hoje" || anterior.prazo === "amanha" || anterior.prazo === "sem_data")
        setEscolha(anterior.prazo);
      return true;
    },
  });
  const ultimaRecuperada = useRef<string | null>(null);
  const confirmarRecuperada = (tarefa: Tarefa) => {
    if (ultimaRecuperada.current === tarefa.id) return;
    ultimaRecuperada.current = tarefa.id;
    setSalva(tarefa);
    void protegido.finalizar({
      reconhecer: (anterior) => {
        const escolha = anterior.prazo;
        if (escolha !== "hoje" && escolha !== "amanha" && escolha !== "sem_data") return false;
        return (
          mesmoTitulo(anterior.titulo, tarefa.title) &&
          anterior.descricao === tarefa.description &&
          prazoDaEscolha(escolha, diaCivilDe(relogio.agora(), fuso)) === tarefa.due_on
        );
      },
    });
  };
  const recuperarAtual = useRef(confirmarRecuperada);
  recuperarAtual.current = confirmarRecuperada;
  useEffect(() => {
    if (recuperada) recuperarAtual.current(recuperada);
  }, [recuperada]);
  const { salvar, aviso } = useSalvamento(
    confirmarRecuperada,
    () => campo.current?.value ?? "",
    !semConta && !salvarNesteMac,
  );
  const avisoDaJanela = aviso ?? avisoDaSessao ?? motivoDaCorrecao;

  // Serve para escrever a data na tela. A que vai gravada é resolvida no envio.
  const hoje = diaCivilDe(relogio.agora(), fuso);
  const amanha = escreverDia(somarDias(hoje, 1));

  useEffect(() => {
    if (!janela.current?.open) janela.current?.showModal();
  }, []);
  useEffect(() => {
    if (salva) voltar.current?.focus();
  }, [salva]);

  // Com a oferta aberta ou a gravação recusada, fechar perderia o título: pergunta antes.
  const [perguntando, perguntar] = useState(false);
  const descartado = useRef(false);
  const continuarEditando = useRef<HTMLButtonElement>(null);
  const semGuarda = () =>
    !descartado.current &&
    !salva &&
    titulo.length > 0 &&
    (semConta || protegido.oferta !== null || protegido.falha);
  useEffect(() => {
    if (perguntando) continuarEditando.current?.focus();
  }, [perguntando]);

  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef: janela,
    segurar: () => emAndamento.current || semGuarda(),
    aoImpedirVolta: () => {
      if (!emAndamento.current) perguntar(true);
    },
    aoFechar: () => {
      if (!semConta) terminarEnvio();
      aoMudar();
      aoFechar();
    },
  });

  function pedirFechar() {
    if (emAndamento.current) return;
    if (semGuarda()) perguntar(true);
    else fechar();
  }

  // Aceitos os textos com a janela aberta, o aviso sai e o foco vai a quem salva. Nada é salvo
  // sozinho.
  const botaoDeSalvar = useRef<HTMLButtonElement>(null);
  const aceitesVistos = useRef(aceitesConfirmados);
  useEffect(() => {
    if (aceitesVistos.current === aceitesConfirmados) return;
    aceitesVistos.current = aceitesConfirmados;
    if (!aceitePendente) return;
    setAceitePendente(false);
    setFalha(null);
    botaoDeSalvar.current?.focus();
  }, [aceitesConfirmados, aceitePendente]);

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    // O segundo clique chega antes de o botão aparecer ocupado.
    if (indisponivel || perguntando || emAndamento.current) return;
    const recusa = recusaDoTitulo(titulo);
    if (recusa) {
      setErroDoTitulo(recusa);
      campo.current?.focus();
      return;
    }
    emAndamento.current = true;
    setEnviando(true);
    setFalha(null);
    setAceitePendente(false);
    setQuedaDeRede(false);
    try {
      caminho.current ??= { local: salvarNesteMac };
      const local = caminho.current.local;
      const pedido = { title: titulo, description: tarefaInicial?.description ?? "", escolha };
      const tarefa = local ? await local(pedido, fuso, !prazoMudou) : await salvar(pedido, fuso);
      if (!tarefa) return;
      void protegido.finalizar();
      setSalvaNesteMac(semConta || Boolean(local));
      aoSalvar(tarefa);
      setSalva(tarefa);
      aoMudar();
    } catch (erro) {
      if (erro instanceof FalhaDeDados && ["sem_internet", "sem_resposta"].includes(erro.codigo))
        setQuedaDeRede(true);
      if (erro instanceof FalhaGuardadaNaFila) {
        try {
          const tarefa = (await dados.consultar("detalheDaTarefa", {
            id: erro.entityId,
          })) as Tarefa;
          void protegido.finalizar();
          setSalvaNesteMac(true);
          aoSalvar(tarefa);
          setSalva(tarefa);
          aoMudar();
          return;
        } catch {
          setFalha("Salvo neste aparelho. Abra a lista para conferir.");
          return;
        }
      }
      setAceitePendente(erro instanceof FalhaDeDados && erro.codigo === "aceite_pendente");
      setFalha(
        erro instanceof FalhaDeDados || erro instanceof SalvamentoRecusado
          ? erro.message
          : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      emAndamento.current = false;
      setEnviando(false);
    }
  }

  const cabecalho = (texto: string) => (
    <DialogoCabecalho>
      <h2 id={nome}>{texto}</h2>
      <Botao
        variante="texto"
        className="botao-icone dialogo-fechar"
        aria-label="Fechar"
        onClick={pedirFechar}
      >
        <Icone nome="fechar" />
      </Botao>
    </DialogoCabecalho>
  );

  return (
    <Dialogo
      ref={janela}
      aria-labelledby={nome}
      // Depois de salvar, a atualização da lista pode retirar o botão do estado vazio.
      acionador={salva ? null : acionador}
      focoAlternativoRef={retorno}
      // Enquanto envia, Esc não fecha: a resposta precisa de onde aparecer.
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechar();
      }}
      onClose={finalizar}
    >
      {salva ? (
        <>
          {cabecalho(salvaNesteMac ? "Tarefa salva neste Mac" : "Tarefa salva")}
          <DialogoCorpo className="tarefa-salva">
            <p id={`${nome}-resumo`}>
              {salva.title} · {rotuloDoDia(salva.due_on, hoje)}
            </p>
            <Botao
              ref={voltar}
              variante="texto"
              className="tarefa-voltar"
              aria-describedby={`${nome}-resumo`}
              onClick={fechar}
            >
              <Icone nome="marcado" tamanho={19} />
              {textoDeVoltar}
              <Icone nome="avancar" tamanho={17} className="tarefa-avancar" />
            </Botao>
          </DialogoCorpo>
        </>
      ) : (
        <form noValidate onSubmit={enviar}>
          {cabecalho(tarefaInicial !== undefined ? "Corrigir tarefa" : "Nova tarefa")}
          <DialogoCorpo className="tarefa-nova">
            <Campo
              ref={campo}
              id={`${nome}-titulo`}
              rotulo="O que você precisa fazer?"
              erro={erroDoTitulo ?? undefined}
              aria-describedby={avisoDaJanela ? `${nome}-aviso` : undefined}
              autoComplete="off"
              value={titulo}
              readOnly={enviando || perguntando}
              onChange={(evento) => {
                setTitulo(evento.currentTarget.value);
                setErroDoTitulo(null);
              }}
            />
            {avisoDaJanela && (
              <span id={`${nome}-aviso`} role="alert" className="tarefa-aviso">
                {avisoDaJanela}
              </span>
            )}
            <p className="tarefa-contexto">
              <CampoEscolha
                id={`${nome}-prazo`}
                rotulo="Prazo"
                variante="linha"
                value={escolha}
                disabled={enviando || perguntando}
                onChange={(evento) => {
                  if (emAndamento.current) return;
                  setPrazoMudou(true);
                  setEscolha(evento.currentTarget.value as EscolhaDePrazo);
                }}
              >
                <option value="hoje">{ROTULOS.hoje}</option>
                <option value="amanha">
                  {ROTULOS.amanha}, {amanha}
                </option>
                <option value="sem_data">{ROTULOS.sem_data}</option>
              </CampoEscolha>
              {!semConta && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{escolha === "hoje" ? "Tarefa pessoal" : "Pessoal"}</span>
                </>
              )}
            </p>
            {!perguntando && !tarefaInicial && protegido.porta && (
              <AvisoDeRascunho estado={protegido} Botao={Botao} />
            )}
            {perguntando && (
              <section className="tarefa-alerta" aria-labelledby={`${nome}-descarte`}>
                <h3 id={`${nome}-descarte`}>Descartar alterações?</h3>
                <div className="tarefa-acoes">
                  <Botao
                    ref={continuarEditando}
                    variante="contorno"
                    onClick={() => {
                      perguntar(false);
                      campo.current?.focus();
                    }}
                  >
                    Continuar editando
                  </Botao>
                  <Botao
                    onClick={() => {
                      descartado.current = true;
                      // O rascunho oferecido, ainda sem escolha, continua guardado.
                      void protegido.finalizar();
                      fechar();
                    }}
                  >
                    Descartar
                  </Botao>
                </div>
              </section>
            )}
            {falha && (
              <span role="alert" className="erro">
                {falha}
                {aceitePendente && (
                  <>
                    {" "}
                    <a href="/aceite" target="_blank" rel="noopener noreferrer">
                      Ler e aceitar os textos
                    </a>
                  </>
                )}
              </span>
            )}
          </DialogoCorpo>
          {!perguntando && (
            <DialogoRodape>
              <Botao variante="texto" className="dialogo-cancelar" onClick={pedirFechar}>
                Cancelar
              </Botao>
              <Botao
                ref={botaoDeSalvar}
                type="submit"
                variante="horizonte"
                className="dialogo-salvar"
                carregando={enviando}
                disabled={indisponivel}
                aria-describedby={indisponivel ? motivoIndisponivel : undefined}
              >
                {semConta && falha ? "Tentar de novo" : "Salvar tarefa"}
              </Botao>
            </DialogoRodape>
          )}
        </form>
      )}
    </Dialogo>
  );
}
