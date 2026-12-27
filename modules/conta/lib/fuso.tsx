/**
 * Trocar o fuso da conta: a linha em Meu perfil, a janela com a prévia e o aviso de quando o
 * aparelho está em outro lugar. A conta nunca muda sozinha.
 */
import type { Fuso, Instante } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useHistoricoDoDialogo,
  useRelerTudo,
} from "@app/cliente/interface";
import {
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
} from "@app/ui";
import {
  type ComponentType,
  type FormEvent,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { respostaFusoDaConta } from "../contrato.ts";
import { fusoSugerido, regiaoConhecida } from "../dominio.ts";
import { buscarFusos, rotuloDoFuso } from "./cidades.ts";

function validar(valor: unknown) {
  const resultado = respostaFusoDaConta.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler o fuso.");
  return resultado.data;
}

export function useFusoDaConta() {
  return useConsulta("fusoDaConta", { mudaComDia: false, validar });
}

/** O fuso do aparelho, como o navegador o diz. Só serve para sugerir. */
const doAparelho = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;
const semAviso = () => () => {};
/**
 * No servidor não há aparelho: o fuso de lá não é o de ninguém. A sugestão só existe no
 * navegador, depois de a tela estar de pé.
 */
const useFusoDoAparelho = () => useSyncExternalStore(semAviso, doAparelho, () => undefined);

function regioesDoSistema(): Fuso[] {
  return Intl.supportedValuesOf("timeZone").flatMap((nome) => regiaoConhecida(nome) ?? []);
}

const agoraEm = (regiao: Fuso, momento: Instante) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: regiao,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(momento));

/** Manda um comando do fuso e diz o que dizer quando não deu. */
function useComandoDoFuso() {
  const { dados: porta, ids, relogio } = useCliente();
  const relerTudo = useRelerTudo();
  const [enviando, setEnviando] = useState(false);
  /** O mesmo, sem esperar o redesenho: a janela fecha logo depois do recibo. */
  const noAr = useRef(false);
  const [falha, setFalha] = useState<string | null>(null);
  /** Sem recibo, o mesmo pedido sai de novo com o mesmo identificador. */
  const semRecibo = useRef<Operacao | null>(null);

  async function mandar(
    atual: { id: string; version: number },
    command: "trocarFuso" | "recusarFuso",
    changes: Operacao["changes"],
  ): Promise<boolean> {
    const antiga = semRecibo.current;
    const repetir =
      antiga?.command === command &&
      antiga.observed_version === atual.version &&
      JSON.stringify(antiga.changes) === JSON.stringify(changes);
    const operacao = repetir
      ? antiga
      : criarOperacao(
          { command, entity_id: atual.id, observed_version: atual.version, changes },
          { ids, relogio },
        );
    noAr.current = true;
    setEnviando(true);
    setFalha(null);
    try {
      const recibo = await porta.enviar(operacao);
      semRecibo.current = null;
      // O fuso muda o que é hoje em todas as telas; a recusa e o conflito pedem leitura nova.
      await relerTudo();
      if (recibo.result === "applied") return true;
      setFalha(
        recibo.result === "conflict"
          ? "O fuso mudou em outro aparelho. Confira e escolha de novo."
          : (recibo.message ?? "Não foi possível mudar o fuso."),
      );
    } catch (causa) {
      semRecibo.current = operacao;
      setFalha(causa instanceof FalhaDeDados ? causa.message : "Não foi possível mudar o fuso.");
    } finally {
      noAr.current = false;
      setEnviando(false);
    }
    return false;
  }

  return { mandar, enviando, noAr, falha };
}

export interface PreviaDoFuso {
  /** O que a casca acrescenta à prévia, como as tarefas com hora. Recebe os dois fusos. */
  Previa?: ComponentType<{ novo: string; atual: string }> | undefined;
}

