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
import {
  aguardaPrimeiraLeitura,
  EstadoDaConexao,
  estadoDaConexao,
  fraseDoEstado,
  oQueFaltaNoGoogle,
} from "./lib/estado-da-conexao.tsx";
import {
  type ConectarPorChave,
  FormularioDeChave,
  fraseDaRecusa,
  type Recusa,
} from "./lib/formulario-de-chave.tsx";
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
  conectado_em_parte: {
    texto: "Serviço conectado com parte das permissões. Abra a conta para ver o que falta.",
    tipo: "sucesso",
  },
  ja_conectado: { texto: "Esta conta já está conectada. Abra-a para gerenciar.", tipo: "atencao" },
  recusado: {
    texto:
      "Você voltou sem autorizar o serviço. Comece de novo e aceite as permissões na tela dele.",
    tipo: "atencao",
  },
  conta_barrada: {
    texto:
      "A empresa ou escola desta conta não libera este acesso. Use uma conta pessoal ou peça a liberação a quem administra a conta.",
    tipo: "atencao",
  },
  sem_permissoes: {
    texto:
      "O serviço voltou sem permissões concedidas. Comece de novo e marque as permissões na tela dele.",
    tipo: "atencao",
  },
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
  indisponivel: {
    texto:
      "Não foi possível concluir a autorização. O serviço pode estar fora do ar. Tente de novo em alguns minutos.",
    tipo: "erro",
  },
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

/** Serviços que a casca não conecta sozinha: sem a chave colada aqui, só o navegador autoriza. */
function doNavegador(servicos: readonly Servico[], conectarPorChave: ConectarPorChave | undefined) {
  return servicos.filter(({ entrada }) => entrada !== "chave" || !conectarPorChave);
}

function fraseDoNavegador(
  servicos: readonly Servico[],
  conectarPorChave: ConectarPorChave | undefined,
) {
  const fora = doNavegador(servicos, conectarPorChave);
  if (!fora.length) return null;
  const nomes = new Intl.ListFormat("pt-BR").format(fora.map(({ nome }) => nome));
  // Com todos no navegador, nomear cada um não acrescenta nada.
  const quais = fora.length < servicos.length ? ` com ${nomes}` : "";
  return `A conexão${quais} é feita no navegador, e a conta aparece aqui depois.`;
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
  /** Envia a chave colada. Sem ela, a casca não conecta por chave. */
  conectarPorChave?: ConectarPorChave;
  /** Onde achar a chave de cada serviço, dito por quem conhece o serviço. */
  ajudaDaChave?: Readonly<Record<string, ReactNode>>;
  /** Serviços por chave em que conectar já traz o conteúdo, com o que o botão diz em cada um. */
  conectarTrazendo?: Readonly<Record<string, string>>;
  /** No app não se autoriza conta aqui: abre Contas e conexões no navegador. A chave fica. */
  abrirNoNavegador?: () => Promise<unknown>;
  /** Quem veio do app para colar a chave já encontra o campo aberto. */
  comecarPelaChave?: boolean;
  /** A pessoa já disse que é o serviço da chave: não há o que escolher na lista. */
  chaveJaEscolhida?: boolean;
  fuso: Fuso;
  /** O que a casca tem a dizer sobre as conexões deste serviço, acima da lista. */
  aviso?: ReactNode;
}

type Andamento =
  | Servico
  | "chave"
  | "desconexao"
  | "desligar_agenda"
  | "desligar_drive"
  | "desligar_envio_do_gmail"
  | "desligar_fotos"
  | "desligar_gmail";

type Abertura = {
  numero: number;
  item: Item | null;
  acionador: HTMLElement;
  /** A conta ligada nesta mesma janela, que passa a mostrá-la. */
  conexao?: string;
  /** A janela nasce no campo da chave deste serviço. */
  comecarPor?: Servico;
};

interface PropriedadesDaJanela {
  item: Item | null;
  conteudoDoServico: Propriedades["conteudoDoServico"];
  servicos: readonly Servico[];
  autorizar: Propriedades["autorizar"];
  conectarPorChave: Propriedades["conectarPorChave"];
  ajudaDaChave: Propriedades["ajudaDaChave"];
  conectarTrazendo: Propriedades["conectarTrazendo"];
  abrirNoNavegador: Propriedades["abrirNoNavegador"];
  comecarPor: Servico | undefined;
  fuso: Fuso;
  acionador: HTMLElement;
  focoAlternativo: RefObject<HTMLElement | null>;
  aoFechar: () => void;
  aoDesconectar: (id: string, porChave: boolean) => void;
  aoConectar: (conexao: string | null, trocada: boolean) => void;
  revalidar: () => Promise<unknown>;
}

