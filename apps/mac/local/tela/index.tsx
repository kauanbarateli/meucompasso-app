import {
  AgendaLocal,
  acaoDeReservarTempo,
  telaDaAgenda,
  useAgendaDisponivel,
} from "@app/agenda/interface";
import { AvisoNoEvento, avisoDaTarefa } from "@app/avisos/interface";
import { lerProduto } from "@app/base/produto";
import { fuso } from "@app/base/tempo";
import { Biblioteca } from "@app/biblioteca/interface";
import { AlterarNoClickUp, ComentarNoClickUp } from "@app/clickup/interface";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { ProvedorDoCliente, useConsulta } from "@app/cliente/interface";
import { capasDoMac, escolherExtratoDoMac, fotosDoMac } from "@app/cliente/mac";
import { gravuraDaConta } from "@app/conta/interface";
import {
  AcaoDaSessaoEmTarefas,
  EstudosNoMac,
  PropostaDeEstudos,
  projetoDaTarefaDeEstudo,
  TelaEstudos,
} from "@app/estudos/interface";
import { StatementOnMac, TelaFinancas, useStatementPicker } from "@app/financas/interface";
import { TelaHabitos } from "@app/habitos/interface";
import { CriarNotaRapida, TrechoDaNota } from "@app/notas/interface";
import {
  campoDoProjeto,
  ProjetosDoRegistro,
  ProjetosNoMac,
  TelaProjetos,
  useColunaLocal,
  verProjetoDaTarefa,
} from "@app/projetos/interface";
import { ListaDeTarefas, ProvedorDeTarefas } from "@app/tarefas/interface";
import { Icone } from "@app/ui";
import { Activity, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LocalIssue } from "../pagina/armazem.ts";
import { ids, relogio } from "../pagina/dados.ts";
import { AjustesLocais, useAjustes } from "./ajustes.tsx";
import { useNotifications } from "./avisos.tsx";
import { clickUpTools, hasClickUp } from "./clickup.tsx";
import { FimDaRestauracao } from "./copia.tsx";
import { type PortaDeCopia, useCopia } from "./copia-local.tsx";
import { type Area, MenuLocal, titulos } from "./menu.tsx";
import { NotasLocais } from "./notas.tsx";
import "@app/ui/estilos.css";
import "./tela.css";
import { FocusHabit, FoundEvent, useQuickActions } from "./busca.tsx";
import { useGlobalCapture } from "./capturas.tsx";
import { Dashboard } from "./painel.tsx";
import "./panorama.css";
import { FirstRun } from "./primeira-abertura.tsx";

declare global {
  interface Window {
    salvarAntesDeFechar?: () => Promise<boolean>;
  }
}

const problemas = {
  chave_perdida: "A chave que abre os dados deste Mac não foi encontrada.",
  banco_ilegivel: "Não foi possível ler os dados deste Mac.",
  versao_mais_nova: "Atualize o app para abrir estes dados.",
} satisfies Record<LocalIssue, string>;

type Entrada =
  { dados: PortaDeDados; falha?: never } | { falha: keyof typeof problemas; dados?: never };

// Não expõe uma mensagem técnica da ponte nem oferece recursos da casca com conta.
function portaLocal(porta: PortaDeDados): PortaDeDados {
  return {
    conta: porta.conta,
    ...(hasClickUp(porta) && { conectarPorChave: porta.conectarPorChave.bind(porta) }),
    consultar: (nome, parametros, opcoes) => porta.consultar(nome, parametros, opcoes),
    ...(porta.consultarComCorpo && { consultarComCorpo: porta.consultarComCorpo.bind(porta) }),
    async enviar(operacao) {
      if (operacao.command === "criarLivro" || operacao.command === "alterarObra") {
        const cover = operacao.changes.cover_id?.next;
        if (typeof cover === "number") await capasDoMac().guardar(cover);
      }
      const projeto =
        operacao.command.includes("Projeto") ||
        ["vincularTarefa", "vincularRegistro", "desvincularRegistro", "refazerVinculo"].includes(
          operacao.command,
        );
      const agenda = /Evento|Reserva|Ocorrencia/.test(operacao.command);
      if (
        operacao.command.endsWith("ClickUp") ||
        (!agenda && !projeto && !operacao.command.includes("Tarefa"))
      )
        return porta.enviar(operacao);
      try {
        const recibo = await porta.enviar(operacao);
        if (recibo.result === "applied") return recibo;
        if (agenda)
          return {
            ...recibo,
            message: "Não foi salvo. Confira os dados da agenda e tente de novo.",
          };
        if (projeto)
          return { ...recibo, message: "Não foi salvo. Confira o projeto e tente de novo." };
        return { ...recibo, message: "Não foi salvo. Confira a tarefa atualizada." };
      } catch (erro) {
        if (agenda && erro instanceof FalhaDeDados)
          throw new FalhaDeDados(erro.codigo, "Não foi salvo. Tente de novo.");
        throw new FalhaDeDados("gravacao_local", "Não foi salvo. Tente de novo.");
      }
    },
  };
}

