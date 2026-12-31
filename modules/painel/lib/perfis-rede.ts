import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useMemoriaDaConta } from "@app/cliente/interface";
import { useEffect, useEffectEvent } from "react";
import { ID_DO_ESTADO_DO_PAINEL } from "../dominio.ts";

export type Dados = { version: number; state: string | null; conflito?: { outro: string | null } };
type Pending = {
  base: Dados;
  local: Dados;
  request?: Operacao;
  remote?: Dados;
  sending?: boolean;
  failed?: boolean;
};

/** No site, perfis são um único registro. Até enviar, basta conservar a última
 * composição e a base que a pessoa viu. A guarda da conta protege a saída da aba.
 * No Mac quem confirma a escrita local e cuida das dependências é o motor. */
export function useProfileSync() {
  const client = useCliente();
  const [memory, changed] = useMemoriaDaConta(
    "painel:perfis",
    (): { pending?: Pending } => ({}),
    (value) => !!value.pending,
  );
  const source = useConsulta<Dados>("perfisDoPainel", {
    mudaComDia: false,
    segurarEntrada: !!memory.pending,
  });
  const pending = memory.pending;
  const browser = !("resolverConflitoPainel" in client.dados);
  function operation(base: Dados, state: string) {
    return criarOperacao(
      {
        command: "mudarPainel",
        entity_id: ID_DO_ESTADO_DO_PAINEL,
        observed_version: base.version,
        changes: { state: { seen: base.state, next: state } },
      },
      client,
    );
  }

  function finish(value: Dados) {
    delete memory.pending;
    source.alterar(() => value);
    changed();
  }

  async function send() {
    const item = memory.pending;
    if (!item || item.sending || item.remote || !navigator.onLine) return;
    item.sending = true;
    item.failed = false;
    changed();
    try {
      // Se a resposta se perdeu, resolva o mesmo envelope antes de enviar edições posteriores.
      while (item.request || item.local.state !== item.base.state) {
        if (item.local.state === null) throw new Error("Perfil inválido.");
        const request = item.request ?? operation(item.base, item.local.state);
        item.request = request;
        const receipt = await client.dados.enviar(request);
        if (receipt.result === "conflict") {
          await source.revalidar();
          const remote = source.ler();
          if (!remote || remote.version < (receipt.version ?? item.base.version))
            throw new Error("Não foi possível conferir a versão mais recente.");
          if (remote.state === item.local.state) finish(remote);
          else item.remote = remote;
          return;
        }
        if (receipt.result !== "applied") {
          delete item.request;
          item.failed = true;
          return;
        }
        item.base = {
          version: receipt.version ?? item.base.version,
          state: request.changes.state?.next as string,
        };
        delete item.request;
      }
      finish(item.base);
    } catch {
      item.failed = true;
    } finally {
      item.sending = false;
      changed();
    }
  }
  const resume = useEffectEvent(() => void send());
  useEffect(() => {
    if (!browser) return;
    const retry = () => resume();
    if (memory.pending) retry();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [browser, memory]);

  function defer(base: Dados, state: string, request?: Operacao) {
    if (!browser || (!request && !memory.pending && navigator.onLine)) return false;
    const local = { version: base.version, state };
    if (memory.pending) memory.pending.local = local;
    else memory.pending = { base, local, ...(request && { request, failed: true }) };
    changed();
    if (!request && navigator.onLine) void send();
    return true;
  }
  function resolve(choice: "meu" | "outro") {
    const item = memory.pending;
    if (!item?.remote) return;
    if (choice === "outro") return finish(item.remote);
    item.base = item.remote;
    delete item.remote;
    delete item.request;
    void send();
  }

  const unavailable = source.erro instanceof FalhaDeDados && source.erro.codigo === "sem_resposta";
  return {
    ...source,
    dados: pending?.local ?? source.dados,
    ler: () => memory.pending?.local ?? source.ler(),
    erro:
      pending ||
      (source.dados && unavailable && typeof navigator !== "undefined" && !navigator.onLine)
        ? null
        : source.erro,
    pending,
    browser,
    defer,
    send,
    resolve,
    operation,
  };
}
