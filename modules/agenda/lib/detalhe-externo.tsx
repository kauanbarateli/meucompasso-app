import { diaCivilDe, type Fuso, instante } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useHistoricoDoDialogo, useRevalidar } from "@app/cliente/interface";
import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
  Icone,
} from "@app/ui";
import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { respostaSemanaDaAgenda } from "../contrato.ts";
import { type Categoria, linkSeguroDaReuniao } from "../dominio.ts";
import { LimiteDaAcaoDoEvento, useAcoesDaAgenda } from "./acoes-registradas.tsx";
import { AlterarGoogle } from "./alterar-google.tsx";
import { CategoriaDoGoogle } from "./categoria-google.tsx";
import { useAgendaNoMac } from "./no-mac.tsx";
import type { HorarioDaSemana } from "./semana.ts";

const participante = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  response: z.string().nullable(),
});
type Evento = NonNullable<HorarioDaSemana["external"]>["sources"][number];
type Fonte = { id: string; nome: string; evento: Evento };
const respostas: Record<string, string> = {
  accepted: "Aceito",
  tentative: "Talvez",
  declined: "Recusado",
  needsAction: "Sem resposta",
};
const resposta = (valor: string | null) =>
  valor ? (respostas[valor] ?? "Sem resposta") : "Sem resposta";

