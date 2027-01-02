import { diaCivil } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useHistoricoDoDialogo, useProtegerRascunho } from "@app/cliente/interface";
import { AvisoDeRascunho, useRascunhoProtegido } from "@app/cliente/rascunhos-interface";
import {
  avisoSemServico,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  TelaEstado,
} from "@app/ui";
import {
  type FormEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { edicaoDeTarefa, LIMITES, tarefaPedida } from "../contrato.ts";
import { recusaDaTarefa, type Tarefa } from "../dominio.ts";
import { type AcaoRegistradaDaTarefa, LimiteDaAcaoRegistrada } from "./acoes-registradas.tsx";
import { EscolhaPorCampo } from "./escolha-por-campo.tsx";
import { useSemConta } from "./sem-conta.tsx";
import { type Acao, acoesDisponiveis, nomesDasSituacoes } from "./situacoes.ts";

const rotulos = {
  title: "Título",
  description: "Descrição",
  due_on: "Prazo",
  due_time: "Hora",
} as const;
type CampoEditavel = keyof typeof rotulos;
const campos = Object.keys(rotulos) as CampoEditavel[];
type Valores = Record<CampoEditavel, string | null>;
type Escolhas = Partial<Record<CampoEditavel, "meu" | "atual">>;
const valoresDe = ({ title, description, due_on, due_time }: Tarefa): Valores => ({
  title,
  description,
  due_on,
  due_time: due_time ?? null,
});
const texto = (valor: string | null) => valor || "Vazio";

type Props = {
  id: string;
  projeto?: string | undefined;
  indisponivel?: boolean;
  motivoIndisponivel?: string | undefined;
  acoesExtras?: readonly AcaoRegistradaDaTarefa[] | undefined;
  acionador: HTMLButtonElement | null;
  focoAlternativo: RefObject<HTMLElement | null>;
  aoFechar: () => void;
  aoAtualizar: (tarefa: Tarefa) => void;
  aoExcluir: (tarefa: Tarefa) => Promise<void>;
  aoExecutar: (tarefa: Tarefa, acao: Acao) => Promise<Tarefa | null>;
  confirmarEnvio?: (() => Promise<boolean>) | undefined;
  salvarLocal?:
    | ((tarefa: Tarefa, changes: Record<string, string | null>) => Promise<Tarefa | null>)
    | undefined;
};

export function Detalhe({
  id,
  projeto,
  indisponivel = false,
  motivoIndisponivel,
  acoesExtras,
  acionador,
  focoAlternativo,
  aoFechar,
  aoAtualizar,
  aoExcluir,
  aoExecutar,
  confirmarEnvio,
  salvarLocal,
}: Props) {
  const semConta = useSemConta();
  const { dados, ids, relogio, segurarJanelas } = useCliente();
  const dialogo = useRef<HTMLDialogElement>(null);
  const destinoAoFechar = useRef<(() => void) | null>(null);
  const fecharBotao = useRef<HTMLButtonElement>(null);
  const tituloComparacao = useRef<HTMLHeadingElement>(null);
  const manterTarefa = useRef<HTMLButtonElement>(null);
  const pedirExclusao = useRef<HTMLButtonElement>(null);
  const continuarEditando = useRef<HTMLButtonElement>(null);
  const focoAntesDoDescarte = useRef<HTMLElement | null>(null);
  const voltouAoRascunho = useRef(false);
  const aguardando = useRef(false);
  const envioSemRecibo = useRef<Operacao>(null);
  const nome = useId();
  const formulario = `${nome}-edicao`;
  const [original, setOriginal] = useState<Tarefa | null>(null);
  const [rascunho, setRascunho] = useState<Valores | null>(null);
  const [compararCom, setCompararCom] = useState<Tarefa | null>(null);
  const [escolhas, setEscolhas] = useState<Escolhas>({});
  const [erro, setErro] = useState<string | null>(null);
  const [quedaDeRede, setQuedaDeRede] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [ocupada, setOcupada] = useState(false);
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const [confirmarDescarte, setConfirmarDescarte] = useState(false);
  const [fechamentoPendente, setFechamentoPendente] = useState(false);

  const base = original && valoresDe(original);
  const atual = compararCom && valoresDe(compararCom);
  const tarefaVisivel = compararCom ?? original;
  const alterados =
    base && rascunho ? campos.filter((campo) => base[campo] !== rascunho[campo]) : [];
  // Hora e dia vão juntos, inclusive quando limpar a data também retira a hora.
  const envolvidos = new Set(alterados);
  if (envolvidos.has("due_time")) envolvidos.add("due_on");
  if (envolvidos.has("due_on") && !rascunho?.due_on) envolvidos.add("due_time");
  const externos = atual && base ? campos.filter((campo) => base[campo] !== atual[campo]) : [];
  const conflitos = externos.filter(
    (campo) => envolvidos.has(campo) && atual?.[campo] !== rascunho?.[campo],
  );
  useProtegerRascunho(alterados.length > 0);
  const protegido = useRascunhoProtegido({
    tela: "detalhe-tarefa",
    registro: id,
    queda: quedaDeRede,
    atual:
      original && rascunho && alterados.length
        ? {
            tela: "detalhe-tarefa",
            registro: id,
            versao: original.version,
            titulo: rascunho.title ?? "",
            descricao: rascunho.description ?? "",
            prazo: rascunho.due_on,
            hora: rascunho.due_time,
            base: {
              titulo: original.title,
              descricao: original.description ?? "",
              prazo: original.due_on,
              hora: original.due_time ?? null,
            },
          }
        : null,
    aoContinuar: (guardado) => {
      if (!original) {
        setErro("Aguarde a leitura da tarefa para retomar.");
        return false;
      }
      if (original.version !== guardado.versao && !guardado.base) {
        setErro("A tarefa mudou e este rascunho antigo não tem os valores para comparação.");
        return false;
      }
      const atual = original;
      if (guardado.base && guardado.versao !== null) {
        try {
          const prazo = guardado.base.prazo ? diaCivil(guardado.base.prazo) : null;
          setOriginal({
            ...original,
            version: guardado.versao,
            title: guardado.base.titulo,
            description: guardado.base.descricao,
            due_on: prazo,
            due_time: guardado.base.hora,
          });
        } catch {
          setErro("Não foi possível ler a data original do rascunho.");
          return false;
        }
      }
      setRascunho({
        title: guardado.titulo,
        description: guardado.descricao,
        due_on: guardado.prazo,
        due_time: guardado.hora,
      });
      if (atual.version !== guardado.versao) setCompararCom(atual);
      setEscolhas({});
      return true;
    },
  });

  // A resposta pode chegar depois de a pessoa começar a escrever.
  const receberLeitura = useEffectEvent((tarefa: Tarefa) => {
    if (aguardando.current || envioSemRecibo.current || fechamentoPendente) return;
    if (tarefaVisivel && tarefa.version < tarefaVisivel.version) return;
    if (alterados.length > 0 && tarefa.version === tarefaVisivel?.version) return;
    mostrarLeitura(tarefa);
  });

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  useEffect(() => {
    void tentativa; // Tentar de novo usa o mesmo endereço.
    let ativo = true;
    if (!tarefaPedida.safeParse({ id }).success) {
      setErro("Tarefa não encontrada.");
      return;
    }
    void dados
      .consultar("detalheDaTarefa", { id })
      .then((valor) => {
        if (!ativo) return;
        receberLeitura(valor as Tarefa);
      })
      .catch((falha) => {
        if (!ativo) return;
        setErro(
          falha instanceof FalhaDeDados && falha.codigo !== "nao_encontrado"
            ? falha.message
            : "Tarefa não encontrada.",
        );
      });
    return () => {
      ativo = false;
    };
  }, [dados, id, tentativa]);

  function editar(campo: CampoEditavel, valor: string | null) {
    if (indisponivel) return;
    setRascunho(
      (antes) =>
        antes && {
          ...antes,
          [campo]: valor,
          ...(campo === "due_on" && !valor && { due_time: null }),
        },
    );
    setEscolhas({});
    setErro(null);
  }
  function mostrarComparacao(tarefa: Tarefa) {
    setCompararCom(tarefa);
    setEscolhas({});
  }
  useEffect(() => {
    if (compararCom) tituloComparacao.current?.focus();
  }, [compararCom]);
  useEffect(() => {
    if (confirmarExclusao) manterTarefa.current?.focus();
  }, [confirmarExclusao]);
  useLayoutEffect(() => {
    if (confirmarDescarte) {
      continuarEditando.current?.focus();
    } else if (voltouAoRascunho.current) {
      // A volta do foco termina neste render para não tomar o foco da próxima pergunta.
      voltouAoRascunho.current = false;
      const anterior = focoAntesDoDescarte.current;
      (anterior?.isConnected ? anterior : fecharBotao.current)?.focus();
    }
  }, [confirmarDescarte]);
  function pedirDescarte() {
    if (aguardando.current || confirmarDescarte) return;
    const foco = document.activeElement;
    focoAntesDoDescarte.current =
      foco instanceof HTMLElement && dialogo.current?.contains(foco) ? foco : null;
    setConfirmarDescarte(true);
  }
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef: dialogo,
    segurar: () => aguardando.current || alterados.length > 0,
    aoImpedirVolta: () => {
      // O histórico já voltou à entrada da folha. As janelas acima dela perderam a entrada.
      const internas = dialogo.current?.querySelectorAll<HTMLDialogElement>("dialog[open]");
      if (internas) for (const interna of [...internas].reverse()) interna.close();
      pedirDescarte();
    },
    aoFechar: () => {
      const destino = destinoAoFechar.current;
      destinoAoFechar.current = null;
      aoFechar();
      if (destino) setTimeout(destino);
    },
  });

  function pedirFechamento() {
    if (!alterados.length) fechar();
    else pedirDescarte();
  }

  function aposFechar(acao: () => void) {
    const coberta =
      typeof segurarJanelas === "function" ? segurarJanelas() : Boolean(segurarJanelas);
    if (!dialogo.current?.open || aguardando.current || confirmarDescarte || coberta) return;
    destinoAoFechar.current = acao;
    pedirFechamento();
  }

  useLayoutEffect(() => {
    if (!fechamentoPendente || ocupada) return;
    // O histórico consulta o rascunho quando fecha. Se a casca estiver coberta,
    // a folha permanece aberta com a versão confirmada e protege a próxima edição.
    setFechamentoPendente(false);
    fechar();
  }, [fechar, fechamentoPendente, ocupada]);

  function mostrarTarefa(tarefa: Tarefa) {
    setOriginal(tarefa);
    setRascunho(valoresDe(tarefa));
    setCompararCom(null);
    setEscolhas({});
  }

  function descartarRascunho() {
    void protegido.finalizar();
    if (original) mostrarTarefa(original);
    setConfirmarDescarte(false);
    setFechamentoPendente(true);
  }

  function fecharTarefaExcluida() {
    setOriginal(null);
    setRascunho(null);
    setCompararCom(null);
    setConfirmarExclusao(false);
    setErro("Tarefa não encontrada.");
    setFechamentoPendente(true);
  }

  function confirmarSalvamento(tarefa: Tarefa) {
    void protegido.finalizar();
    mostrarTarefa(tarefa);
    aoAtualizar(tarefa);
    setFechamentoPendente(true);
  }

  async function executar(acao: () => Promise<void>) {
    if (indisponivel) return;
    if (aguardando.current) return;
    aguardando.current = true;
    setOcupada(true);
    setErro(null);
    try {
      await acao();
    } catch (falha) {
      if (
        falha instanceof FalhaDeDados &&
        ["sem_internet", "sem_resposta"].includes(falha.codigo)
      ) {
        setQuedaDeRede(true);
        setErro(avisoSemServico("Sem resposta. Confira a conexão e tente de novo."));
      } else {
        setErro(falha instanceof Error ? falha.message : "Não foi possível atualizar a tarefa.");
      }
    } finally {
      aguardando.current = false;
      setOcupada(false);
    }
  }

  async function ler() {
    return (await dados.consultar("detalheDaTarefa", { id }, { somenteServico: true })) as Tarefa;
  }

  function mostrarLeitura(lida: Tarefa) {
    if (alterados.length) mostrarComparacao(lida);
    else mostrarTarefa(lida);
  }

  async function agirNaFolha(acao: () => Promise<void>) {
    try {
      await acao();
    } catch (falha) {
      if (
        falha instanceof FalhaDeDados &&
        (falha.codigo === "conflict" || falha.codigo === "rejected")
      ) {
        const lida = await ler();
        mostrarLeitura(lida);
        aoAtualizar(lida);
      }
      throw falha;
    }
  }

  async function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (!original || !rascunho || conflitos.some((campo) => !escolhas[campo])) return;
    await executar(async () => {
      if (salvarLocal) {
        const vista = compararCom ?? original;
        const vistos = valoresDe(vista);
        const novos = { ...vistos };
        for (const campo of envolvidos) {
          if (escolhas[campo] !== "atual") novos[campo] = rascunho[campo];
        }
        const motivo = recusaDaTarefa({
          title: novos.title ?? "",
          description: novos.description ?? "",
          due_on: novos.due_on,
        });
        if (motivo) throw new Error(motivo);
        if (novos.due_time && !novos.due_on) throw new Error("Informe o dia para usar uma hora.");
        const mudados = campos.filter((campo) => vistos[campo] !== novos[campo]);
        if (mudados.includes("due_time") && !mudados.includes("due_on")) mudados.push("due_on");
        if (mudados.includes("due_on") && !novos.due_on && !mudados.includes("due_time"))
          mudados.push("due_time");
        if (!mudados.length) {
          await confirmarSalvamento(vista);
          return;
        }
        const changes = Object.fromEntries(mudados.map((campo) => [campo, novos[campo]]));
        if (!edicaoDeTarefa.safeParse(changes).success)
          throw new Error("Confira o prazo e a hora.");
        const salva = await salvarLocal(vista, changes);
        if (!salva) throw new Error("Não foi possível abrir a tarefa neste Mac.");
        await confirmarSalvamento(salva);
        return;
      }
      // Se a resposta se perdeu, só o mesmo envelope pode confirmar o que aconteceu.
      const anterior = envioSemRecibo.current;
      const lida = anterior ? null : await ler();
      if (lida && lida.version !== (compararCom ?? original).version) {
        mostrarComparacao(lida);
        return;
      }
      let operacao = anterior;
      if (!operacao && lida) {
        const vistos = valoresDe(lida);
        const novos = { ...vistos };
        for (const campo of envolvidos) {
          if (escolhas[campo] !== "atual") novos[campo] = rascunho[campo];
        }
        const motivo = recusaDaTarefa({
          title: novos.title ?? "",
          description: novos.description ?? "",
          due_on: novos.due_on,
        });
        if (motivo) throw new Error(motivo);
        if (novos.due_time && !novos.due_on) throw new Error("Informe o dia para usar uma hora.");
        const mudados = campos.filter((campo) => vistos[campo] !== novos[campo]);
        if (mudados.includes("due_time") && !mudados.includes("due_on")) mudados.push("due_on");
        if (mudados.includes("due_on") && !novos.due_on && !mudados.includes("due_time"))
          mudados.push("due_time");
        const changes = Object.fromEntries(
          mudados.map((campo) => [campo, { seen: vistos[campo], next: novos[campo] }]),
        );
        if (
          !edicaoDeTarefa.safeParse(
            Object.fromEntries(mudados.map((campo) => [campo, novos[campo]])),
          ).success
        )
          throw new Error(
            `Confira o prazo e os limites de ${LIMITES.titulo} caracteres no título e ${LIMITES.descricao} na descrição.`,
          );
        if (mudados.length === 0) {
          confirmarSalvamento(lida);
          return;
        }
        operacao = criarOperacao(
          { command: "editarTarefa", entity_id: id, observed_version: lida.version, changes },
          { ids, relogio },
        );
      }
      if (!operacao) return;
      envioSemRecibo.current = operacao;
      const recibo = await dados.enviar(operacao);
      envioSemRecibo.current = null;
      if (semConta && recibo.result !== "applied") {
        const atualizada = await ler();
        aoAtualizar(atualizada);
        if (atualizada.version !== (compararCom ?? original).version) {
          mostrarComparacao(atualizada);
          return;
        }
        throw new Error("Não foi salvo. Confira os dados da tarefa.");
      }
      if (recibo.result === "conflict") {
        mostrarComparacao(await ler());
        return;
      }
      if (recibo.result !== "applied" || recibo.version === null)
        throw new Error(recibo.message ?? "Não foi possível salvar.");
      if (!lida || recibo.version !== lida.version + 1) {
        confirmarSalvamento(await ler());
      } else {
        const salva = {
          ...lida,
          ...Object.fromEntries(
            Object.entries(operacao.changes).map(([campo, { next }]) => [campo, next]),
          ),
          version: recibo.version,
        } as Tarefa;
        if (!salva.due_on) salva.due_time = null;
        confirmarSalvamento(salva);
      }
    });
  }

  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador}
      focoAlternativoRef={focoAlternativo}
      className="tarefa-lateral"
      onClose={finalizar}
      aria-labelledby={nome}
      focoInicialRef={fecharBotao}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirFechamento();
      }}
    >
      <form id={formulario} onSubmit={(evento) => void salvar(evento)} hidden />
      <div className="tarefa-editor">
        <DialogoCabecalho>
          <h2 id={nome}>Detalhes da tarefa</h2>
          <Botao
            ref={fecharBotao}
            variante="suave"
            className="botao-icone dialogo-fechar"
            disabled={ocupada}
            aria-label="Fechar"
            onClick={pedirFechamento}
          >
            <Icone nome="fechar" tamanho={18} />
          </Botao>
        </DialogoCabecalho>
        <DialogoCorpo>
          {!confirmarDescarte && protegido.porta && (
            <AvisoDeRascunho estado={protegido} Botao={Botao} />
          )}
          {confirmarDescarte && (
            <section className="tarefa-alerta" aria-labelledby={`${nome}-descarte`}>
              <h3 id={`${nome}-descarte`}>Descartar alterações?</h3>
              <div className="tarefa-acoes">
                <Botao
                  ref={continuarEditando}
                  variante="contorno"
                  onClick={() => {
                    destinoAoFechar.current = null;
                    voltouAoRascunho.current = true;
                    setConfirmarDescarte(false);
                  }}
                >
                  Continuar editando
                </Botao>
                <Botao onClick={descartarRascunho}>Descartar</Botao>
              </div>
            </section>
          )}
          <div className="tarefa-edicao" hidden={confirmarDescarte}>
            {erro && original && (
              <p role="alert" className="erro">
                {erro}
              </p>
            )}
            {confirmarEnvio && (
              <p>
                {semConta ? "Não foi salvo." : "Não foi possível confirmar a alteração."}{" "}
                <Botao
                  variante="texto"
                  disabled={ocupada}
                  onClick={() =>
                    void executar(async () => {
                      if (await confirmarEnvio()) fecharTarefaExcluida();
                      else mostrarLeitura(await ler());
                    })
                  }
                >
                  {semConta ? "Tentar de novo" : "Confirmar alteração anterior"}
                </Botao>
              </p>
            )}
            {!tarefaVisivel || !rascunho ? (
              erro ? (
                <TelaEstado titulo="Não foi possível abrir a tarefa" descricao={erro} icone="erro">
                  {erro !== "Tarefa não encontrada." && (
                    <Botao
                      variante="contorno"
                      onClick={() => {
                        setErro(null);
                        setTentativa((n) => n + 1);
                      }}
                    >
                      Tentar de novo
                    </Botao>
                  )}
                </TelaEstado>
              ) : (
                <Esqueleto rotulo="Carregando tarefa…" />
              )
            ) : (
              <>
                <div className="campo tarefa-titulo">
                  <label htmlFor={`${nome}-titulo`}>Título</label>
                  <div className="tarefa-titulo-controle">
                    <span className="tarefa-titulo-medida" aria-hidden="true">
                      {rascunho.title}{" "}
                    </span>
                    <textarea
                      id={`${nome}-titulo`}
                      form={formulario}
                      rows={1}
                      value={rascunho.title ?? ""}
                      readOnly={indisponivel || ocupada || !!envioSemRecibo.current}
                      onChange={(evento) => editar("title", evento.currentTarget.value)}
                    />
                  </div>
                </div>
                {(!semConta || projeto) && (
                  <p className="tarefa-origem-projeto">
                    {[!semConta && "Pessoal", projeto].filter(Boolean).join(" · ")}
                  </p>
                )}
                <div className="campo">
                  <label htmlFor={`${nome}-descricao`}>Descrição</label>
                  <textarea
                    id={`${nome}-descricao`}
                    form={formulario}
                    value={rascunho.description ?? ""}
                    readOnly={indisponivel || ocupada || !!envioSemRecibo.current}
                    onChange={(evento) => editar("description", evento.currentTarget.value)}
                  />
                </div>
                <div className="tarefa-prazos">
                  <Campo
                    id={`${nome}-dia`}
                    form={formulario}
                    rotulo="Prazo"
                    type="date"
                    value={rascunho.due_on ?? ""}
                    readOnly={indisponivel || ocupada || !!envioSemRecibo.current}
                    onChange={(evento) => editar("due_on", evento.currentTarget.value || null)}
                  />
                  <Campo
                    id={`${nome}-hora`}
                    form={formulario}
                    rotulo="Hora"
                    type="time"
                    value={rascunho.due_time ?? ""}
                    disabled={!rascunho.due_on}
                    readOnly={indisponivel || ocupada || !!envioSemRecibo.current}
                    onChange={(evento) => editar("due_time", evento.currentTarget.value || null)}
                  />
                </div>
                <p className={tarefaVisivel.status === "done" ? "tarefa-concluida" : undefined}>
                  {nomesDasSituacoes[tarefaVisivel.status]}
                </p>
                <div className="tarefa-acoes">
                  {acoesDisponiveis(tarefaVisivel.status).map((acao) => (
                    <Botao
                      variante="suave"
                      key={acao}
                      disabled={indisponivel || ocupada || !!envioSemRecibo.current}
                      onClick={() =>
                        void executar(() =>
                          agirNaFolha(async () => {
                            const tarefa = await aoExecutar(tarefaVisivel, acao);
                            if (!tarefa) return;
                            if (!compararCom && tarefa.version === tarefaVisivel.version + 1)
                              setOriginal(tarefa);
                            else mostrarLeitura(tarefa);
                          }),
                        )
                      }
                    >
                      {acao}
                    </Botao>
                  ))}
                </div>
                <Botao
                  ref={pedirExclusao}
                  variante="texto"
                  disabled={
                    indisponivel || ocupada || !!envioSemRecibo.current || confirmarExclusao
                  }
                  onClick={() => setConfirmarExclusao(true)}
                >
                  Excluir tarefa
                </Botao>
                {confirmarExclusao && (
                  <section className="tarefa-alerta" aria-labelledby={`${nome}-exclusao`}>
                    <h3 id={`${nome}-exclusao`}>Excluir tarefa?</h3>
                    <p>
                      {semConta
                        ? "Você pode restaurar a tarefa em Excluídas."
                        : "Você pode restaurar a tarefa por 30 dias."}
                    </p>
                    <div className="tarefa-acoes">
                      <Botao
                        ref={manterTarefa}
                        variante="contorno"
                        disabled={ocupada}
                        onClick={() => {
                          setConfirmarExclusao(false);
                          requestAnimationFrame(() => pedirExclusao.current?.focus());
                        }}
                      >
                        Manter tarefa
                      </Botao>
                      <Botao
                        variante="perigo"
                        carregando={ocupada}
                        onClick={() =>
                          void executar(() =>
                            agirNaFolha(async () => {
                              await aoExcluir(tarefaVisivel);
                              fecharTarefaExcluida();
                            }),
                          )
                        }
                      >
                        Confirmar exclusão
                      </Botao>
                    </div>
                  </section>
                )}
                {compararCom && atual && base && original && (
                  <section className="tarefa-alerta" aria-labelledby={`${nome}-mudanca`}>
                    <h3 id={`${nome}-mudanca`} ref={tituloComparacao} tabIndex={-1}>
                      {semConta
                        ? "A tarefa mudou. Confira antes de salvar."
                        : "A tarefa mudou em outro lugar"}
                    </h3>
                    {original.status !== compararCom.status && (
                      <p>
                        Situação: {nomesDasSituacoes[original.status]} →{" "}
                        {nomesDasSituacoes[compararCom.status]}
                      </p>
                    )}
                    {externos.map((campo) => (
                      <EscolhaPorCampo
                        key={campo}
                        legenda={rotulos[campo]}
                        nome={`${nome}-${campo}`}
                        formulario={formulario}
                        escolha={escolhas[campo]}
                        aoEscolher={(lado) => setEscolhas({ ...escolhas, [campo]: lado })}
                        opcoes={
                          conflitos.includes(campo)
                            ? [
                                {
                                  valor: "meu",
                                  rotulo: `Manter meu valor: ${texto(rascunho[campo])}`,
                                },
                                { valor: "atual", rotulo: "Usar valor atual" },
                              ]
                            : undefined
                        }
                      >
                        <p>Antes: {texto(base[campo])}</p>
                        <p>Agora: {texto(atual[campo])}</p>
                      </EscolhaPorCampo>
                    ))}
                  </section>
                )}
              </>
            )}
          </div>
          {tarefaVisivel && rascunho && acoesExtras?.length ? (
            <>
              {ocupada && <p role="status">Aguarde a confirmação da alteração da tarefa.</p>}
              <div
                className="tarefa-edicao"
                inert={confirmarDescarte || ocupada}
                onClickCapture={(evento) => {
                  if (!aguardando.current) return;
                  evento.preventDefault();
                  evento.stopPropagation();
                }}
              >
                {acoesExtras
                  .filter((acao) => !acao.posicao)
                  .map(({ id: idDaAcao, Acao }) => (
                    <LimiteDaAcaoRegistrada key={idDaAcao}>
                      <Acao tarefa={tarefaVisivel} />
                    </LimiteDaAcaoRegistrada>
                  ))}
              </div>
            </>
          ) : null}
        </DialogoCorpo>
        <DialogoRodape>
          <Botao variante="texto" disabled={ocupada || confirmarDescarte} onClick={pedirFechamento}>
            Cancelar
          </Botao>
          <Botao
            type="submit"
            form={formulario}
            aria-describedby={indisponivel ? motivoIndisponivel : undefined}
            carregando={ocupada}
            disabled={
              indisponivel ||
              confirmarDescarte ||
              !original ||
              conflitos.some((campo) => !escolhas[campo])
            }
          >
            {indisponivel
              ? "Salvar"
              : envioSemRecibo.current
                ? semConta
                  ? "Tentar de novo"
                  : "Tentar envio de novo"
                : compararCom
                  ? "Confirmar e salvar"
                  : "Salvar"}
          </Botao>
          {tarefaVisivel &&
            !ocupada &&
            !confirmarDescarte &&
            acoesExtras
              ?.filter(
                (acao) =>
                  acao.posicao === "rodape" &&
                  (!acao.somenteConcluida || tarefaVisivel.status === "done"),
              )
              .map(({ id: idDaAcao, Acao }) => (
                <LimiteDaAcaoRegistrada key={idDaAcao}>
                  <Acao tarefa={tarefaVisivel} aposFechar={aposFechar} />
                </LimiteDaAcaoRegistrada>
              ))}
        </DialogoRodape>
      </div>
    </Dialogo>
  );
}
