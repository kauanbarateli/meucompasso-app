import { respostaCatalogo } from "@app/clickup/contrato";
import { buscaDoClickUp, CriarNoClickUp } from "@app/clickup/interface";
import { type Comando, criarOperacao, FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { type Contas, LIMITES, respostaContas } from "@app/conexoes/contrato";
import {
  Botao,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
} from "@app/ui";
import {
  type ClipboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import "./clickup.css";

type Account = Contas["conexoes"][number];
type Catalog = ReturnType<typeof respostaCatalogo.parse>;
type Item = Catalog["itens"][number];
export interface ClickUpData extends PortaDeDados {
  conectarPorChave(input: {
    servico: string;
    chave: string;
    permissoes: string[];
    reconectar?: string;
    trazer?: true;
  }): Promise<{ conexao: string | null }>;
}

export function hasClickUp(data: PortaDeDados): data is ClickUpData {
  return "conectarPorChave" in data && typeof data.conectarPorChave === "function";
}

function reason(error: unknown) {
  const code = error instanceof FalhaDeDados ? error.codigo : "";
  switch (code) {
    case "chave_invalida":
      return "Copie a chave inteira e cole de novo.";
    case "chave_recusada":
      return "O ClickUp recusou a chave. Gere outra e cole aqui.";
    case "chave_sem_acesso":
      return "Sem acesso. Confira as permissões no ClickUp.";
    case "outra_conta":
      return "A chave é de outra conta. Use a desta conta.";
    case "limite_de_contas":
      return "Desconecte uma conta antes de adicionar outra.";
    case "muitas_tentativas":
      return "Muitas tentativas. Aguarde alguns minutos.";
    case "sem_internet":
      return "Sem internet. Nada foi enviado. Tente de novo ao se conectar.";
    case "sem_resposta":
      return "Sem resposta. Confira a conexão antes de tentar de novo.";
    default:
      return "Não foi possível concluir. Confira sua conexão e tente de novo.";
  }
}
function active(account: Account) {
  return ["conectado", "conectado_em_parte", "atualizacao_atrasada"].includes(account.situacao);
}
function canRead(account: Account) {
  return (
    active(account) && account.permissoes.some((p) => p.id === "consultar_tarefas" && p.concedida)
  );
}

function useAccounts() {
  const { dados } = useCliente();
  const [accounts, setAccounts] = useState<Contas>();
  const [failed, fail] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    if (!hasClickUp(dados)) return;
    const request = ++sequence.current;
    try {
      const result = respostaContas.parse(await dados.consultar("contasConectadas"));
      if (request !== sequence.current) return;
      setAccounts({ ...result, conexoes: result.conexoes.filter((c) => c.servico === "clickup") });
      fail(false);
    } catch {
      if (request === sequence.current) fail(true);
    }
  }, [dados]);
  useEffect(() => {
    void load();
    window.addEventListener("casca:clickup", load);
    return () => {
      window.removeEventListener("casca:clickup", load);
      sequence.current++;
    };
  }, [load]);
  const service = accounts?.servicos.find((s) => s.servico === "clickup" && s.entrada === "chave");
  return { accounts, service, failed, load };
}

// Montada junto com Tarefas. A volta de Ajustes relê a conexão sem trocar a lista local.
function TaskTools() {
  const { accounts } = useAccounts();
  if (!accounts?.conexoes.some(canRead)) return null;
  return (
    <>
      <buscaDoClickUp.Acao />
      {accounts.conexoes.some(
        (c) => canRead(c) && c.permissoes.some((p) => p.id === "alterar_tarefas" && p.concedida),
      ) && <CriarNoClickUp />}
    </>
  );
}
export const clickUpTools = [{ id: "clickup", Acao: TaskTools }];

