"use client";

import type { Fuso } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useDiaDeHoje,
  useJanelaAberta,
  useJanelaComRascunho,
} from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  BarraDeProgresso,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoRodape,
  focarTitulo,
  Icone,
  PerguntaDeDescarte,
  Selecao,
  useCliqueAntesDaCarga,
} from "@app/ui";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { z } from "zod";
import { estadoDoCurso } from "./contrato.ts";
import {
  contagemDeAulas,
  ID_DA_PREFERENCIA_DE_ESTUDOS,
  iconeDaMateria,
  proximaProva,
  situacaoSugerida,
} from "./dominio.ts";
import { BlocosDoCurso } from "./lib/blocos-do-curso.tsx";
import { useEnvioEstudos } from "./lib/envio.tsx";
import { CursosExcluidos } from "./lib/excluidas.tsx";
import { HabitoDoCurso } from "./lib/habito-no-curso.tsx";
import { useEstudosNoMac } from "./lib/no-mac.tsx";

export { EstudosNoMac } from "./lib/no-mac.tsx";

import "./lib/estudos.css";
import janelaDoLitoral from "./lib/janela.webp";
import { AvisoDoPlanoNaExclusao, PlanoDaMateria } from "./lib/plano-tela.tsx";
import { SessoesAvulsasDaMateria } from "./lib/sessao-tela.tsx";

type Estado = z.infer<typeof estadoDoCurso>;
type Linha = { id: string; version: number; state: string; deleted: boolean };
type Materia = Estado["subjects"][number];
const ICONES_DAS_MATERIAS = {
  book: "livro",
  type: "tarefas",
  palette: "aparencia",
  panels: "painel",
  graduation: "capelo",
} as const;

