"use client";

import type { Fuso } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta, useHistoricoDoDialogo } from "@app/cliente/interface";
import {
  type Aviso,
  avisoSemServico,
  Bloco,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  Lista,
  type NomeIcone,
  PilhaAvisos,
  Selecao,
} from "@app/ui";
import {
  type ComponentType,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { type Contas, type Resultado, respostaContas } from "./contrato.ts";
import { CalendariosVisiveis } from "./lib/calendarios-visiveis.tsx";
import "./lib/conexoes.css";

function limparFotosDaConexao(conta: string, conexao: string) {
  const mensagem = { conta, conexao };
  window.dispatchEvent(new CustomEvent("agenda:fotos-limpas", { detail: mensagem }));
  if (typeof BroadcastChannel !== "undefined") {
    const canal = new BroadcastChannel("agenda:fotos-limpas");
    canal.postMessage(mensagem);
    canal.close();
  }
}

type Item = Contas["conexoes"][number];
type Servico = Contas["servicos"][number];

const SITUACOES = {
  conectando: ["Conectando", "sincronizando"],
  conectado: ["Conectado", "concluido"],
  conectado_em_parte: ["Conectado em parte", "informacao"],
  atualizacao_atrasada: ["Atualização atrasada", "aviso"],
  precisa_reconectar: ["Precisa reconectar", "permissao"],
  desconectando: ["Desconectando", "sincronizando"],
} as const satisfies Record<Item["situacao"], [string, NomeIcone]>;

const ALCANCES = {
  consultar: "Consultar",
  editar: "Consultar e editar",
  confirmar: "Confirmar alterações",
} as const;

const MOTIVOS = {
  expirada: "A autorização venceu.",
  recusada: "O serviço recusou a autorização.",
  revogada: "O acesso foi revogado no serviço de origem.",
} as const;

const AVISOS = {
  conectado: { texto: "Serviço conectado.", tipo: "sucesso" },
  conectado_em_parte: { texto: "Serviço conectado com parte das permissões.", tipo: "sucesso" },
  ja_conectado: { texto: "Esta conta já está conectada. Abra-a para gerenciar.", tipo: "atencao" },
  recusado: { texto: "Você voltou sem autorizar o serviço.", tipo: "atencao" },
  sem_permissoes: { texto: "O serviço voltou sem permissões concedidas.", tipo: "atencao" },
  outra_identidade: { texto: "Escolha a mesma conta do serviço para reconectar.", tipo: "atencao" },
  pedido_invalido: {
    texto: "O pedido de autorização não vale mais. Comece de novo.",
    tipo: "atencao",
  },
  descartado: {
    texto: "A conexão mudou durante a autorização. Atualize a lista e tente de novo.",
    tipo: "atencao",
  },
  revogacao_em_curso: {
    texto: "O serviço está encerrando um acesso anterior. Tente conectar em instantes.",
    tipo: "atencao",
  },
  indisponivel: { texto: "Não foi possível concluir a autorização. Tente de novo.", tipo: "erro" },
} as const satisfies Record<Resultado, Omit<Aviso, "id">>;

const dataCurta = (momento: string, fuso: Fuso) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: fuso,
  }).format(new Date(momento));

function ultima(atualizadaEm: string | null, fuso: Fuso) {
  if (!atualizadaEm) return "Ainda sem atualização";
  return `Última atualização: ${dataCurta(atualizadaEm, fuso)}`;
}

export type ConteudoDeServico = ComponentType<{
  conexao: Item;
  revalidarConexao: () => Promise<unknown>;
}>;

interface Propriedades {
  conteudoDoServico?: Readonly<Record<string, ConteudoDeServico>> | undefined;
  autorizar?: (
    servico: string,
    reconectar?: string,
    finalidade?: "fotos" | "drive" | "drive_amplo" | "gmail" | "gmail_envio",
  ) => Promise<void>;
  voltar?: { conexao: string | null; resultado: Resultado };
  fuso: Fuso;
  /** O que a casca tem a dizer sobre as conexões deste serviço, acima da lista. */
  aviso?: ReactNode;
}

type Andamento =
  | Servico
  | "desconexao"
  | "desligar_agenda"
  | "desligar_drive"
  | "desligar_fotos"
  | "desligar_gmail";

