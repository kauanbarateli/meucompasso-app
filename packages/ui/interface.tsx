"use client";

import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Bookmark,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  Camera,
  Captions,
  ChartColumn,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  CircleDot,
  CircleHelp,
  Clapperboard,
  ClipboardList,
  Clock3,
  CloudOff,
  Copy,
  CreditCard,
  Crop,
  Ellipsis,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Files,
  FileText,
  Film,
  Flag,
  Flame,
  FolderClosed,
  Folders,
  Footprints,
  Globe,
  GraduationCap,
  HardDrive,
  House,
  Image,
  KeyRound,
  LayoutDashboard,
  Link2,
  Link2Off,
  List,
  LoaderCircle,
  LockKeyhole,
  LockKeyholeOpen,
  Mail,
  Minus,
  Notebook,
  NotebookPen,
  PanelsTopLeft,
  Pause,
  Pencil,
  Plug,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sprout,
  SquareCheckBig,
  Target,
  Timer,
  Trash2,
  TvMinimal,
  UserRound,
  Utensils,
  Vault,
  Wallet,
  X,
} from "lucide-react";
import type { ComponentProps, ComponentType, ReactNode, RefObject } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { focarTitulo } from "./foco.ts";
import { celebrateCompletion, watchDialog } from "./movimento.ts";

const ContextoDaAcaoDoCabecalho = createContext<ReactNode>(null);

/** A casca fornece a ação sem ligar um módulo de produto a outro. */
export function ProvedorDaAcaoDoCabecalho({
  acao,
  children,
}: {
  acao: ReactNode;
  children: ReactNode;
}) {
  return <ContextoDaAcaoDoCabecalho value={acao}>{children}</ContextoDaAcaoDoCabecalho>;
}

export function AcaoDoCabecalho() {
  const acao = useContext(ContextoDaAcaoDoCabecalho);
  return acao ? <div className="acao-do-cabecalho">{acao}</div> : null;
}

declare module "react" {
  interface CSSProperties {
    [propriedade: `--${string}`]: string | number | undefined;
  }
}

const semInscricao = () => () => {};

/** O HTML mantém desativado o envio até a hidratação. */
export function useHidratado() {
  return useSyncExternalStore(
    semInscricao,
    () => true,
    () => false,
  );
}

declare global {
  interface Window {
    /** Escritos pelo trecho que vai no HTML da página com conta. */
    __appCliqueGuardado?: string | null;
    __appMarcasGuardadas?: Record<string, boolean>;
  }
}

/**
 * Para o botão ou a caixa que o serviço desenha antes de o código dele chegar: sai marcado como em
 * espera, e o clique dado nesse intervalo é repetido em `controle` quando ele liga. A caixa só é
 * clicada se ainda não estiver como foi pedido. Devolve os atributos do controle, e de outro botão
 * que faça o mesmo. Sem `chave`, não faz nada.
 */
export function useCliqueAntesDaCarga(
  controle: RefObject<HTMLButtonElement | HTMLInputElement | null>,
  chave: string | undefined,
) {
  const hidratado = useHidratado();
  // A cada desenho: o controle pode aparecer depois de a tela ligar.
  useEffect(() => {
    const alvo = controle.current;
    if (!hidratado || !alvo || chave === undefined) return;
    if (alvo instanceof HTMLInputElement) {
      const pedida = window.__appMarcasGuardadas?.[chave];
      if (pedida === undefined) return;
      delete window.__appMarcasGuardadas?.[chave];
      alvo.removeAttribute("data-clique-guardado");
      if (alvo.checked !== pedida) alvo.click();
    } else if (window.__appCliqueGuardado === chave) {
      window.__appCliqueGuardado = null;
      alvo.click();
    }
  });
  if (hidratado || chave === undefined) return {};
  // A marca de espera da caixa é escrita no elemento antes de o React o assumir.
  return { "data-antes-da-carga": chave, "aria-busy": true, suppressHydrationWarning: true };
}

/** Adota uma vez o valor que o navegador conservou antes da hidratação. */
export function useAdotarCampo<T extends HTMLInputElement | HTMLSelectElement>(
  campo: RefObject<T | null>,
  adotar: (valor: T extends HTMLInputElement ? string | boolean : string) => void,
) {
  const atual = useRef(adotar);
  atual.current = adotar;
  const adotado = useRef(false);
  useLayoutEffect(() => {
    const elemento = campo.current;
    if (adotado.current || !elemento) return;
    adotado.current = true;
    const valor =
      elemento instanceof HTMLInputElement && elemento.type === "checkbox"
        ? elemento.checked
        : elemento.value;
    atual.current(valor as T extends HTMLInputElement ? string | boolean : string);
  }, [campo]);
}

