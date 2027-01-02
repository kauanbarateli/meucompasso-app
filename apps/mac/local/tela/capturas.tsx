import { diaCivilDe, type Fuso } from "@app/base/tempo";
import {
  type CapturaLida,
  novaCaptura,
  type ResumoDasCapturas,
  respostaCapturas,
  respostaCapturasExcluidas,
} from "@app/captura/contrato";
import { captureCommands as commands } from "@app/captura/interface";
import { type Comando, criarOperacao, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useRevalidar } from "@app/cliente/interface";
import { sessaoDaCaptura } from "@app/estudos/contrato";
import { camposDaCapturaDeSessao } from "@app/estudos/interface";
import { respostaCadernos } from "@app/notas/contrato";
import { Botao, Dialogo, DialogoCabecalho, DialogoCorpo, DialogoRodape, Icone } from "@app/ui";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";

const tabs = {
  pendentes: "Pendentes",
  arquivadas: "Arquivadas",
  convertidas: "Convertidas",
  excluidas: "Excluídas",
};
type Tab = keyof typeof tabs;
type Step =
  | { kind: "edit"; item: CapturaLida }
  | { kind: "convert"; item: CapturaLida }
  | { kind: "empty" }
  | { kind: "discard"; editing?: CapturaLida };
const destinations = { tarefa: "Tarefa", nota: "Nota", sessao_de_estudo: "Sessão de estudo" };
type Destination = keyof typeof destinations;
const refresh = [
  ...commands.CONSULTAS_NO_MAC,
  "tarefasDeHoje",
  "tarefasDoSeuDia",
  "listaDeTarefas",
  "tarefasExcluidas",
  "notas",
  "notasExcluidas",
  "cadernos",
  "sessoesDeEstudo",
  "rotinaDeHabitos",
  "buscasRecentes",
];

declare global {
  interface Window {
    saveQuickCapture?: (draft: string, text: string) => Promise<boolean>;
  }
}

/** A janela flutuante usa o mesmo cliente, fila e comando do formulário da Captura. */
export function useGlobalCapture(stopped: boolean) {
  const client = useCliente();
  const invalidate = useRevalidar();
  const pending = useRef<{ draft: string; operation: Operacao } | null>(null);
  useLayoutEffect(() => {
    if (stopped) return;
    window.saveQuickCapture = async (draft, text) => {
      if (!novaCaptura.safeParse({ text }).success) return false;
      // Uma resposta perdida repete o pedido com os mesmos identificadores.
      if (pending.current?.draft !== draft) {
        pending.current = {
          draft,
          operation: criarOperacao(commands.criar(client.ids.novo(), text), client),
        };
      }
      const { operation } = pending.current;
      if (operation.changes.text?.next !== text) return false;
      try {
        const receipt = await client.dados.enviar(operation);
        return receipt.result === "applied";
      } finally {
        invalidate(refresh);
      }
    };
    return () => {
      delete window.saveQuickCapture;
    };
  }, [client, invalidate, stopped]);
}

