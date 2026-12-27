"use client";
import { criarOperacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { Botao, Campo, CampoEscolha, Dialogo } from "@app/ui";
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

export function ComporGmail({
  contas,
  autorizarEnvio,
  inicial,
  aoFechar,
}: {
  contas: readonly { conta: string; nome: string; envioAutorizado: boolean }[];
  autorizarEnvio?: ((conexao: string) => Promise<void>) | undefined;
  inicial?: Rascunho;
  aoFechar(): void;
}) {
  const cliente = useCliente();
  const id = useId();
  const janela = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (janela.current && !janela.current.open) janela.current.showModal();
  }, []);
  const [lista, setLista] = useState<Salvo[]>([]);
  const [anexos, setAnexos] = useState<Anexo[]>([]);
  const [rascunho, setRascunho] = useState<Rascunho>(inicial ?? vazio(contas[0]?.conta ?? ""));
  const [para, setPara] = useState(rascunho.to.join(", "));
  const [cc, setCc] = useState(rascunho.cc.join(", "));
  const [salvo, setSalvo] = useState<Salvo | null>(null);
  const [operacao, setOperacao] = useState<Operacao | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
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
      .catch(() => setErro("Não foi possível carregar. Confira a conexão."))
      .finally(() => setCarregando(false));
  }, [ler]);
  useEffect(() => {
    if (!operacao || !["confirmed", "executing", "uncertain"].includes(operacao.status)) return;
    const relogio = setInterval(() => void lerOperacao(operacao.id).catch(() => {}), 2000);
    return () => clearInterval(relogio);
  }, [operacao, lerOperacao]);
  const enviar = async (comando: Parameters<typeof criarOperacao>[0]) =>
    cliente.dados.enviar(criarOperacao(comando, cliente));
  async function salvar() {
    const draft = { ...rascunho, to: enderecos(para), cc: enderecos(cc) };
    const idRascunho = salvo?.id ?? cliente.ids.novo();
    const recibo = await enviar({
      command: salvo ? "editarRascunhoGmail" : "criarRascunhoGmail",
      entity_id: idRascunho,
      observed_version: salvo?.version ?? null,
      changes: { draft: { ...(salvo && { seen: salvo.draft }), next: draft } },
    });
    if (recibo.result !== "applied" || !recibo.version) throw new Error();
    const registro = { id: idRascunho, version: recibo.version, draft, operacao: null };
    setSalvo(registro);
    setRascunho(draft);
    await ler();
    return registro;
  }
  async function agir(acao: () => Promise<void>) {
    if (ocupado) return;
    setOcupado(true);
    setErro(null);
    try {
      await acao();
    } catch {
      setErro("Não foi possível concluir. Confira a conexão e os dados e tente novamente.");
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
    if (recibo.result !== "applied") throw new Error();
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
    setSalvo(registro);
    setRascunho(registro.draft);
    setPara(registro.draft.to.join(", "));
    setCc(registro.draft.cc.join(", "));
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
    <Dialogo ref={janela} aria-labelledby={`${id}-titulo`} onClose={aoFechar}>
      <h3 id={`${id}-titulo`}>Escrever no Gmail</h3>
      <p>Somente simulador. O envio precisa de autorização separada em Contas e conexões.</p>
      {carregando && <p role="status">Carregando rascunhos…</p>}
      {erro && <p role="alert">{erro}</p>}
      {!carregando && lista.length === 0 && <p>Nenhum rascunho salvo.</p>}
      {!operacao && lista.length > 0 && (
        <ul>
          {lista.map((item) => (
            <li key={item.id}>
              <Botao variante="texto" onClick={() => abrir(item)}>
                {item.draft.subject || "Sem assunto"}
              </Botao>
              {item.operacao && " · envio pendente"}
            </li>
          ))}
        </ul>
      )}
      {operacao ? (
        <div>
          <h4>Confira antes de enviar</h4>
          {operacao.content && (
            <>
              <p>Conta: {operacao.content.account}</p>
              <p>Para: {formatarLista("para")}</p>
              <p>Cópia: {formatarLista("cc") || "Nenhuma"}</p>
              <p>Assunto: {campo("assunto") || "Sem assunto"}</p>
              <p>Mensagem:</p>
              <pre>{campo("texto")}</pre>
              <p>Anexos:</p>
              <ul>
                {anexosConfirmados().map((a) => (
                  <li key={a.id}>
                    {a.nome} · {a.tamanho} bytes
                  </li>
                ))}
              </ul>
            </>
          )}
          {operacao.status === "proposed" && (
            <>
              <p>O envio não pode ser desfeito.</p>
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
              )}{" "}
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
            </>
          )}
          {["confirmed", "executing"].includes(operacao.status) && <p role="status">Enviando…</p>}
          {operacao.status === "uncertain" && (
            <p role="status">
              A resposta se perdeu. A mensagem está em conferência; não será enviada de novo.
            </p>
          )}
          {operacao.status === "manual_review" && (
            <div>
              <p role="status">
                Confira a caixa de enviados da conta. Não foi possível provar o resultado; não
                haverá reenvio.
              </p>
              <Botao
                variante="contorno"
                disabled={ocupado}
                onClick={() => {
                  if (window.confirm("Você conferiu na caixa de enviados que esta mensagem saiu?"))
                    void agir(() =>
                      mudarOperacao("encerrarOperacao", {
                        status: { seen: "manual_review", next: "done" },
                      }),
                    );
                }}
              >
                Já confirmei que foi enviada
              </Botao>
            </div>
          )}
          {operacao.status === "done" && <p role="status">Envio confirmado pelo serviço.</p>}
          {operacao.status === "refused" && (
            <p role="alert">O serviço recusou o envio. Confira a permissão.</p>
          )}
        </div>
      ) : (
        <div>
          <CampoEscolha
            id={`${id}-conta`}
            rotulo="Conta"
            disabled={rascunho.thread !== null}
            value={rascunho.connection}
            onChange={(e) => setRascunho({ ...rascunho, connection: e.currentTarget.value })}
          >
            <option value="">Escolha uma conta</option>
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
            value={para}
            onChange={(e) => setPara(e.currentTarget.value)}
          />
          <Campo
            id={`${id}-cc`}
            rotulo="Cópia, separados por vírgula"
            value={cc}
            onChange={(e) => setCc(e.currentTarget.value)}
          />
          <Campo
            id={`${id}-assunto`}
            rotulo="Assunto"
            maxLength={300}
            value={rascunho.subject}
            onChange={(e) => setRascunho({ ...rascunho, subject: e.currentTarget.value })}
          />
          <div className="campo">
            <label htmlFor={`${id}-corpo`}>Mensagem</label>
            <textarea
              id={`${id}-corpo`}
              rows={8}
              maxLength={50000}
              value={rascunho.body}
              onChange={(e) => setRascunho({ ...rascunho, body: e.currentTarget.value })}
            />
          </div>
          <fieldset>
            <legend>Anexos do seu Drive (até 15 MB)</legend>
            {anexos.length === 0 && <p>Nenhum arquivo disponível.</p>}
            {anexos.map((a) => (
              <label key={a.id}>
                <input
                  type="checkbox"
                  checked={rascunho.attachments.includes(a.id)}
                  onChange={(e) =>
                    setRascunho({
                      ...rascunho,
                      attachments: e.currentTarget.checked
                        ? [...rascunho.attachments, a.id]
                        : rascunho.attachments.filter((idAnexo) => idAnexo !== a.id),
                    })
                  }
                />{" "}
                {a.nome} · {a.tamanho} bytes{" "}
              </label>
            ))}
            <p>Total: {total} bytes</p>
          </fieldset>
          <Botao
            disabled={ocupado || !rascunho.connection || total > 15_000_000}
            onClick={() =>
              void agir(async () => {
                await salvar();
              })
            }
          >
            Salvar rascunho
          </Botao>{" "}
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
                  setSalvo(null);
                  setRascunho(novo);
                  setPara("");
                  setCc("");
                  await ler();
                })
              }
            >
              Apagar rascunho
            </Botao>
          )}{" "}
          <Botao
            disabled={ocupado || !rascunho.connection || !para.trim() || total > 15_000_000}
            onClick={() => void agir(revisar)}
          >
            Revisar envio
          </Botao>
        </div>
      )}
      <Botao variante="contorno" disabled={ocupado} onClick={aoFechar}>
        Fechar
      </Botao>
    </Dialogo>
  );
}