function Janela({
  titulo,
  fechar: aoFechar,
  children,
  ocupado = false,
  erro,
}: {
  titulo: string;
  fechar: () => void;
  children: (salvo: () => void, cancelar: () => void) => ReactNode;
  ocupado?: boolean;
  erro?: string | null;
}) {
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const alterado = useRef(false);
  const { fechar, finalizar, salvo, perguntando, continuarRef, continuar, descartar } =
    useJanelaComRascunho({
      dialogoRef,
      mudou: () => alterado.current,
      ocupado: () => ocupado,
      aoFechar,
    });
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  return (
    <Dialogo
      ref={dialogoRef}
      aria-label={titulo}
      className="estudos-janela"
      onCancel={(e) => {
        e.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <header>
        <h2>{titulo}</h2>
        <Botao variante="texto" onClick={fechar} aria-label="Fechar" className="dialogo-fechar">
          <Icone nome="fechar" />
        </Botao>
      </header>
      <div
        hidden={perguntando}
        inert={ocupado}
        onInputCapture={() => {
          alterado.current = true;
        }}
      >
        {erro && <p role="alert">{erro}</p>}
        {children(salvo, fechar)}
      </div>
      {ocupado && <p role="status">Salvando…</p>}
      {perguntando && (
        <PerguntaDeDescarte
          titulo="Descartar as alterações?"
          continuarRef={continuarRef}
          continuar={continuar}
          descartar={descartar}
        />
      )}
    </Dialogo>
  );
}

/** Identificadores nascem com a janela e são reaproveitados em toda tentativa. */
export function PropostaDeEstudos({
  projeto,
  nomeInicial,
  aoFechar,
  aoCriar,
}: {
  projeto: string | null;
  nomeInicial: string;
  aoFechar: () => void;
  aoCriar: (id: string | null) => void;
}) {
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const idCampos = useId();
  const [cursoId] = useState(() => cliente.ids.novo());
  const [cadernoId] = useState(() => cliente.ids.novo());
  const [vinculoId] = useState(() => cliente.ids.novo());
  const [cadernoCriado, setCadernoCriado] = useState(false);
  const [nome, setNome] = useState(nomeInicial);
  const [criarCaderno, setCriarCaderno] = useState(!local);
  const [criarCurso, setCriarCurso] = useState(true);
  const [nomeCaderno, setNomeCaderno] = useState(nomeInicial);
  const { enviar, ocupado, erro } = useEnvioEstudos();
  async function lembrar(id: string) {
    try {
      const preferencia = (await cliente.dados.consultar("preferenciaDeEstudos")) as {
        version: number;
        selected: string | null;
      };
      await cliente.dados.enviar(
        criarOperacao(
          {
            command: "selecionarCurso",
            entity_id: ID_DA_PREFERENCIA_DE_ESTUDOS,
            observed_version: preferencia.version,
            changes: { selected: { seen: preferencia.selected, next: id } },
          },
          cliente,
        ),
      );
    } catch {
      /* A escolha não impede a criação; o curso já está guardado. */
    }
  }
  const criado = useRef<{ id: string | null } | null>(null);
  const [lembrando, setLembrando] = useState(false);
  async function criar(e: FormEvent, salvo: () => void, cancelar: () => void) {
    e.preventDefault();
    if ((criarCurso && !nome.trim()) || (criarCaderno && !nomeCaderno.trim())) return;
    if (!criarCurso) {
      if (!criarCaderno) {
        cancelar();
        return;
      }
      if (!cadernoCriado) {
        if (
          !(await enviar({
            command: "criarCaderno",
            entity_id: cadernoId,
            observed_version: null,
            changes: { name: { next: nomeCaderno.trim() } },
          }))
        )
          return;
        setCadernoCriado(true);
      }
      if (
        projeto &&
        !(await enviar({
          command: "vincularRegistro",
          entity_id: vinculoId,
          observed_version: null,
          changes: {
            project: { next: projeto },
            kind: { next: "caderno" },
            target: { next: cadernoId },
          },
        }))
      )
        return;
      criado.current = { id: null };
      salvo();
      return;
    }
    const state = JSON.stringify({
      name: nome.trim(),
      project_id: projeto,
      notebook_id: criarCaderno ? cadernoId : null,
      subjects: [],
    });
    if (
      await enviar({
        command: "aceitarCurso",
        entity_id: cursoId,
        observed_version: null,
        changes: {
          state: { next: state },
          notebook_name: { next: criarCaderno ? nomeCaderno.trim() : null },
        },
      })
    ) {
      setLembrando(true);
      await lembrar(cursoId);
      criado.current = { id: cursoId };
      setLembrando(false);
      salvo();
    }
  }
  return (
    <Janela
      titulo="Novo curso"
      fechar={() => (criado.current ? aoCriar(criado.current.id) : aoFechar())}
      ocupado={ocupado || lembrando}
    >
      {(salvo, cancelar) => (
        <form onSubmit={(e) => void criar(e, salvo, cancelar)}>
          {projeto && !local && (
            <Selecao
              rotulo="Criar curso"
              checked={criarCurso}
              disabled={cadernoCriado}
              onChange={(e) => setCriarCurso(e.currentTarget.checked)}
            />
          )}
          {criarCurso && (
            <Campo
              id={`${idCampos}-curso`}
              rotulo="Nome do curso"
              value={nome}
              maxLength={200}
              onChange={(e) => setNome(e.currentTarget.value)}
              required
            />
          )}
          <Selecao
            rotulo="Criar caderno"
            checked={criarCaderno}
            disabled={cadernoCriado}
            onChange={(e) => setCriarCaderno(e.currentTarget.checked)}
          />
          {criarCaderno && (
            <Campo
              id={`${idCampos}-caderno`}
              rotulo="Nome do caderno"
              value={nomeCaderno}
              disabled={cadernoCriado}
              maxLength={80}
              onChange={(e) => setNomeCaderno(e.currentTarget.value)}
              required
            />
          )}
          {cadernoCriado && projeto && <p>O caderno foi criado; falta ligá-lo ao projeto.</p>}
          {erro && <p role="alert">{erro}</p>}
          <DialogoRodape>
            <Botao type="button" variante="texto" className="dialogo-cancelar" onClick={cancelar}>
              Agora não
            </Botao>
            <Botao type="submit" className="dialogo-salvar" disabled={ocupado}>
              Criar
            </Botao>
          </DialogoRodape>
        </form>
      )}
    </Janela>
  );
}

function JanelaDeProjeto({
  fechar,
  escolher,
  erro,
  ocupado,
}: {
  fechar: () => void;
  escolher: (id: string) => Promise<boolean>;
  erro: string | null;
  ocupado: boolean;
}) {
  const local = useEstudosNoMac();
  const consulta = useConsulta<{ items: { id: string; nome: string }[] }>("projetosParaEstudos", {
    mudaComDia: false,
  });
  return (
    <Janela titulo="Vincular projeto" fechar={fechar} ocupado={ocupado} erro={erro}>
      {(salvo, cancelar) => (
        <>
          {!consulta.dados && !consulta.erro && <p role="status">Carregando projetos…</p>}
          {consulta.erro && (
            <p role="alert">
              {local
                ? "Não foi possível ler os projetos. Feche e tente de novo."
                : avisoSemServico(
                    "Não foi possível carregar projetos. Conecte-se e tente novamente.",
                    consulta.erro,
                  )}
            </p>
          )}
          {consulta.dados?.items.length === 0 && <p>Não há projetos disponíveis.</p>}
          <ul className="estudos-projetos">
            {consulta.dados?.items.map((projeto) => (
              <li key={projeto.id}>
                <Botao
                  variante="contorno"
                  disabled={ocupado}
                  onClick={async () => {
                    if (await escolher(projeto.id)) salvo();
                  }}
                >
                  {projeto.nome}
                </Botao>
              </li>
            ))}
          </ul>
          <DialogoRodape>
            <Botao variante="texto" className="dialogo-cancelar" onClick={cancelar}>
              Cancelar
            </Botao>
          </DialogoRodape>
        </>
      )}
    </Janela>
  );
}

/** O resumo e o detalhe partilham a mesma leitura do curso. */
function resumir(linha: Linha) {
  let curso: Estado;
  try {
    curso = estadoDoCurso.parse(JSON.parse(linha.state));
  } catch {
    return null;
  }
  const aulas = curso.subjects.flatMap((materia) =>
    materia.lessons.map((aula) => ({ materia, aula })),
  );
  const indice = aulas.findIndex(({ aula }) => !aula.completed);
  const progresso = contagemDeAulas([aulas.map(({ aula }) => ({ concluida: aula.completed }))]);
  return { linha, curso, progresso, proxima: aulas[indice], numero: indice + 1 };
}

function textoDoProgresso(progresso: ReturnType<typeof contagemDeAulas>) {
  return progresso.contam
    ? `${progresso.concluidas} de ${progresso.contam} aulas · ${progresso.porcentagem}%`
    : "Sem aulas";
}

function Gravura() {
  // Janela, de Violet. O site empacota o endereço em src, o Mac entrega a URL.
  return (
    <span className="estudos-gravura">
      <img
        alt=""
        src={typeof janelaDoLitoral === "string" ? janelaDoLitoral : janelaDoLitoral.src}
      />
    </span>
  );
}

export function TelaEstudos({
  fuso,
  courseId,
}: {
  fuso: Fuso | null;
  courseId?: string | undefined;
}) {
  const [trash, showTrash] = useState(false);
  const trashButton = useRef<HTMLButtonElement>(null);
  const cliente = useCliente();
  const local = useEstudosNoMac();
  const idCampos = useId();
  const novoCurso = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(novoCurso, "novo-curso");
  useDiaDeHoje(fuso);
  const [detalhe, setDetalhe] = useState(!!courseId);
  const titulo = useRef<HTMLHeadingElement>(null);
  const focar = useRef(false);
  const [atualizando, setAtualizando] = useState(false);
  const consulta = useConsulta<{ items: Linha[] }>("cursos", { mudaComDia: false });
  const preferencia = useConsulta<{ version: number; selected: string | null }>(
    "preferenciaDeEstudos",
    { mudaComDia: false },
  );
  const { enviar, ocupado: enviando, erro, setErro } = useEnvioEstudos();
  const ocupado = enviando || atualizando;
  const [selecionado, setSelecionado] = useState<string | null>(courseId ?? null);
  const [marcando, setMarcando] = useState<{ aulaId: string; concluida: boolean } | null>(null);
  const janela = useJanelaAberta<
    "curso" | "renomear" | "materia" | "editar-materia" | "aulas" | "excluir" | "vincular"
  >();
  const [materiaId, setMateriaId] = useState<string | null>(null);
  const [materiaEditada, setMateriaEditada] = useState<Materia | null>(null);
  const [nome, setNome] = useState("");
  const [assunto, setAssunto] = useState("");
  const [quantidade, setQuantidade] = useState("1");
  const [materiaNovaId, setMateriaNovaId] = useState<string | null>(null);
  const idsDasAulas = useRef<string[]>([]);
  const [desfazer, setDesfazer] = useState<{ linha: Linha; anterior: string } | null>(null);
  const [aviso, setAviso] = useState("");
  const [excluido, setExcluido] = useState<{ id: string; version: number } | null>(null);
  const linhas = consulta.dados?.items ?? [];
  const resumos = useMemo(() => consulta.dados?.items.map(resumir) ?? [], [consulta.dados]);
  function temRegistroPendente() {
    if (!cliente.registroDeJanelas?.temTexto()) return false;
    setAviso("Termine de editar o registro antes de trocar de curso.");
    return true;
  }
  function abrir(tipo: NonNullable<typeof janela.aberta>) {
    if ((tipo === "curso" || tipo === "excluir") && temRegistroPendente()) return;
    setAviso("");
    setErro(null);
    janela.abrir(tipo);
  }
  const linha =
    linhas.find((item) => item.id === (selecionado ?? preferencia.dados?.selected)) ?? linhas[0];
  // A preferência só escolhe a primeira abertura; releituras não trocam o curso sob edição.
  useEffect(() => {
    if (selecionado !== null || !preferencia.dados || !consulta.dados) return;
    const preferido = preferencia.dados.selected;
    const inicial =
      consulta.dados.items.find((item) => item.id === preferido) ?? consulta.dados.items[0];
    if (inicial) setSelecionado((antes) => antes ?? inicial.id);
  }, [selecionado, preferencia.dados, consulta.dados]);
  async function escolherCurso(id: string) {
    setSelecionado(id);
    const anterior = preferencia.dados;
    if (!anterior || anterior.selected === id) return;
    try {
      await cliente.dados.enviar(
        criarOperacao(
          {
            command: "selecionarCurso",
            entity_id: ID_DA_PREFERENCIA_DE_ESTUDOS,
            observed_version: anterior.version,
            changes: { selected: { seen: anterior.selected, next: id } },
          },
          cliente,
        ),
      );
    } catch {
      /* O curso permanece aberto enquanto a escolha não chega ao serviço. */
    }
    await preferencia.revalidar();
  }
  const resumo = resumos.find((item) => item?.linha.id === linha?.id);
  const curso = resumo?.curso;
  const proxima = resumo?.proxima;
  const progresso = resumo?.progresso;
  const noCurso = detalhe && !!curso;
  function trocarVista(abrirDetalhe: boolean, id?: string) {
    if (id && id !== linha?.id) {
      if (temRegistroPendente()) return;
      setDesfazer(null);
      setErro(null);
      setAviso("");
      void escolherCurso(id);
    }
    focar.current = true;
    setDetalhe(abrirDetalhe);
  }
  useLayoutEffect(() => {
    if (
      !focar.current ||
      !titulo.current ||
      detalhe !== noCurso ||
      (noCurso && selecionado && selecionado !== linha?.id)
    )
      return;
    focar.current = false;
    titulo.current.closest("header")?.scrollIntoView({ block: "start" });
    focarTitulo(titulo.current);
  }, [detalhe, noCurso, linha?.id, selecionado]);
  useEffect(() => {
    if (local) return;
    const abrirCurso = () => {
      const url = new URL(location.href);
      const id = url.searchParams.get("curso");
      if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return;
      setSelecionado(id);
      setDetalhe(true);
      void (async () => {
        try {
          const escolha = (await cliente.dados.consultar("preferenciaDeEstudos")) as {
            version: number;
            selected: string | null;
          };
          if (escolha.selected !== id)
            await cliente.dados.enviar(
              criarOperacao(
                {
                  command: "selecionarCurso",
                  entity_id: ID_DA_PREFERENCIA_DE_ESTUDOS,
                  observed_version: escolha.version,
                  changes: { selected: { seen: escolha.selected, next: id } },
                },
                cliente,
              ),
            );
        } catch {
          /* Abrir o curso não depende de gravar a preferência. */
        }
      })();
      url.searchParams.delete("curso");
      history.replaceState(history.state, "", url);
    };
    abrirCurso();
    window.addEventListener("popstate", abrirCurso);
    return () => window.removeEventListener("popstate", abrirCurso);
  }, [cliente, local]);
  useEffect(() => {
    const reler = () => void consulta.revalidar();
    window.addEventListener("estudos-atualizados", reler);
    return () => window.removeEventListener("estudos-atualizados", reler);
  }, [consulta.revalidar]);
  async function mudar(proximo: Estado, guardarDesfazer = false) {
    if (!linha) return false;
    const state = JSON.stringify(proximo);
    setAviso("");
    if (!estadoDoCurso.safeParse(proximo).success) {
      setAviso("Confira os dados do curso.");
      return false;
    }
    if (
      !(await enviar({
        command: "editarCurso",
        entity_id: linha.id,
        observed_version: linha.version,
        changes: { state: { seen: linha.state, next: state } },
      }))
    )
      return false;
    setDesfazer(guardarDesfazer ? { linha, anterior: linha.state } : null);
    setAtualizando(true);
    try {
      await consulta.revalidar();
      return true;
    } finally {
      setAtualizando(false);
    }
  }
  async function desfazerAula() {
    if (!linha || !desfazer || linha.id !== desfazer.linha.id) return;
    if (
      await enviar({
        command: "editarCurso",
        entity_id: linha.id,
        observed_version: linha.version,
        changes: { state: { seen: linha.state, next: desfazer.anterior } },
      })
    ) {
      setDesfazer(null);
      await consulta.revalidar();
    }
  }
  function abrirMateria() {
    setNome("");
    setAssunto("");
    setMateriaNovaId(cliente.ids.novo());
    abrir("materia");
  }
  async function salvarMateria(e: FormEvent, salvo: () => void) {
    e.preventDefault();
    if (!curso || !nome.trim() || !materiaNovaId) return;
    const nova: Materia = {
      id: materiaNovaId,
      name: nome.trim(),
      subject: assunto.trim(),
      status: "a_comecar",
      icon: iconeDaMateria(materiaNovaId),
      exam_name: null,
      exam_on: null,
      lessons: [],
    };
    if (await mudar({ ...curso, subjects: [...curso.subjects, nova] })) {
      salvo();
    }
  }
  async function salvarEdicao(e: FormEvent, salvo: () => void) {
    e.preventDefault();
    if (!curso || !materiaEditada) return;
    if (
      await mudar({
        ...curso,
        subjects: curso.subjects.map((materia) =>
          materia.id === materiaEditada.id ? materiaEditada : materia,
        ),
      })
    ) {
      salvo();
    }
  }
  async function adicionarAulas(e: FormEvent, salvo: () => void) {
    e.preventDefault();
    if (!curso || !materiaId) return;
    const total = Number(quantidade);
    if (!Number.isSafeInteger(total) || total < 1 || total > 100) return;
    while (idsDasAulas.current.length < total) idsDasAulas.current.push(cliente.ids.novo());
    const subjects = curso.subjects.map((materia) =>
      materia.id !== materiaId
        ? materia
        : {
            ...materia,
            lessons: [
              ...materia.lessons,
              ...Array.from({ length: total }, (_, indice) => ({
                id: idsDasAulas.current[indice] as string,
                name: `Aula ${materia.lessons.length + indice + 1}`,
                minutes: 30,
                completed: false,
              })),
            ],
          },
    );
    if (await mudar({ ...curso, subjects })) salvo();
  }
  async function concluir(materiaId: string, aulaId: string, concluida: boolean) {
    if (!curso || marcando) return;
    const subjects = curso.subjects.map((materia) => {
      if (materia.id !== materiaId) return materia;
      const lessons = materia.lessons.map((aula) =>
        aula.id === aulaId ? { ...aula, completed: concluida } : aula,
      );
      return {
        ...materia,
        lessons,
        status: situacaoSugerida(lessons.map((aula) => ({ concluida: aula.completed }))),
      };
    });
    setMarcando({ aulaId, concluida });
    try {
      await mudar({ ...curso, subjects }, true);
    } finally {
      // Gravada, a releitura já traz a marca; recusada, a caixa volta ao que estava.
      setMarcando(null);
    }
  }
  async function excluir(salvo: () => void) {
    if (!linha) return;
    if (
      await enviar({
        command: "excluirCurso",
        entity_id: linha.id,
        observed_version: linha.version,
        changes: { deleted: { seen: false, next: true } },
      })
    ) {
      salvo();
      setDetalhe(false);
      setSelecionado(linhas.find((item) => item.id !== linha.id)?.id ?? linha.id);
      if (local) focar.current = true;
      setExcluido({ id: linha.id, version: linha.version + 1 });
      setAviso(
        local
          ? "Curso movido para Excluídas."
          : "Curso excluído. Projeto, caderno e notas continuam guardados.",
      );
      await consulta.revalidar();
      setSelecionado(consulta.ler()?.items.find((item) => item.id !== linha.id)?.id ?? null);
    }
  }
  async function restaurarCurso() {
    if (!excluido) return;
    if (
      await enviar({
        command: "restaurarCurso",
        entity_id: excluido.id,
        observed_version: excluido.version,
        changes: { deleted: { seen: true, next: false } },
      })
    ) {
      setSelecionado(excluido.id);
      setExcluido(null);
      setAviso("Curso restaurado.");
      await consulta.revalidar();
    }
  }
  const provas =
    curso?.subjects.flatMap((materia) =>
      materia.exam_name
        ? [
            {
              nome: materia.exam_name,
              data: materia.exam_on as import("@app/base/tempo").DiaCivil | null,
            },
          ]
        : [],
    ) ?? [];
  const prova = fuso ? proximaProva(provas, cliente.relogio.agora(), fuso) : null;
  const novo = (
    <Botao
      ref={novoCurso}
      {...antesDaCarga}
      data-comando="estudos.novo"
      onClick={() => abrir("curso")}
      variante={noCurso ? "texto" : "principal"}
    >
      <Icone nome="mais" /> Novo curso
    </Botao>
  );
  const caderno = local ? null : curso?.notebook_id;
  const abrirNotas = () =>
    cliente.navegacao.irPara(caderno ? `/notas?caderno=${caderno}` : "/notas");
  const semPermissao =
    consulta.erro instanceof FalhaDeDados && consulta.erro.codigo === "sem_permissao";
  if (local && trash)
    return (
      <CursosExcluidos
        refresh={consulta.revalidar}
        back={() => {
          showTrash(false);
          requestAnimationFrame(() => trashButton.current?.focus());
        }}
      />
    );
  return (
    <main
      className={local ? "estudos casca-conteudo" : "estudos"}
      id={local ? "estudos" : undefined}
    >
      <header className="estudos-cabecalho">
        <div className="estudos-titulo">
          {noCurso && (
            <Botao variante="texto" onClick={() => trocarVista(false)}>
              <Icone nome="voltar" /> Estudos
            </Botao>
          )}
          <h1 ref={titulo} tabIndex={local ? -1 : undefined}>
            {noCurso ? curso.name : "Estudos"}
          </h1>
          {noCurso && progresso && progresso.contam > 0 && (
            <p>
              {[proxima?.materia.name, textoDoProgresso(progresso)].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        {!local && <AcaoDoCabecalho />}
        {local && !noCurso && (
          <Botao
            variante="texto"
            ref={trashButton}
            disabled={ocupado}
            onClick={() => {
              setErro(null);
              setAviso("");
              setExcluido(null);
              showTrash(true);
            }}
          >
            Excluídas
          </Botao>
        )}
        {local && noCurso && (
          <Botao
            variante="texto"
            disabled={ocupado}
            onClick={() => {
              setNome(curso.name);
              abrir("renomear");
            }}
          >
            Renomear curso
          </Botao>
        )}
        {!noCurso
          ? novo
          : proxima && (
              <Botao
                aria-disabled={ocupado || !!marcando}
                onClick={() => void concluir(proxima.materia.id, proxima.aula.id, true)}
              >
                Concluir aula
              </Botao>
            )}
      </header>
      {aviso && !janela.aberta && (
        <p role="status">
          {aviso}{" "}
          {excluido && (
            <Botao variante="texto" onClick={() => void restaurarCurso()}>
              Desfazer
            </Botao>
          )}
        </p>
      )}
      {erro && !janela.aberta && <p role="alert">{erro}</p>}
      {desfazer && linha?.id === desfazer.linha.id && (
        <p role="status">
          Aula atualizada.{" "}
          <Botao variante="texto" onClick={() => void desfazerAula()}>
            Desfazer
          </Botao>
        </p>
      )}
      {consulta.erro && (
        <p role="alert">
          {local
            ? "Não foi possível ler os cursos."
            : semPermissao
              ? "Você não tem permissão para ver os cursos."
              : avisoSemServico(
                  "Sem internet. Confira a conexão e tente de novo.",
                  consulta.erro,
                )}{" "}
          <Botao variante="texto" onClick={consulta.tentarDeNovo}>
            Tentar novamente
          </Botao>
        </p>
      )}
      {!local && cliente.semInternet && consulta.dados && !consulta.erro && (
        <p role="status">{avisoSemServico("Sem internet. Você está vendo os cursos deste Mac.")}</p>
      )}
      {!consulta.dados && !consulta.erro && <p role="status">Carregando cursos…</p>}
      {consulta.dados && !linha && !consulta.erro && (
        <section className="estudos-destaque">
          <Gravura />
          <div>
            <h2>Você ainda não criou um curso.</h2>
          </div>
        </section>
      )}
      {linha && !curso && <p role="alert">Não foi possível abrir este curso.</p>}
      {linha && (
        <div className="estudos-colunas" data-detalhe={noCurso}>
          <div className="estudos-inicio">
            {curso && resumo && progresso && (
              <section className="estudos-destaque">
                <Gravura />
                <div>
                  {!noCurso && <small>{curso.name}</small>}
                  <h2>
                    {proxima?.aula.name ??
                      (progresso.contam
                        ? "Todas as aulas concluídas"
                        : curso.subjects.length
                          ? "Nenhuma aula cadastrada"
                          : "Nenhuma matéria cadastrada")}
                  </h2>
                  {proxima ? (
                    <p>
                      {noCurso
                        ? proxima.materia.subject ||
                          `${proxima.materia.name} · ${proxima.aula.minutes} min`
                        : `Aula ${resumo.numero} de ${progresso.contam} · ${proxima.materia.name}`}
                    </p>
                  ) : !noCurso && progresso.contam > 0 ? (
                    <p>{textoDoProgresso(progresso)}</p>
                  ) : null}
                  {noCurso ? (
                    <Botao variante="texto" onClick={abrirNotas}>
                      {caderno ? "Abrir caderno" : "Abrir Notas"} <Icone nome="seta" />
                    </Botao>
                  ) : (
                    <Botao variante="texto" onClick={() => trocarVista(true)}>
                      {proxima ? "Continuar aula" : "Abrir curso"} <Icone nome="seta" />
                    </Botao>
                  )}
                </div>
              </section>
            )}
            {!noCurso && (
              <section className="estudos-cursos">
                <h2>Meus cursos</h2>
                <ul>
                  {resumos.map((item, i) => {
                    if (!item) return <li key={linhas[i]?.id}>Curso indisponível.</li>;
                    const { curso, linha, progresso } = item;
                    return (
                      <li key={linha.id}>
                        <Botao
                          variante="texto"
                          aria-label={`Abrir curso ${curso.name}`}
                          onClick={() => trocarVista(true, linha.id)}
                        >
                          <Icone
                            nome={
                              curso.subjects[0]
                                ? ICONES_DAS_MATERIAS[curso.subjects[0].icon]
                                : "capelo"
                            }
                          />
                          <span>
                            {curso.name}
                            <small>
                              {progresso.contam ? textoDoProgresso(progresso) : "Ainda sem aulas"}
                            </small>
                          </span>
                          <Icone nome="avancar" />
                        </Botao>
                        {progresso.contam > 0 && (
                          <BarraDeProgresso
                            aria-label={`Progresso de ${curso.name}`}
                            valor={progresso.concluidas}
                            total={progresso.contam}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
          {curso && progresso && (
            <>
              <section className="estudos-materias">
                <header>
                  <h2>{noCurso ? "Matérias" : `Matérias de ${curso.name}`}</h2>
                  <span>{textoDoProgresso(progresso)}</span>
                  {progresso.contam > 0 && (
                    <BarraDeProgresso
                      aria-label="Progresso do curso"
                      valor={progresso.concluidas}
                      total={progresso.contam}
                    />
                  )}
                </header>

                {curso.subjects.map((materia) => {
                  const p = contagemDeAulas([
                    materia.lessons.map((aula) => ({ concluida: aula.completed })),
                  ]);
                  return (
                    <article key={materia.id}>
                      <div className="estudos-materia-topo">
                        <h3>
                          <span className="estudos-materia-icone">
                            <Icone nome={ICONES_DAS_MATERIAS[materia.icon]} />
                          </span>
                          {materia.name}
                        </h3>
                        <Botao
                          variante="texto"
                          aria-label={`Editar ${materia.name}`}
                          onClick={() => {
                            setMateriaEditada(structuredClone(materia));
                            abrir("editar-materia");
                          }}
                        >
                          Editar
                        </Botao>
                      </div>
                      {!noCurso && materia.subject && <p>{materia.subject}</p>}
                      <p>
                        {materia.status === "a_comecar"
                          ? "A começar"
                          : materia.status === "em_andamento"
                            ? "Em andamento"
                            : "Concluída"}{" "}
                        · {textoDoProgresso(p)}
                      </p>
                      {materia.exam_name && (
                        <p>
                          Prova: {materia.exam_name} · {materia.exam_on ?? "Sem data"}
                        </p>
                      )}
                      {p.contam > 0 && (
                        <div className="bloco-cabecalho">
                          <BarraDeProgresso
                            aria-label={`Progresso de ${materia.name}`}
                            valor={p.concluidas}
                            total={p.contam}
                          />
                        </div>
                      )}
                      {noCurso && (
                        <ul className="estudos-aulas">
                          {materia.lessons.map((aula, indice) => {
                            const marcada =
                              marcando?.aulaId === aula.id ? marcando.concluida : aula.completed;
                            return (
                              <li key={aula.id}>
                                <Selecao
                                  superficie="janela"
                                  rotulo={aula.name}
                                  conteudo={
                                    <>
                                      <span>
                                        {aula.name}
                                        <small>
                                          Aula {indice + 1} · {aula.minutes} min
                                        </small>
                                      </span>
                                      {proxima?.aula.id === aula.id && <span>Em curso</span>}
                                    </>
                                  }
                                  aria-label={`${marcada ? "Reabrir" : "Concluir"} ${aula.name}`}
                                  checked={marcada}
                                  aria-disabled={ocupado || !!marcando}
                                  onChange={(e) => {
                                    if (!ocupado)
                                      void concluir(materia.id, aula.id, e.currentTarget.checked);
                                  }}
                                />
                              </li>
                            );
                          })}
                        </ul>
                      )}
                      <div className="estudos-materia-acoes">
                        <PlanoDaMateria
                          cursoId={linha.id}
                          cursoNome={curso.name}
                          materia={materia}
                          fuso={fuso}
                        />
                        <SessoesAvulsasDaMateria
                          curso={linha.id}
                          materia={materia.id}
                          fuso={fuso}
                        />
                        <Botao
                          variante="contorno"
                          aria-label={`Adicionar aulas a ${materia.name}`}
                          onClick={() => {
                            setMateriaId(materia.id);
                            setQuantidade("1");
                            idsDasAulas.current = [];
                            abrir("aulas");
                          }}
                        >
                          Adicionar aulas
                        </Botao>
                      </div>
                    </article>
                  );
                })}
                <Botao variante="contorno" onClick={abrirMateria}>
                  Nova matéria
                </Botao>
              </section>
              <div className="estudos-lateral">
                <BlocosDoCurso
                  key={linha.id}
                  id={linha.id}
                  curso={curso}
                  fuso={fuso}
                  prova={prova}
                  ocupado={ocupado || marcando !== null}
                  concluirAula={(materia, aula) => void concluir(materia, aula, true)}
                />
                <aside className="estudos-resumo">
                  <h2>Materiais de apoio</h2>
                  <Botao variante="texto" onClick={abrirNotas}>
                    <Icone nome="nota" />
                    {caderno ? "Caderno do curso" : "Notas"}
                    <Icone nome="avancar" />
                  </Botao>
                  {curso.project_id && (
                    <Botao
                      variante="texto"
                      onClick={() =>
                        local && curso.project_id
                          ? local.abrirProjeto(curso.project_id)
                          : cliente.navegacao.irPara(`/projetos?projeto=${curso.project_id}`)
                      }
                    >
                      <Icone nome="pasta" />
                      Ver projeto
                      <Icone nome="avancar" />
                    </Botao>
                  )}
                  {!curso.project_id && (
                    <Botao variante="texto" onClick={() => abrir("vincular")}>
                      <Icone nome="pasta" />
                      Vincular a projeto
                      <Icone nome="mais" />
                    </Botao>
                  )}
                </aside>
                <aside className="estudos-ajustes">
                  <h2>{curso.name}</h2>
                  <HabitoDoCurso key={linha.id} curso={linha.id} />
                  {noCurso && novo}
                  <Botao variante="perigo" onClick={() => abrir("excluir")}>
                    Excluir curso
                  </Botao>
                </aside>
              </div>
            </>
          )}
        </div>
      )}
      {janela.montar((aberta, fechar) => (
        <>
          {aberta === "vincular" && curso && (
            <JanelaDeProjeto
              fechar={fechar}
              ocupado={ocupado}
              erro={erro}
              escolher={(id) => mudar({ ...curso, project_id: id })}
            />
          )}
          {aberta === "curso" && (
            <PropostaDeEstudos
              projeto={null}
              nomeInicial=""
              aoFechar={fechar}
              aoCriar={(id) => {
                if (id) {
                  void escolherCurso(id);
                  setDetalhe(true);
                  focar.current = true;
                }
                fechar();
                void consulta.revalidar();
              }}
            />
          )}
          {aberta === "renomear" && curso && (
            <Janela titulo="Renomear curso" fechar={fechar} ocupado={ocupado} erro={erro || aviso}>
              {(saved, cancel) => (
                <form
                  onSubmit={async (event) => {
                    event.preventDefault();
                    if (nome.trim() && (await mudar({ ...curso, name: nome.trim() }))) saved();
                  }}
                >
                  <Campo
                    id={`${idCampos}-nome`}
                    rotulo="Nome do curso"
                    value={nome}
                    maxLength={200}
                    onChange={(event) => setNome(event.currentTarget.value)}
                    required
                  />
                  <DialogoRodape>
                    <Botao
                      type="button"
                      variante="texto"
                      className="dialogo-cancelar"
                      onClick={cancel}
                    >
                      Cancelar
                    </Botao>
                    <Botao
                      type="submit"
                      disabled={ocupado || !nome.trim() || nome.trim() === curso.name}
                    >
                      Salvar
                    </Botao>
                  </DialogoRodape>
                </form>
              )}
            </Janela>
          )}
          {aberta === "materia" && (
            <Janela titulo="Nova matéria" fechar={fechar} ocupado={ocupado} erro={erro || aviso}>
              {(salvo, cancelar) => (
                <form onSubmit={(e) => void salvarMateria(e, salvo)}>
                  <Campo
                    id={`${idCampos}-materia`}
                    rotulo="Nome da matéria"
                    value={nome}
                    onChange={(e) => setNome(e.currentTarget.value)}
                    required
                  />
                  <Campo
                    id={`${idCampos}-assunto`}
                    rotulo="Assunto atual"
                    value={assunto}
                    onChange={(e) => setAssunto(e.currentTarget.value)}
                  />
                  <DialogoRodape>
                    <Botao variante="texto" className="dialogo-cancelar" onClick={cancelar}>
                      Cancelar
                    </Botao>
                    <Botao type="submit" disabled={ocupado}>
                      Salvar
                    </Botao>
                  </DialogoRodape>
                </form>
              )}
            </Janela>
          )}
          {aberta === "editar-materia" && materiaEditada && (
            <Janela titulo="Editar matéria" fechar={fechar} ocupado={ocupado} erro={erro || aviso}>
              {(salvo, cancelar) => (
                <form onSubmit={(e) => void salvarEdicao(e, salvo)}>
                  <Campo
                    id={`${idCampos}-materia`}
                    rotulo="Nome da matéria"
                    value={materiaEditada.name}
                    maxLength={200}
                    required
                    onChange={(e) =>
                      setMateriaEditada({ ...materiaEditada, name: e.currentTarget.value })
                    }
                  />
                  <Campo
                    id={`${idCampos}-assunto`}
                    rotulo="Assunto atual"
                    value={materiaEditada.subject}
                    maxLength={500}
                    onChange={(e) =>
                      setMateriaEditada({ ...materiaEditada, subject: e.currentTarget.value })
                    }
                  />
                  <CampoEscolha
                    id={`${idCampos}-situacao`}
                    rotulo="Situação"
                    value={materiaEditada.status}
                    onChange={(e) =>
                      setMateriaEditada({
                        ...materiaEditada,
                        status: e.currentTarget.value as Materia["status"],
                      })
                    }
                  >
                    <option value="a_comecar">A começar</option>
                    <option value="em_andamento">Em andamento</option>
                    <option value="concluida">Concluída</option>
                  </CampoEscolha>
                  <Campo
                    id={`${idCampos}-prova`}
                    rotulo="Nome da prova"
                    value={materiaEditada.exam_name ?? ""}
                    maxLength={200}
                    onChange={(e) =>
                      setMateriaEditada({
                        ...materiaEditada,
                        exam_name: e.currentTarget.value || null,
                      })
                    }
                  />
                  <Campo
                    id={`${idCampos}-dia`}
                    rotulo="Dia da prova"
                    type="date"
                    value={materiaEditada.exam_on ?? ""}
                    onChange={(e) =>
                      setMateriaEditada({
                        ...materiaEditada,
                        exam_on: e.currentTarget.value || null,
                      })
                    }
                  />
                  <h3>Aulas</h3>
                  {materiaEditada.lessons.map((aula, indice) => (
                    <fieldset key={aula.id}>
                      <legend>Aula {indice + 1}</legend>
                      <Campo
                        id={`${idCampos}-aula-nome${aula.id}`}
                        rotulo="Nome da aula"
                        value={aula.name}
                        maxLength={200}
                        required
                        onChange={(e) =>
                          setMateriaEditada({
                            ...materiaEditada,
                            lessons: materiaEditada.lessons.map((item) =>
                              item.id === aula.id ? { ...item, name: e.currentTarget.value } : item,
                            ),
                          })
                        }
                      />
                      <Campo
                        id={`${idCampos}-aula-minutos${aula.id}`}
                        rotulo="Duração em minutos"
                        type="number"
                        min={1}
                        max={1440}
                        required
                        value={aula.minutes}
                        onChange={(e) =>
                          setMateriaEditada({
                            ...materiaEditada,
                            lessons: materiaEditada.lessons.map((item) =>
                              item.id === aula.id
                                ? { ...item, minutes: Number(e.currentTarget.value) }
                                : item,
                            ),
                          })
                        }
                      />
                    </fieldset>
                  ))}
                  <DialogoRodape>
                    <Botao variante="texto" className="dialogo-cancelar" onClick={cancelar}>
                      Cancelar
                    </Botao>
                    <Botao type="submit" disabled={ocupado}>
                      Salvar
                    </Botao>
                  </DialogoRodape>
                </form>
              )}
            </Janela>
          )}
          {aberta === "aulas" && (
            <Janela titulo="Adicionar aulas" fechar={fechar} ocupado={ocupado} erro={erro || aviso}>
              {(salvo, cancelar) => (
                <form onSubmit={(e) => void adicionarAulas(e, salvo)}>
                  <Campo
                    id={`${idCampos}-quantidade`}
                    rotulo="Quantidade"
                    type="number"
                    min={1}
                    max={100}
                    value={quantidade}
                    onChange={(e) => setQuantidade(e.currentTarget.value)}
                  />
                  <p>30 minutos por aula.</p>
                  <DialogoRodape>
                    <Botao variante="texto" className="dialogo-cancelar" onClick={cancelar}>
                      Cancelar
                    </Botao>
                    <Botao type="submit" disabled={ocupado}>
                      Adicionar
                    </Botao>
                  </DialogoRodape>
                </form>
              )}
            </Janela>
          )}
          {aberta === "excluir" && (
            <Janela titulo="Excluir curso" fechar={fechar} ocupado={ocupado} erro={erro}>
              {(salvo, cancelar) => (
                <>
                  {local ? (
                    <p>
                      Você pode restaurar o curso em Excluídas. As sessões registradas ficam
                      guardadas.
                    </p>
                  ) : (
                    <p>O projeto, o caderno e as notas permanecem guardados.</p>
                  )}
                  {linha && <AvisoDoPlanoNaExclusao cursoId={linha.id} />}
                  <DialogoRodape>
                    <Botao variante="texto" className="dialogo-cancelar" onClick={cancelar}>
                      Cancelar
                    </Botao>
                    <Botao variante="perigo" disabled={ocupado} onClick={() => void excluir(salvo)}>
                      Excluir curso
                    </Botao>
                  </DialogoRodape>
                </>
              )}
            </Janela>
          )}
        </>
      ))}
    </main>
  );
}

export { AcaoDaSessaoEmTarefas } from "./lib/sessao-na-tarefa.tsx";

/** Campos da conversão de captura: as escolhas vêm da consulta da conta. */
function cursosDaCaptura(dados: unknown) {
  if (!dados || typeof dados !== "object" || !("items" in dados) || !Array.isArray(dados.items))
    return [];
  return dados.items.flatMap((linha: unknown) => {
    if (
      !linha ||
      typeof linha !== "object" ||
      !("id" in linha) ||
      !("state" in linha) ||
      typeof linha.id !== "string" ||
      typeof linha.state !== "string"
    )
      return [];
    try {
      const lido = estadoDoCurso.safeParse(JSON.parse(linha.state));
      return lido.success ? [{ id: linha.id, curso: lido.data }] : [];
    } catch {
      return [];
    }
  });
}
export const camposDaCapturaDeSessao = [
  {
    nome: "course_id",
    rotulo: "Curso",
    tipo: "escolha",
    obrigatorio: true,
    opcoes: {
      consulta: "cursos",
      montar: (dados: unknown) =>
        cursosDaCaptura(dados).map(({ id, curso }) => ({ valor: id, rotulo: curso.name })),
    },
  },
  {
    nome: "subject_id",
    rotulo: "Matéria",
    tipo: "escolha",
    obrigatorio: true,
    dependeDe: "course_id",
    opcoes: {
      consulta: "cursos",
      montar: (dados: unknown, valores: Readonly<Record<string, string>>) =>
        (
          cursosDaCaptura(dados).find(({ id }) => id === valores.course_id)?.curso.subjects ?? []
        ).map((materia) => ({ valor: materia.id, rotulo: materia.name })),
    },
  },
  { nome: "day", rotulo: "Dia do estudo", tipo: "data", obrigatorio: true },
  {
    nome: "minutes",
    rotulo: "Minutos",
    tipo: "numero",
    obrigatorio: true,
    inicial: () => "30",
    ler: (texto: string) =>
      /^\d+$/.test(texto) && Number.isSafeInteger(Number(texto)) && Number(texto) <= 10_000_000
        ? Number(texto)
        : null,
  },
  {
    nome: "confirmed",
    rotulo: "Mais de quatro horas: confirme os minutos",
    tipo: "escolha",
    obrigatorio: true,
    aparece: (valores: Readonly<Record<string, string>>) => Number(valores.minutes) > 240,
    opcoes: { montar: () => [{ valor: "sim", rotulo: "Conferi os minutos" }] },
  },
] as const;

export { ComProjetoDoEstudo, projetoDaTarefaDeEstudo } from "./lib/projeto-na-tarefa.tsx";