const icones = {
  abrir: ArrowUpRight,
  acoes: Ellipsis,
  arquivo: FileText,
  arquivoPlanilha: FileSpreadsheet,
  arquivos: Files,
  drive: HardDrive,
  pasta: FolderClosed,
  pastas: Folders,
  ajustes: Settings2,
  aparencia: SlidersHorizontal,
  alvo: Target,
  avancar: ChevronRight,
  voltar: ChevronLeft,
  aviso: AlertTriangle,
  broto: Sprout,
  busca: Search,
  "calendar-days": CalendarDays,
  biblioteca: BookOpen,
  clapperboard: Clapperboard,
  serie: TvMinimal,
  filme: Film,
  calendario: CalendarDays,
  carteira: Wallet,
  entrada: ArrowDownLeft,
  recibo: ReceiptText,
  talheres: Utensils,
  transferencia: ArrowLeftRight,
  camera: Camera,
  legenda: Captions,
  crop: Crop,
  image: Image,
  "calendario-marcado": CalendarCheck,
  capelo: GraduationCap,
  "chart-column": ChartColumn,
  chama: Flame,
  "circulo-ponto": CircleDot,
  "circulo-tracejado": CircleDashed,
  concluido: CheckCircle2,
  copiar: Copy,
  cofre: Vault,
  detalhe: ChevronDown,
  "credit-card": CreditCard,
  erro: AlertCircle,
  editar: Pencil,
  eye: Eye,
  "eye-off": EyeOff,
  house: House,
  fechar: X,
  informacao: CircleHelp,
  globo: Globe,
  lista: ClipboardList,
  mail: Mail,
  "lista-simples": List,
  livro: BookOpen,
  mais: Plus,
  marcado: Check,
  menos: Minus,
  nota: NotebookPen,
  offline: CloudOff,
  painel: LayoutDashboard,
  perfis: PanelsTopLeft,
  pausa: Pause,
  pegadas: Footprints,
  perfil: UserRound,
  "relogio-leitura": Clock3,
  "ritmo-leitura": ChartColumn,
  permissao: LockKeyhole,
  "permissao-aberta": LockKeyholeOpen,
  protecao: ShieldCheck,
  plug: Plug,
  repetir: RefreshCw,
  "seta-diagonal": ArrowUpRight,
  sincronizando: LoaderCircle,
  sino: Bell,
  tarefas: SquareCheckBig,
  "tempo-leitura": Timer,
  vinculo: Link2,
  "link-quebrado": Link2Off,
  chave: KeyRound,
  caderno: Notebook,
  bandeira: Flag,
  excluir: Trash2,
  marcador: Bookmark,
  seta: ArrowRight,
};
export type NomeIcone = keyof typeof icones;
export function Icone({
  nome,
  className = "",
  tamanho,
}: {
  nome: NomeIcone;
  className?: string;
  tamanho?: 14 | 15 | 16 | 17 | 18 | 19 | 20;
}) {
  const Desenho = icones[nome];
  return (
    <Desenho
      aria-hidden="true"
      className={`icone${tamanho ? ` icone--tamanho-${tamanho}` : ""} ${className}`}
      strokeWidth={1.8}
    />
  );
}

type VarianteBotao = "principal" | "horizonte" | "suave" | "contorno" | "texto" | "perigo";
export function Botao({
  variante = "principal",
  className = "",
  type = "button",
  carregando = false,
  disabled,
  children,
  onClick,
  "aria-disabled": ariaDisabled,
  ...props
}: ComponentProps<"button"> & { variante?: VarianteBotao; carregando?: boolean }) {
  const bloqueado = carregando || ariaDisabled === true || ariaDisabled === "true";
  return (
    <button
      type={type}
      className={`botao botao--${variante} ${className}`}
      disabled={disabled}
      aria-disabled={bloqueado || undefined}
      aria-busy={carregando || undefined}
      onClick={(evento) => {
        if (bloqueado) {
          evento.preventDefault();
          return;
        }
        onClick?.(evento);
      }}
      {...props}
    >
      {carregando && <Icone nome="sincronizando" className="icone--girar" />}
      {children}
    </button>
  );
}