function JanelaDoFuso({
  atual,
  sugerido,
  acionador,
  aoFechar,
  Previa,
}: PreviaDoFuso & {
  atual: { id: string; version: number; fuso: string };
  /** Já escolhido ao abrir, como na sugestão pelo aparelho. */
  sugerido?: Fuso | undefined;
  acionador: HTMLElement;
  aoFechar: () => void;
}) {
  const base = useId();
  const { relogio } = useCliente();
  const [termo, setTermo] = useState("");
  const [escolhido, setEscolhido] = useState<Fuso | null>(sugerido ?? null);
  const [regioes] = useState(regioesDoSistema);
  const { mandar, enviando, noAr, falha } = useComandoDoFuso();
  const dialogoRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () => noAr.current,
    aoFechar,
  });
  const momento = relogio.agora();
  const opcoes = buscarFusos(termo, regioes, momento, { manter: sugerido });
  const daConta = regiaoConhecida(atual.fuso);
  const muda = escolhido !== null && escolhido !== daConta;

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (!muda || !escolhido || enviando) return;
    const feito = await mandar(atual, "trocarFuso", {
      timezone: { seen: atual.fuso, next: escolhido },
    });
    if (feito) fechar();
  }

  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={`${base}-titulo`}
      className="conta-fuso-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <form noValidate onSubmit={salvar}>
        <DialogoCabecalho>
          <h2 id={`${base}-titulo`}>Trocar o fuso horário</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={fechar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        <DialogoCorpo>
          <Campo
            id={`${base}-busca`}
            rotulo="Cidade"
            icone="busca"
            type="search"
            autoComplete="off"
            value={termo}
            onChange={(evento) => setTermo(evento.currentTarget.value)}
          />
          {opcoes.length === 0 ? (
            <p role="status">Nenhuma cidade com esse nome.</p>
          ) : (
            <fieldset className="conta-fuso-opcoes">
              <legend className="leitor">Fuso horário</legend>
              {opcoes.map((opcao) => (
                <label key={opcao.fuso} className="conta-fuso-opcao">
                  <input
                    type="radio"
                    name={`${base}-fuso`}
                    value={opcao.fuso}
                    checked={escolhido === opcao.fuso}
                    onChange={() => setEscolhido(opcao.fuso)}
                  />
                  <span>{opcao.nome}</span>
                </label>
              ))}
            </fieldset>
          )}
          {muda && escolhido && (
            <section className="conta-fuso-previa" aria-live="polite">
              <dl>
                {daConta && (
                  <>
                    <dt>Agora em {rotuloDoFuso(daConta, momento)}</dt>
                    <dd>{agoraEm(daConta, momento)}</dd>
                  </>
                )}
                <dt>Agora em {rotuloDoFuso(escolhido, momento)}</dt>
                <dd>{agoraEm(escolhido, momento)}</dd>
              </dl>
              <p>
                O que já foi marcado fica na data em que foi feito, e um prazo às 17h continua às
                17h.
              </p>
              {Previa && <Previa novo={escolhido} atual={daConta ?? atual.fuso} />}
            </section>
          )}
          {falha && (
            <p role="alert" className="erro">
              {falha}
            </p>
          )}
        </DialogoCorpo>
        <DialogoRodape>
          <Botao variante="texto" onClick={fechar}>
            Cancelar
          </Botao>
          <Botao type="submit" className="dialogo-salvar" carregando={enviando} disabled={!muda}>
            Usar este fuso
          </Botao>
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}

/** A linha "Fuso horário" de Meu perfil: acionável por inteiro. */
export function LinhaDoFuso({ daConta, Previa }: PreviaDoFuso & { daConta: Fuso }) {
  const { relogio } = useCliente();
  const { dados, erro, tentarDeNovo } = useFusoDaConta();
  const [janela, setJanela] = useState<HTMLElement | null>(null);
  const naoReconhecido = dados && !dados.reconhecido ? dados.fuso : null;
  const rotulo = naoReconhecido ?? rotuloDoFuso(daConta, relogio.agora());
  return (
    <>
      {dados ? (
        <button
          type="button"
          className="conta-fuso"
          aria-label={`Fuso horário: ${rotulo}. Trocar`}
          onClick={(evento) => setJanela(evento.currentTarget)}
        >
          <span className="conta-fuso-nome">{rotulo}</span>
          <Icone nome="avancar" tamanho={17} />
        </button>
      ) : (
        <span>{rotulo}</span>
      )}
      {naoReconhecido && (
        <p role="alert" className="erro">
          O sistema não reconhece mais este fuso. Escolha outro.
        </p>
      )}
      {!dados && erro && (
        <Botao variante="texto" onClick={tentarDeNovo}>
          Não foi possível ler o fuso. Tentar de novo
        </Botao>
      )}
      {janela && dados && (
        <JanelaDoFuso
          atual={dados}
          acionador={janela}
          Previa={Previa}
          aoFechar={() => setJanela(null)}
        />
      )}
    </>
  );
}

/**
 * O aviso de quando o aparelho está em outro fuso. "Agora não" fica na conta, e o mesmo fuso não
 * volta a ser oferecido.
 */
export function SugestaoDeFuso({ Previa }: PreviaDoFuso) {
  const { relogio } = useCliente();
  const { dados } = useFusoDaConta();
  const [janela, setJanela] = useState<HTMLElement | null>(null);
  const { mandar, enviando, falha } = useComandoDoFuso();
  const aparelho = useFusoDoAparelho();
  if (!dados) return null;
  const sugerido = fusoSugerido({
    daConta: dados.fuso,
    doAparelho: aparelho,
    recusados: dados.recusados,
  });
  if (!sugerido && !janela) return null;
  const momento = relogio.agora();
  const daConta = regiaoConhecida(dados.fuso);
  return (
    <>
      {sugerido && (
        <aside className="conta-sugestao-de-fuso" aria-label="Sugestão de fuso">
          <p>
            Este aparelho está em {rotuloDoFuso(sugerido, momento)}, e a sua conta usa{" "}
            {daConta ? rotuloDoFuso(daConta, momento) : dados.fuso}.
          </p>
          <Botao variante="contorno" onClick={(evento) => setJanela(evento.currentTarget)}>
            Trocar
          </Botao>
          <Botao
            variante="texto"
            carregando={enviando}
            onClick={() =>
              void mandar(dados, "recusarFuso", {
                declined_timezone: { seen: null, next: sugerido },
              })
            }
          >
            Agora não
          </Botao>
          {falha && (
            <p role="alert" className="erro">
              {falha}
            </p>
          )}
        </aside>
      )}
      {janela && (
        <JanelaDoFuso
          atual={dados}
          sugerido={sugerido ?? undefined}
          acionador={janela}
          Previa={Previa}
          aoFechar={() => setJanela(null)}
        />
      )}
    </>
  );
}
