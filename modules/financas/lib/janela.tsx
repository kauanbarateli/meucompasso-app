/** A janela de uma conta a pagar: criar, ver, editar, registrar o pagamento e excluir. */
import { formatarCentavos, formatarReais } from "@app/base/dinheiro";
import { useCliente, useJanelaComRascunho } from "@app/cliente/interface";
import {
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
  PerguntaDeDescarte,
} from "@app/ui";
import { type FormEvent, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { type RepeticaoLida, respostaDaConta } from "../contrato.ts";
import {
  CATEGORIAS,
  type Categoria,
  lerValor,
  ROTULOS_DAS_CATEGORIAS,
  TAMANHO_DO_NOME,
} from "../dominio.ts";
import { useCamposDoRascunho } from "./campos-do-rascunho.ts";
import { useEnvio } from "./envio.ts";
import { motivoDaFalha } from "./leitura-da-tela.ts";
import { Coberto, Quantia } from "./quantia.tsx";
import type { Frequencia } from "./repeticao.ts";
import {
  type Alcance,
  CampoDeAlcance,
  CamposDeRepetir,
  FOLGA_DA_FILA_MS,
  ResumoDaRepeticao,
} from "./repeticao-na-janela.tsx";
import { nomeDoMes, situacao, vencimentoPorExtenso } from "./textos.ts";
import { ProtecaoDaJanela } from "./valores.tsx";

const MANUAL = "O registro é manual. Nenhum dinheiro será transferido.";

/** O que dá para desfazer depois que a janela fecha. */
export interface Desfazivel {
  texto: string;
  comando: {
    command: string;
    entity_id: string;
    observed_version: number;
    changes: Record<string, { seen: unknown; next: unknown }>;
  };
}

type Lida = NonNullable<ReturnType<typeof respostaDaConta.parse>>;
type Passo = "ver" | "editar" | "pagar" | "excluir";

export function JanelaDaConta({
  id,
  acionador,
  aoFechar,
  aoMudar,
  aoSalvarConta,
  reler: relerTela,
  sentido: sentidoNovo = "pagar",
  mesDeReferencia,
}: {
  /** Nulo: conta nova. */
  id: string | null;
  /** Só na nova: a pagar ou a receber. */
  sentido?: "pagar" | "receber";
  mesDeReferencia?: string | undefined;
  /** Depois de mexer numa repetição, a tela relê de novo quando a fila tiver passado. */
  reler: () => void;
  acionador: HTMLElement;
  aoFechar: () => void;
  aoMudar: (desfazivel?: Desfazivel) => void;
  aoSalvarConta?: (vencimento: string) => void;
}) {
  const { hide, protection: protecaoDosValores } = useContext(ProtecaoDaJanela);
  const base = useId();
  const { dados: porta, ids } = useCliente();
  const { enviar, enviando, falha, noAr } = useEnvio();
  // Um por janela aberta: salvar de novo depois de uma resposta perdida não cria outro.
  const [novoId] = useState(() => ids.novo());
  const [conta, setConta] = useState<Lida | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [passo, setPasso] = useState<Passo>(id ? "ver" : "editar");
  const [nome, setNome] = useState("");
  const [valor, setValor] = useState("");
  const [vencimento, setVencimento] = useState("");
  const [hora, setHora] = useState("");
  const [pagaEm, setPagaEm] = useState("");
  const [doBanco, setDoBanco] = useState("");
  const [categoria, setCategoria] = useState<Categoria | "">("");
  const [conferido, setConferido] = useState(false);
  const [frequencia, setFrequencia] = useState<Frequencia | "">("");
  const [ate, setAte] = useState("");
  const [alcance, setAlcance] = useState<Alcance>("");
  const titulo = useRef<HTMLHeadingElement>(null);
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const camposDoRascunho = useCamposDoRascunho(formulario, passo);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const { fechar, finalizar, salvo, perguntando, continuarRef, continuar, descartar } =
    useJanelaComRascunho({
      dialogoRef,
      mudou: camposDoRascunho.mudou,
      ocupado: () => noAr.current,
      aoFechar,
    });

  const preencher = useCallback((lida: Lida) => {
    setNome(lida.nome);
    setValor(lida.valor === null ? "" : formatarCentavos(lida.valor));
    // Quem tem uma conta bancária só já a encontra escolhida.
    setDoBanco(lida.contasBancarias.length === 1 ? (lida.contasBancarias[0]?.id ?? "") : "");
    setVencimento(lida.vencimento);
    setHora(lida.horaDoAviso ?? "");
    setPagaEm(lida.hoje);
    setConferido(false);
    setAlcance("");
  }, []);

  const carregar = useCallback(async () => {
    if (!id) return;
    setErro(null);
    try {
      const lida = respostaDaConta.parse(await porta.consultar("detalheDaConta", { id }));
      if (!lida) return setErro("Esta conta a pagar não está mais disponível.");
      setConta(lida);
      if (!camposDoRascunho.mudou()) preencher(lida);
    } catch (causa) {
      setErro(motivoDaFalha(causa));
    }
  }, [porta, id, preencher, camposDoRascunho.mudou]);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  // Trocado o passo, o foco vai para o título da janela.
  useEffect(() => {
    if (passo && id) titulo.current?.focus();
  }, [passo, id]);

  const centavos = lerValor(valor);
  // Com os valores ocultos, o valor não veio, e não se muda. Paga, também não.
  const escondido = conta !== null && conta.valor === null;
  const valorPreso = escondido || Boolean(conta?.pagaEm);
  const receber = (conta?.sentido ?? sentidoNovo) === "receber";
  const repeticao = conta?.repeticao ?? null;
  const faltas = {
    ate:
      !conta && frequencia && ate && ate < vencimento
        ? "Escolha um dia depois do primeiro vencimento."
        : undefined,
    alcance: repeticao && !alcance ? "Escolha a que se aplica." : undefined,
    nome: nome.trim() ? undefined : "Diga o nome.",
    valor:
      valorPreso || centavos !== null ? undefined : "Digite um valor de R$ 0,01 a R$ 9.999.999,99.",
    vencimento: vencimento ? undefined : "Escolha o vencimento.",
  };

  const mudar = (entidade: Lida, comando: string, campo: string, seen: unknown, next: unknown) =>
    enviar({
      command: comando,
      entity_id: entidade.id,
      observed_version: entidade.version,
      changes: { [campo]: { seen, next } },
    });

  async function salvar() {
    setConferido(true);
    if (faltas.nome || faltas.valor || faltas.vencimento || faltas.ate || faltas.alcance) return;
    const novo = {
      name: nome.trim(),
      ...(!valorPreso && { amount_cents: centavos }),
      due_on: vencimento,
      alert_time: hora || null,
    };
    const novos = (campos: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }]));
    const direction = receber ? "receber" : "pagar";
    let feito: boolean;
    if (!conta && frequencia) {
      const { due_on, ...resto } = novo;
      const regra = { ...resto, direction, frequency: frequencia, starts_on: due_on };
      feito = await enviar({
        command: "criarRepeticao",
        entity_id: novoId,
        observed_version: null,
        changes: novos({ ...regra, until_on: ate || null }),
      });
      if (feito) relerDepois();
    } else if (!conta) {
      feito = await enviar({
        command: "criarContaAPagar",
        entity_id: novoId,
        observed_version: null,
        changes: novos({ ...novo, ...(receber && { direction }) }),
      });
    } else if (repeticao && alcance === "proximas") {
      return dividir(conta, repeticao, novo);
    } else {
      const antes = {
        name: conta.nome,
        amount_cents: conta.valor,
        due_on: conta.vencimento,
        alert_time: conta.horaDoAviso,
      };
      const changes = Object.fromEntries(
        Object.entries(novo)
          .filter(([campo, next]) => antes[campo as keyof typeof antes] !== next)
          .map(([campo, next]) => [campo, { seen: antes[campo as keyof typeof antes], next }]),
      );
      if (!Object.keys(changes).length) return fechar();
      feito = await enviar({
        command: "editarContaAPagar",
        entity_id: conta.id,
        observed_version: conta.version,
        changes,
      });
    }
    if (!feito) return;
    if (!conta && !receber) aoSalvarConta?.(vencimento);
    aoMudar();
    salvo();
  }

  /** A fila passa logo depois: relê de novo, sem levar o aviso de desfazer. */
  function relerDepois() {
    setTimeout(relerTela, FOLGA_DA_FILA_MS);
  }

  /** "Esta e as próximas": a regra antiga para antes desta, e uma nova começa aqui. */
  async function dividir(
    entidade: Lida,
    regra: RepeticaoLida,
    novo: { name: string; amount_cents?: number | null; due_on: string; alert_time: string | null },
  ) {
    const campos = {
      previous_id: regra.id,
      from_on: entidade.vencimento,
      due_on: novo.due_on,
      name: novo.name,
      amount_cents: centavos,
      alert_time: novo.alert_time,
    };
    const igual =
      campos.name === entidade.nome &&
      campos.amount_cents === entidade.valor &&
      campos.due_on === entidade.vencimento &&
      campos.alert_time === entidade.horaDoAviso;
    if (igual) return fechar();
    const feito = await enviar({
      command: "dividirRepeticao",
      entity_id: novoId,
      observed_version: null,
      changes: Object.fromEntries(Object.entries(campos).map(([campo, next]) => [campo, { next }])),
    });
    if (!feito) return;
    aoMudar({
      texto: "Mudança aplicada desta em diante.",
      comando: {
        command: "mudarRepeticao",
        entity_id: regra.id,
        observed_version: regra.version + 1,
        changes: { successor_id: { seen: novoId, next: null } },
      },
    });
    relerDepois();
    salvo();
  }

  async function mudarRepeticao(
    regra: RepeticaoLida,
    campo: "paused" | "until_on",
    seen: unknown,
    next: unknown,
    texto: string,
  ) {
    const comando = (versao: number, de: unknown, para: unknown) => ({
      command: "mudarRepeticao",
      entity_id: regra.id,
      observed_version: versao,
      changes: { [campo]: { seen: de, next: para } },
    });
    if (!(await enviar(comando(regra.version, seen, next)))) return;
    aoMudar({ texto, comando: comando(regra.version + 1, next, seen) });
    relerDepois();
    salvo();
  }

  async function salvarAviso(entidade: Lida) {
    const next = hora || null;
    if (next === entidade.horaDoAviso) return fechar();
    if (!(await mudar(entidade, "editarContaAPagar", "alert_time", entidade.horaDoAviso, next))) {
      return;
    }
    aoMudar();
    salvo();
  }

  /** Depois de um conflito na baixa: a conta como está agora, sem mexer no que foi escolhido. */
  async function reler(daConta: string) {
    try {
      const lida = respostaDaConta.parse(await porta.consultar("detalheDaConta", { id: daConta }));
      if (!lida) return "Esta conta a pagar não está mais disponível.";
      setConta(lida);
      if (lida.pagaEm) setPasso("ver");
      return "Esta conta mudou em outro lugar. Confira o valor antes de pagar.";
    } catch {
      return "Esta conta mudou em outro lugar. Feche e confira antes de pagar.";
    }
  }

  async function pagar() {
    if (!conta || !pagaEm) return;
    let jaEstavaPaga = false;
    let versaoDaBaixa = conta.version + 1;
    const feito = await enviar(
      {
        command: "pagarConta",
        entity_id: conta.id,
        observed_version: conta.version,
        changes: {
          paid_on: { seen: null, next: pagaEm },
          account_id: { seen: null, next: doBanco || null },
          category: { seen: null, next: categoria || null },
          // O valor que está na tela: se mudou, o serviço não paga.
          ...(conta.valor !== null && {
            amount_cents: { seen: conta.valor, next: conta.valor },
          }),
        },
      },
      () => reler(conta.id),
      (recibo) => {
        jaEstavaPaga = recibo.change_number === null;
        versaoDaBaixa = recibo.version ?? versaoDaBaixa;
      },
    );
    if (!feito) return;
    // A baixa que outro aparelho já havia feito não é um ato desta janela para desfazer.
    if (jaEstavaPaga) {
      aoMudar();
      salvo();
      return;
    }
    aoMudar({
      texto: receber ? "Recebimento registrado." : "Pagamento registrado.",
      comando: {
        command: "desfazerPagamento",
        entity_id: conta.id,
        observed_version: versaoDaBaixa,
        changes: { paid_on: { seen: pagaEm, next: null } },
      },
    });
    salvo();
  }

  async function desfazer(entidade: Lida) {
    if (!(await mudar(entidade, "desfazerPagamento", "paid_on", entidade.pagaEm, null))) return;
    aoMudar();
    salvo();
  }

  async function excluir(entidade: Lida) {
    const feito = await enviar({
      command: "excluirContaAPagar",
      entity_id: entidade.id,
      observed_version: entidade.version,
      changes: {},
    });
    if (!feito) return;
    aoMudar({
      texto: receber ? "Valor a receber excluído." : "Conta a pagar excluída.",
      comando: {
        command: "restaurarContaAPagar",
        entity_id: entidade.id,
        observed_version: entidade.version + 1,
        changes: { deleted: { seen: true, next: false } },
      },
    });
    salvo();
  }

  /** Enter num campo faz o que o passo à vista faria. */
  function aoEnviar(evento: FormEvent) {
    evento.preventDefault();
    if (protecaoDosValores) return;
    if (passo === "pagar") void pagar();
    else if (passo === "editar") void salvar();
    else if (passo === "ver" && conta && !conta.pagaEm) void salvarAviso(conta);
  }

  const nomeDaJanela = !id
    ? receber
      ? "Adicionar valor a receber"
      : "Adicionar conta"
    : passo === "editar"
      ? receber
        ? "Editar valor a receber"
        : "Editar conta"
      : passo === "pagar"
        ? receber
          ? "Registrar recebimento"
          : "Registrar pagamento"
        : passo === "excluir"
          ? receber
            ? "Excluir valor"
            : "Excluir conta"
          : (conta?.nome ?? "Conta a pagar");

  return (
    <Dialogo
      ref={dialogoRef}
      aria-labelledby={`${base}-titulo`}
      className="financas-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <form
        ref={formulario}
        onChangeCapture={camposDoRascunho.registrar}
        onInputCapture={camposDoRascunho.registrar}
        noValidate
        onSubmit={aoEnviar}
      >
        <DialogoCabecalho>
          <h2 id={`${base}-titulo`} ref={titulo} tabIndex={-1}>
            {protecaoDosValores && id ? "Detalhes da conta" : nomeDaJanela}
          </h2>
          {!perguntando && hide}
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={fechar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        {perguntando && (
          <DialogoCorpo>
            <PerguntaDeDescarte
              continuarRef={continuarRef}
              continuar={continuar}
              descartar={descartar}
            />
          </DialogoCorpo>
        )}
        <DialogoCorpo hidden={perguntando}>
          {protecaoDosValores ? (
            <Coberto />
          ) : erro && !conta ? (
            <p role="alert" className="erro">
              {erro}
            </p>
          ) : id && !conta ? (
            <Esqueleto rotulo="Carregando a conta a pagar…" />
          ) : passo === "editar" ? (
            <div className="financas-campos">
              <div className="financas-cadastro-nome">
                <Campo
                  id={`${base}-nome`}
                  rotulo={receber ? "Nome do valor" : "Nome da conta"}
                  maxLength={TAMANHO_DO_NOME}
                  autoComplete="off"
                  value={nome}
                  erro={conferido ? faltas.nome : undefined}
                  onChange={(evento) => setNome(evento.currentTarget.value)}
                />
                {conta?.pagaEm ? (
                  <p>Para mudar o valor, desfaça o pagamento, corrija e pague de novo.</p>
                ) : escondido ? (
                  <p>Mostre os valores para mudar o valor.</p>
                ) : (
                  <Campo
                    id={`${base}-valor`}
                    rotulo="Valor em R$"
                    inputMode="decimal"
                    autoComplete="off"
                    value={valor}
                    erro={conferido ? faltas.valor : undefined}
                    onChange={(evento) => setValor(evento.currentTarget.value)}
                  />
                )}
              </div>
              <div className="financas-cadastro-data">
                <Campo
                  id={`${base}-vencimento`}
                  rotulo={
                    receber
                      ? "Previsto para"
                      : `Vencimento${nomeDoMes(vencimento || mesDeReferencia || conta?.hoje || "") ? ` em ${nomeDoMes(vencimento || mesDeReferencia || conta?.hoje || "")}` : ""}`
                  }
                  type="date"
                  value={vencimento}
                  erro={conferido ? faltas.vencimento : undefined}
                  onChange={(evento) => setVencimento(evento.currentTarget.value)}
                />
                {!receber && (
                  <Campo
                    id={`${base}-hora`}
                    rotulo="Horário do aviso"
                    type="time"
                    value={hora}
                    onChange={(evento) => setHora(evento.currentTarget.value)}
                  />
                )}
              </div>
              {!conta && (
                <CamposDeRepetir
                  base={base}
                  frequencia={frequencia}
                  ate={ate}
                  erro={conferido ? faltas.ate : undefined}
                  mudarFrequencia={setFrequencia}
                  mudarAte={setAte}
                />
              )}
              {repeticao && (
                <CampoDeAlcance
                  base={base}
                  alcance={alcance}
                  erro={conferido ? faltas.alcance : undefined}
                  semProximas={escondido}
                  mudar={setAlcance}
                />
              )}
              {/* O que foi entendido aparece antes de salvar. */}
              <p role="status">
                {!valorPreso && centavos !== null && `Entendido: ${formatarReais(centavos)}`}
              </p>
              {!receber && <p>Sem horário, a conta fica no painel sem enviar um aviso.</p>}
            </div>
          ) : conta && passo === "pagar" ? (
            <div className="financas-campos">
              <p className="financas-quantia">
                <Quantia valor={conta.valor} />
              </p>
              <p>{conta.nome}</p>
              <Campo
                id={`${base}-paga`}
                rotulo={receber ? "Data do recebimento" : "Data do pagamento"}
                type="date"
                max={conta.hoje}
                value={pagaEm}
                onChange={(evento) => setPagaEm(evento.currentTarget.value)}
              />
              <CampoEscolha
                id={`${base}-banco`}
                rotulo="Conta bancária"
                value={doBanco}
                onChange={(evento) => setDoBanco(evento.currentTarget.value)}
              >
                <option value="">Sem conta bancária</option>
                {conta.contasBancarias.map(({ id: doId, nome: daConta }) => (
                  <option key={doId} value={doId}>
                    {daConta}
                  </option>
                ))}
              </CampoEscolha>
              {!doBanco && <p>Sem conta bancária, entra no gasto do mês e não muda saldo.</p>}
              <CampoEscolha
                id={`${base}-categoria`}
                rotulo="Categoria"
                value={categoria}
                onChange={(evento) => setCategoria(evento.currentTarget.value as Categoria | "")}
              >
                <option value="">Sem categoria</option>
                {CATEGORIAS.map((opcao) => (
                  <option key={opcao} value={opcao}>
                    {ROTULOS_DAS_CATEGORIAS[opcao]}
                  </option>
                ))}
              </CampoEscolha>
              <p>{MANUAL}</p>
            </div>
          ) : conta && passo === "excluir" ? (
            <p>
              {receber
                ? "Este valor já foi recebido. Excluir apaga o valor, e a entrada continua nos lançamentos. Se o dinheiro não entrou, exclua-a por lá depois."
                : "Esta conta já foi paga. Excluir apaga a conta, e o pagamento continua nos lançamentos. Se o dinheiro não saiu, exclua-o por lá depois."}
            </p>
          ) : (
            conta && (
              <div className="financas-campos">
                <p className="financas-quantia">
                  <Quantia valor={conta.valor} />
                </p>
                <p className="financas-vencimento">
                  {vencimentoPorExtenso(conta.vencimento, conta.hoje, receber)}
                </p>
                {conta.pagaEm ? (
                  <p>{situacao(conta, conta.hoje, receber).texto}</p>
                ) : receber ? (
                  <>
                    {situacao(conta, conta.hoje, receber).tom === "vencida" && (
                      <p className="financas-atraso">
                        {situacao(conta, conta.hoje, receber).texto}
                      </p>
                    )}
                    <p>{MANUAL}</p>
                  </>
                ) : (
                  <>
                    {situacao(conta, conta.hoje).tom === "vencida" && (
                      <p className="financas-atraso">{situacao(conta, conta.hoje).texto}</p>
                    )}
                    <div className="financas-aviso-do-dia">
                      <Campo
                        id={`${base}-aviso`}
                        rotulo="Aviso no dia do vencimento"
                        type="time"
                        value={hora}
                        onChange={(evento) => setHora(evento.currentTarget.value)}
                      />
                      <Botao
                        variante="suave"
                        disabled={enviando}
                        onClick={() => void salvarAviso(conta)}
                      >
                        <Icone nome="sino" tamanho={16} />
                        Salvar aviso
                      </Botao>
                    </div>
                    <p>Deixe o horário vazio para desativar o aviso.</p>
                    <p>{MANUAL}</p>
                  </>
                )}
                {repeticao && (
                  <ResumoDaRepeticao
                    repeticao={repeticao}
                    hoje={conta.hoje}
                    enviando={enviando}
                    pausar={(pausada) =>
                      void mudarRepeticao(
                        repeticao,
                        "paused",
                        repeticao.pausada,
                        pausada,
                        pausada ? "Repetição pausada." : "Repetição retomada.",
                      )
                    }
                    encerrar={() =>
                      void mudarRepeticao(
                        repeticao,
                        "until_on",
                        repeticao.ate,
                        conta.hoje,
                        "Repetição encerrada. As pagas ficam.",
                      )
                    }
                  />
                )}
                <div className="financas-acoes">
                  <Botao variante="texto" onClick={() => setPasso("editar")}>
                    {receber ? "Editar valor" : "Editar conta"}
                  </Botao>
                  <Botao
                    variante="texto"
                    disabled={enviando}
                    onClick={() => (conta.pagaEm ? setPasso("excluir") : void excluir(conta))}
                  >
                    {receber ? "Excluir valor" : "Excluir conta"}
                  </Botao>
                </div>
              </div>
            )
          )}
          {!protecaoDosValores && falha && (
            <p role="alert" className="erro">
              {falha}
            </p>
          )}
        </DialogoCorpo>
        <DialogoRodape hidden={perguntando}>
          {protecaoDosValores ? (
            <>
              <Botao variante="texto" onClick={fechar}>
                Cancelar
              </Botao>
              {protecaoDosValores}
            </>
          ) : id && (passo === "pagar" || passo === "excluir" || passo === "editar") ? (
            <Botao
              key="voltar"
              variante="texto"
              onClick={() => {
                setPasso("ver");
              }}
            >
              Voltar
            </Botao>
          ) : (
            <Botao key="cancelar" variante="texto" onClick={fechar}>
              Cancelar
            </Botao>
          )}
          {!protecaoDosValores &&
            (erro ? (
              <Botao key="tentar" variante="contorno" onClick={() => void carregar()}>
                Tentar de novo
              </Botao>
            ) : passo === "editar" ? (
              <Botao key="salvar" type="submit" variante="principal" carregando={enviando}>
                {receber ? "Salvar valor" : "Salvar conta"}
              </Botao>
            ) : conta && passo === "pagar" ? (
              <Botao key="confirmar" type="submit" variante="principal" carregando={enviando}>
                {receber ? "Confirmar recebimento" : "Confirmar pagamento"}
              </Botao>
            ) : conta && passo === "excluir" ? (
              <Botao
                key="excluir"
                variante="perigo"
                carregando={enviando}
                onClick={() => void excluir(conta)}
              >
                Excluir mesmo assim
              </Botao>
            ) : conta?.pagaEm ? (
              <Botao
                key="desfazer"
                variante="contorno"
                carregando={enviando}
                onClick={() => void desfazer(conta)}
              >
                {receber ? "Desfazer recebimento" : "Desfazer pagamento"}
              </Botao>
            ) : (
              conta && (
                // A chave impede o clique de cair no botão de envio que entra no lugar.
                <Botao
                  key="pagar"
                  variante="principal"
                  onClick={() => {
                    setPagaEm((atual) => atual || conta.hoje);
                    setPasso("pagar");
                  }}
                >
                  {receber ? "Registrar recebimento" : "Registrar pagamento"}
                </Botao>
              )
            ))}
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}
