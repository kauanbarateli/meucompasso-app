import { respostaDetalheDoEvento, respostaSemanaDaAgenda } from "@app/agenda/contrato";
import { itemDoCompromisso } from "@app/avisos/local";
import { fuso } from "@app/base/tempo";
import { JanelaDeBusca } from "@app/busca/interface";
import { useCliente, useConsulta, useJanelaAberta } from "@app/cliente/interface";
import { respostaRotina } from "@app/habitos/contrato";
import { montarRotina } from "@app/habitos/dominio";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape } from "@app/ui";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Captures } from "./capturas.tsx";

export type OpenRecord = (type: string, id: string, week?: string, month?: string) => void;

export function useQuickActions(openRecord: OpenRecord, exitGuard: RefObject<boolean>) {
  const { abrir, montar } = useJanelaAberta<{ kind: "capture" | "search"; trigger: HTMLElement }>();
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.repeat || e.isComposing || document.querySelector("dialog[open]"))
        return;
      const search =
        (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k";
      const capture = e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === "KeyC";
      if (!search && !capture) return;
      e.preventDefault();
      abrir({
        kind: search ? "search" : "capture",
        trigger:
          document.activeElement instanceof HTMLElement ? document.activeElement : document.body,
      });
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [abrir]);
  return {
    capture: (trigger: HTMLElement) => abrir({ kind: "capture", trigger }),
    search: (trigger: HTMLElement) => abrir({ kind: "search", trigger }),
    dialog: montar(({ kind, trigger }, close) =>
      kind === "capture" ? (
        <Captures
          trigger={trigger}
          close={close}
          openRecord={openRecord}
          exitGuard={exitGuard}
          timezone={fuso(Intl.DateTimeFormat().resolvedOptions().timeZone)}
        />
      ) : (
        <JanelaDeBusca
          acionador={trigger}
          aoFechar={close}
          apple
          comandos={[]}
          atalhos={new Map()}
          openRecord={openRecord}
          icones={{
            tarefa: "tarefas",
            nota: "nota",
            curso: "capelo",
            obra: "biblioteca",
            lancamento: "carteira",
            habito: "alvo",
            compromisso: "calendario",
            projeto: "pastas",
          }}
        />
      ),
    ),
  };
}

// A rotina usa a mesma ordem de montarRotina. Nomes repetidos não identificam registros.
// O botão dos arquivados recebe o foco sem desfazer o arquivamento.
export function FocusHabit({ id }: { id: string }) {
  const { dados, erro } = useConsulta("rotinaDeHabitos", {
    validar: (value) => respostaRotina.parse(value),
  });
  const done = useRef(false);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    if (!dados || done.current) return;
    const routine = montarRotina(dados);
    const index = routine.habitos.findIndex((item) => item.id === id);
    const habit = routine.habitos[index];
    const frame = requestAnimationFrame(() => {
      if (done.current) return;
      const archived = document.getElementById(`desarquivar-${id}`);
      const row = document.querySelectorAll<HTMLButtonElement>("#habitos .habito-editar")[index];
      const target = archived ?? (habit && row?.textContent === habit.nome ? row : null);
      if (!target) {
        setMissing(true);
        return;
      }
      done.current = true;
      setMissing(false);
      target.scrollIntoView({ block: "center" });
      target.focus();
      if (!archived) target.click();
    });
    return () => cancelAnimationFrame(frame);
  }, [id, dados]);
  return missing || erro ? <p role="status">Não encontrei este hábito na rotina atual.</p> : null;
}

// O resultado da busca aponta à série, inclusive quando a primeira ocorrência foi movida.
type Definition = ReturnType<typeof respostaDetalheDoEvento.parse>["definition"];
export function FoundEvent({
  id,
  day,
  occurrence,
  close,
}: {
  id: string;
  day?: string | undefined;
  occurrence?: string | undefined;
  close: () => void;
}) {
  const { dados } = useCliente();
  const [event, setEvent] = useState<Definition | null>();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    // O histórico já saiu da fila do Mac. Identifique a ocorrência pelo mesmo
    // identificador da Agenda, inclusive quando duas têm nome e hora iguais.
    async function read() {
      const matches = (event: string, original: string) =>
        itemDoCompromisso(JSON.stringify(["agenda", event, original])) === occurrence;
      let key = id;
      if (!key && day && occurrence) {
        const week = respostaSemanaDaAgenda.parse(
          await dados.consultar("semanaDaAgenda", { date: day }),
        );
        for (const entry of week.occurrences) {
          if ("event_id" in entry && matches(entry.event_id, entry.original_date)) {
            key = entry.event_id;
            break;
          }
        }
      }
      if (!key) return null;
      const { definition } = respostaDetalheDoEvento.parse(
        await dados.consultar("detalheDoEvento", { id: key }),
      );
      const exception =
        occurrence && definition.exceptions.find((x) => matches(key, x.original_date));
      if (!exception) return definition;
      return exception.replacement ? { ...definition, ...exception.replacement } : null;
    }
    void read().then(
      (value) => {
        if (active) setEvent(value);
      },
      () => {
        if (active) setEvent(null);
      },
    );
    return () => {
      active = false;
    };
  }, [id, dados, day, occurrence]);
  return (
    <Dialogo aria-label="Compromisso" ref={dialog} onClose={close} className="found-event">
      <DialogoCabecalho>
        <h2>{event?.title ?? "Compromisso"}</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {event ? (
          <>
            <p>
              {(day ?? event.schedule.date).split("-").reverse().join("/")} ·{" "}
              {event.schedule.time ?? "Dia inteiro"}
              {event.recurrence ? " · Se repete" : ""}
            </p>
            {event.location && <p>{event.location}</p>}
            {event.description && <p>{event.description}</p>}
          </>
        ) : (
          <p role="status">
            {event === null ? "Este compromisso não está mais disponível." : "Lendo compromisso…"}
          </p>
        )}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="horizonte" onClick={() => dialog.current?.close()}>
          Ver semana
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}
