"use client";
import { criarOperacao, type Operacao as Pedido } from "@app/cliente/dados";
import { useCliente, useJanelaComRascunho } from "@app/cliente/interface";
import {
  AreaDeTexto,
  avisoSemConcluir,
  avisoSemServico,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Lista,
  PerguntaDeDescarte,
  Selecao,
} from "@app/ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";

type Rascunho = {
  connection: string;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
  attachments: string[];
  thread: string | null;
  message_id: string | null;
  references: string[];
};
type Salvo = { id: string; version: number; draft: Rascunho; operacao: string | null };
type Anexo = { id: string; nome: string; tamanho: number };
type Operacao = {
  id: string;
  version: number;
  status:
    | "proposed"
    | "confirmed"
    | "executing"
    | "uncertain"
    | "manual_review"
    | "done"
    | "canceled"
    | "refused";
  reason: string | null;
  seal: string | null;
  expired: boolean;
  content: null | { account: string; changes: { field: string; after: string | null }[] };
};
const vazio = (connection: string): Rascunho => ({
  connection,
  to: [],
  cc: [],
  subject: "",
  body: "",
  attachments: [],
  thread: null,
  message_id: null,
  references: [],
});
const enderecos = (valor: string) =>
  valor
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

class ErroDeRascunho extends Error {}

