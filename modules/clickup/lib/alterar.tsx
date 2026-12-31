"use client";

/**
 * Alterar uma tarefa no ClickUp: reler, escolher a mudança, revisar e confirmar (ADR 0109). Nada
 * sai sem a confirmação, e a tela só diz que foi feito quando o ClickUp confirma.
 */
import type { Fuso } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import {
  useCliente,
  useJanelaAberta,
  useJanelaComRascunho,
  useMemoriaDaConta,
} from "@app/cliente/interface";
import {
  AreaDeTexto,
  avisoSemServico,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  PerguntaDeDescarte,
  Selecao,
} from "@app/ui";
import { ConfirmacaoDeOperacao } from "@app/ui/confirmacao";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { respostaDaAlteracao, respostaDaOperacao } from "../contrato.ts";
import { consequenciaDe, mudancasDe, type Operacional, situacaoDe } from "./apresentacao.ts";
import "@app/ui/confirmacao.css";
import "./alterar.css";

type Tarefa = ReturnType<typeof respostaDaAlteracao.parse>;
type Comando = Parameters<typeof criarOperacao>[0];

/** De quanto em quanto tempo a janela pergunta enquanto espera a fila. */
const INTERVALO = 2000;
const SEM_SERVICO = "Não foi possível falar com o serviço. Tente de novo.";
const SEM_INTERNET = avisoSemServico(
  "Sem internet. Para alterar no ClickUp, conecte-se e tente de novo.",
);
const motivoDaFalha = (erro: unknown) =>
  erro instanceof FalhaDeDados && erro.codigo === "sem_internet" ? SEM_INTERNET : SEM_SERVICO;
const SEM_PERMISSAO =
  "A sua conexão com o ClickUp não permite alterar tarefas. Em Ajustes, Contas e conexões, autorize a alteração.";
const FALHAS = {
  sem_acesso: "O ClickUp não deixou ler esta tarefa. Confira a conexão em Ajustes.",
  limite: "O ClickUp pediu para esperar. Tente de novo daqui a pouco.",
  grande: "Esta tarefa é grande demais para alterar aqui. Altere no ClickUp.",
} as const;

type Coluna = "open" | "in_progress" | "done";

/** O botão no detalhe de uma tarefa do ClickUp. De outra origem, não aparece nada. */
export function AlterarNoClickUp({
  tarefa,
  aoMudar,
  destino,
}: {
  tarefa: { id: string; source?: { id: string } | undefined };
  /** A origem confirmou: quem mostra a lista relê. */
  aoMudar: () => void;
  /** Vindo do Quadro: a janela já abre, com a coluna para onde o cartão foi levado. */
  destino?: { coluna: Coluna; aoFechar: () => void } | undefined;
}) {
  const janela = useJanelaAberta<{ id: string }>();
  if (tarefa.source?.id !== "clickup" && !janela.aberta && !destino) return null;
  if (destino) {
    return (
      <div className="clickup-alterar">
        <Janela
          id={tarefa.id}
          coluna={destino.coluna}
          aoMudar={aoMudar}
          aoFechar={destino.aoFechar}
        />
      </div>
    );
  }
  return (
    <div className="clickup-alterar">
      <Botao variante="contorno" onClick={() => janela.abrir({ id: tarefa.id })}>
        Alterar no ClickUp
      </Botao>
      {janela.montar((aberto, fechar) => (
        <Janela id={aberto.id} aoMudar={aoMudar} aoFechar={fechar} />
      ))}
    </div>
  );
}