function areaLocal(destino: string): destino is Area {
  return Object.hasOwn(titulos, destino);
}

function focar(area: Area) {
  document.querySelector<HTMLElement>(`#${area} h1`)?.focus();
}

function Moldura({ porta, copia }: { porta: PortaDeDados; copia: PortaDeCopia | undefined }) {
  const [area, escolher] = useState<Area>("tarefas");
  const [abriuNotas, registrarNotas] = useState(false);
  const [navegou, marcar] = useState(false);
  const dados = useMemo(() => portaLocal(porta), [porta]);
  const ajustes = useAjustes(porta);
  const irPara = useCallback(
    (caminho: string) => {
      const destino = caminho.replace(/^\//, "");
      if (!areaLocal(destino)) return;
      if (destino === "notas") registrarNotas(true);
      if (destino === area) focar(area);
      else {
        marcar(true);
        escolher(destino);
      }
    },
    [area],
  );
  const navegacao = useMemo(() => ({ endereco: area, irPara }), [area, irPara]);
  useLayoutEffect(() => {
    document.title = titulos[area];
    if (navegou) focar(area);
  }, [area, navegou]);

  return (
    <ProvedorDoCliente dados={dados} ids={ids} relogio={relogio} navegacao={navegacao}>
      <Conteudo
        copia={copia}
        area={area}
        irPara={irPara}
        ajustes={ajustes}
        abriuNotas={abriuNotas}
      />
    </ProvedorDoCliente>
  );
}

type Origem = { tarefa: string } | { nota: string };
function observeClickUp(refresh: () => void) {
  window.addEventListener("casca:clickup", refresh);
  return () => window.removeEventListener("casca:clickup", refresh);
}
const acoesProjeto = [campoDoProjeto, { ...verProjetoDaTarefa, somenteConcluida: false }];
const TelaAgenda = telaDaAgenda.Tela;

const projectPhotos = (id: string) => fotosDoMac({ purpose: "capa_projeto", owner_id: id });

function BookProjects({ livro }: { livro: { id: string } }) {
  return <ProjetosDoRegistro tipo="livro" id={livro.id} />;
}

function VideoProjects({ obra }: { obra: { id: string; tipo: "series" | "film" } }) {
  return <ProjetosDoRegistro tipo={obra.tipo === "series" ? "serie" : "filme"} id={obra.id} />;
}

function Conteudo({
  copia,
  area,
  irPara,
  ajustes,
  abriuNotas,
}: {
  area: Area;
  irPara: (destino: Area) => void;
  ajustes: ReturnType<typeof useAjustes>;
  copia: PortaDeCopia | undefined;
  abriuNotas: boolean;
}) {
  const controle = useCopia(copia);
  const coluna = useColunaLocal();
  const cover = ajustes.valor?.capa.choice;
  const [photoChange, refreshPhoto] = useState({ id: "" });
  const agenda = useAgendaDisponivel();
  const [courseId, selectCourse] = useState<string>();
  const library = !!useConsulta("leituraAtual", { mudaComDia: false }).dados;
  const chooseStatement = useStatementPicker() ?? escolherExtratoDoMac;
  const studies = !!useConsulta("preferenciaDeEstudos", { mudaComDia: false }).dados;
  const timezone = fuso(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const acoes = useMemo(
    () => [
      ...(coluna ? acoesProjeto : []),
      { ...avisoDaTarefa, origens: ["clickup"] },
      ...(agenda ? [acaoDeReservarTempo] : []),
      ...(studies && coluna ? [projetoDaTarefaDeEstudo] : []),
    ],
    [agenda, coluna, studies],
  );
  const salvarNotas = useRef<(() => Promise<boolean>) | null>(null);
  const impedirSaida = useRef<(() => boolean) | null>(null);
  const captureGuard = useRef(false);
  const request = useRef(0);
  const [agendaVersion, reloadAgenda] = useState(0);
  const [original, setOriginal] = useState<{
    type: string;
    id: string;
    request: number;
    month?: string;
    day?: string;
    occurrence?: string;
  }>();
  const [reserva, lembrarReserva] = useState<{ tarefa: string; acionador: HTMLElement }>();
  useLayoutEffect(() => {
    window.salvarAntesDeFechar = async () => {
      if (captureGuard.current || impedirSaida.current?.()) return false;
      if (salvarNotas.current && !(await salvarNotas.current())) return false;
      // Uma edição da Agenda pode ter começado enquanto Notas gravava.
      return !captureGuard.current && !impedirSaida.current?.();
    };
    return () => {
      delete window.salvarAntesDeFechar;
    };
  }, []);
  const [projeto, selecionar] = useState<string | null>(null);
  const [origem, lembrar] = useState<Origem>();
  const [visita, visitar] = useState<{ alvo: Origem; foco: string; voltar: boolean }>();
  const [foco, retomar] = useState<string>();
  function menu(destino: Area) {
    setOriginal(undefined);
    selectCourse(undefined);
    lembrarReserva(undefined);
    selecionar(null);
    visitar(undefined);
    lembrar(undefined);
    retomar(undefined);
    irPara(destino);
  }
  function abrir(id: string | null, de?: Origem) {
    lembrarReserva(undefined);
    if (visita?.voltar && projeto === id) return voltar();
    retomar(id ? undefined : (projeto ?? undefined));
    selecionar(id);
    lembrar(de);
    visitar(undefined);
    irPara("projetos");
  }
  function sair(alvo: Origem, pasta?: string, volta = true) {
    visitar({ alvo, foco: pasta ?? ("tarefa" in alvo ? alvo.tarefa : alvo.nota), voltar: volta });
    irPara("tarefa" in alvo ? "tarefas" : "notas");
  }
  function voltar() {
    retomar(visita?.foco);
    visitar(undefined);
    irPara("projetos");
  }
  const tarefa = visita && "tarefa" in visita.alvo ? visita.alvo.tarefa : undefined;
  const nota = visita && "nota" in visita.alvo ? visita.alvo.nota : undefined;
  function abrirTarefa(id: string, acionador: HTMLElement) {
    lembrarReserva({ tarefa: id, acionador });
    irPara("tarefas");
  }
  function voltarAReserva() {
    const alvo = reserva?.acionador;
    lembrarReserva(undefined);
    irPara("agenda");
    requestAnimationFrame(() => {
      if (alvo?.isConnected && alvo.getClientRects().length) alvo.focus();
    });
  }
  function openRecord(
    type: string,
    id: string,
    week?: string,
    month?: string,
    day?: string,
    occurrence?: string,
  ) {
    lembrarReserva(undefined);
    visitar(undefined);
    lembrar(undefined);
    retomar(undefined);
    setOriginal(undefined);
    if (type === "tarefa") sair({ tarefa: id }, undefined, false);
    if (type === "nota") sair({ nota: id }, undefined, false);
    if (type === "projeto") abrir(id);
    if (type === "contaapagar") {
      const url = new URL(location.href);
      url.searchParams.set("conta", id);
      history.replaceState(history.state, "", url);
      setOriginal({ type, id, request: ++request.current });
      irPara("financas");
    }
    if (type === "lancamento" && month) {
      setOriginal({ type, id, month, request: ++request.current });
      irPara("financas");
    }
    if (type === "obra" && library) {
      setOriginal({ type, id, request: ++request.current });
      irPara("biblioteca");
    }
    if (type === "curso") {
      selectCourse(id);
      irPara("estudos");
    }
    if (type === "habito") {
      setOriginal({ type, id, request: ++request.current });
      irPara("habitos");
    }
    if (type === "compromisso") {
      if (week) {
        const url = new URL(location.href);
        url.searchParams.set("semana", week);
        history.replaceState(history.state, "", url);
      }
      setOriginal({
        type,
        id,
        request: ++request.current,
        ...(day && { day }),
        ...(occurrence && { occurrence }),
      });
      reloadAgenda(request.current);
      irPara("agenda");
    }
  }
  const notices = useNotifications(openRecord, () => menu("ajustes"), !!controle.saida);
  const quick = useQuickActions(openRecord, captureGuard);
  useGlobalCapture(!!controle.saida);
  if (controle.saida) return <FimDaRestauracao saida={controle.saida} />;
  return (
    <AgendaLocal value={{ abrirTarefa, impedirSaida }}>
      <ProjetosNoMac
        value={{
          projeto,
          fotos: projectPhotos,
          photoChange,
          refreshPhoto,
          abrir,
          foco,
          tarefa: (id, pasta) => sair({ tarefa: id }, pasta),
          nota: (id) => sair({ nota: id }),
          obra: (id) => openRecord("obra", id),
          retorno: origem
            ? {
                rotulo: "tarefa" in origem ? "Voltar à tarefa" : "Voltar à nota",
                voltar: () => sair(origem, undefined, false),
              }
            : undefined,
        }}
      >
        <div className="tarefas-locais">
          {notices.dialog}
          {quick.dialog}
          <MenuLocal
            lembrete={controle.lembrete}
            search={quick.search}
            capture={quick.capture}
            notices={notices}
            area={area}
            formato={ajustes.valor?.menu.format}
            irPara={menu}
            projetos={!!coluna}
            agenda={agenda}
            biblioteca={library}
            estudos={studies}
          />
          {area === "painel" && (
            <Dashboard
              remindBackup={!!controle.estado && !controle.estado.pasta}
              projects={!!coluna}
              agenda={agenda}
              studies={studies}
              library={library}
              timezone={timezone}
              go={menu}
              open={openRecord}
              search={quick.search}
              capture={quick.capture}
              cover={cover && cover !== "sem_imagem" ? gravuraDaConta(cover) : undefined}
            />
          )}
          {/* Suspende os atalhos de Tarefas sem perder a visualização e os filtros. */}
          <Activity mode={area === "tarefas" ? "visible" : "hidden"}>
            <main id="tarefas" className="casca-conteudo">
              <EstudosNoMac value={{ abrirProjeto: abrir }}>
                <ProvedorDeTarefas
                  semConta
                  colunaExtra={coluna}
                  acoesExtras={acoes.length ? acoes : undefined}
                >
                  <ListaDeTarefas
                    observarAlteracoes={observeClickUp}
                    acoesDaBarra={clickUpTools}
                    acoesDaOrigem={(task, refresh, target) =>
                      studies && task.source?.id === "estudos" ? (
                        <AcaoDaSessaoEmTarefas
                          id={task.id}
                          fuso={timezone}
                          aoMudar={refresh}
                          aoFechar={target?.aoFechar}
                        />
                      ) : task.source?.id === "clickup" ? (
                        "outdated" in task.source && task.source.outdated === true ? (
                          <p role="status">Tarefa desatualizada. Confira a conexão em Ajustes.</p>
                        ) : (
                          <>
                            <AlterarNoClickUp tarefa={task} aoMudar={refresh} destino={target} />
                            {!target && <ComentarNoClickUp tarefa={task} />}
                          </>
                        )
                      ) : null
                    }
                    vinculada={
                      reserva
                        ? { id: reserva.tarefa, aoFechar: voltarAReserva }
                        : tarefa
                          ? {
                              id: tarefa,
                              aoFechar: () => (visita?.voltar ? voltar() : visitar(undefined)),
                            }
                          : undefined
                    }
                  />
                </ProvedorDeTarefas>
              </EstudosNoMac>
            </main>
          </Activity>
          {abriuNotas && (
            <NotasLocais
              antesDeSair={salvarNotas}
              visivel={area === "notas"}
              projetos={!!coluna}
              nota={nota}
              openBook={library ? (id) => openRecord("obra", id) : undefined}
              voltar={visita?.voltar ? voltar : undefined}
            />
          )}
          {area === "projetos" && (
            <main
              id="projetos"
              className="casca-conteudo"
              onClickCapture={(event) => {
                // O registro de curso tem destino próprio, independente da pasta de Notas.
                if (!studies || !(event.target instanceof Element)) return;
                const href = event.target
                  .closest('a[href^="/estudos?curso="]')
                  ?.getAttribute("href");
                if (!href) return;
                const id = new URLSearchParams(href.slice(href.indexOf("?"))).get("curso");
                if (!id) return;
                event.preventDefault();
                event.stopPropagation();
                selectCourse(id);
                irPara("estudos");
              }}
            >
              {studies ? (
                <EstudosNoMac value={{ abrirProjeto: abrir }}>
                  <TelaProjetos Proposta={PropostaDeEstudos} />
                </EstudosNoMac>
              ) : (
                <TelaProjetos />
              )}
            </main>
          )}
          {(area === "agenda" || reserva) && (
            <Activity mode={area === "agenda" ? "visible" : "hidden"}>
              <main id="agenda" className="casca-conteudo">
                <TelaAgenda key={agendaVersion} noEvento={AvisoNoEvento} />
                {original?.type === "compromisso" && (
                  <FoundEvent
                    key={original.request}
                    day={original.day}
                    occurrence={original.occurrence}
                    id={original.id}
                    close={() => {
                      setOriginal(undefined);
                      focar("agenda");
                    }}
                  />
                )}
              </main>
            </Activity>
          )}
          {area === "habitos" && (
            <main id="habitos" className="casca-conteudo">
              <TelaHabitos
                key={original?.type === "habito" ? original.request : "habitos"}
                semConta
              />
              {original?.type === "habito" && (
                <FocusHabit key={`focus-${original.request}`} id={original.id} />
              )}
            </main>
          )}
          {area === "estudos" && (
            <EstudosNoMac value={{ abrirProjeto: abrir }}>
              <TelaEstudos fuso={timezone} courseId={courseId} />
            </EstudosNoMac>
          )}
          {area === "biblioteca" && library && (
            <main
              id="biblioteca"
              className="casca-conteudo"
              onClickCapture={(event) => {
                if (!(event.target instanceof Element)) return;
                if (event.target.closest('a[href="/notas"]')) {
                  event.preventDefault();
                  event.stopPropagation();
                  menu("notas");
                  return;
                }
                const link = event.target.closest('a[href^="/notas?nota="]');
                const id =
                  link &&
                  new URL(link.getAttribute("href") ?? "", location.href).searchParams.get("nota");
                if (!id) return;
                event.preventDefault();
                event.stopPropagation();
                sair({ nota: id }, undefined, false);
              }}
            >
              <Biblioteca
                key={original?.type === "obra" ? original.request : "estante"}
                requestedId={original?.type === "obra" ? original.id : undefined}
                semConta
                noLivro={coluna ? BookProjects : undefined}
                noVideo={coluna ? VideoProjects : undefined}
                criarNota={CriarNotaRapida}
                trechoDaNota={TrechoDaNota}
              />
            </main>
          )}
          {area === "financas" && (
            <main id="financas" className="casca-conteudo">
              <StatementOnMac value={chooseStatement}>
                <TelaFinancas
                  key={
                    original?.type === "lancamento" || original?.type === "contaapagar"
                      ? original.request
                      : "resumo"
                  }
                  requested={
                    original?.type === "lancamento" && original.month
                      ? { id: original.id, mes: original.month }
                      : null
                  }
                />
              </StatementOnMac>
            </main>
          )}
          {area === "ajustes" && (
            <main id="ajustes" className="casca-conteudo">
              <AjustesLocais
                notices={notices.settings}
                {...ajustes}
                copia={copia}
                controle={controle}
              />
            </main>
          )}
        </div>
      </ProjetosNoMac>
    </AgendaLocal>
  );
}

export function TelaLocal(entrada: Entrada & { copia?: PortaDeCopia }) {
  if (entrada.falha)
    return (
      <main className="falha-local">
        <div role="alert">
          <Icone nome={entrada.falha === "chave_perdida" ? "chave" : "aviso"} />
          <h1>Não foi possível abrir {lerProduto().nomeCurto}</h1>
          <p>{problemas[entrada.falha]}</p>
        </div>
      </main>
    );
  const app = <Moldura porta={entrada.dados} copia={entrada.copia} />;
  return entrada.copia ? (
    <FirstRun data={entrada.dados} backup={entrada.copia}>
      {app}
    </FirstRun>
  ) : (
    app
  );
}