function DestinationFields({ type, today }: { type: Destination; today: string }) {
  const books = useConsulta("cadernos", {
    ligada: type === "nota",
    validar: (v) => respostaCadernos.parse(v),
  });
  const courses = useConsulta("cursos", { ligada: type === "sessao_de_estudo" });
  const [course, select] = useState("");
  const [minutes, change] = useState("30");
  if (type === "tarefa")
    return (
      <p>
        A primeira linha vira o título. Se houver mais linhas, o texto inteiro vai para a descrição.
      </p>
    );
  if (type === "nota")
    return (
      <label>
        Caderno
        <select name="notebook">
          <option value="">Notas rápidas</option>
          {books.dados?.items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        {books.erro && <span>Escolha a pasta em Notas e tente de novo.</span>}
      </label>
    );
  const options = camposDaCapturaDeSessao[0].opcoes.montar(courses.dados);
  const subjects = camposDaCapturaDeSessao[1].opcoes.montar(courses.dados, { course_id: course });
  return (
    <>
      <label>
        Curso
        <select required name="course" value={course} onChange={(e) => select(e.target.value)}>
          <option value="">Escolha um curso</option>
          {options.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.rotulo}
            </option>
          ))}
        </select>
      </label>
      <label>
        Matéria
        <select key={course} name="subject" required defaultValue="">
          <option value="">Escolha uma matéria</option>
          {subjects.map((o) => (
            <option key={o.valor} value={o.valor}>
              {o.rotulo}
            </option>
          ))}
        </select>
      </label>
      {courses.erro ? (
        <p role="alert">Não foi possível ler os cursos. Tente de novo.</p>
      ) : courses.dados && (!options.length || (course && !subjects.length)) ? (
        <p>Cadastre um curso com matéria em Estudos.</p>
      ) : null}
      <div className="quick-fields">
        <label>
          Dia do estudo
          <input type="date" name="day" defaultValue={today} max={today} required />
        </label>
        <label>
          Minutos
          <input
            type="number"
            min="0"
            max="10000000"
            required
            name="minutes"
            value={minutes}
            onChange={(e) => change(e.target.value)}
          />
        </label>
      </div>
      {Number(minutes) > 240 && (
        <label>
          <input type="checkbox" required name="confirmed" /> Conferi os minutos
        </label>
      )}
      <p>A sessão fica concluída. Para desfazer, abra Estudos.</p>
    </>
  );
}

