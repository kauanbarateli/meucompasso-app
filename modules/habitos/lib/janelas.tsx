/** "Novo hábito" e "Editar hábito". */
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useHistoricoDoDialogo } from "@app/cliente/interface";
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
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { LIMITES } from "../contrato.ts";
import { type HabitoNaRotina, ICONES, type IconeDoHabito } from "../dominio.ts";
import { ICONE, vezesPorSemana } from "./textos.ts";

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

  return { enviar, enviando, falha, noAr };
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

/** A janela ocupa uma entrada no histórico: voltar a fecha, e o envio a segura. */
function useJanela(noAr: { current: boolean }, aoFechar: () => void) {
  const dialogoRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () => noAr.current,
    aoFechar,
  });
  return { dialogoRef, fechar, finalizar };
}

function Janela({
  titulo,
  salvar,
  enviando,
  janela: { dialogoRef, fechar, finalizar },
  acionador,
  children,
}: {
  titulo: string;
  salvar: () => void;
  enviando: boolean;
  janela: ReturnType<typeof useJanela>;
  acionador: HTMLElement;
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
        <DialogoCorpo>{children(nome)}</DialogoCorpo>
        <DialogoRodape>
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

function CamposDoHabito({
  base,
  nome,
  meta,
  erro,
  aoMudarNome,
  aoMudarMeta,
}: {
  base: string;
  nome: string;
  meta: number;
  erro: string | null;
  aoMudarNome: (nome: string) => void;
  aoMudarMeta: (meta: number) => void;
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
      <CampoEscolha
        id={`${base}-meta`}
        rotulo="Meta semanal"
        value={meta}
        onChange={(evento) => aoMudarMeta(Number(evento.currentTarget.value))}
      >
        {METAS.map((vezes) => (
          <option key={vezes} value={vezes}>
            {vezesPorSemana(vezes)}
          </option>
        ))}
      </CampoEscolha>
    </>
  );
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
  const [meta, setMeta] = useState(3);
  const [erro, setErro] = useState<string | null>(null);
  const { enviar, enviando, falha, noAr } = useEnvio();
  const janela = useJanela(noAr, () => {
    // Sem recibo, o hábito pode ter sido criado: a tela confere ao fechar.
    aoMudar();
    aoFechar();
  });

  function salvar() {
    const recusa = recusaDoNome(nome);
    setErro(recusa);
    if (recusa) return;
    void enviar(
      {
        command: "criarHabito",
        entity_id: id,
        observed_version: null,
        changes: { name: { next: nome }, weekly_target: { next: meta }, icon: { next: "target" } },
      },
      janela.fechar,
    );
  }

  return (
    <Janela
      titulo="Novo hábito"
      salvar={salvar}
      enviando={enviando}
      janela={janela}
      acionador={acionador}
    >
      {(base) => (
        <>
          <CamposDoHabito
            base={base}
            nome={nome}
            meta={meta}
            erro={erro}
            aoMudarNome={(valor) => {
              setNome(valor);
              setErro(null);
            }}
            aoMudarMeta={setMeta}
          />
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
  const [meta, setMeta] = useState(visto.meta);
  const [icone, setIcone] = useState<IconeDoHabito>(visto.icone);
  const [erro, setErro] = useState<string | null>(null);
  const { enviar, enviando, falha, noAr } = useEnvio();
  const janela = useJanela(noAr, () => {
    aoMudar();
    aoFechar();
  });
  const comandar = (command: string, changes: Record<string, { seen: unknown; next: unknown }>) =>
    void enviar({ command, entity_id: visto.id, observed_version: visto.version, changes }, () => {
      if (command === "arquivarHabito") aoArquivar();
      janela.fechar();
    });

  function salvar() {
    const recusa = recusaDoNome(nome);
    setErro(recusa);
    if (recusa) return;
    const changes = Object.fromEntries(
      (
        [
          ["name", visto.nome, nome],
          ["weekly_target", visto.meta, meta],
          ["icon", visto.icone, icone],
        ] as const
      )
        .filter(([, seen, next]) => seen !== next)
        .map(([campo, seen, next]) => [campo, { seen, next }]),
    );
    if (!Object.keys(changes).length) return janela.fechar();
    comandar("editarHabito", changes);
  }

  return (
    <Janela
      titulo="Editar hábito"
      salvar={salvar}
      enviando={enviando}
      janela={janela}
      acionador={acionador}
    >
      {(base) => (
        <>
          <CamposDoHabito
            base={base}
            nome={nome}
            meta={meta}
            erro={erro}
            aoMudarNome={(valor) => {
              setNome(valor);
              setErro(null);
            }}
            aoMudarMeta={setMeta}
          />
          <p>
            {visto.resultado === "por_comecar"
              ? "A meta nova vale desde a primeira semana."
              : "A meta nova vale desta semana em diante."}
          </p>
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
                  onChange={() => setIcone(opcao)}
                />
                <span className="habito-desenho">
                  <Icone nome={ICONE[opcao].desenho} tamanho={20} />
                </span>
                <span className="leitor">{ICONE[opcao].rotulo}</span>
              </label>
            ))}
          </fieldset>
          <div className="habito-acoes">
            <Botao
              variante="contorno"
              onClick={() =>
                comandar(visto.pausado ? "retomarHabito" : "pausarHabito", {
                  paused: { seen: visto.pausado, next: !visto.pausado },
                })
              }
            >
              {visto.pausado ? "Retomar" : "Pausar"}
            </Botao>
            <Botao
              variante="contorno"
              onClick={() => comandar("arquivarHabito", { archived: { seen: false, next: true } })}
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