export function DetalheExterno({
  ocorrencia,
  fuso,
  acionador,
  versao,
  aoAtualizar,
  aoFechar,
}: {
  ocorrencia: HorarioDaSemana;
  fuso: Fuso;
  acionador: HTMLElement;
  versao: number | undefined;
  aoAtualizar: () => void;
  aoFechar: () => void;
}) {
  const cliente = useCliente();
  const acoes = useAcoesDaAgenda();
  const revalidar = useRevalidar();
  const { dados } = cliente;
  const id = useId();
  const { semInternet } = useAgendaNoMac();
  const dialogo = useRef<HTMLDialogElement>(null);
  const disponivel = useRef(true);
  const destino = useRef<{ tela: string; parametro: string; id: string } | null>(null);
  useEffect(() => {
    disponivel.current = true;
    return () => {
      disponivel.current = false;
    };
  }, []);
  const [estado, setEstado] = useState<{
    fontes: Fonte[];
    falhou: boolean;
    escritaDisponivel?: boolean;
    semPermissao?: boolean;
  } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [todos, mostrarTodos] = useState(false);
  const [editando, setEditando] = useState<Evento[] | null>(null);
  const [categoria, setCategoria] = useState<Categoria>(ocorrencia.category);
  const [visto, setVisto] = useState<Categoria | null>(
    ocorrencia.external?.category_override ?? null,
  );
  const [versaoAtual, setVersaoAtual] = useState(versao ?? 1);
  const [salvando, setSalvando] = useState(false);
  const [erroCategoria, setErroCategoria] = useState<string | null>(null);
  const pendente = useRef<{ operacao: Operacao; categoria: Categoria } | null>(null);
  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef: dialogo,
    aoFechar: () => {
      disponivel.current = false;
      const escolhido = destino.current;
      destino.current = null;
      aoFechar();
      if (!escolhido) return;
      // A entrada do diálogo já saiu do histórico; só agora ela não desfaz a navegação.
      setTimeout(() => {
        cliente.navegacao.irPara(escolhido.tela);
        const url = new URL(location.href);
        url.searchParams.set(escolhido.parametro, escolhido.id);
        history.replaceState(history.state, "", url);
        dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
      });
    },
  });
  function coberta() {
    const sinal = cliente.segurarJanelas;
    return typeof sinal === "function" ? sinal() : Boolean(sinal);
  }
  function encerrar() {
    destino.current = null;
    if (!coberta()) disponivel.current = false;
    fechar();
  }
  function abrirDestino(escolhido: { tela: string; parametro: string; id: string }) {
    if (
      !disponivel.current ||
      !dialogo.current?.open ||
      dialogo.current.querySelector("dialog[open]") ||
      coberta()
    )
      return;
    destino.current = escolhido;
    disponivel.current = false;
    fechar();
  }
  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: tentativa pede uma nova leitura explícita.
  useEffect(() => {
    let vigente = true;
    let leitura = 0;
    async function conferir() {
      const numero = ++leitura;
      setEstado(null);
      try {
        const semana = respostaSemanaDaAgenda.parse(
          await dados.consultar(
            "semanaDaAgenda",
            { date: ocorrencia.original_date },
            semInternet ? undefined : { somenteServico: true },
          ),
        );
        const atual = semana.occurrences.find(
          (item) =>
            !("busy" in item) && item.external?.category_key === ocorrencia.external?.category_key,
        );
        const fontes = atual && !("busy" in atual) ? (atual.external?.sources ?? []) : [];
        if (vigente && numero === leitura)
          setEstado({
            fontes: fontes.map((fonte) => ({
              id: fonte.connection_id,
              nome: fonte.connection_label,
              evento: fonte,
            })),
            falhou: false,
            escritaDisponivel: semana.google_write_available === true,
          });
      } catch (erro) {
        if (vigente && numero === leitura)
          setEstado({
            fontes: [],
            falhou: true,
            semPermissao: erro instanceof FalhaDeDados && erro.codigo === "sem_permissao",
          });
      }
    }
    void conferir();
    window.addEventListener("focus", conferir);
    return () => {
      vigente = false;
      window.removeEventListener("focus", conferir);
    };
  }, [dados, ocorrencia, tentativa, semInternet]);
  async function enviarCategoria(item: { operacao: Operacao; categoria: Categoria }) {
    if (salvando) return;
    setSalvando(true);
    setErroCategoria(null);
    try {
      const recibo = await dados.enviar(item.operacao);
      pendente.current = null;
      if (recibo.result !== "applied") {
        setErroCategoria("A categoria mudou ou não pôde ser salva. Reabra para conferir.");
        aoAtualizar();
        return;
      }
      setCategoria(item.categoria);
      setVisto(item.categoria);
      if (recibo.version !== null) setVersaoAtual(recibo.version);
      revalidar(["agendaDoPainel", "agendaDoSeuDia"]);
      aoAtualizar();
    } catch {
      pendente.current = item;
      setErroCategoria("Não foi possível confirmar a categoria. Tente novamente.");
    } finally {
      setSalvando(false);
    }
  }

  function mudarCategoria(proxima: Categoria) {
    const externo = ocorrencia.external;
    if (!externo || salvando || pendente.current || semInternet) return;
    const operacao = criarOperacao(
      {
        command: "alterarPreferenciaGoogle",
        entity_id: dados.conta,
        observed_version: versaoAtual,
        changes: {
          category_change: {
            seen: null,
            next: { key: externo.category_key, category: proxima, seen: visto },
          },
        },
      },
      cliente,
    );
    void enviarCategoria({ operacao, categoria: proxima });
  }

  const principal = estado?.fontes[0]?.evento;
  const participantes = new Map<string, z.infer<typeof participante>>();
  for (const fonte of estado?.fontes ?? [])
    for (const pessoa of fonte.evento.attendees) {
      const chave = (pessoa.email ?? pessoa.name ?? "").toLowerCase();
      if (chave && !participantes.has(chave)) participantes.set(chave, pessoa);
    }
  const convidados = [...participantes.values()];
  const link =
    (estado?.fontes ?? [])
      .map((fonte) => linkSeguroDaReuniao(fonte.evento.meeting_url))
      .find(Boolean) ?? null;
  const local = (estado?.fontes ?? []).map((fonte) => fonte.evento.location).find(Boolean) ?? null;
  const formato = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: fuso,
  });
  const data = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", timeZone: fuso });
  const hora = new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: fuso,
  });
  const inicio = new Date(ocorrencia.starts_at);
  const fim = new Date(ocorrencia.ends_at);
  const mesmoDia =
    diaCivilDe(instante(ocorrencia.starts_at), fuso) ===
    diaCivilDe(instante(ocorrencia.ends_at), fuso);
  const intervalo =
    ocorrencia.schedule.time === null
      ? "Dia inteiro"
      : mesmoDia
        ? `${data.format(inicio)} · ${hora.format(inicio)} – ${hora.format(fim)}`
        : `${formato.format(inicio)} – ${formato.format(fim)}`;
  return (
    <Dialogo
      ref={dialogo}
      acionador={acionador}
      className="agenda-janela agenda-externa"
      aria-labelledby={`${id}-titulo`}
      onClose={finalizar}
      onCancel={(e) => {
        e.preventDefault();
        encerrar();
      }}
    >
      <DialogoCabecalho>
        <h2 id={`${id}-titulo`}>{principal?.title ?? "Compromisso conectado"}</h2>
        <Botao
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={encerrar}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        {!estado ? (
          <Esqueleto rotulo="Carregando compromisso…" />
        ) : principal ? (
          <div className="agenda-detalhe-externo">
            <p className="agenda-horario-externo">{intervalo}</p>
            {local && <p>{local}</p>}
            {estado.fontes.map((fonte) => (
              <p key={fonte.id}>
                <strong>Sua resposta: </strong>
                {resposta(fonte.evento.self_response)} · {fonte.nome}
              </p>
            ))}
            {convidados.length > 0 && (
              <div>
                <strong>Participantes</strong>
                <ul>
                  {(todos ? convidados : convidados.slice(0, 10)).map((p, indice) => (
                    // Listas recebidas podem repetir nome e endereço; a posição preserva as entradas.
                    // biome-ignore lint/suspicious/noArrayIndexKey: convidados sem identificador estável podem repetir dados.
                    <li key={`${p.email ?? "pessoa"}-${indice}`}>
                      {p.name ?? p.email}
                      {p.name && p.email ? ` · ${p.email}` : ""} · {resposta(p.response)}
                    </li>
                  ))}
                </ul>
                {convidados.length > 10 && !todos && (
                  <Botao variante="texto" onClick={() => mostrarTodos(true)}>
                    Ver todos
                  </Botao>
                )}
              </div>
            )}
            {estado.fontes.some((fonte) => fonte.evento.attendees_incomplete) && (
              <p>Lista de convidados incompleta</p>
            )}
            <CategoriaDoGoogle
              id={`${id}-categoria`}
              categoria={categoria}
              ocupada={salvando || Boolean(pendente.current)}
              fuso={fuso}
              aoMudar={mudarCategoria}
            />
            {erroCategoria && (
              <p role="alert">
                {erroCategoria}{" "}
                {pendente.current && (
                  <Botao
                    variante="texto"
                    onClick={() => pendente.current && void enviarCategoria(pendente.current)}
                  >
                    Tentar novamente
                  </Botao>
                )}
              </p>
            )}
            <p>
              <strong>Conta de origem: </strong>
              {estado.fontes.map((fonte) => fonte.nome).join(", ")}
            </p>
            {link && <p>Domínio: {link.dominio}</p>}
            {estado.falhou && <p role="status">Uma das contas não está disponível.</p>}
            {estado.escritaDisponivel &&
              (estado.fontes.some(
                ({ evento }) =>
                  evento.calendar_is_owner && (evento.organizer_self || evento.guests_can_modify),
              ) ? (
                <Botao
                  disabled={semInternet}
                  onClick={() => setEditando(estado.fontes.map((fonte) => fonte.evento))}
                >
                  Alterar no Google
                </Botao>
              ) : (
                <p>
                  Este evento não pode ser alterado: é necessário ter uma agenda própria e permissão
                  para mudar o evento.
                </p>
              ))}
          </div>
        ) : estado.falhou ? (
          <>
            <p role="alert">
              {estado.semPermissao
                ? "Seu acesso não permite ver este compromisso."
                : "Não foi possível carregar o compromisso."}
            </p>
            {!estado.semPermissao && (
              <Botao variante="texto" onClick={() => setTentativa((atual) => atual + 1)}>
                Tentar novamente
              </Botao>
            )}
          </>
        ) : (
          <p role="status">O compromisso não está mais disponível nas contas selecionadas.</p>
        )}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="texto" onClick={encerrar}>
          Voltar
        </Botao>
        {principal &&
          !ocorrencia.busy &&
          acoes.map(({ id: acaoId, Acao }) => (
            <LimiteDaAcaoDoEvento key={acaoId}>
              <Acao
                evento={{
                  id: ocorrencia.event_id,
                  inicio: ocorrencia.starts_at,
                  titulo: principal.title ?? "Sem título",
                  fontes: (estado?.fontes ?? []).flatMap(({ evento }) =>
                    evento.calendar_id && evento.occurrence_key
                      ? [{ calendario: evento.calendar_id, ocorrencia: evento.occurrence_key }]
                      : [],
                  ),
                  fontesCompletas: (estado?.fontes ?? []).every(({ evento }) =>
                    Boolean(evento.calendar_id && evento.occurrence_key),
                  ),
                  semInternet,
                  abrirDestino,
                }}
              />
            </LimiteDaAcaoDoEvento>
          ))}
        {link && (
          <a
            className="botao botao--principal"
            href={link.endereco}
            target="_blank"
            rel="noopener noreferrer"
          >
            Abrir reunião
          </a>
        )}
      </DialogoRodape>
      {editando && (
        <AlterarGoogle
          fontes={editando}
          original={ocorrencia.external?.original ?? null}
          data={ocorrencia.original_date}
          fuso={fuso}
          semRede={semInternet}
          aoFechar={() => setEditando(null)}
          aoMudar={aoAtualizar}
        />
      )}
    </Dialogo>
  );
}