export function Captures({
  trigger,
  close,
  openRecord,
  exitGuard,
  timezone,
}: {
  trigger: HTMLElement;
  close: () => void;
  openRecord: (type: string, id: string) => void;
  exitGuard: RefObject<boolean>;
  timezone: Fuso;
}) {
  const client = useCliente();
  const invalidate = useRevalidar();
  const list = useConsulta("capturas", { validar: (v) => respostaCapturas.parse(v) });
  const [tab, select] = useState<Tab>("pendentes");
  const trash = useConsulta("capturasExcluidas", {
    ligada: tab === "excluidas",
    validar: (v) => respostaCapturasExcluidas.parse(v),
  });
  const [step, show] = useState<Step>();
  const [draft, write] = useState("");
  const [text, change] = useState("");
  const [type, choose] = useState<Destination>("tarefa");
  const [notice, say] = useState("");
  const [error, fail] = useState("");
  const [busy, hold] = useState(false);
  const [retry, remember] = useState<{ operation: Operacao; done: () => void }>();
  const [extra, append] = useState<{
    base: ResumoDasCapturas;
    items: CapturaLida[];
    more: boolean;
  }>();
  const more = extra?.base === list.dados ? extra : undefined;
  const pending = [...(list.dados?.pendentes ?? []), ...(more?.items ?? [])];
  const items =
    tab === "excluidas" ? trash.dados?.items : tab === "pendentes" ? pending : list.dados?.[tab];
  const source = tab === "excluidas" ? trash : list;
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const start = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<"input" | "action" | null>(null);
  const edited = step?.kind === "edit" && text !== step.item.text;
  const dirty = !!draft || edited || (step?.kind === "discard" && !!step.editing);
  const locked = useRef(false);
  const after = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    dialog.current?.showModal();
    input.current?.focus();
  }, []);
  useLayoutEffect(() => {
    exitGuard.current = !!(dirty || busy || retry);
    return () => {
      exitGuard.current = false;
    };
  }, [busy, retry, dirty, exitGuard]);
  useLayoutEffect(() => {
    if (step?.kind === "edit") input.current?.focus();
    else if (step?.kind === "convert") dialog.current?.querySelector("select")?.focus();
    else if (step) cancel.current?.focus();
  }, [step]);
  // O teclado pode já estar em outro botão no quadro seguinte.
  useLayoutEffect(() => {
    if (!returnTo.current || step || busy) return;
    const target = returnTo.current === "action" ? start.current : null;
    returnTo.current = null;
    (target?.isConnected ? target : (input.current ?? heading.current))?.focus();
  });
  function back() {
    if (step?.kind === "discard" && step.editing) {
      show({ kind: "edit", item: step.editing });
      return;
    }
    returnTo.current = step?.kind === "discard" ? "input" : "action";
    show(undefined);
    if (!retry) fail("");
    say("");
  }
  function leave() {
    if (locked.current) return;
    if (edited) {
      show({ kind: "discard", editing: step.item });
      return;
    }
    if (step) {
      back();
      return;
    }
    if (dirty) {
      show({ kind: "discard" });
      return;
    }
    dialog.current?.close();
  }
  async function send(operation: Operacao, done: () => void) {
    if (locked.current) return;
    locked.current = true;
    hold(true);
    fail("");
    say("");
    try {
      const receipt = await client.dados.enviar(operation);
      remember(undefined);
      if (receipt.result === "applied") {
        returnTo.current = "input";
        show(undefined);
        done();
      } else if (receipt.code === "destino_mudou") {
        fail("O destino mudou ou tem uma reserva. Confira o original antes de desfazer.");
      } else if (operation.changes.destination_type?.next === "nota") {
        fail("Não foi possível criar a nota. Confira a pasta em Notas e tente de novo.");
      } else fail("Não foi salvo. Confira a captura e tente de novo.");
    } catch {
      remember({ operation, done });
      fail("Não consegui confirmar a gravação. Tente de novo para conferir.");
    } finally {
      invalidate(refresh);
      hold(false);
      locked.current = false;
    }
  }
  function save(command: Comando, message: string, then?: () => void) {
    if (retry) return;
    void send(criarOperacao(command, client), () => {
      say(message);
      then?.();
    });
  }
  function submit(form: HTMLFormElement) {
    if (step?.kind === "convert") {
      const values = new FormData(form);
      let fields: object = {};
      if (type === "nota") fields = { notebook_id: values.get("notebook") || null };
      if (type === "sessao_de_estudo") {
        const parsed = sessaoDaCaptura.safeParse({
          course_id: values.get("course"),
          subject_id: values.get("subject"),
          day: values.get("day"),
          minutes: Number(values.get("minutes")),
          confirmed: values.has("confirmed") ? "sim" : "nao",
        });
        if (!parsed.success) {
          fail("Confira o curso, a matéria, o dia e os minutos.");
          return;
        }
        fields = parsed.data;
      }
      save(
        commands.converter(step.item, type, client.ids.novo(), fields),
        "Captura convertida.",
        () => select("convertidas"),
      );
      return;
    }
    const value = step?.kind === "edit" ? text : draft;
    if (!novaCaptura.safeParse({ text: value }).success) {
      fail("Escreva de 1 a 10 mil caracteres.");
      return;
    }
    if (step?.kind === "edit") {
      save(
        commands.editar(step.item, { text: { seen: step.item.text, next: value } }),
        "Captura atualizada.",
      );
    } else
      save(commands.criar(client.ids.novo(), value), "Captura guardada.", () => {
        write("");
        select("pendentes");
      });
  }
  async function loadMore() {
    const base = list.dados;
    const before = pending.at(-1)?.id;
    if (!base || !before || busy) return;
    hold(true);
    fail("");
    try {
      const next = respostaCapturas.parse(
        await client.dados.consultar("capturas", { antes: before }),
      );
      append({ base, items: [...(more?.items ?? []), ...next.pendentes], more: next.mais });
    } catch {
      fail("Não foi possível ler as próximas capturas. Tente de novo.");
    } finally {
      hold(false);
    }
  }
  const title =
    step?.kind === "empty"
      ? "Esvaziar Excluídas?"
      : step?.kind === "edit"
        ? "Editar captura"
        : step?.kind === "convert"
          ? "Converter captura"
          : step
            ? step.editing
              ? "Descartar alterações?"
              : "Descartar captura?"
            : "Captura rápida";
  const disabled = busy || !!retry;
  return (
    <Dialogo
      ref={dialog}
      className="quick"
      aria-label={title}
      acionador={trigger}
      onKeyDown={(e) => {
        // Cancelamentos sucessivos do diálogo nativo podem deixar de aceitar preventDefault.
        if (
          e.key !== "Escape" ||
          e.nativeEvent.isComposing ||
          e.defaultPrevented ||
          e.target instanceof HTMLSelectElement
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) leave();
      }}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
      onClose={() => {
        close();
        after.current?.();
      }}
    >
      <DialogoCabecalho>
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <Botao variante="texto" aria-label="Fechar" disabled={busy} onClick={leave}>
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        {step?.kind === "empty" || step?.kind === "discard" ? (
          <p>
            {step.kind === "empty"
              ? "Todas as capturas em Excluídas serão apagadas para sempre. Não tem volta."
              : "O texto ainda não foi guardado."}
          </p>
        ) : (
          <form
            key={step?.kind ?? "new"}
            onSubmit={(e) => {
              e.preventDefault();
              submit(e.currentTarget);
            }}
          >
            {step?.kind === "convert" ? (
              <>
                <p className="quick-note">{step.item.text}</p>
                <label>
                  Converter em
                  <select
                    disabled={disabled}
                    value={type}
                    onChange={(e) => choose(e.target.value as Destination)}
                  >
                    {Object.entries(destinations).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <DestinationFields
                  type={type}
                  today={diaCivilDe(client.relogio.agora(), timezone)}
                />
              </>
            ) : (
              <textarea
                ref={input}
                id="quick-text"
                aria-label="Texto da captura"
                rows={3}
                placeholder="O que você quer guardar?"
                autoComplete="off"
                value={step ? text : draft}
                readOnly={disabled}
                onChange={(e) => {
                  (step ? change : write)(e.target.value);
                  fail("");
                  say("");
                }}
                onKeyDown={(e) => {
                  if (!e.nativeEvent.isComposing && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
              />
            )}
            <div className="quick-actions">
              {step ? (
                <Botao variante="texto" disabled={busy} onClick={leave}>
                  Cancelar
                </Botao>
              ) : (
                <kbd>⌘ ↵</kbd>
              )}
              <Botao variante="horizonte" disabled={disabled} type="submit">
                {step?.kind === "convert" ? "Converter" : step ? "Salvar" : "Guardar"}
              </Botao>
            </div>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        {retry && (
          <Botao disabled={busy} onClick={() => send(retry.operation, retry.done)}>
            Tentar de novo
          </Botao>
        )}
        {!step && (
          <>
            <fieldset aria-label="Capturas" className="quick-tabs">
              {Object.entries(tabs).map(([id, label]) => (
                <Botao
                  variante={tab === id ? "suave" : "texto"}
                  key={id}
                  aria-pressed={tab === id}
                  onClick={() => {
                    select(id as Tab);
                    say("");
                    if (!retry) fail("");
                  }}
                >
                  {label}
                </Botao>
              ))}
            </fieldset>
            {notice && <p role="status">{notice}</p>}
            {source.erro ? (
              <p role="alert">
                Não foi possível ler as capturas.{" "}
                <Botao variante="texto" onClick={source.tentarDeNovo}>
                  Tentar de novo
                </Botao>
              </p>
            ) : !source.dados ? (
              <p role="status">Lendo capturas…</p>
            ) : !items?.length ? (
              <p className="quick-empty">
                {tab === "excluidas" ? "Nenhuma captura excluída." : "Nenhuma captura aqui."}
              </p>
            ) : (
              <>
                {tab === "excluidas" && (
                  <div className="quick-actions">
                    {trash.dados?.mais && <span>Mostrando as mais recentes.</span>}
                    <Botao
                      ref={start}
                      variante="contorno"
                      disabled={disabled}
                      onClick={() => show({ kind: "empty" })}
                    >
                      Esvaziar
                    </Botao>
                  </div>
                )}
                <ul className="quick-list">
                  {items.map((item) => {
                    const dest =
                      tab === "convertidas"
                        ? list.dados?.convertidas.find((c) => c.id === item.id)?.destination
                        : undefined;
                    return (
                      <li key={item.id}>
                        <p className="quick-note">{item.text}</p>
                        {dest && (
                          <small>
                            {destinations[dest.type as Destination]} ·{" "}
                            {dest.title ?? "Destino excluído"}
                          </small>
                        )}
                        <div className="quick-actions">
                          {tab === "excluidas" ? (
                            <Botao
                              variante="suave"
                              disabled={disabled}
                              onClick={() => save(commands.restaurar(item), "Captura restaurada.")}
                            >
                              Restaurar
                            </Botao>
                          ) : (
                            <>
                              {dest ? (
                                <>
                                  {dest.title !== null && dest.type !== "sessao_de_estudo" && (
                                    <Botao
                                      variante="texto"
                                      disabled={disabled || !!draft}
                                      onClick={() => {
                                        after.current = () => openRecord(dest.type, dest.id);
                                        leave();
                                      }}
                                    >
                                      Abrir {dest.type === "nota" ? "nota" : "tarefa"}
                                    </Botao>
                                  )}
                                  {dest.type !== "sessao_de_estudo" && (
                                    <Botao
                                      variante="suave"
                                      disabled={disabled}
                                      onClick={() =>
                                        save(
                                          commands.desfazerConversao(item, dest),
                                          "Conversão desfeita.",
                                          () => select("pendentes"),
                                        )
                                      }
                                    >
                                      Desfazer conversão
                                    </Botao>
                                  )}
                                </>
                              ) : (
                                <>
                                  <Botao
                                    variante="suave"
                                    disabled={disabled}
                                    onClick={(e) => {
                                      start.current = e.currentTarget;
                                      fail("");
                                      choose("tarefa");
                                      show({ kind: "convert", item });
                                    }}
                                  >
                                    Converter
                                  </Botao>
                                  <Botao
                                    variante="texto"
                                    disabled={disabled}
                                    onClick={(e) => {
                                      start.current = e.currentTarget;
                                      fail("");
                                      change(item.text);
                                      show({ kind: "edit", item });
                                    }}
                                  >
                                    Editar
                                  </Botao>
                                  <Botao
                                    variante="texto"
                                    disabled={disabled}
                                    onClick={() =>
                                      save(
                                        commands.editar(item, {
                                          archived: {
                                            seen: tab === "arquivadas",
                                            next: tab !== "arquivadas",
                                          },
                                        }),
                                        tab === "arquivadas"
                                          ? "Captura desarquivada."
                                          : "Captura arquivada.",
                                      )
                                    }
                                  >
                                    {tab === "arquivadas" ? "Desarquivar" : "Arquivar"}
                                  </Botao>
                                </>
                              )}
                              <Botao
                                variante="texto"
                                disabled={disabled}
                                onClick={() =>
                                  save(commands.excluir(item), "Captura em Excluídas.")
                                }
                              >
                                Excluir
                              </Botao>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {tab === "pendentes" && (more?.more ?? list.dados?.mais) && (
                  <Botao variante="texto" disabled={disabled} onClick={loadMore}>
                    Mostrar mais
                  </Botao>
                )}
              </>
            )}
          </>
        )}
      </DialogoCorpo>
      {(step?.kind === "empty" || step?.kind === "discard") && (
        <DialogoRodape>
          <Botao ref={cancel} variante="contorno" disabled={busy} onClick={back}>
            Cancelar
          </Botao>
          {step.kind === "empty" ? (
            <Botao
              variante="perigo"
              disabled={disabled}
              onClick={() =>
                save(commands.esvaziarExcluidas(client.ids.novo()), "Excluídas vazias.")
              }
            >
              Esvaziar
            </Botao>
          ) : (
            <Botao
              variante="perigo"
              disabled={busy}
              onClick={() => {
                if (step.editing) {
                  returnTo.current = "action";
                  show(undefined);
                } else dialog.current?.close();
              }}
            >
              Descartar
            </Botao>
          )}
        </DialogoRodape>
      )}
    </Dialogo>
  );
}