type Abertura = { numero: number; item: Item | null; acionador: HTMLElement };

interface PropriedadesDaJanela {
  item: Item | null;
  conteudoDoServico: Propriedades["conteudoDoServico"];
  servicos: readonly Servico[];
  autorizar: Propriedades["autorizar"];
  fuso: Fuso;
  acionador: HTMLElement;
  focoAlternativo: RefObject<HTMLElement | null>;
  aoFechar: () => void;
  aoDesconectar: (id: string) => void;
  revalidar: () => Promise<unknown>;
}

function JanelaDeConexao({
  item,
  conteudoDoServico,
  servicos,
  autorizar,
  fuso,
  acionador,
  focoAlternativo,
  aoFechar,
  aoDesconectar,
  revalidar,
}: PropriedadesDaJanela) {
  const cliente = useCliente();
  const [confirmando, confirmar] = useState(false);
  const [confirmandoFotos, confirmarFotos] = useState(false);
  const [andamento, atualizarAndamento] = useState<Andamento | null>(null);
  const [falha, registrarFalha] = useState<string | null>(null);
  const operacao = useRef<ReturnType<typeof criarOperacao> | null>(null);
  const emAndamento = useRef(false);
  const ocupado = andamento !== null;
  const autorizando =
    andamento === "desconexao" ||
    andamento === "desligar_agenda" ||
    andamento === "desligar_drive" ||
    andamento === "desligar_fotos" ||
    andamento === "desligar_gmail"
      ? null
      : andamento;
  const dialogo = useRef<HTMLDialogElement>(null);
  const botaoFechar = useRef<HTMLButtonElement>(null);
  const tituloId = useId();
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef: dialogo,
    segurar: () => emAndamento.current,
    aoFechar,
  });
  const ConteudoDoServico = item ? conteudoDoServico?.[item.servico] : undefined;
  const google = item?.servico === "google";
  const fotosAtivas = Boolean(
    item?.permissoes.some(
      (permissao) =>
        permissao.id === "consultar_fotos" && permissao.concedida && !permissao.desligada,
    ),
  );
  const temAgenda =
    google &&
    item.permissoes.some(
      ({ id, concedida, desligada }) => id === "consultar_calendarios" && concedida && !desligada,
    );
  const podeDesligarAgenda =
    google &&
    item.permissoes.some(
      ({ id, concedida, desligada }) =>
        (id === "consultar_calendarios" || id === "consultar_eventos") && concedida && !desligada,
    );
  const podeDesligarDrive =
    google &&
    item.permissoes.some(
      ({ id, concedida, desligada }) => id === "consultar_drive" && concedida && !desligada,
    );
  const mostraAgenda =
    temAgenda &&
    (item.situacao === "conectado" ||
      item.situacao === "conectado_em_parte" ||
      item.situacao === "atualizacao_atrasada");
  const podeReconectar = Boolean(
    item && autorizar && servicos.some((servico) => servico.servico === item.servico),
  );
  useEffect(() => {
    if (dialogo.current && !dialogo.current.open) dialogo.current.showModal();
  }, []);

  function marcarAndamento(valor: Andamento | null) {
    emAndamento.current = valor !== null;
    atualizarAndamento(valor);
  }

  async function autorizarServico(
    servico: Servico,
    reconectar?: string,
    finalidade?: "fotos" | "drive" | "drive_amplo" | "gmail" | "gmail_envio",
  ) {
    if (!autorizar || emAndamento.current) return;
    marcarAndamento(servico);
    registrarFalha(null);
    try {
      await autorizar(servico.servico, reconectar, finalidade);
    } catch (erro) {
      registrarFalha(
        erro instanceof FalhaDeDados
          ? erro.message
          : "Não foi possível abrir o serviço. Tente de novo.",
      );
    } finally {
      marcarAndamento(null);
    }
  }

  async function desligarAgenda(conexao: Item) {
    if (emAndamento.current) return;
    marcarAndamento("desligar_agenda");
    registrarFalha(null);
    try {
      const operacao = criarOperacao(
        {
          command: "desligarAgendaDoGoogle",
          entity_id: conexao.id,
          observed_version: conexao.version,
          changes: { agenda_enabled: { seen: true, next: false } },
        },
        cliente,
      );
      const recibo = await cliente.dados.enviar(operacao);
      if (recibo.result !== "applied")
        registrarFalha(recibo.message ?? "Não foi possível desligar a Agenda.");
      await revalidar();
    } catch (erro) {
      registrarFalha(
        erro instanceof FalhaDeDados ? erro.message : "Não foi possível desligar a Agenda.",
      );
    } finally {
      marcarAndamento(null);
    }
  }

  async function desligarDrive(conexao: Item) {
    if (emAndamento.current) return;
    marcarAndamento("desligar_drive");
    registrarFalha(null);
    try {
      const recibo = await cliente.dados.enviar(
        criarOperacao(
          {
            command: "desligarDriveDoGoogle",
            entity_id: conexao.id,
            observed_version: conexao.version,
            changes: { drive_enabled: { seen: true, next: false } },
          },
          cliente,
        ),
      );
      if (recibo.result !== "applied")
        registrarFalha(recibo.message ?? "Não foi possível desligar o Google Drive.");
      await revalidar();
    } catch (erro) {
      registrarFalha(
        erro instanceof FalhaDeDados ? erro.message : "Não foi possível desligar o Google Drive.",
      );
    } finally {
      marcarAndamento(null);
    }
  }

  async function desligarFotos(conexao: Item) {
    if (emAndamento.current) return;
    limparFotosDaConexao(cliente.dados.conta, conexao.id);
    marcarAndamento("desligar_fotos");
    registrarFalha(null);
    try {
      const recibo = await cliente.dados.enviar(
        criarOperacao(
          {
            command: "desligarFotosDoGoogle",
            entity_id: conexao.id,
            observed_version: conexao.version,
            changes: { photos_enabled: { seen: true, next: false } },
          },
          cliente,
        ),
      );
      if (recibo.result !== "applied")
        registrarFalha(recibo.message ?? "Não foi possível desligar as fotos.");
      await revalidar();
    } catch {
      registrarFalha("Não foi possível desligar as fotos.");
    } finally {
      marcarAndamento(null);
    }
  }

  async function desligarGmail(conexao: Item) {
    if (emAndamento.current) return;
    marcarAndamento("desligar_gmail");
    registrarFalha(null);
    try {
      const operacao = criarOperacao(
        {
          command: "desligarGmailDoGoogle",
          entity_id: conexao.id,
          observed_version: conexao.version,
          changes: { gmail_enabled: { seen: true, next: false } },
        },
        cliente,
      );
      const recibo = await cliente.dados.enviar(operacao);
      if (recibo.result !== "applied")
        registrarFalha(recibo.message ?? "Não foi possível desligar o Gmail.");
      await revalidar();
    } catch {
      registrarFalha("Não foi possível desligar o Gmail.");
    } finally {
      marcarAndamento(null);
    }
  }

  async function desconectar(conexao: Item) {
    if (emAndamento.current) return;
    limparFotosDaConexao(cliente.dados.conta, conexao.id);
    marcarAndamento("desconexao");
    registrarFalha(null);
    operacao.current ??= criarOperacao(
      {
        command: "desconectarServico",
        entity_id: conexao.id,
        observed_version: conexao.version,
        changes: { connected: { seen: true, next: false } },
      },
      cliente,
    );
    try {
      const recibo = await cliente.dados.enviar(operacao.current);
      operacao.current = null;
      if (recibo.result !== "applied") {
        await revalidar();
        registrarFalha(recibo.message ?? "A conexão mudou. Confira e tente de novo.");
        return;
      }
      aoDesconectar(conexao.id);
      marcarAndamento(null);
      fechar();
      await revalidar();
    } catch (erro) {
      registrarFalha(
        erro instanceof FalhaDeDados
          ? erro.message
          : "Não foi possível desconectar. Tente de novo.",
      );
    } finally {
      marcarAndamento(null);
    }
  }

  return (
    <Dialogo
      ref={dialogo}
      className="conexoes-dialogo"
      aria-labelledby={tituloId}
      acionador={acionador}
      focoInicialRef={botaoFechar}
      focoAlternativoRef={focoAlternativo}
      onClose={finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
    >
      <DialogoCabecalho>
        <h2 id={tituloId}>
          {item ? (confirmando ? "Desconectar serviço" : item.nome) : "Conectar serviço"}
        </h2>
        <Botao
          ref={botaoFechar}
          variante="texto"
          aria-label="Fechar"
          className="dialogo-fechar"
          disabled={ocupado}
          onClick={fechar}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo className={item ? undefined : "conexoes-seletor"}>
        {item ? (
          confirmando ? (
            google ? (
              <p>
                Desconectar encerra o acesso do aplicativo a todos os serviços desta conta Google.
                As consultas param e a cópia daqui será apagada. Seus calendários continuam no
                Google.
              </p>
            ) : (
              <p>
                A cópia do conteúdo desta conta será apagada daqui. Seus dados continuam no serviço
                de origem.
              </p>
            )
          ) : (
            <>
              <p>{item.rotulo}</p>
              <p className="conexoes-situacao">
                <Icone nome={SITUACOES[item.situacao][1]} tamanho={16} />{" "}
                {SITUACOES[item.situacao][0]}
              </p>
              {item.situacao === "precisa_reconectar" && (
                <p>
                  {item.motivo && `${MOTIVOS[item.motivo]} `}
                  Reconecte para voltar a ver o conteúdo.
                </p>
              )}
              <p>{ultima(item.atualizadaEm, fuso)}</p>
              <h3 className="conexoes-subtitulo">Permissões da conexão</h3>
              <Lista className="conexoes-permissoes">
                {item.permissoes.map((permissao) => (
                  <li key={permissao.id}>
                    {permissao.nome}:{" "}
                    {permissao.desligada
                      ? "Desligada no aplicativo"
                      : permissao.concedida
                        ? "Sim"
                        : "Não"}
                  </li>
                ))}
              </Lista>
              {google && item.situacao === "conectado_em_parte" && (
                <p>
                  {item.permissoes.some(
                    ({ id, concedida, desligada }) =>
                      id === "consultar_calendarios" && !concedida && !desligada,
                  )
                    ? "Falta permitir a consulta da agenda."
                    : item.permissoes.some(
                          ({ id, concedida, desligada }) =>
                            id === "consultar_eventos" && !concedida && !desligada,
                        )
                      ? "Falta permitir a consulta dos eventos."
                      : "Falta permitir as fotos dos participantes."}
                </p>
              )}
              {google &&
                item.permissoes.some((permissao) => permissao.id === "consultar_fotos") && (
                  <section className="conexoes-grupo" aria-label="Autorização de fotos">
                    <p>
                      As fotos vêm dos contatos e do diretório desta conta e aparecem apenas nos
                      eventos desta conta. Você pode desligar quando quiser.
                    </p>
                    <div className="conexoes-interruptor">
                      <Selecao
                        superficie="janela"
                        role="switch"
                        rotulo="Fotos dos participantes"
                        checked={fotosAtivas}
                        disabled={ocupado || (!fotosAtivas && !autorizar)}
                        onChange={(evento) => {
                          if (evento.currentTarget.checked) confirmarFotos(true);
                          else void desligarFotos(item);
                        }}
                      />
                      <span className="conexoes-situacao">
                        {fotosAtivas ? "Ligado" : "Desligado"}
                      </span>
                    </div>
                    {!fotosAtivas && !autorizar && (
                      <p>Para autorizar fotos, abra as conexões no navegador.</p>
                    )}
                    {confirmandoFotos && !fotosAtivas && autorizar && (
                      <>
                        <Botao
                          variante="contorno"
                          disabled={ocupado}
                          onClick={() => confirmarFotos(false)}
                        >
                          Cancelar
                        </Botao>
                        <Botao
                          disabled={ocupado}
                          onClick={() => void autorizarServico(item, item.id, "fotos")}
                        >
                          Autorizar fotos
                        </Botao>
                      </>
                    )}
                  </section>
                )}
              {google &&
                (() => {
                  const permissao = item.permissoes.find((p) => p.id === "consultar_gmail");
                  const servico = servicos.find((s) => s.servico === "google");
                  if (!permissao)
                    return (
                      <p>Pesquisa no Gmail: permissão restrita indisponível nesta configuração.</p>
                    );
                  return (
                    <div className="conexoes-grupo">
                      <p>
                        O Gmail usa uma permissão restrita, concedida para esta conta. As mensagens
                        não são guardadas.
                      </p>
                      {permissao.concedida && !permissao.desligada ? (
                        <Botao
                          variante="contorno"
                          disabled={ocupado}
                          onClick={() => void desligarGmail(item)}
                        >
                          Desligar Gmail
                        </Botao>
                      ) : servico && autorizar ? (
                        <Botao
                          variante="contorno"
                          disabled={ocupado}
                          onClick={() => void autorizarServico(servico, item.id, "gmail")}
                        >
                          Autorizar Gmail nesta conta
                        </Botao>
                      ) : (
                        <p>Abra Contas e conexões no navegador para autorizar.</p>
                      )}
                    </div>
                  );
                })()}
              {google &&
                (() => {
                  const permissao = item.permissoes.find((p) => p.id === "enviar_gmail");
                  const servico = servicos.find((s) => s.servico === "google");
                  if (!permissao) return null;
                  return (
                    <div className="conexoes-grupo">
                      <p>
                        O envio do Gmail precisa de autorização própria e está disponível somente no
                        simulador.
                      </p>
                      {permissao.concedida && !permissao.desligada ? (
                        <p>Envio autorizado nesta conta.</p>
                      ) : servico && autorizar ? (
                        <Botao
                          variante="contorno"
                          disabled={ocupado}
                          onClick={() => void autorizarServico(servico, item.id, "gmail_envio")}
                        >
                          Autorizar envio nesta conta
                        </Botao>
                      ) : (
                        <p>Abra Contas e conexões no navegador para autorizar o envio.</p>
                      )}
                    </div>
                  );
                })()}
              {podeDesligarAgenda && (
                <div className="conexoes-grupo">
                  <p>
                    Ao desligar a Agenda, a cópia daqui é apagada. Para voltar a usá-la, desconecte
                    a conta e conecte-a de novo. O Google ainda lista a permissão; para retirá-la,
                    desconecte a conta e conecte de novo com menos serviços.
                  </p>
                  <Botao
                    variante="contorno"
                    disabled={ocupado}
                    onClick={() => void desligarAgenda(item)}
                  >
                    Desligar Agenda
                  </Botao>
                </div>
              )}
              {podeDesligarDrive && (
                <div className="conexoes-grupo">
                  <p>
                    Ao desligar o Google Drive, os arquivos escolhidos deixam de ser consultados e a
                    Agenda continua como está. O Google ainda lista a permissão; para retirá-la,
                    desconecte a conta e conecte de novo com menos serviços.
                  </p>
                  <Botao
                    variante="contorno"
                    disabled={ocupado}
                    onClick={() => void desligarDrive(item)}
                  >
                    Desligar o Google Drive
                  </Botao>
                </div>
              )}
              {ConteudoDoServico && (
                <ConteudoDoServico conexao={item} revalidarConexao={revalidar} />
              )}
              {mostraAgenda && (
                <CalendariosVisiveis
                  conexao={item.id}
                  fuso={fuso}
                  atualizadaEm={item.atualizadaEm}
                  falhaDaOrigem={item.situacao === "atualizacao_atrasada"}
                />
              )}
            </>
          )
        ) : (
          <>
            <Lista>
              {servicos.map((servico) => {
                const escolhido = autorizando?.servico === servico.servico;
                return (
                  <li key={servico.servico}>
                    <Botao
                      variante="contorno"
                      carregando={escolhido}
                      disabled={ocupado && !escolhido}
                      onClick={() => void autorizarServico(servico)}
                    >
                      {servico.nome}
                    </Botao>
                  </li>
                );
              })}
            </Lista>
            <span className="leitor" role="status">
              {autorizando && `Aguardando autorização de ${autorizando.nome}.`}
            </span>
          </>
        )}
        {falha && <p role="alert">{falha}</p>}
      </DialogoCorpo>
      {item && item.situacao !== "desconectando" && (
        <DialogoRodape>
          {confirmando ? (
            <>
              <Botao variante="contorno" disabled={ocupado} onClick={() => confirmar(false)}>
                Cancelar
              </Botao>
              <Botao carregando={ocupado} onClick={() => void desconectar(item)}>
                Confirmar desconexão
              </Botao>
            </>
          ) : (
            <>
              {(google || item.servico === "clickup") && (
                <Botao variante="texto" disabled={ocupado} onClick={fechar}>
                  Voltar
                </Botao>
              )}
              <Botao variante="contorno" disabled={ocupado} onClick={() => confirmar(true)}>
                Desconectar
              </Botao>
              {podeReconectar && (
                <Botao carregando={ocupado} onClick={() => void autorizarServico(item, item.id)}>
                  Reconectar
                </Botao>
              )}
            </>
          )}
        </DialogoRodape>
      )}
    </Dialogo>
  );
}