export function Campo({
  rotulo,
  erro,
  id,
  disabled,
  icone,
  acao,
  rotuloOculto = false,
  "aria-describedby": descritoPor,
  ...props
}: ComponentProps<"input"> & {
  rotulo: string;
  erro?: string | undefined;
  id: string;
  icone?: NomeIcone;
  acao?: ReactNode;
  rotuloOculto?: boolean;
}) {
  const descricoes =
    [descritoPor, erro ? `${id}-erro` : undefined].filter(Boolean).join(" ") || undefined;
  return (
    <div className="campo">
      <label htmlFor={id} className={rotuloOculto ? "leitor" : undefined}>
        {rotulo}
      </label>
      <div
        className={`campo-controle${icone ? " campo-controle--icone" : ""}${acao ? " campo-controle--acao" : ""}`}
      >
        {icone && <Icone nome={icone} className="campo-icone" />}
        <input
          id={id}
          disabled={disabled}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descricoes}
          {...props}
        />
        {acao}
        {disabled && !acao && <Icone nome="permissao" className="campo-cadeado" />}
      </div>
      {erro && (
        <span id={`${id}-erro`} role="alert" className="erro">
          {erro}
        </span>
      )}
    </div>
  );
}

/** Campo para texto de mais de uma linha, com o mesmo rótulo e erro dos demais campos. */
export function AreaDeTexto({
  rotulo,
  erro,
  id,
  "aria-describedby": descritoPor,
  ...props
}: ComponentProps<"textarea"> & { rotulo: string; erro?: string | undefined; id: string }) {
  const descricoes =
    [descritoPor, erro ? `${id}-erro` : undefined].filter(Boolean).join(" ") || undefined;
  return (
    <div className="campo campo--area">
      <label htmlFor={id}>{rotulo}</label>
      <div className="campo-controle">
        <textarea
          id={id}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descricoes}
          {...props}
        />
      </div>
      {erro && (
        <span id={`${id}-erro`} role="alert" className="erro">
          {erro}
        </span>
      )}
    </div>
  );
}

export function CampoSenha(props: Omit<ComponentProps<typeof Campo>, "type" | "acao">) {
  const [visivel, mostrar] = useState(false);
  return (
    <Campo
      {...props}
      type={visivel ? "text" : "password"}
      acao={
        <Botao
          type="button"
          variante="texto"
          className="campo-senha-revelar"
          aria-label={visivel ? "Ocultar caracteres" : "Mostrar caracteres"}
          aria-controls={props.id}
          disabled={props.disabled}
          onClick={() => mostrar(!visivel)}
        >
          <Icone nome={visivel ? "eye-off" : "eye"} tamanho={18} />
        </Botao>
      }
    />
  );
}

export function CampoEscolha({
  rotulo,
  erro,
  id,
  disabled,
  "aria-describedby": descritoPor,
  children,
  variante = "bloco",
  ...props
}: ComponentProps<"select"> & {
  rotulo: string;
  erro?: string | undefined;
  id: string;
  variante?: "bloco" | "linha";
}) {
  const descricoes =
    [descritoPor, erro ? `${id}-erro` : undefined].filter(Boolean).join(" ") || undefined;
  const Raiz = variante === "linha" ? "span" : "div";
  const Controle = variante === "linha" ? "span" : "div";
  return (
    <Raiz className={`campo${variante === "linha" ? " campo--linha" : ""}`}>
      <label htmlFor={id} className={variante === "linha" ? "leitor" : undefined}>
        {rotulo}
      </label>
      <Controle className="campo-controle">
        <select
          id={id}
          disabled={disabled}
          aria-invalid={erro ? true : undefined}
          aria-describedby={descricoes}
          {...props}
        >
          {children}
        </select>
        {variante === "linha" && !disabled && <Icone nome="detalhe" className="campo-seta" />}
        {disabled && <Icone nome="permissao" className="campo-cadeado" />}
      </Controle>
      {erro && (
        <span id={`${id}-erro`} role="alert" className="erro">
          {erro}
        </span>
      )}
    </Raiz>
  );
}

/** Barra nativa compartilhada, com a mesma semântica para valores e estados visíveis. */
export function BarraDeProgresso({
  valor,
  total,
  className = "",
  ...props
}: Omit<ComponentProps<"progress">, "value" | "max"> & { valor: number; total: number }) {
  return (
    <progress className={`barra-progresso ${className}`} value={valor} max={total} {...props} />
  );
}