export function useClickUpSettings() {
  const { dados } = useCliente();
  const result = useAccounts();
  const [open, show] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (!open && restore.current) {
      back.current?.focus();
      restore.current = false;
    }
  }, [open]);
  const { accounts, service, failed } = result;
  if (!hasClickUp(dados) || (!service && !accounts?.conexoes.length && !failed)) return {};
  const current = accounts?.conexoes[0];
  const label = failed
    ? "Tentar de novo"
    : !current
      ? "Conectar"
      : !canRead(current)
        ? "Rever acesso"
        : current.rotulo;
  if (open)
    return {
      screen: (
        <Settings
          {...result}
          data={dados}
          exit={() => {
            restore.current = true;
            show(false);
          }}
        />
      ),
    };
  return {
    entry: (
      <button
        className="copia-acesso cu-access"
        aria-label="ClickUp"
        aria-describedby="cu-status"
        type="button"
        ref={back}
        onClick={() => {
          if (failed) void result.load();
          show(true);
        }}
      >
        <Icone nome="vinculo" />
        <strong>ClickUp</strong>
        <span id="cu-status">{label}</span>
        <Icone nome="avancar" tamanho={16} />
      </button>
    ),
  };
}

function Settings({
  accounts,
  service,
  data,
  failed,
  load,
  exit,
}: ReturnType<typeof useAccounts> & { data: ClickUpData; exit: () => void }) {
  const [selection, select] = useState<string>();
  const [replace, changeKey] = useState(false);
  const [removed, forget] = useState(false);
  const [busy, working] = useState(false);
  const [error, warn] = useState("");
  const [disconnect, confirm] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLDialogElement>(null);
  const disconnectButton = useRef<HTMLButtonElement>(null);
  const paste = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const { navegacao, ids, relogio } = useCliente();
  const connections = accounts?.conexoes ?? [];
  const account =
    selection === "" ? undefined : (connections.find((c) => c.id === selection) ?? connections[0]);
  const stale = !!account && !canRead(account);
  const showKey = !account || stale || replace;
  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (disconnect && !panel.current?.open) panel.current?.showModal();
  }, [disconnect]);
  function choose(id?: string) {
    select(id);
    changeKey(false);
    warn("");
    forget(false);
  }
  function release() {
    lock.current = false;
    working(false);
  }
  function rejected(failure: unknown) {
    release();
    warn(reason(failure));
    requestAnimationFrame(() => paste.current?.focus());
  }
  async function connected({ conexao }: { conexao: string | null }) {
    choose(conexao ?? undefined);
    await load();
    release();
    heading.current?.focus();
  }
  // Intercepta antes da edição. O campo nunca contém o texto e nenhum callback retém o evento.
  function connect(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!service || lock.current) return;
    const value = event.clipboardData.getData("text/plain").trim();
    if (!value || value.length > 400) {
      warn("Copie a chave no ClickUp e cole aqui.");
      return;
    }
    lock.current = true;
    working(true);
    warn("");
    try {
      void data
        .conectarPorChave({
          servico: service.servico,
          chave: value,
          permissoes: service.permissoes?.map((p) => p.id) ?? [
            "consultar_tarefas",
            "alterar_tarefas",
          ],
          ...(account ? { reconectar: account.id } : { trazer: true }),
        })
        .then(connected, rejected);
    } catch (failure) {
      rejected(failure);
    }
  }
  async function remove() {
    if (!account || lock.current) return;
    lock.current = true;
    working(true);
    warn("");
    try {
      const receipt = await data.enviar(
        criarOperacao(
          {
            command: "desconectarServico",
            entity_id: account.id,
            observed_version: account.version,
            changes: { connected: { seen: true, next: false } },
          },
          { ids, relogio },
        ),
      );
      if (receipt.result !== "applied") throw new Error();
      choose();
      forget(true);
    } catch {
      warn("Não foi possível confirmar a desconexão. Confira o acesso.");
    }
    await load();
    release();
    confirm(false);
    heading.current?.focus();
  }
  return (
    <section className="cu-local">
      <header>
        <div>
          <Botao variante="texto" className="cu-back" disabled={busy} onClick={exit}>
            <Icone nome="voltar" tamanho={16} /> Ajustes
          </Botao>
          <h1 tabIndex={-1} ref={heading}>
            ClickUp
          </h1>
          {account && <p>{account.rotulo}</p>}
        </div>
        {account && (
          <Botao variante="horizonte" disabled={busy} onClick={() => navegacao.irPara("tarefas")}>
            Ver tarefas <Icone nome="avancar" tamanho={16} />
          </Botao>
        )}
      </header>
      {failed && (
        <div role="alert">
          Não foi possível ler as conexões.{" "}
          <Botao variante="texto" onClick={load}>
            Tentar de novo
          </Botao>
        </div>
      )}
      {removed && (
        <p role="status">
          Conta desconectada. As tarefas anteriores continuam marcadas como desatualizadas.
        </p>
      )}
      {accounts && (connections.length > 1 || selection === "") && connections.length > 0 && (
        <CampoEscolha
          id="cu-account"
          rotulo="Conta do ClickUp"
          value={account?.id ?? ""}
          disabled={busy}
          onChange={(event) => choose(event.target.value)}
        >
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.rotulo}
            </option>
          ))}
          {selection === "" && <option value="">Outra conta</option>}
        </CampoEscolha>
      )}
      {accounts && (
        <div className="cu-columns">
          <section aria-label={showKey ? "Instruções" : "Sincronização"}>
            {showKey && service ? (
              <>
                <h2>Onde encontrar a chave</h2>
                {stale && (
                  <p role="status">Acesso interrompido. Suas tarefas estão desatualizadas.</p>
                )}
                <ol className="cu-guide">
                  <li>
                    Na foto do perfil do ClickUp, abra <strong>Settings → Apps</strong>.
                  </li>
                  <li>
                    Em <strong>API Token</strong>, copie a chave. Se ainda não tiver uma, use{" "}
                    <strong>Generate</strong>.
                  </li>
                </ol>
              </>
            ) : account ? (
              <>
                <h2>Listas sincronizadas</h2>
                {stale ? (
                  <p role="status">Acesso interrompido. Suas tarefas estão desatualizadas.</p>
                ) : (
                  <Lists key={account.id} account={account} refresh={load} />
                )}
              </>
            ) : null}
          </section>
          <section aria-label="Acesso">
            <h2>Chave pessoal</h2>
            <div className="cu-key">
              {showKey && service ? (
                <>
                  <label htmlFor="cu-key">Cole para {account ? "reconectar" : "conectar"}</label>
                  <input
                    id="cu-key"
                    ref={paste}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    data-1p-ignore=""
                    data-lpignore="true"
                    data-bwignore="true"
                    readOnly={busy}
                    placeholder="Colar chave pessoal"
                    aria-describedby="cu-hint"
                    onPaste={connect}
                    onBeforeInput={(e) => e.preventDefault()}
                    onDrop={(e) => e.preventDefault()}
                    onInput={(e) => {
                      e.currentTarget.value = "";
                    }}
                  />
                  <p id="cu-hint">
                    {account
                      ? "Ao colar, você substitui a chave."
                      : "Ao colar, você traz as tarefas atribuídas a você em todas as listas."}{" "}
                    A chave fica no Chaveiro deste Mac. Cada envio pede confirmação.
                  </p>
                  {busy && !disconnect && <p role="status">Conectando…</p>}
                  {replace && !stale && (
                    <Botao variante="texto" disabled={busy} onClick={() => choose(account?.id)}>
                      Cancelar
                    </Botao>
                  )}
                </>
              ) : account ? (
                <>
                  <strong>
                    <Icone nome="vinculo" tamanho={18} />{" "}
                    {stale ? "Rever acesso" : "Conta conectada"}
                  </strong>
                  <p>
                    {account.permissoes.some((p) => p.id === "alterar_tarefas" && p.concedida)
                      ? "Você confirma cada mudança antes de enviar."
                      : "Acesso apenas para consulta."}
                  </p>
                  {service && (
                    <Botao
                      variante="contorno"
                      disabled={busy}
                      onClick={() => {
                        changeKey(true);
                        warn("");
                        requestAnimationFrame(() => paste.current?.focus());
                      }}
                    >
                      Trocar chave
                    </Botao>
                  )}
                </>
              ) : (
                <p>Conexão indisponível neste Mac.</p>
              )}
              {error && <p role="alert">{error}</p>}
              {account && (
                <Botao
                  ref={disconnectButton}
                  variante="texto"
                  disabled={busy}
                  onClick={() => confirm(true)}
                >
                  Desconectar
                </Botao>
              )}
            </div>
            {account && service && connections.length < LIMITES.contasPorChave && (
              <Botao variante="texto" disabled={busy} onClick={() => choose("")}>
                Conectar outra conta
              </Botao>
            )}
          </section>
        </div>
      )}
      {disconnect && (
        <Dialogo
          ref={panel}
          aria-label="Desconectar do ClickUp"
          onCancel={(e) => {
            e.preventDefault();
            if (!busy) {
              confirm(false);
              disconnectButton.current?.focus();
            }
          }}
        >
          <DialogoCabecalho>
            <h2>Desconectar do ClickUp?</h2>
          </DialogoCabecalho>
          <DialogoCorpo>
            <p>
              A chave de {account?.rotulo} sairá deste Mac. As tarefas já recebidas ficam aqui, sem
              novas atualizações.
            </p>
          </DialogoCorpo>
          <DialogoRodape>
            <Botao
              variante="texto"
              disabled={busy}
              onClick={() => {
                confirm(false);
                disconnectButton.current?.focus();
              }}
            >
              Cancelar
            </Botao>
            <Botao variante="horizonte" disabled={busy} onClick={remove}>
              {busy ? "Desconectando…" : "Desconectar"}
            </Botao>
          </DialogoRodape>
        </Dialogo>
      )}
    </section>
  );
}

