import { blocoDaAgenda, useItensDaAgendaDoSeuDia } from "@app/agenda/interface";
import { diaCivil, diaCivilDe, type Fuso } from "@app/base/tempo";
import { blocoDeLeituraAtual } from "@app/biblioteca/interface";
import { criarOperacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { estadoDoCurso } from "@app/estudos/contrato";
import { FinanceOverview } from "@app/financas/interface";
import { HabitosDoPainel } from "@app/habitos/interface";
import { respostaNotas } from "@app/notas/contrato";
import { BLOCOS_DO_PAINEL_NO_MAC } from "@app/painel/contrato";
import {
  alterarBloco,
  blocosVisiveis,
  type EstadoDosPerfis,
  ID_DO_ESTADO_DO_PAINEL,
  moverBloco,
  opcoesDosBlocos,
  type RegistroDeBloco,
  selecionarPrioridadesDoDia,
  visaoGeral,
} from "@app/painel/dominio";
import { escreverPerfis, lerPerfis } from "@app/painel/interface";
import { ProjetosDoPainel } from "@app/projetos/interface";
import { respostaTarefasDeHoje, respostaTarefasDoSeuDia } from "@app/tarefas/contrato";
import {
  Bloco,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
} from "@app/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { type Area, titulos } from "./menu.tsx";

type Block = (typeof BLOCOS_DO_PAINEL_NO_MAC)[number];
type Saved = { version: number; state: string | null };
type Open = (type: string, id: string) => void;
const Agenda = blocoDaAgenda.Bloco;
const Reading = blocoDeLeituraAtual.Bloco;
const definitions: RegistroDeBloco[] = BLOCOS_DO_PAINEL_NO_MAC.map((id, i) => ({
  id,
  titulo: titulos[id],
  lugar: { coluna: "estreita", ordem: i + 1 },
}));
const general = visaoGeral(definitions);
const defaults = { selecionado: general.id, perfis: [general] };
const selected = (state: EstadoDosPerfis) =>
  state.perfis.find((p) => p.id === state.selecionado) ?? general;
const label = (id: string) => {
  if (id === "biblioteca") return blocoDeLeituraAtual.titulo;
  return id === "notas" ? "Notas recentes" : titulos[id as Block];
};

function Customize({
  initial,
  snapshot,
  blocks,
  trigger,
  close,
  refresh,
}: {
  initial: EstadoDosPerfis;
  snapshot: Saved;
  blocks: RegistroDeBloco[];
  trigger: HTMLElement;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const client = useCliente();
  const [edit, set] = useState(() => selected(initial));
  const [saving, hold] = useState(false);
  const [error, fail] = useState("");
  const [message, announce] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);
  const options = opcoesDosBlocos(edit, blocks).filter((o) => o.disponivel);
  async function save() {
    if (saving) return;
    const next = escreverPerfis({
      ...initial,
      perfis: initial.perfis.map((p) => (p.id === edit.id ? edit : p)),
    });
    hold(true);
    fail("");
    try {
      const receipt = await client.dados.enviar(
        criarOperacao(
          {
            command: "mudarPainel",
            entity_id: ID_DO_ESTADO_DO_PAINEL,
            observed_version: snapshot.version,
            changes: { state: { seen: snapshot.state, next } },
          },
          client,
        ),
      );
      await refresh();
      if (receipt.result === "applied") dialog.current?.close();
      else fail("O Painel mudou. Cancele e confira a ordem antes de tentar de novo.");
    } catch {
      fail("Não foi possível confirmar. Confira a ordem no Painel.");
    } finally {
      hold(false);
    }
  }
  return (
    <Dialogo
      ref={dialog}
      className="arrange"
      aria-label="Organizar Painel"
      acionador={trigger}
      onCancel={(e) => {
        if (saving) e.preventDefault();
      }}
      onClose={close}
    >
      <DialogoCabecalho>
        <h2>Organizar Painel</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p>Seu dia fica no topo.</p>
        <ol>
          {options.map(({ id, visivel }, i) => (
            <li key={id}>
              <label>
                <input
                  type="checkbox"
                  checked={visivel}
                  disabled={saving}
                  onChange={() => set(alterarBloco(edit, blocks, id, { visivel: !visivel }))}
                />
                {label(id)}
              </label>
              {(["subir", "descer"] as const).map((direction) => {
                const up = direction === "subir";
                return (
                  <Botao
                    key={direction}
                    variante="texto"
                    className="botao-icone"
                    aria-label={(up ? "Subir " : "Descer ") + label(id)}
                    aria-disabled={saving || (up ? i === 0 : i === options.length - 1)}
                    onClick={() => {
                      set(moverBloco(edit, blocks, id, direction));
                      announce(
                        label(id) +
                          " na posição " +
                          (up ? i : i + 2) +
                          " de " +
                          options.length +
                          ".",
                      );
                    }}
                  >
                    <span aria-hidden="true">{up ? "↑" : "↓"}</span>
                  </Botao>
                );
              })}
            </li>
          ))}
        </ol>
        <span className="leitor" role="status">
          {message}
        </span>
        {error && <p role="alert">{error}</p>}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="contorno" disabled={saving} onClick={() => dialog.current?.close()}>
          Cancelar
        </Botao>
        <Botao variante="horizonte" carregando={saving} onClick={save}>
          Salvar
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}

function Priorities({ open, timezone }: { open: Open; timezone: Fuso }) {
  const client = useCliente();
  const tasks = useConsulta("tarefasDoSeuDia", {
    validar: (v) => respostaTarefasDoSeuDia.parse(v),
  });
  const schedule = useItensDaAgendaDoSeuDia();
  const now = client.relogio.agora();
  const today = diaCivilDe(now, timezone);
  const chosen = selecionarPrioridadesDoDia(
    [
      ...(tasks.dados?.tarefas ?? []).flatMap((t) =>
        t.due_on
          ? [
              {
                id: t.id,
                registro: `tarefa:${t.id}`,
                titulo: t.title,
                dia: diaCivil(t.due_on),
                hora: t.due_time,
                origem: "Tarefa",
                selecionar: () => open("tarefa", t.id),
              },
            ]
          : [],
      ),
      ...schedule.itens,
    ],
    now,
    timezone,
  );
  return (
    <section className="priorities" aria-label="Seu dia">
      <h2>Seu dia</h2>
      {chosen.map((item) => (
        <button type="button" key={item.registro} onClick={item.selecionar}>
          <small>
            {item.dia < today
              ? "Em atraso"
              : item.dia > today
                ? item.dia.slice(5).split("-").reverse().join("/")
                : (item.hora ?? "Hoje")}{" "}
            · {item.origem}
          </small>
          <strong>{item.titulo}</strong>
        </button>
      ))}
      {tasks.erro || schedule.erro ? (
        <p>Parte do dia não foi carregada.</p>
      ) : (
        !chosen.length && (
          <p>
            {!tasks.dados || schedule.carregando
              ? "Lendo o dia…"
              : "Sem prazos ou compromissos próximos."}
          </p>
        )
      )}
    </section>
  );
}

function ListBlock({
  id,
  open,
  go,
}: {
  id: "estudos" | "notas" | "tarefas";
  open: Open;
  go: (area: Area) => void;
}) {
  const tasks = useConsulta("tarefasDeHoje", {
    ligada: id === "tarefas",
    validar: (v) => respostaTarefasDeHoje.parse(v),
  });
  const courses = useConsulta<{ items: { id: string; state: string }[] }>("cursos", {
    ligada: id === "estudos",
  });
  const notes = useConsulta("notas", {
    ligada: id === "notas",
    validar: (v) => respostaNotas.parse(v),
  });
  const data = { tarefas: tasks, estudos: courses, notas: notes }[id];
  const rows =
    id === "tarefas"
      ? tasks.dados?.tarefas
          .filter((t) => t.status !== "done" && t.status !== "cancelled")
          .slice(0, 3)
          .map((t) => ({
            id: t.id,
            name: t.title,
            detail: t.atrasada ? "Em atraso" : (t.due_time ?? t.source?.name ?? ""),
          }))
      : id === "notas"
        ? notes.dados?.items
            .filter((n) => !n.archived)
            .sort((a, b) => b.changed_at.localeCompare(a.changed_at))
            .slice(0, 3)
            .map((n) => ({
              id: n.id,
              name: n.title || n.first_line || "Sem título",
              detail: n.notebook_name ?? "",
            }))
        : courses.dados?.items.slice(0, 3).map((row) => {
            const course = estadoDoCurso.parse(JSON.parse(row.state));
            const lessons = course.subjects.flatMap((s) => s.lessons);
            return {
              id: row.id,
              name: course.name,
              detail: lessons.length
                ? `${lessons.filter((l) => l.completed).length} de ${lessons.length} aulas`
                : "",
            };
          });
  const action = () => go(id);
  const type = { tarefas: "tarefa", notas: "nota", estudos: "curso" }[id];
  return (
    <Bloco
      titulo={label(id)}
      icone={id === "tarefas" ? "tarefas" : id === "notas" ? "nota" : "capelo"}
      acao={
        <Botao
          variante="texto"
          className="botao-icone"
          aria-label={`Ver ${titulos[id].toLowerCase()}`}
          onClick={action}
        >
          <Icone nome="seta-diagonal" tamanho={17} />
        </Botao>
      }
    >
      {data.erro ? (
        <Botao variante="texto" onClick={id === "notas" ? action : data.tentarDeNovo}>
          {id === "notas" ? "Conferir pasta em Notas" : "Tentar de novo"}
        </Botao>
      ) : !rows ? (
        <p>Lendo…</p>
      ) : rows.length ? (
        <ul className="overview-list">
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" onClick={() => open(type, row.id)}>
                <span>{row.name}</span>
                {row.detail && <small>{row.detail}</small>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          {id === "notas"
            ? "Nenhuma nota recente."
            : id === "estudos"
              ? "Nenhum curso ainda."
              : "Sem tarefas abertas para hoje."}
        </p>
      )}
    </Bloco>
  );
}

export function Dashboard({
  remindBackup,
  cover,
  projects,
  agenda,
  studies,
  library,
  timezone,
  go,
  open,
  capture,
  search,
}: {
  remindBackup: boolean;
  cover: string | undefined;
  projects: boolean;
  agenda: boolean;
  studies: boolean;
  library: boolean;
  timezone: Fuso;
  go: (area: Area) => void;
  open: Open;
  capture: (trigger: HTMLElement) => void;
  search: (trigger: HTMLElement) => void;
}) {
  const query = useConsulta<Saved>("perfisDoPainel", { mudaComDia: false });
  const [editing, edit] = useState<{
    trigger: HTMLElement;
    initial: EstadoDosPerfis;
    snapshot: Saved;
  }>();
  const available = definitions.filter((b) =>
    b.id === "agenda"
      ? agenda
      : b.id === "projetos"
        ? projects
        : b.id === "estudos"
          ? studies
          : b.id !== "biblioteca" || library,
  );
  const client = useCliente();
  let state = defaults;
  let invalid = false;
  try {
    if (query.dados?.state) state = lerPerfis(query.dados.state);
  } catch {
    invalid = true;
  }
  const visible = blocosVisiveis(selected(state), available);
  const date = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: timezone,
  }).format(new Date(client.relogio.agora()));
  return (
    <main id="painel" className="casca-conteudo">
      <div className="painel-local">
        {cover && <img className="painel-gravura" src={cover} alt="" />}
        <header className="overview-top">
          <h1 tabIndex={-1}>Painel</h1>
          <span>{date}</span>
          {remindBackup && (
            <Botao
              className="start-reminder"
              variante="texto"
              onClick={() => go("ajustes")}
              aria-label="Configurar cópia de segurança"
              title="Configurar cópia de segurança"
            >
              <Icone nome="protecao" tamanho={17} />
              <span>Configurar cópia</span>
            </Botao>
          )}
          <div>
            <Botao
              variante="texto"
              aria-label="Organizar Painel"
              disabled={invalid || !query.dados}
              onClick={(e) => {
                if (query.dados)
                  edit({ trigger: e.currentTarget, initial: state, snapshot: query.dados });
              }}
            >
              <Icone nome="ajustes" />
              <span>Organizar</span>
            </Botao>
            <Botao variante="suave" onClick={(e) => search(e.currentTarget)}>
              <Icone nome="busca" tamanho={17} />
              Buscar
            </Botao>
            <Botao variante="horizonte" onClick={(e) => capture(e.currentTarget)}>
              <Icone nome="mais" tamanho={17} />
              Capturar
            </Botao>
          </div>
        </header>
        {invalid || query.erro ? (
          <p role="alert">
            Não foi possível ler a ordem.{" "}
            <Botao variante="texto" onClick={query.tentarDeNovo}>
              Tentar de novo
            </Botao>
          </p>
        ) : null}
        <Priorities timezone={timezone} open={open} />
        <div className="overview-grid">
          {visible.map(({ id }) => (
            <div data-block={id} key={id}>
              {id === "projetos" ? (
                <ProjetosDoPainel />
              ) : id === "agenda" ? (
                <Agenda />
              ) : id === "habitos" ? (
                <HabitosDoPainel />
              ) : id === "biblioteca" ? (
                <Reading />
              ) : id === "financas" ? (
                <FinanceOverview />
              ) : id === "estudos" || id === "notas" || id === "tarefas" ? (
                <ListBlock id={id} open={open} go={go} />
              ) : null}
            </div>
          ))}
        </div>
      </div>
      {editing && (
        <Customize
          {...editing}
          blocks={available}
          close={() => edit(undefined)}
          refresh={query.revalidar}
        />
      )}
    </main>
  );
}
