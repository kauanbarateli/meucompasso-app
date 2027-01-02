import { type LinhaDaCentral, respostaCentral } from "@app/avisos/contrato";
import { AjustesDeAvisos, Central, type EnderecoDoItem } from "@app/avisos/interface";
import {
  useCliente,
  useConsulta,
  useDepoisDeEnviar,
  useJanelaAberta,
} from "@app/cliente/interface";
import { localNotifications, type NoticeState } from "@app/cliente/mac";
import { Botao } from "@app/ui";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import "./avisos.css";

declare global {
  interface Window {
    flushNotices?: () => Promise<void>;
  }
}

type Address = Pick<LinhaDaCentral, "tipo" | "item" | "dia"> & { evento?: string | undefined };
type Queue = { notificacoes: (Address & { id: string })[] };
type Open = (
  type: string,
  id: string,
  week?: string,
  month?: string,
  day?: string,
  occurrence?: string,
) => void;
const destination: EnderecoDoItem = (type) => {
  if (type === "tarefa") return { tela: "/tarefas", parametro: "tarefa" };
  if (type === "contaapagar")
    return { tela: "/financas", parametro: "conta", rotulo: "Abrir conta" };
  if (type === "compromisso")
    return { tela: "/agenda", parametro: "semana", rotulo: "Abrir na Agenda" };
  return null;
};

const messages = {
  off: "Ao ligar, o Mac pede permissão para mostrar avisos mesmo com o app fechado. Você também pode acompanhar tudo pelo sino.",
  on: "Os avisos aparecem mesmo com o app fechado.",
  denied:
    "O Mac bloqueou os avisos. Para permitir, abra Notificações nos Ajustes do Sistema. A central do app continua disponível.",
  partial: "O Mac não confirmou todos os avisos. Confira os próximos pelo sino.",
  error: "Não consegui confirmar os avisos do Mac. A central continua disponível.",
  ready: "",
};

function Settings({
  state,
  change,
  focus,
}: {
  state: NoticeState | undefined;
  change: (command: "enable" | "disable" | "retry") => Promise<void>;
  focus: { current: boolean };
}) {
  const [busy, setBusy] = useState(false);
  const region = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focus.current || !region.current) return;
    focus.current = false;
    region.current.focus();
    region.current.scrollIntoView({ block: "start" });
  });
  async function choose(choice: Parameters<typeof change>[0]) {
    if (busy) return;
    setBusy(true);
    try {
      await change(choice);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="notice-settings"
      aria-label="Preferências de avisos"
      tabIndex={-1}
      ref={region}
    >
      {state && (
        <div className="notice-system">
          <div>
            <h2>Notificações no Mac</h2>
            <p role="status" id="notice-status">
              {messages[state]}
            </p>
          </div>
          <div>
            {(state === "error" || state === "partial") && (
              <Botao variante="texto" disabled={busy} onClick={() => void choose("retry")}>
                Tentar de novo
              </Botao>
            )}
            <Botao
              aria-describedby="notice-status"
              variante={state === "off" ? "principal" : "contorno"}
              disabled={busy}
              onClick={() => void choose(state === "off" ? "enable" : "disable")}
            >
              {state === "off" ? "Ligar avisos no Mac" : "Desligar no Mac"}
            </Botao>
          </div>
        </div>
      )}
      <AjustesDeAvisos local />
    </section>
  );
}

export function useNotifications(open: Open, settings: () => void, stopped: boolean) {
  const { dados } = useCliente();
  const central = useConsulta("centralDeAvisos", {
    ligada: !stopped,
    validar: respostaCentral.parse,
  });
  const { revalidar } = central;
  const dialog = useJanelaAberta<HTMLElement>();
  const [state, setState] = useState<NoticeState>();
  const [waiting, setWaiting] = useState(false);
  const focus = useRef(false);
  const queue = useRef<Queue["notificacoes"]>([]);
  const revision = useRef(0);
  const running = useRef(Promise.resolve());

  // Consolida gravações em sequência. Nunca deixe uma leitura anterior sobrescrever a nova.
  const sync = useCallback(() => {
    if (stopped) return Promise.resolve();
    const current = ++revision.current;
    running.current = running.current.then(async () => {
      if (revision.current !== current) return;
      try {
        const result = (await dados.consultar("proximasNotificacoes")) as Queue;
        if (revision.current !== current) return;
        queue.current = result.notificacoes;
        const status = await localNotifications(result.notificacoes);
        if (revision.current === current) setState(status);
      } catch {
        if (revision.current === current) setState("error");
      }
    });
    return running.current;
  }, [dados, stopped]);

  const refresh = useCallback(() => {
    void sync();
    void revalidar();
  }, [sync, revalidar]);
  useDepoisDeEnviar(refresh);

  async function change(command: "enable" | "disable" | "retry") {
    try {
      if (command !== "retry") {
        const result = await localNotifications(command);
        if (result === "error") return setState("error");
        setState(result);
      }
      await sync();
    } catch {
      setState("error");
    }
  }

  function navigate(target: Address) {
    if (target.tipo === "compromisso") {
      open(target.tipo, target.evento ?? "", target.dia, undefined, target.dia, target.item);
    } else open(target.tipo, target.item);
  }
  const follow = useEffectEvent(navigate);
  useEffect(() => {
    if (stopped) return;
    let live = true;
    let deferred: Address | undefined;
    let saving = false;
    async function deliver() {
      if (saving || !deferred || document.querySelector("dialog[open]")) return;
      saving = true;
      try {
        if ((await window.salvarAntesDeFechar?.()) === false) return;
        if (!live || document.querySelector("dialog[open]")) return;
        follow(deferred);
        deferred = undefined;
      } finally {
        saving = false;
      }
    }
    function receive(event: Event) {
      deferred = (event as CustomEvent<Address>).detail;
      void deliver();
    }
    const afterClose = () => setTimeout(() => void deliver(), 0);
    window.flushNotices = sync;
    window.addEventListener("casca:avisos", refresh);
    window.addEventListener("casca:abrirAviso", receive);
    document.addEventListener("close", afterClose, true);
    void localNotifications("ready").catch(() => setState("error"));
    void sync();
    const timer = setInterval(refresh, 60_000);
    return () => {
      live = false;
      revision.current++;
      clearInterval(timer);
      delete window.flushNotices;
      window.removeEventListener("casca:avisos", refresh);
      window.removeEventListener("casca:abrirAviso", receive);
      document.removeEventListener("close", afterClose, true);
    };
  }, [refresh, stopped, sync]);

  return {
    count: central.erro ? 0 : (central.dados?.naoVistos ?? 0),
    show(trigger: HTMLElement) {
      if (document.querySelector("dialog[open]")) return;
      // Não mostre nem por um quadro títulos guardados antes de ocultar valores.
      setWaiting(true);
      void revalidar().finally(() => setWaiting(false));
      dialog.abrir(trigger);
    },
    dialog: dialog.montar((trigger, close) => (
      <Central
        acionador={trigger}
        consulta={{
          ...central,
          dados: waiting || central.erro ? undefined : central.dados,
          semPermissao: false,
        }}
        aoFechar={close}
        enderecoDoItem={destination}
        local={{
          unread: !!central.dados?.naoVistos,
          settings() {
            focus.current = true;
            settings();
          },
          open(line) {
            navigate(queue.current.find((row) => row.id === line.id) ?? line);
          },
        }}
      />
    )),
    settings: <Settings state={state} change={change} focus={focus} />,
  };
}