function Lists({ account, refresh }: { account: Account; refresh: () => Promise<void> }) {
  const client = useCliente();
  const { dados } = client;
  const [catalog, setCatalog] = useState<Catalog>();
  const [busy, working] = useState(false);
  const [error, warn] = useState("");
  const sequence = useRef(0);
  const lock = useRef(false);
  const read = useCallback(async () => {
    const ticket = ++sequence.current;
    try {
      const result = respostaCatalogo.parse(
        await dados.consultar("catalogoClickUp", { conexao: account.id }),
      );
      if (ticket !== sequence.current) return;
      setCatalog(result);
      warn("");
    } catch (failure) {
      if (ticket === sequence.current) warn(reason(failure));
    }
  }, [account.id, dados]);
  const loading = !!catalog?.descobrindo || !!catalog?.cargas.some((c) => !c.adiada);
  useEffect(() => {
    void read();
    // A carga periódica e a retirada da última lista terminam fora do comando.
    window.addEventListener("casca:clickup", read);
    return () => {
      window.removeEventListener("casca:clickup", read);
      sequence.current++;
    };
  }, [read]);
  useEffect(() => {
    if (!loading && !catalog?.cargas.length && !catalog?.esperando && !catalog?.semResposta) return;
    const timer = setInterval(() => {
      if (!lock.current) {
        void read();
        void refresh();
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [read, refresh, loading, catalog?.cargas.length, catalog?.esperando, catalog?.semResposta]);

  async function run(commands: Comando[]) {
    if (lock.current) return;
    lock.current = true;
    working(true);
    warn("");
    try {
      for (const command of commands) {
        const receipt = await dados.enviar(criarOperacao(command, client));
        if (receipt.result !== "applied") throw new FalhaDeDados(receipt.code ?? "recusada", "");
      }
      await Promise.all([read(), refresh()]);
    } catch (failure) {
      await Promise.all([read(), refresh()]);
      warn(reason(failure));
    } finally {
      lock.current = false;
      working(false);
    }
  }
  function toggle(item: Item) {
    void run([
      {
        command: "escolherListaClickUp",
        entity_id: item.id,
        observed_version: item.version,
        changes: { selected: { seen: item.selected, next: !item.selected } },
      },
    ]);
  }
  function discover(all: boolean) {
    void run([
      {
        command: "descobrirClickUp",
        entity_id: client.ids.novo(),
        observed_version: null,
        changes: { connection_id: { next: account.id }, ...(all && { trazer: { next: true } }) },
      },
    ]);
  }
  const spaces = catalog?.itens.filter((item) => item.kind === "space") ?? [];
  const lists = catalog?.itens.filter((item) => item.kind === "list") ?? [];
  const workspaces = catalog?.itens.filter((item) => item.kind === "workspace") ?? [];
  const selected = workspaces.filter((w) =>
    lists.some((item) => item.selected && item.workspace_id === w.external_id),
  );
  const total = catalog?.tarefas;
  const locked = busy || loading || !!catalog?.esperando;
  const count = catalog?.cargas.reduce((sum, row) => sum + row.quantidade, 0) ?? 0;
  const status = catalog?.esperando
    ? "O ClickUp pediu uma pausa. A atualização continua sozinha."
    : catalog?.semResposta
      ? "Sem resposta do ClickUp. Vamos tentar de novo."
      : catalog?.falhou
        ? "Não foi possível atualizar todas as listas."
        : !catalog
          ? "Consultando listas…"
          : loading
            ? count
              ? `Trazendo tarefas… ${count} recebidas.`
              : "Trazendo suas tarefas…"
            : account.situacao === "atualizacao_atrasada"
              ? "Atualização atrasada. Você ainda pode ver as tarefas recebidas."
              : !selected.length
                ? "Escolha as listas que quer ver em Tarefas."
                : total === 0
                  ? "Nenhuma tarefa atribuída a você nas listas escolhidas."
                  : total === undefined
                    ? "Só entram as tarefas atribuídas a você."
                    : total === 1
                      ? "1 tarefa atribuída a você."
                      : `${total} tarefas atribuídas a você.`;
  return (
    <>
      {error ? (
        <div role="alert">
          {error}{" "}
          <Botao variante="texto" onClick={() => void read()}>
            Tentar de novo
          </Botao>
        </div>
      ) : (
        <p role="status" className="cu-state">
          {status}
        </p>
      )}
      {catalog && (
        <>
          <div className="cu-sync">
            {selected.length ? (
              <Botao
                variante="contorno"
                disabled={locked}
                onClick={() =>
                  void run(
                    selected.map((w) => ({
                      command: "iniciarCargaClickUp",
                      entity_id: client.ids.novo(),
                      observed_version: null,
                      changes: {
                        connection_id: { next: account.id },
                        workspace_id: { next: w.external_id },
                      },
                    })),
                  )
                }
              >
                Atualizar agora
              </Botao>
            ) : (
              <Botao variante="contorno" disabled={locked} onClick={() => discover(true)}>
                Trazer de todas as listas
              </Botao>
            )}
            <Botao variante="texto" disabled={locked} onClick={() => discover(false)}>
              Buscar listas
            </Botao>
          </div>
          {workspaces.map((workspace) => (
            <div key={workspace.id}>
              {workspaces.length > 1 && <h3>{workspace.name}</h3>}
              {workspace.sem_acesso && <p role="status">Sem acesso a {workspace.name}.</p>}
              {spaces
                .filter((item) => item.workspace_id === workspace.external_id)
                .map((space) => (
                  <section className="cu-space" key={space.id} aria-label={space.name}>
                    <Toggle
                      item={space}
                      change={toggle}
                      locked={locked || !!workspace.sem_acesso}
                    />
                    {lists
                      .filter(
                        (item) =>
                          item.workspace_id === space.workspace_id &&
                          item.space_id === space.external_id,
                      )
                      .map((item) => (
                        <Toggle
                          key={item.id}
                          item={item}
                          change={toggle}
                          locked={locked || !!space.sem_acesso || !!workspace.sem_acesso}
                        />
                      ))}
                  </section>
                ))}
            </div>
          ))}
          {catalog.perdas > 0 && (
            <p>Algumas tarefas saíram da seleção. Seus registros continuam aqui.</p>
          )}
          {catalog.situacoes.length > 0 && (
            <details>
              <summary>Agrupar situações</summary>
              {catalog.situacoes.map((item) => (
                <CampoEscolha
                  key={item.id}
                  id={`cu-state-${item.id}`}
                  rotulo={[
                    workspaces.length > 1
                      ? workspaces.find((w) => w.external_id === item.workspace_id)?.name
                      : "",
                    item.original_status,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={item.local_group}
                  disabled={locked}
                  onChange={(e) =>
                    void run([
                      {
                        command: "agruparSituacaoClickUp",
                        entity_id: item.id,
                        observed_version: item.version,
                        changes: {
                          local_group: { seen: item.local_group, next: e.currentTarget.value },
                        },
                      },
                    ])
                  }
                >
                  <option value="open">A fazer</option>
                  <option value="in_progress">Em andamento</option>
                  <option value="done">Concluídas</option>
                </CampoEscolha>
              ))}
            </details>
          )}
        </>
      )}
    </>
  );
}

function Toggle({
  item,
  change,
  locked,
}: {
  item: Item;
  change: (item: Item) => void;
  locked: boolean;
}) {
  return (
    <label className="cu-choice" data-kind={item.kind}>
      <span>
        {item.name}
        {item.sem_acesso && <small>Sem acesso</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={item.selected}
        checked={item.selected}
        disabled={locked || !!item.sem_acesso}
        onChange={() => change(item)}
      />
    </label>
  );
}
