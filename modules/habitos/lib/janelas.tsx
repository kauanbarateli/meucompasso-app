/** "Novo hábito" e "Editar hábito". */
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useJanelaComRascunho } from "@app/cliente/interface";
import {
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Grupo,
  Icone,
  PerguntaDeDescarte,
  Radio,
  Selecao,
} from "@app/ui";
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { LIMITES } from "../contrato.ts";
import {
  type HabitoNaRotina,
  ICONES,
  type IconeDoHabito,
  quantosDias,
  temODia,
} from "../dominio.ts";
import { DIAS, DIAS_POR_EXTENSO, ICONE } from "./textos.ts";

const METAS = Array.from(
  { length: LIMITES.metaMaxima - LIMITES.metaMinima + 1 },
  (_, posicao) => LIMITES.metaMinima + posicao,
);

/**
 * Um envio de cada vez. Sem resposta, o mesmo conteúdo sai de novo como a mesma operação, e o
 * serviço responde com o recibo de antes em vez de gravar duas vezes.
 */
function useEnvio() {
  const { dados: porta, ids, relogio } = useCliente();
  const anterior = useRef<{ conteudo: string; operacao: Operacao } | null>(null);
  /** Enquanto o pedido está no ar, a janela não fecha: a resposta precisa de onde aparecer. */
  const noAr = useRef(false);
  /** Depois de aplicado, outro clique não vira outra operação: a janela já está fechando. */
  const aplicado = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

  async function enviar(comando: Parameters<typeof criarOperacao>[0], aoAplicar: () => void) {
    // O segundo clique chega antes de o botão aparecer ocupado.
    if (noAr.current || aplicado.current) return;
    noAr.current = true;
    setEnviando(true);
    setFalha(null);
    const conteudo = JSON.stringify(comando);
    const operacao =
      anterior.current?.conteudo === conteudo
        ? anterior.current.operacao
        : criarOperacao(comando, { ids, relogio });
    anterior.current = { conteudo, operacao };
    try {
      const recibo = await porta.enviar(operacao);
      anterior.current = null;
      if (recibo.result === "applied") aplicado.current = true;
      else setFalha(recibo.message ?? "Este hábito mudou em outro lugar. Feche e confira.");
    } catch (erro) {
      setFalha(
        erro instanceof FalhaDeDados ? erro.message : "Não foi possível salvar. Tente de novo.",
      );
    } finally {
      noAr.current = false;
      setEnviando(false);
    }
    // Já fora do ar: a janela deixa de se segurar e fecha.
    if (aplicado.current) aoAplicar();
  }

  return { enviar, enviando, falha, noAr, aplicado };
}

/** Um só para todas as janelas: ele é a chave delas, e janelas irmãs não podem repetir chave. */
let aberturas = 0;

/**
 * Uma abertura de cada vez, com número próprio. O evento de fechar chega depois do fechamento: se
 * outra janela abrir no intervalo, o fim da anterior não a apaga nem herda a instância dela.
 */
export function useAbertura<Dados>() {
  const [aberta, setAberta] = useState<(Dados & { abertura: number }) | null>(null);
  return {
    aberta,
    abrir: (dados: Dados) => setAberta({ ...dados, abertura: ++aberturas }),
    /** Só encerra a própria abertura. */
    encerrar: (abertura: number) =>
      setAberta((atual) => (atual?.abertura === abertura ? null : atual)),
  };
}

/** A moldura usa a mesma proteção em todas as janelas. */
function useJanela(
  noAr: { current: boolean },
  aoFechar: () => void,
  mudou: () => boolean,
  dialogoRef: RefObject<HTMLDialogElement | null>,
) {
  const janela = useJanelaComRascunho({ dialogoRef, mudou, ocupado: () => noAr.current, aoFechar });
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, [dialogoRef]);
  return { ...janela, dialogoRef };
}