export function Selecao({
  rotulo,
  conteudo,
  parcial,
  celebrate = false,
  somenteCaixa = false,
  superficie = "painel",
  disabled,
  ref,
  onChange,
  ...props
}: ComponentProps<"input"> & {
  rotulo: string;
  conteudo?: ReactNode;
  parcial?: boolean;
  celebrate?: boolean;
  somenteCaixa?: boolean;
  superficie?: "painel" | "janela";
}) {
  const referencia = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => referencia.current as HTMLInputElement, []);
  useEffect(() => {
    if (referencia.current && parcial !== undefined) referencia.current.indeterminate = parcial;
  });
  return (
    <label className={`selecao${superficie === "janela" ? " selecao--janela" : ""}`}>
      <span className="selecao-caixa">
        <input
          ref={referencia}
          type="checkbox"
          disabled={disabled}
          aria-label={somenteCaixa ? rotulo : undefined}
          onChange={(evento) => {
            if (celebrate) celebrateCompletion(evento.currentTarget);
            onChange?.(evento);
            if (parcial !== undefined) evento.currentTarget.indeterminate = parcial;
          }}
          {...props}
        />
        <span className="selecao-marca" aria-hidden="true">
          <Check className="selecao-check" strokeWidth={1.8} />
          <Minus className="selecao-menos" strokeWidth={1.8} />
        </span>
      </span>
      {!somenteCaixa && <span>{conteudo ?? rotulo}</span>}
      {disabled && <Icone nome="permissao" className="icone--pequeno" />}
    </label>
  );
}

/** Uma escolha entre várias: o desenho da caixa de marcar, redondo. */
export function Radio({
  rotulo,
  superficie = "painel",
  disabled,
  ...props
}: Omit<ComponentProps<"input">, "type"> & {
  rotulo: ReactNode;
  superficie?: "painel" | "janela";
}) {
  return (
    <label className={`selecao selecao--radio${superficie === "janela" ? " selecao--janela" : ""}`}>
      <span className="selecao-caixa">
        <input type="radio" disabled={disabled} {...props} />
        <span className="selecao-marca" aria-hidden="true" />
      </span>
      <span>{rotulo}</span>
      {disabled && <Icone nome="permissao" className="icone--pequeno" />}
    </label>
  );
}

/** Grupo nativo sem moldura, conservando legenda, foco e desativação dos campos. */
export function Grupo({ className = "", ...props }: ComponentProps<"fieldset">) {
  return <fieldset className={`grupo ${className}`} {...props} />;
}

function TituloDoBloco({
  titulo,
  aoAbrir,
}: {
  titulo: string;
  aoAbrir: (acionador: HTMLButtonElement) => void;
}) {
  const botao = useRef<HTMLButtonElement>(null);
  const id = useId();
  const antesDaCarga = useCliqueAntesDaCarga(botao, `titulo-do-bloco:${id}`);
  return (
    <button
      ref={botao}
      {...antesDaCarga}
      type="button"
      className="bloco-titulo-botao"
      onClick={(evento) => aoAbrir(evento.currentTarget)}
    >
      {titulo}
    </button>
  );
}

export function Bloco({
  titulo,
  children,
  icone,
  contador,
  progresso,
  acao,
  aoAbrirTitulo,
  className = "",
}: {
  titulo: string;
  children: ReactNode;
  icone?: NomeIcone;
  contador?: string;
  progresso?: { valor: number; total: number; rotulo: string };
  acao?: ReactNode;
  aoAbrirTitulo?: ((acionador: HTMLButtonElement) => void) | undefined;
  className?: string;
}) {
  return (
    <section className={`bloco${icone ? " bloco--cabecalho" : ""} ${className}`}>
      <header className="bloco-cabecalho">
        {icone && <Icone nome={icone} />}
        <h3>
          {aoAbrirTitulo ? <TituloDoBloco titulo={titulo} aoAbrir={aoAbrirTitulo} /> : titulo}
        </h3>
        {contador && <span className="bloco-contador">{contador}</span>}
        {progresso && (
          <progress value={progresso.valor} max={progresso.total} aria-label={progresso.rotulo} />
        )}
        {acao && <div className="bloco-acao">{acao}</div>}
      </header>
      {children}
    </section>
  );
}

/** Uma região pode impedir que janelas externas conservem seus elementos após a desmontagem. */
export function focoParaRetorno(alvo: EventTarget | null, alternativa: HTMLElement | null = null) {
  const seguro = (elemento: EventTarget | null): elemento is HTMLElement =>
    typeof HTMLElement !== "undefined" &&
    elemento instanceof HTMLElement &&
    !elemento.closest("[data-sem-retorno-de-foco]");
  return seguro(alvo) ? alvo : seguro(alternativa) ? alternativa : null;
}

type NomeDialogo =
  | { "aria-label": string; "aria-labelledby"?: string }
  | { "aria-label"?: string; "aria-labelledby": string };