function JanelaDeConexao({
  item,
  conteudoDoServico,
  servicos,
  autorizar,
  conectarPorChave,
  ajudaDaChave,
  conectarTrazendo,
  abrirNoNavegador,
  comecarPor,
  fuso,
  acionador,
  focoAlternativo,
  aoFechar,
  aoDesconectar,
  aoConectar,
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
  const autorizando = typeof andamento === "object" ? andamento : null;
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
  const doItem = item ? servicos.find((servico) => servico.servico === item.servico) : undefined;
  const porChave = doItem?.entrada === "chave";
  const podeReconectar = Boolean(autorizar && doItem);
  const [pedindoChave, pedirChave] = useState<Servico | null>(null);
  const [recusa, recusar] = useState<Recusa | null>(null);
  const [anuncio, anunciar] = useState("");
  /** Para onde o foco vai quando o formulário sai: o botão que o abriu, ou o de fechar. */
  const focoDepois = useRef<string | null>(null);
  const formularioId = useId();
  useEffect(() => {
    if (pedindoChave || focoDepois.current === null) return;
    const alvo = focoDepois.current
      ? dialogo.current?.querySelector<HTMLElement>(`[data-chave="${focoDepois.current}"]`)
      : null;
    (alvo ?? botaoFechar.current)?.focus();
    focoDepois.current = null;
  }, [pedindoChave]);
  const formularioDeSaida = useRef(comecarPor);
  useEffect(() => {
    if (dialogo.current && !dialogo.current.open) dialogo.current.showModal();
    const servico = formularioDeSaida.current;
    // Depois do foco de abertura da janela, para o campo ficar com ele.
    if (servico) queueMicrotask(() => pedirChave(servico));
  }, []);

  async function irAoNavegador() {
    registrarFalha(null);
    try {
      await abrirNoNavegador?.();
    } catch {
      registrarFalha("Não foi possível abrir o navegador. Tente de novo.");
    }
  }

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

  function abrirFormulario(servico: Servico) {
    registrarFalha(null);
    recusar(null);
    anunciar("");
    pedirChave(servico);
  }

  function deixarFormulario(foco: string) {
    focoDepois.current = foco;
    recusar(null);
    pedirChave(null);
  }

  async function conectar(servico: Servico, chave: string, permissoes: string[]) {
    if (!conectarPorChave || emAndamento.current) return;
    marcarAndamento("chave");
    recusar(null);
    try {
      const { conexao } = await conectarPorChave({
        servico: servico.servico,
        chave,
        permissoes,
        reconectar: item?.id,
        // Trocar a chave não muda o que a pessoa já escolheu trazer.
        ...(!item && conectarTrazendo?.[servico.servico] && { trazer: true as const }),
      });
      await revalidar();
      marcarAndamento(null);
      anunciar(item ? "Chave trocada." : "Serviço conectado.");
      aoConectar(conexao, Boolean(item));
      deixarFormulario("");
      if (!conexao && !item) fechar();
    } catch (erro) {
      recusar(fraseDaRecusa(erro, servico.nome));
      // Sem a resposta, o pedido pode ter entrado: a lista mostra o que vale.
      if (erro instanceof FalhaDeDados && erro.codigo === "sem_resposta") void revalidar();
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

  async function desligarGmail(conexao: Item, soOEnvio = false) {
    if (emAndamento.current) return;
    marcarAndamento(soOEnvio ? "desligar_envio_do_gmail" : "desligar_gmail");
    registrarFalha(null);
    const falhou = soOEnvio
      ? "Não foi possível desligar o envio."
      : "Não foi possível desligar o Gmail.";
    try {
      const operacao = criarOperacao(
        {
          command: soOEnvio ? "desligarEnvioDoGmailDoGoogle" : "desligarGmailDoGoogle",
          entity_id: conexao.id,
          observed_version: conexao.version,
          changes: {
            [soOEnvio ? "gmail_send_enabled" : "gmail_enabled"]: { seen: true, next: false },
          },
        },
        cliente,
      );
      const recibo = await cliente.dados.enviar(operacao);
      if (recibo.result !== "applied") registrarFalha(recibo.message ?? falhou);
      await revalidar();
    } catch {
      registrarFalha(falhou);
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
      aoDesconectar(conexao.id, porChave);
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
          {item
            ? confirmando
              ? "Desconectar serviço"
              : pedindoChave
                ? "Trocar chave"
                : item.nome
            : (pedindoChave?.nome ?? "Conectar serviço")}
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
      <DialogoCorpo className={item || pedindoChave ? undefined : "conexoes-seletor"}>
        {pedindoChave ? (
          <FormularioDeChave
            id={formularioId}
            nome={pedindoChave.nome}
            permissoes={pedindoChave.permissoes ?? []}
            marcadasNoInicio={
              item
                ? item.permissoes
                    .filter(({ concedida, desligada }) => concedida && !desligada)
                    .map(({ id }) => id)
                : (pedindoChave.permissoes ?? []).map(({ id }) => id)
            }
            ajuda={ajudaDaChave?.[pedindoChave.servico]}
            ocupado={ocupado}
            recusa={recusa}
            aoEnviar={(chave, permissoes) => void conectar(pedindoChave, chave, permissoes)}
          />
        ) : item ? (
          confirmando ? (
            google ? (
              <p>
                Desconectar encerra o acesso do aplicativo a todos os serviços desta conta Google.
                As consultas param e a cópia daqui será apagada. Seus calendários continuam no
                Google.
              </p>
            ) : porChave ? (
              <p>
                A chave e a cópia do conteúdo desta conta serão apagadas daqui. Seus dados continuam
                no {item.nome}, e a chave continua valendo lá até você gerar outra.
              </p>
            ) : (
              <p>
                A cópia do conteúdo desta conta será apagada daqui. Seus dados continuam no serviço
                de origem.
              </p>
            )
          ) : (
            <>
              <div className="conexoes-identidade">
                <p>{item.rotulo}</p>
                {/* Na linha, a frase do estado ocupa o lugar desta: aqui ela continua à vista. */}
                {fraseDoEstado(item) && <p>{item.descricao}</p>}
                <p>
                  <EstadoDaConexao estado={estadoDaConexao(item)} />
                </p>
                {/* Os outros dois casos já têm a explicação própria logo abaixo. */}
                {item.situacao !== "precisa_reconectar" &&
                  !(google && item.situacao === "conectado_em_parte") &&
                  fraseDoEstado(item) && <p>{fraseDoEstado(item)}</p>}
                {item.situacao === "precisa_reconectar" &&
                  (porChave ? (
                    <p>
                      O {item.nome} não aceita mais esta chave. Troque a chave para voltar a ver o
                      conteúdo.
                    </p>
                  ) : (
                    <p>
                      {/* A consulta não manda o motivo do Google: vencido e retirado chegam iguais. */}
                      {item.motivo
                        ? `${MOTIVOS[item.motivo]} `
                        : "O acesso venceu ou foi retirado. "}
                      Reconecte para voltar a ver o conteúdo.
                      {abrirNoNavegador && " A reconexão é feita no navegador."}
                    </p>
                  ))}
                <p>{ultima(item.atualizadaEm, fuso)}</p>
              </div>
              <div className="conexoes-secao">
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
              </div>
              {google && item.situacao === "conectado_em_parte" && (
                <p>
                  {oQueFaltaNoGoogle(item.permissoes)} Reconecte e marque na tela do Google o que
                  falta.
                  {abrirNoNavegador && " A reconexão é feita no navegador."}
                </p>
              )}
              {google &&
                item.permissoes.some((permissao) => permissao.id === "consultar_fotos") && (
                  <section className="conexoes-grupo" aria-label="Autorização de fotos">
                    <p>
                      As fotos vêm dos contatos desta conta e aparecem apenas nos eventos desta
                      conta. Você pode desligar quando quiser.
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
                        <>
                          {item.permissoes.some(
                            (p) => p.id === "enviar_gmail" && p.concedida && !p.desligada,
                          ) && <p>Desligar o Gmail desliga também o envio por esta conta.</p>}
                          <Botao
                            variante="contorno"
                            disabled={ocupado}
                            onClick={() => void desligarGmail(item)}
                          >
                            Desligar Gmail
                          </Botao>
                        </>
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
                        O envio do Gmail precisa de autorização própria.{" "}
                        {item.envio_simulado
                          ? "Aqui ele é simulado: nada é enviado de verdade."
                          : "Cada mensagem que você confirmar sai de verdade, pela sua conta."}
                      </p>
                      {permissao.concedida && !permissao.desligada ? (
                        <>
                          <p>Envio autorizado nesta conta.</p>
                          <Botao
                            variante="contorno"
                            disabled={ocupado}
                            onClick={() => void desligarGmail(item, true)}
                          >
                            Desligar envio
                          </Botao>
                        </>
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
                      data-chave={servico.servico}
                      carregando={escolhido}
                      disabled={ocupado && !escolhido}
                      onClick={() => {
                        if (servico.entrada === "chave" && conectarPorChave)
                          abrirFormulario(servico);
                        else if (abrirNoNavegador) void irAoNavegador();
                        else void autorizarServico(servico);
                      }}
                    >
                      {servico.nome}
                    </Botao>
                  </li>
                );
              })}
            </Lista>
            {abrirNoNavegador && fraseDoNavegador(servicos, conectarPorChave) && (
              <p>{fraseDoNavegador(servicos, conectarPorChave)}</p>
            )}
          </>
        )}
        {falha && <p role="alert">{falha}</p>}
        {/* Um só por janela, sempre na página: o leitor de tela só ouve o que muda dentro dele. */}
        <span className="leitor" role="status">
          {autorizando ? `Aguardando autorização de ${autorizando.nome}.` : anuncio}
        </span>
      </DialogoCorpo>
      {pedindoChave && (
        <DialogoRodape>
          <Botao
            variante="contorno"
            disabled={ocupado}
            onClick={() => deixarFormulario(pedindoChave.servico)}
          >
            {item ? "Cancelar" : "Voltar"}
          </Botao>
          <Botao type="submit" form={formularioId} carregando={ocupado}>
            {item ? "Trocar chave" : (conectarTrazendo?.[pedindoChave.servico] ?? "Conectar")}
          </Botao>
        </DialogoRodape>
      )}
      {!pedindoChave && item && item.situacao !== "desconectando" && (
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
              {(google || porChave || item.servico === "clickup") && (
                <Botao variante="texto" disabled={ocupado} onClick={fechar}>
                  Voltar
                </Botao>
              )}
              <Botao variante="contorno" disabled={ocupado} onClick={() => confirmar(true)}>
                Desconectar
              </Botao>
              {porChave
                ? doItem &&
                  (conectarPorChave || abrirNoNavegador) && (
                    <Botao
                      data-chave={item.servico}
                      disabled={ocupado}
                      onClick={() =>
                        conectarPorChave ? abrirFormulario(doItem) : void irAoNavegador()
                      }
                    >
                      Trocar chave
                    </Botao>
                  )
                : podeReconectar && (
                    <Botao
                      carregando={ocupado}
                      onClick={() => void autorizarServico(item, item.id)}
                    >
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
  const { autorizar, conectarPorChave, ajudaDaChave, voltar, fuso, conteudoDoServico, aviso } =
    props;
  const { abrirNoNavegador, comecarPelaChave, chaveJaEscolhida, conectarTrazendo } = props;
  const consulta = useConsulta("contasConectadas", {
    validar: respostaContas.parse,
    mudaComDia: false,
  });
  const { dados, revalidar } = consulta;
  const desconectando = dados?.conexoes.some(({ situacao }) => situacao === "desconectando");
  const buscandoCalendarios = dados?.conexoes.some(aguardaPrimeiraLeitura);
  const [janela, abrir] = useState<Abertura | null>(null);
  const proximoNumero = useRef(0);
  const [avisos, avisar] = useState<Aviso[]>([]);
  const inicio = useRef<HTMLDivElement>(null);
  const linhaDoRetorno = useRef<HTMLButtonElement>(null);
  const focalizouRetorno = useRef(false);
  const botaoConectar = useRef<HTMLButtonElement>(null);
  const comecouPelaChave = useRef(false);
  const [semNavegador, falharNoNavegador] = useState(false);
  const item = janela
    ? (dados?.conexoes.find((conexao) => conexao.id === (janela.conexao ?? janela.item?.id)) ??
      janela.item)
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
    if (!comecarPelaChave || !conectarPorChave || !dados || comecouPelaChave.current) return;
    comecouPelaChave.current = true;
    const porChave = dados.servicos.find((servico) => servico.entrada === "chave");
    // Com a conta já ligada, a pessoa a escolhe na lista.
    if (!porChave || dados.conexoes.some(({ servico }) => servico === porChave.servico)) return;
    const acionador = botaoConectar.current;
    if (!acionador) return;
    // Sem saber o serviço e havendo mais de um, a pessoa escolhe na lista.
    abrir({
      numero: ++proximoNumero.current,
      item: null,
      acionador,
      ...((chaveJaEscolhida || dados.servicos.length === 1) && { comecarPor: porChave }),
    });
  }, [comecarPelaChave, chaveJaEscolhida, conectarPorChave, dados]);

  async function irAoNavegador() {
    falharNoNavegador(false);
    try {
      await abrirNoNavegador?.();
    } catch {
      falharNoNavegador(true);
    }
  }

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

  function aoDesconectar(id: string, porChave: boolean) {
    consulta.alterar((contas) => ({
      ...contas,
      // A chave sai na hora: não há revogação do outro lado para esperar.
      conexoes: porChave
        ? contas.conexoes.filter((atual) => atual.id !== id)
        : contas.conexoes.map((atual) =>
            atual.id === id
              ? { ...atual, situacao: "desconectando", motivo: null, atualizadaEm: null }
              : atual,
          ),
    }));
    avisar([
      {
        id: 2,
        texto: porChave
          ? "Conta desconectada. A chave continua valendo no serviço até você gerar outra lá."
          : "Desconexão solicitada.",
        tipo: "sucesso",
      },
    ]);
  }

  function aoConectar(conexao: string | null, trocada: boolean) {
    avisar([{ id: 3, texto: trocada ? "Chave trocada." : "Serviço conectado.", tipo: "sucesso" }]);
    if (conexao) abrir((atual) => atual && { ...atual, conexao });
  }

  const servicosParaConectar = dados?.servicos;
  const podeConectar = Boolean(
    servicosParaConectar?.some((servico) =>
      abrirNoNavegador ? true : servico.entrada === "chave" ? conectarPorChave : autorizar,
    ),
  );
  // No app, a janela abre quando há chave para colar; sem nenhuma, o botão vai ao navegador.
  const pelaJanela =
    !abrirNoNavegador ||
    doNavegador(servicosParaConectar ?? [], conectarPorChave).length <
      (servicosParaConectar?.length ?? 0);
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
            <Icone nome={proibida ? "permissao" : semRede ? "offline" : "erro"} />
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
                      <EstadoDaConexao
                        estado={estadoDaConexao(conexao)}
                        complemento={ultima(conexao.atualizadaEm, fuso)}
                      />
                      {/* Quando algo pede atenção, a frase toma o lugar do que o serviço oferece. */}
                      <span className="conexoes-descricao">
                        {fraseDoEstado(conexao) ?? conexao.descricao}
                      </span>
                      <span className="conexoes-permissao">
                        {conexao.acesso ? ALCANCES[conexao.acesso] : "Sem permissões"}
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
                    <EstadoDaConexao estado="conectando" />
                    <span className="conexoes-descricao">
                      {servico.descricao}
                      <br />
                      Falta concluir a autorização na página do serviço.
                    </span>
                  </li>
                ))}
              </Lista>
            ) : (
              <div className="conexoes-vazio">
                {podeConectar && <EstadoDaConexao estado="nao_conectado" />}
                <p className="conexoes-estado">
                  {podeConectar
                    ? "Nenhum serviço conectado."
                    : "Ainda não há serviço para conectar."}
                </p>
                {podeConectar && (
                  <p className="conexoes-estado">
                    Depois de conectar, o conteúdo da conta aparece no aplicativo.
                  </p>
                )}
              </div>
            )}
            {podeConectar && (
              <>
                {abrirNoNavegador &&
                  fraseDoNavegador(servicosParaConectar ?? [], conectarPorChave) && (
                    <p className="conexoes-estado">
                      {fraseDoNavegador(servicosParaConectar ?? [], conectarPorChave)}
                    </p>
                  )}
                <Botao
                  ref={botaoConectar}
                  className="conexoes-acao"
                  aria-haspopup={pelaJanela ? "dialog" : undefined}
                  onClick={(evento) =>
                    pelaJanela ? abrirJanela(null, evento.currentTarget) : void irAoNavegador()
                  }
                >
                  Conectar serviço
                </Botao>
                {semNavegador && (
                  <p role="alert">Não foi possível abrir o navegador. Tente de novo.</p>
                )}
              </>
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
          conectarPorChave={conectarPorChave}
          ajudaDaChave={ajudaDaChave}
          conectarTrazendo={conectarTrazendo}
          abrirNoNavegador={abrirNoNavegador}
          comecarPor={janela.comecarPor}
          fuso={fuso}
          acionador={janela.acionador}
          focoAlternativo={inicio}
          aoFechar={() => abrir((atual) => (atual?.numero === janela.numero ? null : atual))}
          aoDesconectar={aoDesconectar}
          aoConectar={aoConectar}
          revalidar={revalidar}
        />
      )}
    </Bloco>
  );
}

export { DriveGoogle } from "./lib/drive-google.tsx";