/** O convite não expõe dados de conexões e desaparece quando há uma conta conectada. */
export function ConviteDeConexoes() {
  const { navegacao } = useCliente();
  const { dados, erro } = useConsulta("contasConectadas", {
    validar: respostaContas.parse,
    mudaComDia: false,
  });
  if (!dados || erro || dados.conexoes.length > 0) return null;
  return (
    <div className="conexoes-convite-painel">
      <Botao variante="texto" onClick={() => navegacao.irPara("/ajustes/conexoes")}>
        Configurar conexões quando quiser
      </Botao>
    </div>
  );
}

export function ContasEConexoes(props: Propriedades) {
  const { autorizar, voltar, fuso, conteudoDoServico, aviso } = props;
  const consulta = useConsulta("contasConectadas", {
    validar: respostaContas.parse,
    mudaComDia: false,
  });
  const { dados, revalidar } = consulta;
  const desconectando = dados?.conexoes.some(({ situacao }) => situacao === "desconectando");
  const buscandoCalendarios = dados?.conexoes.some(
    (conexao) =>
      conexao.servico === "google" &&
      (conexao.situacao === "conectado" || conexao.situacao === "conectado_em_parte") &&
      conexao.permissoes.some(
        ({ id, concedida, desligada }) => id === "consultar_calendarios" && concedida && !desligada,
      ) &&
      !conexao.atualizadaEm,
  );
  const [janela, abrir] = useState<Abertura | null>(null);
  const proximoNumero = useRef(0);
  const [avisos, avisar] = useState<Aviso[]>([]);
  const inicio = useRef<HTMLDivElement>(null);
  const linhaDoRetorno = useRef<HTMLButtonElement>(null);
  const focalizouRetorno = useRef(false);
  const item = janela
    ? (dados?.conexoes.find((conexao) => conexao.id === janela.item?.id) ?? janela.item)
    : null;

  useEffect(() => {
    if (voltar) avisar([{ id: 1, ...AVISOS[voltar.resultado] }]);
  }, [voltar]);

  useEffect(() => {
    if (!voltar || !dados || focalizouRetorno.current) return;
    focalizouRetorno.current = true;
    linhaDoRetorno.current?.focus();
  }, [voltar, dados]);

  useEffect(() => {
    if (!desconectando) return;
    // Dá tempo à primeira rodada da fila enquanto a pessoa ainda está olhando os Ajustes.
    const tentativas = [1_000, 3_500, 9_500].map((ms) =>
      setTimeout(() => {
        if (document.visibilityState === "visible") void revalidar();
      }, ms),
    );
    return () => tentativas.forEach(clearTimeout);
  }, [desconectando, revalidar]);

  useEffect(() => {
    if (!buscandoCalendarios) return;
    const consulta = setInterval(() => {
      if (document.visibilityState === "visible") void revalidar();
    }, 2_000);
    return () => clearInterval(consulta);
  }, [buscandoCalendarios, revalidar]);

  function abrirJanela(item: Item | null, acionador: HTMLElement) {
    abrir({ numero: ++proximoNumero.current, item, acionador });
  }

  function aoDesconectar(id: string) {
    consulta.alterar((contas) => ({
      ...contas,
      conexoes: contas.conexoes.map((atual) =>
        atual.id === id
          ? { ...atual, situacao: "desconectando", motivo: null, atualizadaEm: null }
          : atual,
      ),
    }));
    avisar([{ id: 2, texto: "Desconexão solicitada.", tipo: "sucesso" }]);
  }

  const servicosParaConectar = dados?.servicos;
  const podeConectar = Boolean(autorizar && servicosParaConectar?.length);
  const temLinhas = Boolean(dados && (dados.conexoes.length || dados.conectando.length));
  const proibida =
    consulta.erro instanceof FalhaDeDados &&
    ["sem_permissao", "sem_sessao"].includes(consulta.erro.codigo);
  const semRede = consulta.erro instanceof FalhaDeDados && consulta.erro.codigo === "sem_resposta";

  return (
    <Bloco titulo="Contas e conexões" icone="plug" className="conexoes-painel">
      <div ref={inicio} tabIndex={-1} className="conexoes-corpo">
        {aviso}
        {consulta.erro ? (
          <div className="conexoes-estado">
            <p role="status">
              {proibida
                ? "Você não tem acesso às conexões nesta sessão."
                : semRede
                  ? avisoSemServico("Sem resposta. Confira a conexão com a internet.")
                  : "Não foi possível carregar as conexões."}
            </p>
            {!proibida && (
              <Botao variante="contorno" onClick={consulta.tentarDeNovo}>
                Tentar de novo
              </Botao>
            )}
          </div>
        ) : !dados ? (
          <Esqueleto rotulo="Carregando contas e conexões…" />
        ) : (
          <>
            {temLinhas ? (
              <Lista className="conexoes-lista">
                {dados.conexoes.map((conexao) => (
                  <li key={conexao.id}>
                    <button
                      ref={voltar?.conexao === conexao.id ? linhaDoRetorno : undefined}
                      className="conexoes-linha"
                      type="button"
                      aria-haspopup="dialog"
                      onClick={(evento) => abrirJanela(conexao, evento.currentTarget)}
                    >
                      <span
                        className="conexoes-simbolo"
                        data-segundo={conexao.icone === "mail" || undefined}
                      >
                        <Icone nome={conexao.icone ?? "plug"} />
                      </span>
                      <span className="conexoes-nome">
                        {conexao.nome} · {conexao.rotulo}
                      </span>
                      <span className="conexoes-descricao">{conexao.descricao}</span>
                      <span className="conexoes-permissao">
                        {conexao.acesso ? ALCANCES[conexao.acesso] : "Sem permissões"}
                      </span>
                      <span className="conexoes-situacao">
                        <Icone nome={SITUACOES[conexao.situacao][1]} tamanho={16} />
                        {SITUACOES[conexao.situacao][0]} · {ultima(conexao.atualizadaEm, fuso)}
                      </span>
                      {conexao.calendariosAtrasados?.map(({ nome, desde }) => (
                        <span className="conexoes-atraso" key={`${nome}:${desde}`}>
                          Calendário {nome} atrasado desde {dataCurta(desde, fuso)}.
                        </span>
                      ))}
                      <Icone nome="avancar" tamanho={18} className="conexoes-avancar" />
                    </button>
                  </li>
                ))}
                {dados.conectando.map((servico) => (
                  <li className="conexoes-linha" key={servico.servico}>
                    <span className="conexoes-simbolo">
                      <Icone nome={servico.icone ?? "plug"} />
                    </span>
                    <span className="conexoes-nome">{servico.nome}</span>
                    <span className="conexoes-descricao">{servico.descricao}</span>
                    <span className="conexoes-situacao">
                      <Icone nome="sincronizando" tamanho={16} />
                      Conectando
                    </span>
                  </li>
                ))}
              </Lista>
            ) : (
              <p className="conexoes-estado">
                {podeConectar ? "Nenhum serviço conectado." : "Ainda não há serviço para conectar."}
              </p>
            )}
            {podeConectar && (
              <Botao
                variante="horizonte"
                className="conexoes-acao"
                aria-haspopup="dialog"
                onClick={(evento) => abrirJanela(null, evento.currentTarget)}
              >
                Conectar serviço
              </Botao>
            )}
          </>
        )}
      </div>
      <PilhaAvisos
        avisos={avisos}
        dispensar={(id) => avisar((atuais) => atuais.filter((aviso) => aviso.id !== id))}
        origemRef={inicio}
      />
      {janela && (
        <JanelaDeConexao
          key={janela.numero}
          item={item}
          conteudoDoServico={conteudoDoServico}
          servicos={(item ? dados?.servicos : servicosParaConectar) ?? []}
          autorizar={autorizar}
          fuso={fuso}
          acionador={janela.acionador}
          focoAlternativo={inicio}
          aoFechar={() => abrir((atual) => (atual === janela ? null : atual))}
          aoDesconectar={aoDesconectar}
          revalidar={revalidar}
        />
      )}
    </Bloco>
  );
}

export { DriveGoogle } from "./lib/drive-google.tsx";