export function ComporGmail({
  contas,
  autorizarEnvio,
  simulado = false,
  inicial,
  aoFechar,
}: {
  contas: readonly { conta: string; nome: string; envioAutorizado: boolean }[];
  autorizarEnvio?: ((conexao: string) => Promise<void>) | undefined;
  /** Nada sai de verdade. Sem isso, o envio é da conta da pessoa. */
  simulado?: boolean;
  inicial?: Rascunho;
  aoFechar(): void;
}) {
  const cliente = useCliente();
  const id = useId();
  const janela = useRef<HTMLDialogElement>(null);
  const pergunta = useRef<HTMLElement>(null);
  useEffect(() => {
    if (janela.current && !janela.current.open) janela.current.showModal();
  }, []);
  const [lista, setLista] = useState<Salvo[]>([]);
  const [anexos, setAnexos] = useState<Anexo[]>([]);
  const [rascunho, mudarRascunho] = useState<Rascunho>(inicial ?? vazio(contas[0]?.conta ?? ""));
  const [para, mudarPara] = useState(rascunho.to.join(", "));
  const [cc, mudarCc] = useState(rascunho.cc.join(", "));
  const [salvo, mudarSalvo] = useState<Salvo | null>(null);
  const rascunhoAtual = useRef(rascunho);
  const paraAtual = useRef(para);
  const ccAtual = useRef(cc);
  const salvoAtual = useRef<Salvo | null>(null);
  const paraSalvo = useRef(para);
  const ccSalvo = useRef(cc);
  function setRascunho(valor: Rascunho) {
    rascunhoAtual.current = valor;
    mudarRascunho(valor);
  }
  function setPara(valor: string) {
    paraAtual.current = valor;
    mudarPara(valor);
  }
  function setCc(valor: string) {
    ccAtual.current = valor;
    mudarCc(valor);
  }
  function setSalvo(valor: Salvo | null) {
    salvoAtual.current = valor;
    paraSalvo.current = paraAtual.current;
    ccSalvo.current = ccAtual.current;
    mudarSalvo(valor);
  }
  const [operacao, setOperacao] = useState<Operacao | null>(null);
  const [ocupado, mudarOcupado] = useState(false);
  const ocupadoAtual = useRef(false);
  function setOcupado(valor: boolean) {
    ocupadoAtual.current = valor;
    mudarOcupado(valor);
  }
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [decisao, setDecisao] = useState<"enviada" | "nao_enviada" | null>(null);
  const [saida, setSaida] = useState<Salvo | null>(null);
  const [conflito, setConflito] = useState<
    null | "mudou" | "nao_encontrado" | "envio_em_andamento"
  >(null);
  const pendente = useRef<{ pedido: Pedido; draft: Rascunho; id: string } | null>(null);
  const inicialDaJanela = useRef(inicial ?? vazio(contas[0]?.conta ?? ""));
  const mudouAoSair = () =>
    Boolean(pendente.current) ||
    paraAtual.current !== paraSalvo.current ||
    ccAtual.current !== ccSalvo.current ||
    JSON.stringify({
      ...rascunhoAtual.current,
      to: enderecos(paraAtual.current),
      cc: enderecos(ccAtual.current),
    }) !== JSON.stringify(salvoAtual.current?.draft ?? inicialDaJanela.current);
  const protecao = useJanelaComRascunho({
    dialogoRef: janela,
    mudou: mudouAoSair,
    ocupado: () => ocupadoAtual.current,
    aoFechar,
  });
  useEffect(() => {
    if (saida) pergunta.current?.focus();
  }, [saida]);
  function pedirSaida(destino: "fechar" | Salvo) {
    if (ocupadoAtual.current) return;
    if (destino === "fechar") return protecao.fechar();
    if (mudouAoSair()) setSaida(destino);
    else abrir(destino);
  }
  const ler = useCallback(async () => {
    const [rascunhos, arquivos] = await Promise.all([
      cliente.dados.consultar("rascunhosGmail", {}, { somenteServico: true }),
      cliente.dados.consultar("anexosParaGmail", {}, { somenteServico: true }),
    ]);
    setLista(rascunhos as Salvo[]);
    setAnexos(arquivos as Anexo[]);
  }, [cliente.dados]);
  const lerOperacao = useCallback(
    async (idOperacao: string) => {
      const dados = await cliente.dados.consultar(
        "detalheDaOperacao",
        { id: idOperacao },
        { somenteServico: true },
      );
      setOperacao(dados as Operacao);
    },
    [cliente.dados],
  );
  useEffect(() => {
    void ler()
      .catch((causa) =>
        setErro(avisoSemServico("Não foi possível carregar. Confira a conexão.", causa)),
      )
      .finally(() => setCarregando(false));
  }, [ler]);
  useEffect(() => {
    if (!operacao || !["confirmed", "executing", "uncertain"].includes(operacao.status)) return;
    const relogio = setInterval(() => void lerOperacao(operacao.id).catch(() => {}), 2000);
    return () => clearInterval(relogio);
  }, [operacao, lerOperacao]);
  const enviar = async (comando: Parameters<typeof criarOperacao>[0]) =>
    cliente.dados.enviar(criarOperacao(comando, cliente));
  async function salvar(comoNovo = false) {
    const desejado = {
      ...rascunhoAtual.current,
      to: enderecos(paraAtual.current),
      cc: enderecos(ccAtual.current),
    };
    let base = comoNovo ? null : salvo;
    if (comoNovo && pendente.current?.pedido.command !== "criarRascunhoGmail")
      pendente.current = null;
    for (;;) {
      const draft = pendente.current?.draft ?? desejado;
      const idRascunho = pendente.current?.id ?? base?.id ?? cliente.ids.novo();
      const pedido =
        pendente.current?.pedido ??
        criarOperacao(
          {
            command: base ? "editarRascunhoGmail" : "criarRascunhoGmail",
            entity_id: idRascunho,
            observed_version: base?.version ?? null,
            changes: { draft: { ...(base && { seen: base.draft }), next: draft } },
          },
          cliente,
        );
      pendente.current = { pedido, draft, id: idRascunho };
      const recibo = await cliente.dados.enviar(pedido);
      if (recibo.result === "conflict") {
        pendente.current = null;
        setConflito("mudou");
        throw new Error("Este rascunho mudou em outro aparelho. Escolha qual versão usar.");
      }
      if (recibo.result !== "applied" || !recibo.version) {
        pendente.current = null;
        if (recibo.code === "nao_encontrado" || recibo.code === "envio_em_andamento") {
          setConflito(recibo.code);
          throw new ErroDeRascunho(recibo.message ?? "Este rascunho não está disponível.");
        }
        throw new Error(recibo.message ?? "Não foi possível salvar o rascunho.");
      }
      pendente.current = null;
      base = { id: idRascunho, version: recibo.version, draft, operacao: null };
      setSalvo(base);
      setRascunho(desejado);
      if (JSON.stringify(draft) === JSON.stringify(desejado)) break;
    }
    setConflito(null);
    if (!base) throw new Error("Não foi possível salvar.");
    await ler();
    return base;
  }
  async function agir(acao: () => Promise<void>) {
    if (ocupadoAtual.current) return;
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch (falha) {
      setErro(
        falha instanceof ErroDeRascunho ||
          (falha instanceof Error && falha.message.startsWith("Este rascunho mudou"))
          ? falha.message
          : avisoSemConcluir(
              "Não foi possível concluir. Confira a conexão e os dados e tente novamente.",
              falha,
              "Se ele já estiver no ar, confira os dados.",
            ),
      );
    } finally {
      setOcupado(false);
    }
  }
  async function revisar() {
    const registro = await salvar();
    const proposta = cliente.ids.novo();
    const recibo = await enviar({
      command: "proporEnvioGmail",
      entity_id: proposta,
      observed_version: null,
      changes: { draft_id: { next: registro.id }, draft_version: { next: registro.version } },
    });
    if (recibo.result !== "applied") {
      setErro(recibo.message ?? "Confira a conta, os destinatários e os anexos.");
      return;
    }
    await lerOperacao(proposta);
  }
  async function mudarOperacao(
    command: string,
    changes: Record<string, { seen?: unknown; next: unknown }>,
  ) {
    if (!operacao) return;
    const recibo = await enviar({
      command,
      entity_id: operacao.id,
      observed_version: operacao.version,
      changes,
    });
    if (recibo.result !== "applied") throw new Error();
    await lerOperacao(operacao.id);
    await ler();
  }
  function abrir(registro: Salvo) {
    setRascunho(registro.draft);
    setPara(registro.draft.to.join(", "));
    setCc(registro.draft.cc.join(", "));
    setSalvo(registro);
    setOperacao(null);
    if (registro.operacao)
      void lerOperacao(registro.operacao).catch(() =>
        setErro("Não foi possível consultar o envio."),
      );
  }
  const total = anexos
    .filter((a) => rascunho.attachments.includes(a.id))
    .reduce((soma, a) => soma + a.tamanho, 0);
  const campo = (nome: string) =>
    operacao?.content?.changes.find((item) => item.field === nome)?.after ?? "";
  const formatarLista = (nome: string) => {
    try {
      return (JSON.parse(campo(nome)) as string[]).join(", ");
    } catch {
      return "";
    }
  };
  const anexosConfirmados = () => {
    try {
      return JSON.parse(campo("anexos")) as { id: string; nome: string; tamanho: number }[];
    } catch {
      return [];
    }
  };
  return (
    <Dialogo
      ref={janela}
      className="gmail-janela"
      aria-labelledby={`${id}-titulo`}
      onCancel={(evento) => {
        evento.preventDefault();
        pedirSaida("fechar");
      }}
      onKeyDown={(evento) => {
        if (evento.key === "Escape") {
          evento.preventDefault();
          if (saida) setSaida(null);
          else pedirSaida("fechar");
        }
      }}
      onClose={protecao.finalizar}
    >
      <DialogoCabecalho>
        <h2 id={`${id}-titulo`}>Escrever no Gmail</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {protecao.perguntando && (
          <PerguntaDeDescarte
            continuarRef={protecao.continuarRef}
            continuar={protecao.continuar}
            descartar={protecao.descartar}
          />
        )}
        <div className="gmail-conteudo" hidden={protecao.perguntando}>
          <p>
            {simulado
              ? "Somente simulador: nada é enviado de verdade."
              : "Envia pela sua conta do Gmail, depois de confirmado."}{" "}
            O envio precisa de autorização separada em Contas e conexões.
          </p>
          {carregando && <p role="status">Carregando rascunhos…</p>}
          {erro && <p role="alert">{erro}</p>}
          {saida && (
            <section
              className="gmail-aviso"
              ref={pergunta}
              tabIndex={-1}
              aria-label="Descartar alterações?"
            >
              <p>Descartar alterações?</p>
              <div className="gmail-acoes">
                <Botao variante="contorno" onClick={() => setSaida(null)}>
                  Continuar editando
                </Botao>
                <Botao
                  variante="perigo"
                  onClick={() => {
                    const destino = saida;
                    setSaida(null);
                    pendente.current = null;
                    abrir(destino);
                  }}
                >
                  Descartar alterações
                </Botao>
              </div>
            </section>
          )}
          {conflito && (
            <section className="gmail-aviso" aria-label="Rascunho alterado">
              <p>
                {conflito === "mudou"
                  ? "O rascunho mudou em outro aparelho."
                  : conflito === "nao_encontrado"
                    ? "O rascunho não está mais disponível."
                    : "Há um envio em andamento para este rascunho."}
              </p>
              <div className="gmail-acoes">
                {conflito === "mudou" && (
                  <Botao
                    variante="contorno"
                    onClick={() =>
                      void agir(async () => {
                        await ler();
                        const lidos = (await cliente.dados.consultar(
                          "rascunhosGmail",
                          {},
                          { somenteServico: true },
                        )) as Salvo[];
                        const atual = lidos.find((item) => item.id === salvo?.id);
                        if (!atual) throw new Error();
                        abrir(atual);
                        setConflito(null);
                      })
                    }
                  >
                    Usar versão de lá
                  </Botao>
                )}
                <Botao
                  onClick={() =>
                    void agir(async () => {
                      await salvar(true);
                    })
                  }
                >
                  Salvar como novo
                </Botao>
              </div>
            </section>
          )}
          {!carregando && lista.length === 0 && <p>Nenhum rascunho salvo.</p>}
          {!operacao && lista.length > 0 && (
            <Lista className="gmail-linhas" compacta>
              {lista.map((item) => (
                <li key={item.id}>
                  <Botao variante="texto" disabled={ocupado} onClick={() => pedirSaida(item)}>
                    {item.draft.subject || "Sem assunto"}
                  </Botao>
                  {item.operacao && " · envio pendente"}
                </li>
              ))}
            </Lista>
          )}
          {operacao ? (
            <div className="gmail-etapa">
              <h4>Confira antes de enviar</h4>
              {operacao.content && (
                <>
                  <p>Conta: {operacao.content.account}</p>
                  <p>Para: {formatarLista("para")}</p>
                  <p>Cópia: {formatarLista("cc") || "Nenhuma"}</p>
                  <p>Assunto: {campo("assunto") || "Sem assunto"}</p>
                  <p>Mensagem:</p>
                  <pre className="gmail-corpo">{campo("texto")}</pre>
                  <p>Anexos:</p>
                  <Lista className="gmail-linhas" compacta>
                    {anexosConfirmados().map((a) => (
                      <li key={a.id}>
                        {a.nome} · {a.tamanho} bytes
                      </li>
                    ))}
                  </Lista>
                </>
              )}
              {operacao.status === "proposed" && (
                <>
                  {operacao.reason === "rate_limited" && (
                    <p role="alert">
                      O Gmail pediu para esperar, e nada foi enviado. Aguarde um pouco e confirme de
                      novo.
                    </p>
                  )}
                  <p>O envio não pode ser desfeito.</p>
                  <div className="gmail-acoes">
                    <Botao
                      disabled={ocupado || operacao.expired || !operacao.seal}
                      onClick={() =>
                        void agir(() =>
                          mudarOperacao("confirmarOperacao", {
                            status: { seen: "proposed", next: "confirmed" },
                            seal: { seen: operacao.seal, next: operacao.seal },
                            expired: { seen: false, next: false },
                          }),
                        )
                      }
                    >
                      Confirmar envio
                    </Botao>{" "}
                    {operacao.expired && (
                      <Botao
                        disabled={ocupado}
                        onClick={() =>
                          void agir(() =>
                            mudarOperacao("conferirOperacaoDeNovo", {
                              expired: { seen: true, next: false },
                            }),
                          )
                        }
                      >
                        Conferir novamente
                      </Botao>
                    )}
                    <Botao
                      variante="contorno"
                      disabled={ocupado}
                      onClick={() =>
                        void agir(async () => {
                          await mudarOperacao("cancelarOperacao", {
                            status: { seen: "proposed", next: "canceled" },
                          });
                          setOperacao(null);
                        })
                      }
                    >
                      Cancelar proposta
                    </Botao>
                  </div>
                </>
              )}
              {["confirmed", "executing"].includes(operacao.status) && (
                <p role="status">Enviando…</p>
              )}
              {operacao.status === "uncertain" && (
                <p role="status">
                  A resposta se perdeu. A mensagem está em conferência; não será enviada de novo.
                </p>
              )}
              {operacao.status === "manual_review" && (
                <div>
                  <p role="status">
                    Confira a caixa de enviados da conta. Não haverá reenvio automático.
                  </p>
                  {!decisao && (
                    <div className="gmail-acoes">
                      <Botao variante="contorno" onClick={() => setDecisao("enviada")}>
                        Já confirmei que foi enviada
                      </Botao>
                      <Botao variante="contorno" onClick={() => setDecisao("nao_enviada")}>
                        Não foi enviada
                      </Botao>
                    </div>
                  )}
                  {decisao && (
                    <section className="gmail-aviso" aria-label="Confirmar conferência">
                      <p>
                        {decisao === "enviada"
                          ? "Confirma que a mensagem foi enviada?"
                          : "Confirma que a mensagem não foi enviada? O rascunho ficará disponível."}
                      </p>
                      <div className="gmail-acoes">
                        <Botao variante="contorno" onClick={() => setDecisao(null)}>
                          Voltar
                        </Botao>
                        <Botao
                          disabled={ocupado}
                          onClick={() =>
                            void agir(async () => {
                              await mudarOperacao(
                                decisao === "enviada" ? "encerrarOperacao" : "cancelarOperacao",
                                {
                                  status: {
                                    seen: "manual_review",
                                    next: decisao === "enviada" ? "done" : "canceled",
                                  },
                                },
                              );
                              setDecisao(null);
                              if (decisao === "nao_enviada") setOperacao(null);
                            })
                          }
                        >
                          Confirmar
                        </Botao>
                      </div>
                    </section>
                  )}
                </div>
              )}
              {operacao.status === "done" && <p role="status">Envio confirmado pelo serviço.</p>}
              {operacao.status === "refused" && (
                <div>
                  <p role="alert">
                    {operacao.reason === "attachment_unavailable"
                      ? "O anexo não está mais disponível ou mudou. Nada foi enviado."
                      : operacao.reason === "invalid_message"
                        ? "A mensagem está inválida. Nada foi enviado."
                        : operacao.reason === "no_permission"
                          ? "O serviço recusou o envio. Confira a permissão."
                          : "O serviço recusou o envio. Nada foi enviado."}
                  </p>
                  <Botao variante="contorno" onClick={() => setOperacao(null)}>
                    Voltar ao rascunho
                  </Botao>
                </div>
              )}
            </div>
          ) : (
            <div className="gmail-etapa">
              <CampoEscolha
                id={`${id}-conta`}
                rotulo="Conta"
                disabled={ocupado || rascunho.thread !== null}
                value={rascunho.connection}
                onChange={(e) =>
                  setRascunho({ ...rascunhoAtual.current, connection: e.currentTarget.value })
                }
              >
                <option value="">Escolha uma conta</option>
                {rascunho.connection &&
                  !contas.some((conta) => conta.conta === rascunho.connection) && (
                    <option value={rascunho.connection}>Conta indisponível</option>
                  )}
                {contas.map((conta) => (
                  <option key={conta.conta} value={conta.conta}>
                    {conta.nome}
                  </option>
                ))}
              </CampoEscolha>
              {rascunho.connection &&
                !contas.find((item) => item.conta === rascunho.connection)?.envioAutorizado && (
                  <div>
                    <p>Esta conta ainda não autorizou o envio. A leitura continua disponível.</p>
                    {autorizarEnvio ? (
                      <Botao
                        variante="contorno"
                        disabled={ocupado}
                        onClick={() =>
                          void agir(async () => {
                            await salvar();
                            await autorizarEnvio(rascunho.connection);
                          })
                        }
                      >
                        Salvar e autorizar envio
                      </Botao>
                    ) : (
                      <p>Abra Contas e conexões no navegador para autorizar o envio desta conta.</p>
                    )}
                  </div>
                )}
              <Campo
                id={`${id}-para`}
                rotulo="Para, separados por vírgula"
                disabled={ocupado}
                value={para}
                onChange={(e) => setPara(e.currentTarget.value)}
              />
              <Campo
                id={`${id}-cc`}
                rotulo="Cópia, separados por vírgula"
                disabled={ocupado}
                value={cc}
                onChange={(e) => setCc(e.currentTarget.value)}
              />
              <Campo
                id={`${id}-assunto`}
                rotulo="Assunto"
                disabled={ocupado}
                maxLength={300}
                value={rascunho.subject}
                onChange={(e) =>
                  setRascunho({ ...rascunhoAtual.current, subject: e.currentTarget.value })
                }
              />
              <AreaDeTexto
                id={`${id}-corpo`}
                rotulo="Mensagem"
                rows={8}
                disabled={ocupado}
                maxLength={50000}
                value={rascunho.body}
                onChange={(e) =>
                  setRascunho({ ...rascunhoAtual.current, body: e.currentTarget.value })
                }
              />
              <fieldset className="gmail-grupo">
                <legend>Anexos do seu Drive (até 15 MB)</legend>
                {rascunho.attachments
                  .filter((idAnexo) => !anexos.some((a) => a.id === idAnexo))
                  .map((idAnexo) => (
                    <Selecao
                      key={idAnexo}
                      rotulo="Anexo indisponível — desmarque para continuar"
                      superficie="janela"
                      disabled={ocupado}
                      checked
                      onChange={() =>
                        setRascunho({
                          ...rascunhoAtual.current,
                          attachments: rascunhoAtual.current.attachments.filter(
                            (id) => id !== idAnexo,
                          ),
                        })
                      }
                    />
                  ))}
                {anexos.length === 0 && <p>Nenhum arquivo disponível.</p>}
                {anexos.map((a) => (
                  <Selecao
                    key={a.id}
                    rotulo={`${a.nome} · ${a.tamanho} bytes`}
                    superficie="janela"
                    disabled={ocupado}
                    checked={rascunho.attachments.includes(a.id)}
                    onChange={(e) =>
                      setRascunho({
                        ...rascunhoAtual.current,
                        attachments: e.currentTarget.checked
                          ? [...rascunhoAtual.current.attachments, a.id]
                          : rascunhoAtual.current.attachments.filter((idAnexo) => idAnexo !== a.id),
                      })
                    }
                  />
                ))}
                <p>Total: {total} bytes</p>
              </fieldset>
            </div>
          )}
        </div>
      </DialogoCorpo>
      <DialogoRodape hidden={protecao.perguntando}>
        <Botao variante="texto" disabled={ocupado} onClick={() => pedirSaida("fechar")}>
          Fechar
        </Botao>
        {!operacao && (
          <div className="gmail-acoes">
            {salvo && (
              <Botao
                variante="contorno"
                disabled={ocupado}
                onClick={() =>
                  void agir(async () => {
                    const recibo = await enviar({
                      command: "apagarRascunhoGmail",
                      entity_id: salvo.id,
                      observed_version: salvo.version,
                      changes: {},
                    });
                    if (recibo.result !== "applied") throw new Error();
                    const novo = vazio(contas[0]?.conta ?? "");
                    inicialDaJanela.current = novo;
                    setRascunho(novo);
                    setPara("");
                    setCc("");
                    setSalvo(null);
                    await ler();
                  })
                }
              >
                Apagar rascunho
              </Botao>
            )}
            <Botao
              variante="contorno"
              disabled={ocupado || !rascunho.connection || total > 15_000_000}
              onClick={() =>
                void agir(async () => {
                  await salvar();
                })
              }
            >
              Salvar rascunho
            </Botao>
            <Botao
              disabled={ocupado || !rascunho.connection || !para.trim() || total > 15_000_000}
              onClick={() => void agir(revisar)}
            >
              Revisar envio
            </Botao>
          </div>
        )}
      </DialogoRodape>
    </Dialogo>
  );
}