export function Dialogo({
  className = "",
  ref,
  acionador,
  focoInicialRef,
  focoAlternativoRef,
  onFocusCapture,
  onClose,
  onCancel,
  ...props
}: ComponentProps<"dialog"> &
  NomeDialogo & {
    /** Passe o currentTarget quando o gesto de abertura também monta o diálogo. */
    acionador?: HTMLElement | null;
    focoInicialRef?: RefObject<HTMLElement | null>;
    focoAlternativoRef?: RefObject<HTMLElement | null>;
  }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const origem = useRef<HTMLElement | null>(null);
  const focoAntesDeAbrir = useRef<HTMLElement | null>(null);
  const ultimoAcionador = useRef<HTMLElement | null>(null);
  const acabouDeAbrir = useRef(true);
  useImperativeHandle(ref, () => dialogo.current as HTMLDialogElement, []);
  useLayoutEffect(() => {
    if (dialogo.current) return watchDialog(dialogo.current);
  }, []);
  useLayoutEffect(() => {
    const elemento = dialogo.current;
    if (!elemento) return;
    const anterior = document.activeElement;
    if (
      anterior instanceof HTMLElement &&
      anterior.closest("[data-sem-retorno-de-foco]") &&
      !elemento.closest("[data-sem-retorno-de-foco]")
    ) {
      // O diálogo nativo também lembra o foco anterior: retire-o da região antes de abrir.
      const seguro = focoParaRetorno(acionador ?? null);
      if (seguro) seguro.focus();
      else anterior.blur();
    }
    // O foco da abertura vem dentro de showModal(). Quando a página está coberta ele não vem, e
    // o primeiro foco depois disso é escolha da pessoa: desviá-lo faria o texto dela se perder.
    const observador = new MutationObserver(() => {
      if (!elemento.open || !acabouDeAbrir.current) return;
      acabouDeAbrir.current = false;
      origem.current = ultimoAcionador.current;
    });
    observador.observe(elemento, { attributeFilter: ["open"] });
    return () => observador.disconnect();
  }, [acionador]);
  useEffect(() => {
    const registrar = (evento: Event) => {
      if (dialogo.current?.open || !(evento.target instanceof Element)) return;
      const alvo = evento.target.closest<HTMLElement>(
        "button, a[href], input, select, textarea, [tabindex]",
      );
      if (alvo) ultimoAcionador.current = focoParaRetorno(alvo);
    };
    for (const tipo of ["pointerdown", "click", "keydown", "focusin"])
      document.addEventListener(tipo, registrar, true);
    return () => {
      for (const tipo of ["pointerdown", "click", "keydown", "focusin"])
        document.removeEventListener(tipo, registrar, true);
    };
  }, []);
  function podeFocar(
    alvo: HTMLElement | null | undefined,
    aindaAparecendo = false,
  ): alvo is HTMLElement {
    if (
      !alvo?.isConnected ||
      alvo === document.body ||
      alvo === document.documentElement ||
      alvo.matches(":disabled") ||
      alvo.closest('[inert], [hidden], [aria-hidden="true"]') ||
      !alvo.getClientRects().length
    )
      return false;
    for (let atual: HTMLElement | null = alvo; atual; atual = atual.parentElement) {
      const estilo = getComputedStyle(atual);
      if (
        estilo.visibility === "hidden" ||
        estilo.visibility === "collapse" ||
        (!aindaAparecendo && Number(estilo.opacity) === 0)
      )
        return false;
    }
    return true;
  }
  if (!props["aria-label"] && !props["aria-labelledby"])
    throw new Error("O diálogo precisa de um nome acessível.");
  return (
    <dialog
      ref={dialogo}
      className={`dialogo ${className}`}
      onFocusCapture={(evento) => {
        if (acabouDeAbrir.current && evento.currentTarget.open) {
          acabouDeAbrir.current = false;
          const anterior = evento.relatedTarget;
          focoAntesDeAbrir.current = focoParaRetorno(anterior);
          origem.current = ultimoAcionador.current ?? focoParaRetorno(anterior);
          const indicado = focoInicialRef?.current;
          const primeiro = [
            ...evento.currentTarget.querySelectorAll<HTMLElement>(
              'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])',
            ),
          ].find((campo) => podeFocar(campo));
          const alvo = podeFocar(indicado)
            ? indicado
            : (primeiro ??
              [
                ...evento.currentTarget.querySelectorAll<HTMLButtonElement>(
                  ".dialogo-rodape button",
                ),
              ].find((acao) => podeFocar(acao) && acao.textContent?.trim() === "Cancelar"));
          if (alvo && alvo !== evento.target)
            queueMicrotask(() => {
              if (dialogo.current?.open && podeFocar(alvo)) alvo.focus();
            });
        }
        onFocusCapture?.(evento);
      }}
      onCancel={(evento) => {
        if (evento.target === evento.currentTarget) onCancel?.(evento);
      }}
      onClose={(evento) => {
        if (evento.target !== evento.currentTarget) return;
        acabouDeAbrir.current = true;
        let voltou = false;
        const alvo = acionador === undefined ? origem.current : acionador;
        // O evento close pode chegar depois de a pessoa já ter mudado o foco.
        const focoAtual = document.activeElement;
        const mudouFoco =
          focoAtual instanceof HTMLElement &&
          !evento.currentTarget.contains(focoAtual) &&
          focoAtual !== alvo &&
          focoAtual !== focoAntesDeAbrir.current &&
          // A caixa que só aparece com o foco ainda está transparente quando o recebe.
          podeFocar(focoAtual, true);
        if (!mudouFoco && podeFocar(alvo)) {
          alvo.focus();
          voltou = document.activeElement === alvo;
        }
        if (!mudouFoco && !voltou && podeFocar(focoAlternativoRef?.current))
          focoAlternativoRef.current.focus();
        onClose?.(evento);
      }}
      {...props}
    />
  );
}