type Preparar = (operacao: string) => Promise<{ result: string; message: string | null }>;
export interface RetornoClickUp {
  tarefa: string;
  delegacao: string;
  identidade: string;
  anteriores: string[];
  titulo: string;
  atualizadaEm: string | null;
  pessoas: { id: string; nome: string }[];
  fuso: string;
}
/** Abre a mesma confirmação com a leitura autorizada feita no histórico. */
export function ConfirmarRetornoNoClickUp({
  retorno,
  aoMudar,
  aoFechar,
}: {
  retorno: RetornoClickUp;
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  const cliente = useCliente();
  const preparar = async (operacao: string) => {
    const pedido = criarOperacao(
      {
        command: "proporAlteracaoClickUp",
        entity_id: operacao,
        observed_version: null,
        changes: {
          task_id: { next: retorno.tarefa },
          retorno: {
            next: {
              delegacao: retorno.delegacao,
              identidade: retorno.identidade,
              anteriores: retorno.anteriores,
              titulo: retorno.titulo,
              atualizadaEm: retorno.atualizadaEm,
            },
          },
        },
      },
      cliente,
    );
    return cliente.dados.enviar(pedido);
  };
  return (
    <Janela
      id={retorno.tarefa}
      retorno={retorno}
      preparar={preparar}
      aoMudar={aoMudar}
      aoFechar={aoFechar}
    />
  );
}

/**
 * A proposta do assistente ou de um agente (ADR 0127): a mesma janela relê a tarefa, quem propôs
 * prepara a operação, e a pessoa confirma aqui como em qualquer mudança.
 */
export function ConfirmarPropostaNoClickUp({
  tarefa,
  preparar,
  aoMudar,
  aoFechar,
}: {
  tarefa: string;
  preparar: Preparar;
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  return (
    <div className="clickup-alterar">
      <Janela id={tarefa} preparar={preparar} aoMudar={aoMudar} aoFechar={aoFechar} />
    </div>
  );
}

function Janela({
  id,
  coluna,
  preparar,
  retorno,
  aoMudar,
  aoFechar,
}: {
  id: string;
  coluna?: Coluna;
  preparar?: Preparar;
  retorno?: RetornoClickUp;
  aoMudar: () => void;
  aoFechar: () => void;
}) {
  // Quem abre cria a função a cada desenho; ela não pode refazer a leitura.
  const daProposta = Boolean(preparar);
  const preparoDaProposta = useRef(preparar);
  preparoDaProposta.current = preparar;
  const cliente = useCliente();
  const [tarefa, definirTarefa] = useState<Tarefa | null>(() =>
    retorno
      ? {
          id: retorno.tarefa,
          version: 1,
          titulo: retorno.titulo,
          situacao: "",
          situacoes: [],
          prazo: null,
          descricao: "",
          conferidaEm: null,
          lida: true,
          falha: null,
          responsaveis: retorno.anteriores,
          participantes: { identidade: retorno.identidade, pessoas: retorno.pessoas },
          podeAlterar: true,
          fuso: retorno.fuso,
          operacao: null,
        }
      : null,
  );
  const [operacaoId, definirOperacaoId] = useState<string | null>(null);
  const [operacao, definirOperacao] = useState<Operacional | null>(null);
  /** O serviço apaga o conteúdo quando a ação termina: o desfecho mostra o último lido. */
  const [conteudoLido, definirConteudoLido] = useState<Operacional["content"]>(null);
  const [falha, definirFalha] = useState<string | null>(null);
  const [ocupado, definirOcupado] = useState(false);
  const [relendo, definirRelendo] = useState(!retorno);
  const [rascunho, avisarMemoria] = useMemoriaDaConta<{
    form: { status: string; due: string; descricao: string; responsaveis: string[] } | null;
    original: string | null;
  }>(
    `clickup-alterar:${id}`,
    () => ({ form: null, original: null }),
    () => false,
  );
  const [form, definirForm] = useState<{
    status: string;
    due: string;
    descricao: string;
    responsaveis: string[];
  } | null>(() => rascunho.form);
  /** A leitura que já havia quando a janela abriu: a nova é a que vale. */
  const anterior = useRef<string | null | undefined>(undefined);
  const janela = useRef<HTMLDialogElement>(null);
  const confirmacao = useRef<HTMLDialogElement>(null);
  const campos = useId();
  const formAtual = useRef<typeof form>(rascunho.form);
  const original = useRef<string | null>(rascunho.original);
  const voltando = useRef(false);
  const limparRascunho = () => {
    rascunho.form = null;
    rascunho.original = null;
    avisarMemoria();
  };
  const ocupadoAtual = useRef(false);
  const confirmando = useRef(false);
  /** A confirmação fechou a janela toda: nada mais a segura. */
  const encerrada = useRef(false);
  const ocupar = (valor: boolean) => {
    ocupadoAtual.current = valor;
    definirOcupado(valor);
  };
  function alterarForm(valor: NonNullable<typeof form>) {
    formAtual.current = valor;
    rascunho.form = valor;
    avisarMemoria();
    definirForm(valor);
  }
  const protecao = useJanelaComRascunho({
    dialogoRef: janela,
    mudou: () =>
      !confirmando.current &&
      original.current !== null &&
      JSON.stringify(formAtual.current) !== original.current,
    ocupado: () => !encerrada.current && (ocupadoAtual.current || confirmando.current),
    aoFechar,
  });

  const enviar = useCallback(
    async (comando: Comando) => {
      const pedido: Operacao = criarOperacao(comando, cliente);
      return cliente.dados.enviar(pedido);
    },
    [cliente],
  );
  const consultar = useCallback(
    (nome: string, parametros: Record<string, string>) =>
      cliente.dados.consultar(nome, parametros, { somenteServico: true }),
    [cliente.dados],
  );

  const lerTarefa = useCallback(async () => {
    const dados = respostaDaAlteracao.parse(await consultar("alteracaoClickUp", { tarefa: id }));
    definirTarefa(dados);
    return dados;
  }, [consultar, id]);

  const reler = useCallback(async () => {
    definirRelendo(true);
    definirFalha(null);
    try {
      const dados = await lerTarefa();
      anterior.current = dados.conferidaEm;
      // A proposta prepara a sua própria operação, sobre a leitura que vai chegar.
      if (dados.operacao && !daProposta) definirOperacaoId(dados.operacao.id);
      if (!dados.podeAlterar) return definirRelendo(false);
      const recibo = await enviar({
        command: "conferirTarefaClickUp",
        entity_id: dados.id,
        observed_version: dados.version,
        changes: { check: { seen: null, next: { requested: true } } },
      });
      if (recibo.result !== "applied") throw new Error("Não aplicada.");
    } catch (erro) {
      definirRelendo(false);
      definirFalha(motivoDaFalha(erro));
    }
  }, [lerTarefa, enviar, daProposta]);

  useEffect(() => {
    if (!retorno) void reler();
  }, [reler, retorno]);

  useEffect(() => {
    if (!relendo) return;
    const intervalo = setInterval(() => {
      void lerTarefa()
        .then((dados) => {
          if (dados.conferidaEm !== anterior.current) definirRelendo(false);
        })
        .catch((erro) => {
          definirRelendo(false);
          definirFalha(motivoDaFalha(erro));
        });
    }, INTERVALO);
    return () => clearInterval(intervalo);
  }, [relendo, lerTarefa]);

  const preparada = useRef(false);
  useEffect(() => {
    const preparo = preparoDaProposta.current;
    if (!preparo || relendo || preparada.current || !tarefa?.lida || !tarefa.podeAlterar) return;
    preparada.current = true;
    const nova = cliente.ids.novo();
    void preparo(nova)
      .then((recibo) => {
        if (recibo.result === "applied") definirOperacaoId(nova);
        else definirFalha(recibo.message ?? "A tarefa mudou. Confira.");
      })
      .catch((erro) => definirFalha(motivoDaFalha(erro)));
  }, [relendo, tarefa, cliente]);

  // O formulário nasce da leitura nova, uma vez: depois é a pessoa quem manda nele.
  useEffect(() => {
    if (daProposta || relendo || form || !tarefa?.lida) return;
    const daColuna = tarefa.situacoes.filter((situacao) => situacao.grupo === coluna);
    const inicial = {
      // Com duas situações na mesma coluna, quem escolhe a exata é a pessoa.
      status: !coluna ? tarefa.situacao : daColuna.length === 1 ? (daColuna[0]?.nome ?? "") : "",
      due: tarefa.prazo ?? "",
      descricao: tarefa.descricao,
      responsaveis: tarefa.responsaveis ?? [],
    };
    original.current = JSON.stringify(inicial);
    rascunho.original = original.current;
    formAtual.current = inicial;
    definirForm(inicial);
  }, [daProposta, relendo, form, tarefa, coluna, rascunho]);

  const lerOperacao = useCallback(
    async (operacaoLida: string) => {
      const dados = respostaDaOperacao.parse(
        await consultar("detalheDaOperacao", { id: operacaoLida }),
      );
      definirOperacao(dados);
      if (dados.content) definirConteudoLido(dados.content);
      return dados;
    },
    [consultar],
  );
  useEffect(() => {
    if (!operacaoId) return;
    void lerOperacao(operacaoId).catch((erro) => definirFalha(motivoDaFalha(erro)));
  }, [operacaoId, lerOperacao]);

  const status = operacao?.status;
  const andando =
    operacao?.checking ||
    status === "confirmed" ||
    status === "executing" ||
    status === "uncertain";
  useEffect(() => {
    if (!andando || !operacaoId) return;
    const intervalo = setInterval(() => {
      void lerOperacao(operacaoId).catch(() => {});
    }, INTERVALO);
    return () => clearInterval(intervalo);
  }, [andando, operacaoId, lerOperacao]);

  // A cópia é relida pela fila depois do "feito": a lista é avisada de novo um pouco depois.
  const avisar = useRef(aoMudar);
  avisar.current = aoMudar;
  useEffect(() => {
    if (status !== "done" || operacao?.reason === "closed_by_person") return;
    avisar.current();
    const depois = setTimeout(() => avisar.current(), 2 * INTERVALO);
    return () => clearTimeout(depois);
  }, [status, operacao?.reason]);

  const suspensa = tarefa && !tarefa.podeAlterar && (!status || status === "proposed");
  const naConfirmacao = !!operacao && !suspensa;
  confirmando.current = Boolean(naConfirmacao);
  useEffect(() => {
    const atual = naConfirmacao ? confirmacao.current : janela.current;
    if (atual && !atual.open) atual.showModal();
  }, [naConfirmacao]);

  async function agir(comando: Omit<Comando, "entity_id" | "observed_version">) {
    if (ocupado || !operacao) return;
    ocupar(true);
    definirFalha(null);
    try {
      const recibo = await enviar({
        ...comando,
        entity_id: operacao.id,
        observed_version: operacao.version,
      } as Comando);
      if (recibo.result !== "applied") definirFalha(recibo.message ?? "A proposta mudou. Confira.");
      return recibo.result === "applied";
    } catch (erro) {
      definirFalha(motivoDaFalha(erro));
      return false;
    } finally {
      await lerOperacao(operacao.id).catch(() => {});
      ocupar(false);
    }
  }

  async function revisar(evento: FormEvent) {
    evento.preventDefault();
    if (!tarefa || !form || ocupado) return;
    if (!form.status) return definirFalha("Escolha a situação no ClickUp.");
    // Conta só o que a pessoa mudou sobre o que o formulário mostrou: outra aba pode ter relido.
    const visto = JSON.parse(original.current ?? JSON.stringify(form)) as NonNullable<typeof form>;
    const ordenados = (lista: readonly string[]) => JSON.stringify([...lista].sort());
    const changes = {
      // Vindo do Quadro, a situação já nasce trocada pela coluna.
      ...(form.status !== tarefa.situacao &&
        (coluna || form.status !== visto.status) && { status: { next: form.status } }),
      ...(form.due !== visto.due && { due_on: { next: form.due || null } }),
      ...(form.descricao !== visto.descricao && { description: { next: form.descricao } }),
      ...(ordenados(form.responsaveis) !== ordenados(visto.responsaveis) && {
        responsaveis: { next: form.responsaveis },
        responsaveis_vistos: { next: visto.responsaveis },
      }),
    };
    if (!Object.keys(changes).length) return definirFalha("Nada foi mudado.");
    ocupar(true);
    definirFalha(null);
    try {
      const proposta = cliente.ids.novo();
      const recibo = await enviar({
        command: "proporAlteracaoClickUp",
        entity_id: proposta,
        observed_version: null,
        changes: { task_id: { next: tarefa.id }, ...changes },
      });
      if (recibo.code === "conferir_antes") {
        // A atualização periódica trocou a cópia com a janela aberta. O que a pessoa escolheu fica.
        const conferencia = reler();
        definirFalha("A tarefa acabou de ser atualizada. Confira e revise a mudança de novo.");
        return await conferencia;
      }
      if (recibo.result !== "applied") {
        return definirFalha(recibo.message ?? "A tarefa mudou. Confira.");
      }
      // Quem entrou na tarefa depois da abertura só tem nome na leitura de agora.
      await lerTarefa().catch(() => null);
      definirOperacaoId(proposta);
    } catch (erro) {
      definirFalha(motivoDaFalha(erro));
    } finally {
      ocupar(false);
    }
  }

  const telaDeConfirmacao =
    naConfirmacao && operacao
      ? (() => {
          const conteudo = operacao.content ?? conteudoLido;
          const fuso = (tarefa?.fuso ?? "UTC") as Fuso;
          const responsaveis = conteudo?.changes.find(
            (mudanca) => mudanca.field === "responsaveis",
          );
          const nomesCompletos =
            !responsaveis ||
            [responsaveis.before, responsaveis.after].every((valor) => {
              try {
                const ids: unknown = JSON.parse(valor ?? "null");
                if (Array.isArray(ids)) return ids.every((id) => typeof id === "string");
                if (!ids || typeof ids !== "object") return false;
                const delta = ids as { add?: unknown; rem?: unknown };
                return (
                  Array.isArray(delta.add) &&
                  Array.isArray(delta.rem) &&
                  [...delta.add, ...delta.rem].every((id) => typeof id === "string")
                );
              } catch {
                return false;
              }
            });
          return (
            <ConfirmacaoDeOperacao
              ref={confirmacao}
              titulo="Tarefa do ClickUp"
              servico={{ nome: "ClickUp", artigo: "o", item: "a tarefa" }}
              situacao={situacaoDe(operacao, {
                ocupado,
                confirmar: () => {
                  if (!nomesCompletos) {
                    definirFalha("Confira os nomes no ClickUp antes de confirmar a delegação.");
                    return;
                  }
                  void agir({
                    command: "confirmarOperacao",
                    changes: {
                      status: { seen: "proposed", next: "confirmed" },
                      seal: { seen: operacao.seal, next: operacao.seal },
                      expired: { seen: false, next: false },
                    },
                  });
                },
                cancelar: () =>
                  void agir({
                    command: "cancelarOperacao",
                    changes: { status: { seen: "proposed", next: "canceled" } },
                  }).then((feito) => {
                    if (feito) {
                      voltando.current = true;
                      confirmacao.current?.close();
                    }
                  }),
                conferirDeNovo: () =>
                  void agir({
                    command: "conferirOperacaoDeNovo",
                    changes: { expired: { seen: true, next: false } },
                  }),
                encerrar: () =>
                  void agir({
                    command: "encerrarOperacao",
                    changes: { status: { seen: "manual_review", next: "done" } },
                  }),
                repropor: () =>
                  void agir({
                    command: "reproporOperacao",
                    changes: { status: { seen: "manual_review", next: "proposed" } },
                  }),
                fuso,
              })}
              origem={conteudo ? { texto: conteudo.destination, tom: "clickup" } : undefined}
              objeto={conteudo?.title}
              conta={conteudo?.account}
              destino={conteudo?.destination}
              mudancas={conteudo ? mudancasDe(conteudo, fuso, tarefa?.participantes?.pessoas) : []}
              consequencia={consequenciaDe(operacao)}
              // A falha de agora, como a do Encerrar, vem antes da frase fixa da conta desligada.
              erro={
                falha ??
                (operacao.reason === "account_disconnected"
                  ? "A conta foi desligada antes de confirmarmos."
                  : null)
              }
              aoFechar={() => {
                if (voltando.current) {
                  voltando.current = false;
                  definirOperacao(null);
                  definirOperacaoId(null);
                  definirConteudoLido(null);
                } else {
                  encerrada.current = true;
                  limparRascunho();
                  // Sai pelo histórico: desmontada sem voltar, a entrada sobra e o próximo
                  // voltar fecha o detalhe da tarefa junto.
                  protecao.salvo();
                }
              }}
            />
          );
        })()
      : null;

  const motivo = suspensa
    ? SEM_PERMISSAO
    : tarefa && !relendo && tarefa.falha
      ? FALHAS[tarefa.falha]
      : null;
  return (
    <>
      <Dialogo
        ref={janela}
        inert={Boolean(naConfirmacao)}
        className="clickup-janela"
        aria-label="Alterar no ClickUp"
        onClose={() => {
          limparRascunho();
          protecao.finalizar();
        }}
        onCancel={(evento) => {
          evento.preventDefault();
          protecao.fechar();
        }}
      >
        <DialogoCabecalho>
          <h2>{tarefa?.titulo ?? "Alterar no ClickUp"}</h2>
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
        <DialogoCorpo hidden={protecao.perguntando}>
          {motivo && <p role="alert">{motivo}</p>}
          {falha && <p role="alert">{falha}</p>}
          {!motivo && (relendo || (daProposta && !falha)) && (
            <Esqueleto rotulo="Conferindo no ClickUp…" />
          )}
          {!motivo && !relendo && tarefa && form && (
            <form id={`${campos}-form`} onSubmit={(evento) => void revisar(evento)}>
              <CampoEscolha
                id={`${campos}-situacao`}
                rotulo="Situação no ClickUp"
                value={form.status}
                onChange={(e) =>
                  alterarForm({ ...(formAtual.current ?? form), status: e.currentTarget.value })
                }
              >
                {!form.status && <option value="">Escolha a situação</option>}
                {tarefa.situacoes.map((situacao) => (
                  <option key={situacao.nome} value={situacao.nome}>
                    {situacao.nome}
                  </option>
                ))}
              </CampoEscolha>
              <Campo
                id={`${campos}-prazo`}
                rotulo="Prazo"
                type="date"
                value={form.due}
                onChange={(e) =>
                  alterarForm({ ...(formAtual.current ?? form), due: e.currentTarget.value })
                }
              />
              {tarefa.participantes && tarefa.participantes.pessoas.length > 0 ? (
                <fieldset className="clickup-grupo">
                  <legend>Responsáveis no ClickUp</legend>
                  <p>Os nomes são os exibidos no ClickUp.</p>
                  {tarefa.participantes.pessoas.map((pessoa) => (
                    <Selecao
                      key={pessoa.id}
                      rotulo={pessoa.nome}
                      superficie="janela"
                      checked={form.responsaveis.includes(pessoa.id)}
                      onChange={(evento) =>
                        alterarForm({
                          ...(formAtual.current ?? form),
                          responsaveis: evento.currentTarget.checked
                            ? [...form.responsaveis, pessoa.id]
                            : form.responsaveis.filter((id) => id !== pessoa.id),
                        })
                      }
                    />
                  ))}
                </fieldset>
              ) : (
                <p>Não foi possível carregar as pessoas para delegar.</p>
              )}
              <AreaDeTexto
                id={`${campos}-descricao`}
                rotulo="Descrição"
                rows={8}
                value={form.descricao}
                onChange={(e) =>
                  alterarForm({
                    ...(formAtual.current ?? form),
                    descricao: e.currentTarget.value,
                  })
                }
              />
            </form>
          )}
        </DialogoCorpo>
        <DialogoRodape hidden={protecao.perguntando}>
          <Botao variante="texto" onClick={protecao.fechar}>
            Voltar
          </Botao>
          {!suspensa && (falha || tarefa?.falha) && !relendo && !form && (
            <Botao variante="contorno" onClick={() => void reler()}>
              Tentar de novo
            </Botao>
          )}
          {!motivo && !relendo && form && (
            <Botao type="submit" form={`${campos}-form`} carregando={ocupado}>
              Revisar mudança
            </Botao>
          )}
        </DialogoRodape>
      </Dialogo>
      {telaDeConfirmacao}
    </>
  );
}