function Janela({
  titulo,
  salvar,
  enviando,
  janela: { dialogoRef, fechar, finalizar },
  acionador,
  pergunta,
  children,
}: {
  titulo: string;
  salvar: () => void;
  enviando: boolean;
  janela: ReturnType<typeof useJanela>;
  acionador: HTMLElement;
  /** Quando há, fica no lugar do formulário. */
  pergunta?: ReactNode;
  children: (nome: string) => ReactNode;
}) {
  const nome = useId();
  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={nome}
      className="habito-janela"
      acionador={acionador}
      // O fechamento passa pelo histórico, que também o segura durante o envio.
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <form
        noValidate
        onSubmit={(evento: FormEvent) => {
          evento.preventDefault();
          salvar();
        }}
      >
        <DialogoCabecalho>
          <h2 id={nome}>{titulo}</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={fechar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        {pergunta && <DialogoCorpo>{pergunta}</DialogoCorpo>}
        <DialogoCorpo hidden={Boolean(pergunta)}>{children(nome)}</DialogoCorpo>
        <DialogoRodape hidden={Boolean(pergunta)}>
          <Botao variante="texto" className="habito-cancelar" onClick={fechar}>
            Cancelar
          </Botao>
          <Botao
            type="submit"
            variante="principal"
            className="dialogo-salvar"
            carregando={enviando}
          >
            Salvar
          </Botao>
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}

function recusaDoNome(nome: string) {
  if (!nome.trim()) return "Escreva o nome do hábito.";
  return [...nome].length > LIMITES.nome ? `Use até ${LIMITES.nome} caracteres.` : null;
}

/** O que a janela mostra da meta. Trocar de forma não apaga o que a outra tinha. */
interface MetaDaJanela {
  forma: "vezes" | "dias";
  vezes: number;
  escolhidos: number;
}

/** O que a forma escolhida manda ao serviço: com dias, a quantidade é a deles. */
const pedida = ({ forma, vezes, escolhidos }: MetaDaJanela) =>
  forma === "dias"
    ? { weekly_target: quantosDias(escolhidos), week_days: escolhidos }
    : { weekly_target: vezes, week_days: 0 };

const recusaDaMeta = ({ forma, escolhidos }: MetaDaJanela) =>
  forma === "dias" && !escolhidos ? "Escolha pelo menos um dia." : null;

/** O que está nos controles agora, mesmo o que ainda não passou pelo estado. */
function lerMeta(janela: HTMLDialogElement | null, atual: MetaDaJanela): MetaDaJanela {
  const forma = janela?.querySelector<HTMLInputElement>('input[name$="-forma"]:checked')?.value;
  const vezes = janela?.querySelector<HTMLSelectElement>('select[id$="-meta"]')?.value;
  const dias = [...(janela?.querySelectorAll<HTMLInputElement>('input[name$="-dia"]') ?? [])];
  return {
    forma: (forma as MetaDaJanela["forma"] | undefined) ?? atual.forma,
    vezes: Number(vezes ?? atual.vezes),
    escolhidos: dias.length
      ? dias.reduce((soma, dia) => soma + (dia.checked ? Number(dia.value) : 0), 0)
      : atual.escolhidos,
  };
}

const FORMAS = [
  ["vezes", "Vezes por semana"],
  ["dias", "Dias da semana"],
] as const;

function CamposDaMeta({
  base,
  meta,
  erro,
  aoMudar,
}: {
  base: string;
  meta: MetaDaJanela;
  erro: string | null;
  aoMudar: (meta: MetaDaJanela) => void;
}) {
  const idDoErro = `${base}-dias-erro`;
  return (
    <>
      <Grupo className="habito-forma">
        <legend>Meta semanal</legend>
        {FORMAS.map(([forma, rotulo]) => (
          <Radio
            key={forma}
            superficie="janela"
            name={`${base}-forma`}
            value={forma}
            rotulo={rotulo}
            checked={meta.forma === forma}
            onChange={() => aoMudar({ ...meta, forma })}
          />
        ))}
      </Grupo>
      {meta.forma === "vezes" ? (
        <CampoEscolha
          id={`${base}-meta`}
          rotulo="Quantas vezes"
          value={meta.vezes}
          onChange={(evento) => aoMudar({ ...meta, vezes: Number(evento.currentTarget.value) })}
        >
          {METAS.map((vezes) => (
            <option key={vezes} value={vezes}>
              {vezes === 1 ? "1 vez" : `${vezes} vezes`}
            </option>
          ))}
        </CampoEscolha>
      ) : (
        <>
          <Grupo className="habito-dias" aria-describedby={erro ? idDoErro : undefined}>
            <legend className="leitor">Dias</legend>
            {DIAS.map((curto, posicao) => (
              <Selecao
                key={curto}
                className="habito-dia-caixa"
                rotulo={curto}
                aria-label={DIAS_POR_EXTENSO[posicao]}
                conteudo={
                  <span className="habito-dia-rotulo" aria-hidden="true">
                    {curto}
                  </span>
                }
                name={`${base}-dia`}
                value={1 << posicao}
                checked={temODia(meta.escolhidos, posicao)}
                onChange={() => aoMudar({ ...meta, escolhidos: meta.escolhidos ^ (1 << posicao) })}
              />
            ))}
          </Grupo>
          {erro && (
            <span id={idDoErro} role="alert" className="erro">
              {erro}
            </span>
          )}
        </>
      )}
    </>
  );
}

function CamposDoHabito({
  base,
  nome,
  meta,
  erro,
  erroDaMeta,
  aoMudarNome,
  aoMudarMeta,
}: {
  base: string;
  nome: string;
  meta: MetaDaJanela;
  erro: string | null;
  erroDaMeta: string | null;
  aoMudarNome: (nome: string) => void;
  aoMudarMeta: (meta: MetaDaJanela) => void;
}) {
  return (
    <>
      <Campo
        id={`${base}-nome`}
        rotulo="Nome do hábito"
        erro={erro ?? undefined}
        autoComplete="off"
        placeholder="Alongamento"
        value={nome}
        onChange={(evento) => aoMudarNome(evento.currentTarget.value)}
      />
      <CamposDaMeta base={base} meta={meta} erro={erroDaMeta} aoMudar={aoMudarMeta} />
    </>
  );
}

function Icones({
  base,
  icone,
  setIcone,
}: {
  base: string;
  icone: IconeDoHabito;
  setIcone: (icone: IconeDoHabito) => void;
}) {
  return (
    <fieldset className="habito-icones">
      <legend>Ícone</legend>
      {ICONES.map((opcao) => (
        <label key={opcao} className="habito-opcao">
          <input
            type="radio"
            className={`habito-icone--${opcao}`}
            name={`${base}-icone`}
            value={opcao}
            checked={icone === opcao}
            onClick={() => {
              if (icone === opcao) setIcone(opcao);
            }}
            onChange={() => setIcone(opcao)}
          />
          <span className="habito-desenho">
            <Icone nome={ICONE[opcao].desenho} tamanho={20} />
          </span>
          <span className="leitor">{ICONE[opcao].rotulo}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Só como sugestão. Uma escolha explícita vale até o fim do cadastro. */
function sugerirIcone(nome: string): IconeDoHabito {
  const palavras = nome.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/\b(ler|leitura|livros?)\b/.test(palavras)) return "book";
  if (/\b(estudar|estudos?|aulas?|cursos?)\b/.test(palavras)) return "graduation";
  if (/\b(academia|treino|treinar|musculacao)\b/.test(palavras)) return "flame";
  if (/\b(caminhar|caminhada|correr|corrida|passos)\b/.test(palavras)) return "steps";
  if (/\b(meditar|meditacao|plantas?|regar|jardim)\b/.test(palavras)) return "sprout";
  return "target";
}

export function NovoHabito({
  acionador,
  aoMudar,
  aoFechar,
}: {
  acionador: HTMLElement;
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const { ids } = useCliente();
  // O mesmo identificador em toda tentativa desta janela: um envio perdido não vira dois.
  const [id] = useState(() => ids.novo());
  const [nome, setNome] = useState("");
  const [meta, setMeta] = useState<MetaDaJanela>({ forma: "vezes", vezes: 3, escolhidos: 0 });
  const [escolha, setIcone] = useState<IconeDoHabito | null>(null);
  const icone = escolha ?? sugerirIcone(nome);
  const [erro, setErro] = useState<string | null>(null);
  const [erroDaMeta, setErroDaMeta] = useState<string | null>(null);
  const { enviar, enviando, falha, noAr, aplicado } = useEnvio();
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const janela = useJanela(
    noAr,
    () => {
      // Sem recibo, o hábito pode ter sido criado: a tela confere ao fechar.
      aoMudar();
      aoFechar();
    },
    () => {
      const campo = dialogoRef.current?.querySelector<HTMLInputElement>('input[id$="-nome"]');
      const { forma, vezes, escolhidos } = lerMeta(dialogoRef.current, meta);
      return (
        !aplicado.current &&
        ((campo?.value ?? nome) !== "" ||
          forma !== "vezes" ||
          vezes !== 3 ||
          escolhidos !== 0 ||
          icone !== "target")
      );
    },
    dialogoRef,
  );

  function salvar() {
    const recusa = recusaDoNome(nome);
    setErro(recusa);
    setErroDaMeta(recusaDaMeta(meta));
    if (recusa || recusaDaMeta(meta)) return;
    const { weekly_target, week_days } = pedida(meta);
    void enviar(
      {
        command: "criarHabito",
        entity_id: id,
        observed_version: null,
        changes: {
          name: { next: nome },
          weekly_target: { next: weekly_target },
          // Só quando há dias: o serviço que não os conhece recusaria o campo.
          ...(week_days > 0 && { week_days: { next: week_days } }),
          icon: { next: icone },
        },
      },
      janela.salvo,
    );
  }

  return (
    <Janela
      titulo="Novo hábito"
      salvar={salvar}
      enviando={enviando}
      janela={janela}
      acionador={acionador}
      pergunta={
        janela.perguntando && (
          <PerguntaDeDescarte
            continuarRef={janela.continuarRef}
            continuar={janela.continuar}
            descartar={janela.descartar}
          />
        )
      }
    >
      {(base) => (
        <>
          <CamposDoHabito
            base={base}
            nome={nome}
            meta={meta}
            erro={erro}
            erroDaMeta={erroDaMeta}
            aoMudarNome={(valor) => {
              setNome(valor);
              setErro(null);
            }}
            aoMudarMeta={(valor) => {
              setMeta(valor);
              setErroDaMeta(null);
            }}
          />
          <Icones base={base} icone={icone} setIcone={setIcone} />
          {falha && (
            <span role="alert" className="erro">
              {falha}
            </span>
          )}
        </>
      )}
    </Janela>
  );
}

export function EditarHabito({
  habito,
  acionador,
  aoMudar,
  aoArquivar,
  aoFechar,
}: {
  habito: HabitoNaRotina;
  acionador: HTMLElement;
  aoMudar: () => void;
  /** O serviço aceitou arquivar: a linha de quem abriu a janela vai sair da tela. */
  aoArquivar: () => void;
  aoFechar: () => void;
}) {
  // O que a janela mostrou ao abrir: é contra isso que o serviço compara.
  const [visto] = useState(habito);
  const [nome, setNome] = useState(visto.nome);
  const [inicial] = useState<MetaDaJanela>(() => ({
    forma: visto.escolhidos ? "dias" : "vezes",
    vezes: visto.meta,
    escolhidos: visto.escolhidos,
  }));
  const [meta, setMeta] = useState(inicial);
  const [icone, setIcone] = useState<IconeDoHabito>(visto.icone);
  const [erro, setErro] = useState<string | null>(null);
  const [erroDaMeta, setErroDaMeta] = useState<string | null>(null);
  const { enviar, enviando, falha, noAr, aplicado } = useEnvio();
  const changes = Object.fromEntries(
    (
      [
        ["name", visto.nome, nome],
        ["weekly_target", visto.meta, pedida(meta).weekly_target],
        ["week_days", visto.escolhidos, pedida(meta).week_days],
        ["icon", visto.icone, icone],
      ] as const
    )
      .filter(([, seen, next]) => seen !== next)
      .map(([campo, seen, next]) => [campo, { seen, next }]),
  );
  const mudou = Object.keys(changes).length > 0;
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const aSalvar = () => {
    const campo = dialogoRef.current?.querySelector<HTMLInputElement>('input[id$="-nome"]');
    const agora = pedida(lerMeta(dialogoRef.current, meta));
    const imagem = dialogoRef.current?.querySelector<HTMLInputElement>(
      'input[name$="-icone"]:checked',
    );
    return (
      !aplicado.current &&
      ((campo?.value ?? nome) !== visto.nome ||
        agora.weekly_target !== visto.meta ||
        agora.week_days !== visto.escolhidos ||
        (imagem?.value ?? icone) !== visto.icone)
    );
  };
  const depois = useRef<(() => void) | null>(null);
  const janela = useJanela(
    noAr,
    () => {
      aoMudar();
      aoFechar();
    },
    aSalvar,
    dialogoRef,
  );

  function descartar() {
    setNome(visto.nome);
    setMeta(inicial);
    setIcone(visto.icone);
    setErro(null);
    setErroDaMeta(null);
    if (depois.current) {
      const acao = depois.current;
      depois.current = null;
      janela.continuar();
      acao();
    } else janela.descartar();
  }

  const comandar = (command: string, changes: Record<string, { seen: unknown; next: unknown }>) =>
    void enviar({ command, entity_id: visto.id, observed_version: visto.version, changes }, () => {
      if (command === "arquivarHabito") aoArquivar();
      janela.salvo();
    });

  /** Pausar e arquivar fecham a janela: com texto por salvar, perguntam antes. */
  function comandarSemRascunho(...pedido: Parameters<typeof comandar>) {
    if (!aSalvar()) return comandar(...pedido);
    depois.current = () => comandar(...pedido);
    janela.perguntar();
  }

  function salvar() {
    const recusa = recusaDoNome(nome);
    setErro(recusa);
    setErroDaMeta(recusaDaMeta(meta));
    if (recusa || recusaDaMeta(meta)) return;
    if (!mudou) return janela.fechar();
    comandar("editarHabito", changes);
  }

  return (
    <Janela
      titulo="Editar hábito"
      salvar={salvar}
      enviando={enviando}
      janela={janela}
      acionador={acionador}
      pergunta={
        janela.perguntando && (
          <PerguntaDeDescarte
            continuarRef={janela.continuarRef}
            continuar={() => {
              depois.current = null;
              janela.continuar();
            }}
            descartar={descartar}
          />
        )
      }
    >
      {(base) => (
        <>
          <CamposDoHabito
            base={base}
            nome={nome}
            meta={meta}
            erro={erro}
            erroDaMeta={erroDaMeta}
            aoMudarNome={(valor) => {
              setNome(valor);
              setErro(null);
            }}
            aoMudarMeta={(valor) => {
              setMeta(valor);
              setErroDaMeta(null);
            }}
          />
          <p>
            {visto.resultado === "por_comecar"
              ? "A meta nova vale desde a primeira semana."
              : "A meta nova vale desta semana em diante."}
          </p>
          <Icones base={base} icone={icone} setIcone={setIcone} />
          <div className="habito-acoes">
            <Botao
              variante="contorno"
              onClick={() =>
                comandarSemRascunho(visto.pausado ? "retomarHabito" : "pausarHabito", {
                  paused: { seen: visto.pausado, next: !visto.pausado },
                })
              }
            >
              {visto.pausado ? "Retomar" : "Pausar"}
            </Botao>
            <Botao
              variante="contorno"
              onClick={() =>
                comandarSemRascunho("arquivarHabito", { archived: { seen: false, next: true } })
              }
            >
              Arquivar
            </Botao>
          </div>
          {falha && (
            <span role="alert" className="erro">
              {falha}
            </span>
          )}
        </>
      )}
    </Janela>
  );
}