/** A pergunta não desmonta o formulário para quem escolhe continuar. */
export function PerguntaDeDescarte({
  continuarRef,
  continuar,
  descartar,
  titulo = "Descartar alterações?",
  rotuloContinuar = "Continuar editando",
  rotuloDescartar = "Descartar alterações",
}: {
  continuarRef: RefObject<HTMLButtonElement | null>;
  continuar: () => void;
  descartar: () => void;
  titulo?: string;
  rotuloContinuar?: string;
  rotuloDescartar?: string;
}) {
  return (
    <section className="habito-descarte" aria-label={titulo}>
      <h3>{titulo}</h3>
      <div className="rascunho-acoes habito-acoes">
        <Botao ref={continuarRef} variante="contorno" onClick={continuar}>
          {rotuloContinuar}
        </Botao>
        <Botao variante="perigo" onClick={descartar}>
          {rotuloDescartar}
        </Botao>
      </div>
    </section>
  );
}

export function DialogoCabecalho({ className = "", ...props }: ComponentProps<"header">) {
  return <header className={`dialogo-cabecalho ${className}`} {...props} />;
}
export function DialogoCorpo({ className = "", ...props }: ComponentProps<"div">) {
  return <div className={`dialogo-corpo ${className}`} {...props} />;
}
export function DialogoRodape({ className = "", ...props }: ComponentProps<"footer">) {
  return <footer className={`dialogo-rodape ${className}`} {...props} />;
}
export function Lista({
  className = "",
  compacta = false,
  ...props
}: ComponentProps<"ul"> & { compacta?: boolean }) {
  return <ul className={`lista${compacta ? " lista--compacta" : ""} ${className}`} {...props} />;
}

export type ItemMenu = {
  href: string;
  rotulo: string;
  atual?: boolean;
  icone?: NomeIcone;
  contador?: string;
  onClick?: () => void;
};
export type LinkNavegacao = ComponentType<{
  destino: string;
  children: ReactNode;
  className?: string;
  "data-exemplo"?: string | undefined;
  "aria-current"?: "page" | undefined;
  onClick?: (() => void) | undefined;
}>;
type GrupoMenu = { titulo: string; itens: ItemMenu[] };
export function MenuLateral({
  titulo,
  itens = [],
  grupos = [],
  rotuloNavegacao = "Navegação",
  marca,
  busca,
  conta,
  navegacao: Link,
}: {
  navegacao: LinkNavegacao;
  titulo?: string;
  itens?: ItemMenu[];
  grupos?: GrupoMenu[];
  rotuloNavegacao?: string;
  marca?: ReactNode;
  busca?: ReactNode;
  conta?: ReactNode;
}) {
  function links(lista: ItemMenu[]) {
    return lista.map((item) => (
      <Link
        key={`${item.href}-${item.rotulo}`}
        destino={item.href}
        className="menu-item"
        aria-current={item.atual ? "page" : undefined}
        onClick={item.onClick}
      >
        {item.icone && <Icone nome={item.icone} />}
        <span>{item.rotulo}</span>
        {item.contador && <span className="menu-contador">{item.contador}</span>}
      </Link>
    ));
  }
  return (
    <aside className="menu">
      {marca ?? (titulo && <strong className="menu-marca">{titulo}</strong>)}
      {busca && <div className="menu-busca">{busca}</div>}
      <nav aria-label={rotuloNavegacao}>
        {links(itens)}
        {grupos.map((grupo) => (
          <div className="menu-grupo" key={grupo.titulo}>
            <span className="menu-grupo-titulo">{grupo.titulo}</span>
            {links(grupo.itens)}
          </div>
        ))}
      </nav>
      {conta && <div className="menu-conta">{conta}</div>}
    </aside>
  );
}

export function ItemLista({
  titulo,
  origem,
  detalhe,
  concluida,
  onConcluir,
  motivoIndisponivel,
  compacta = false,
  selecionada = false,
  externa = false,
  vinculo,
  onSelecionar,
  comandoDaCaixa,
  chaveAntesDaCarga,
}: {
  /** Guarda a marcação pedida antes de o código chegar; uma chave por item. */
  chaveAntesDaCarga?: string | undefined;
  /** O comando pelo teclado que a caixa de concluir atende. */
  comandoDaCaixa?: string | undefined;
  titulo: string;
  origem: string;
  detalhe: string;
  concluida: boolean;
  onConcluir?: (valor: boolean) => void;
  motivoIndisponivel?: string | undefined;
  compacta?: boolean;
  selecionada?: boolean;
  externa?: boolean;
  vinculo?: ReactNode;
  onSelecionar?: () => void;
}) {
  const caixa = useRef<HTMLInputElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(caixa, chaveAntesDaCarga);
  const texto = (
    <>
      <span className="item-lista-titulo">{titulo}</span>
      <span className={`item-lista-origem${externa ? " item-lista-origem--externa" : ""}`}>
        {origem}
      </span>
    </>
  );
  return (
    <li
      className={`item-lista${compacta ? " item-lista--compacta" : ""}${concluida ? " item-lista--feita" : ""}${selecionada ? " item-lista--selecionada" : ""}`}
    >
      <Selecao
        rotulo={titulo}
        somenteCaixa
        celebrate
        data-comando={comandoDaCaixa}
        checked={concluida}
        disabled={!onConcluir}
        aria-describedby={!onConcluir ? motivoIndisponivel : undefined}
        onChange={(evento) => onConcluir?.(evento.currentTarget.checked)}
        ref={caixa}
        {...antesDaCarga}
      />
      {onSelecionar ? (
        <button
          type="button"
          className="item-lista-conteudo"
          aria-pressed={selecionada}
          onClick={onSelecionar}
        >
          {texto}
        </button>
      ) : (
        <span className="item-lista-conteudo">{texto}</span>
      )}
      {vinculo && <span className="item-lista-vinculo">{vinculo}</span>}
      <span className="item-lista-detalhe">{detalhe}</span>
    </li>
  );
}

export type Aviso = { id: number; texto: string; tipo: "sucesso" | "atencao" | "erro" };
export function PilhaAvisos({
  avisos,
  dispensar,
  origemRef,
}: {
  avisos: Aviso[];
  dispensar: (id: number) => void;
  origemRef: RefObject<HTMLElement | null>;
}) {
  const rotulos = { sucesso: "Sucesso", atencao: "Atenção", erro: "Erro" } as const;
  const desenhos = { sucesso: "concluido", atencao: "aviso", erro: "erro" } as const;
  const vistos = useRef(new Set<number>());
  const botoes = useRef(new Map<number, HTMLButtonElement>());
  const [status, setStatus] = useState("");
  const [erro, setErro] = useState("");
  const fila = useRef<Aviso[]>([]);
  const ativos = useRef(new Map<number, Aviso>());
  const publicados = useRef<{ status?: number; erro?: number }>({});
  const anunciando = useRef(false);
  const temporizador = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const proximoAnuncio = useCallback(function anunciar() {
    let aviso = fila.current.shift();
    while (aviso && !ativos.current.has(aviso.id)) aviso = fila.current.shift();
    if (!aviso) {
      anunciando.current = false;
      return;
    }
    anunciando.current = true;
    const proximo = aviso;
    const canal = proximo.tipo === "erro" ? "erro" : "status";
    const anterior = publicados.current[canal];
    temporizador.current = setTimeout(() => {
      if (!ativos.current.has(proximo.id)) {
        anunciar();
        return;
      }
      if (canal === "erro") setErro("");
      else setStatus("");
      temporizador.current = setTimeout(() => {
        if (!ativos.current.has(proximo.id)) {
          const anteriorAtivo = anterior === undefined ? undefined : ativos.current.get(anterior);
          if (anteriorAtivo && publicados.current[canal] === anterior) {
            if (canal === "erro") setErro(anteriorAtivo.texto);
            else setStatus(anteriorAtivo.texto);
          }
          anunciar();
          return;
        }
        publicados.current[canal] = proximo.id;
        if (canal === "erro") setErro(proximo.texto);
        else setStatus(proximo.texto);
        temporizador.current = setTimeout(anunciar, 600);
      }, 40);
    }, 0);
  }, []);
  useLayoutEffect(() => {
    const ids = new Map(avisos.map((aviso) => [aviso.id, aviso]));
    ativos.current = ids;
    fila.current = fila.current.filter((aviso) => ids.has(aviso.id));
    for (const id of vistos.current) if (!ids.has(id)) vistos.current.delete(id);
    if (publicados.current.status !== undefined && !ids.has(publicados.current.status)) {
      setStatus("");
      delete publicados.current.status;
    }
    if (publicados.current.erro !== undefined && !ids.has(publicados.current.erro)) {
      setErro("");
      delete publicados.current.erro;
    }
    for (const aviso of avisos)
      if (!vistos.current.has(aviso.id)) {
        vistos.current.add(aviso.id);
        fila.current.push(aviso);
      }
    if (!anunciando.current && fila.current.length) proximoAnuncio();
  }, [avisos, proximoAnuncio]);
  useEffect(
    () => () => {
      clearTimeout(temporizador.current);
      anunciando.current = false;
      fila.current = [];
      vistos.current.clear();
      publicados.current = {};
    },
    [],
  );

  return (
    <div className="avisos">
      <span
        className="leitor"
        role="status"
        aria-label="Anúncios de avisos"
        aria-live="polite"
        aria-atomic="true"
      >
        {status}
      </span>
      <span
        className="leitor"
        role="alert"
        aria-label="Erros de avisos"
        aria-live="assertive"
        aria-atomic="true"
      >
        {erro}
      </span>
      {avisos.map((aviso, indice) => (
        <div className={`aviso aviso--${aviso.tipo}`} key={aviso.id}>
          <Icone nome={desenhos[aviso.tipo]} className="aviso-icone" />
          <span>
            <strong>{rotulos[aviso.tipo]}:</strong> {aviso.texto}
          </span>
          <Botao
            ref={(elemento) => {
              if (elemento) botoes.current.set(aviso.id, elemento);
              else botoes.current.delete(aviso.id);
            }}
            variante="texto"
            aria-label={`Dispensar: ${aviso.texto}`}
            onClick={() => {
              const proximo = avisos[indice + 1]?.id;
              ativos.current.delete(aviso.id);
              fila.current = fila.current.filter((pendente) => pendente.id !== aviso.id);
              dispensar(aviso.id);
              requestAnimationFrame(() =>
                (proximo === undefined ? origemRef?.current : botoes.current.get(proximo))?.focus(),
              );
            }}
          >
            Dispensar
          </Botao>
        </div>
      ))}
    </div>
  );
}

export function Esqueleto({
  rotulo,
  anunciar = true,
  modelo,
}: {
  rotulo: string;
  anunciar?: boolean;
  modelo?: ReactNode;
}) {
  if (modelo)
    return (
      <div className="esqueleto-com-modelo">
        <div className="esqueleto-modelo" aria-hidden="true" inert>
          {modelo}
        </div>
        <div className="esqueleto-sobre-modelo">
          {anunciar && (
            <span className="leitor" role="status">
              {rotulo}
            </span>
          )}
          <div className="esqueleto" aria-hidden="true" />
        </div>
      </div>
    );
  return (
    <div>
      {anunciar && (
        <p role="status">
          <Icone nome="sincronizando" className="icone--girar" /> {rotulo}
        </p>
      )}
      <div className="esqueleto" aria-hidden="true" />
    </div>
  );
}
export function TelaEstado({
  titulo,
  descricao,
  icone = "informacao",
  andamento = false,
  children,
}: {
  titulo: string;
  descricao?: string;
  icone?: NomeIcone;
  andamento?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className="bloco tela-estado">
      <Icone nome={icone} className={andamento ? "icone--girar" : ""} />
      <h3>{titulo}</h3>
      {descricao && <p role={andamento ? "status" : undefined}>{descricao}</p>}
      {children}
    </section>
  );
}

export {
  avisoSemConcluir,
  avisoSemServico,
  COMO_LIGAR,
  SERVICO_PARADO,
  semResposta,
  servicoDesteMac,
  tituloSemServico,
} from "./servico-parado.ts";
export { focarTitulo };
