"use client";

import type { Fuso } from "@app/base/tempo";
import {
  criarOperacao,
  FalhaDeDados,
  FalhaGuardadaNaFila,
  type Operacao,
} from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useDiaDeHoje,
  useJanelaAberta,
  useProtegerRascunho,
} from "@app/cliente/interface";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  BarraDeProgresso,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  Icone,
  Selecao,
  useCliqueAntesDaCarga,
} from "@app/ui";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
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
import { HabitoDoCurso } from "./lib/habito-no-curso.tsx";
import "./lib/estudos.css";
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
  fechar,
  children,
  temRascunho = false,
  ocupado = false,
}: {
  titulo: string;
  fechar: () => void;
  children: ReactNode;
  temRascunho?: boolean;
  ocupado?: boolean;
}) {
  const [confirmar, setConfirmar] = useState(false);
  const tentarFechar = () => {
    if (ocupado) return;
    if (temRascunho) setConfirmar(true);
    else fechar();
  };
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <Dialogo
      ref={ref}
      aria-label={titulo}
      className="estudos-janela"
      onCancel={(e) => {
        e.preventDefault();
        tentarFechar();
      }}
      onClose={fechar}
    >
      <header>
        <h2>{titulo}</h2>
        <Botao
          variante="texto"
          onClick={tentarFechar}
          aria-label="Fechar"
          className="dialogo-fechar"
        >
          <Icone nome="fechar" />
        </Botao>
      </header>
      {children}
      {titulo === "Novo curso" && (
        <Botao variante="texto" disabled={ocupado} onClick={tentarFechar}>
          Agora não
        </Botao>
      )}
      {confirmar && (
        <div role="alert">
          <p>Descartar as alterações?</p>
          <Botao variante="contorno" onClick={() => setConfirmar(false)}>
            Continuar editando
          </Botao>
          <Botao variante="contorno" onClick={fechar}>
            Descartar alterações
          </Botao>
        </div>
      )}
    </Dialogo>
  );
}

/** A mesma operação fica preparada enquanto uma resposta perdida puder ser reenviada. */
function useEnvioEstudos() {
  const cliente = useCliente();
  const anterior = useRef<{ chave: string; operacao: Operacao } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enviando = useRef(false);
  const [erro, setErro] = useState<string | null>(null);
  async function enviar(comando: Parameters<typeof criarOperacao>[0]): Promise<boolean> {
    if (enviando.current) return false;
    enviando.current = true;
    const chave = JSON.stringify(comando);
    const operacao =
      anterior.current?.chave === chave
        ? anterior.current.operacao
        : criarOperacao(comando, cliente);
    anterior.current = { chave, operacao };
    setOcupado(true);
    setErro(null);
    try {
      const recibo = await cliente.dados.enviar(operacao);
      anterior.current = null;
      if (recibo.result === "applied") return true;
      setErro(recibo.message ?? "Isto mudou em outro aparelho. Confira e tente novamente.");
      return false;
    } catch (falha) {
      if (falha instanceof FalhaGuardadaNaFila) {
        anterior.current = null;
        return true;
      }
      setErro(
        falha instanceof FalhaDeDados ? falha.message : "Não foi possível salvar. Tente novamente.",
      );
      return false;
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  }
  return { enviar, ocupado, erro };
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
  const idCampos = useId();
  const [cursoId] = useState(() => cliente.ids.novo());
  const [cadernoId] = useState(() => cliente.ids.novo());
  const [vinculoId] = useState(() => cliente.ids.novo());
  const [cadernoCriado, setCadernoCriado] = useState(false);
  const [nome, setNome] = useState(nomeInicial);
  const [criarCaderno, setCriarCaderno] = useState(true);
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
  useProtegerRascunho(nome !== nomeInicial || nomeCaderno !== nomeInicial || cadernoCriado);
  async function criar(e: FormEvent) {
    e.preventDefault();
    if ((criarCurso && !nome.trim()) || (criarCaderno && !nomeCaderno.trim())) return;
    if (!criarCurso) {
      if (!criarCaderno) {
        aoFechar();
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
      aoCriar(null);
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
      await lembrar(cursoId);
      aoCriar(cursoId);
    }
  }
  return (
    <Janela
      titulo="Novo curso"
      fechar={aoFechar}
      temRascunho={nome !== nomeInicial || nomeCaderno !== nomeInicial || cadernoCriado}
      ocupado={ocupado}
    >
      <form onSubmit={(e) => void criar(e)}>
        {projeto && (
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
        <div className="estudos-acoes">
          <Botao type="submit" disabled={ocupado}>
            Criar
          </Botao>
        </div>
      </form>
    </Janela>
  );
}

function JanelaDeProjeto({
  fechar,
  escolher,
  ocupado,
}: {
  fechar: () => void;
  escolher: (id: string) => void;
  ocupado: boolean;
}) {
  const consulta = useConsulta<{ items: { id: string; nome: string }[] }>("projetosParaEstudos", {
    mudaComDia: false,
  });
  return (
    <Janela titulo="Vincular projeto" fechar={fechar}>
      {!consulta.dados && !consulta.erro && <p role="status">Carregando projetos…</p>}
      {consulta.erro && (
        <p role="alert">
          {avisoSemServico(
            "Não foi possível carregar projetos. Conecte-se e tente novamente.",
            consulta.erro,
          )}
        </p>
      )}
      {consulta.dados?.items.length === 0 && <p>Não há projetos disponíveis.</p>}
      <ul>
        {consulta.dados?.items.map((projeto) => (
          <li key={projeto.id}>
            <Botao variante="contorno" disabled={ocupado} onClick={() => escolher(projeto.id)}>
              {projeto.nome}
            </Botao>
          </li>
        ))}
      </ul>
    </Janela>
  );
}

export function TelaEstudos({ fuso }: { fuso: Fuso | null }) {
  const cliente = useCliente();
  const idCampos = useId();
  const novoCurso = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(novoCurso, "novo-curso");
  const hojeDaConta = useDiaDeHoje(fuso);
  void hojeDaConta;
  const consulta = useConsulta<{ items: Linha[] }>("cursos", { mudaComDia: false });
  const preferencia = useConsulta<{ version: number; selected: string | null }>(
    "preferenciaDeEstudos",
    { mudaComDia: false },
  );
  const { enviar, ocupado, erro } = useEnvioEstudos();
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [marcando, setMarcando] = useState<{ aulaId: string; concluida: boolean } | null>(null);
  const janela = useJanelaAberta<
    "curso" | "materia" | "editar-materia" | "aulas" | "excluir" | "vincular"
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
  const leitura = linha
    ? (() => {
        try {
          return estadoDoCurso.safeParse(JSON.parse(linha.state));
        } catch {
          return null;
        }
      })()
    : null;
  const curso = leitura?.success ? leitura.data : null;
  useEffect(() => {
    const abrirCurso = () => {
      const url = new URL(location.href);
      const id = url.searchParams.get("curso");
      if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return;
      setSelecionado(id);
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
  }, [cliente]);
  useEffect(() => {
    const reler = () => void consulta.revalidar();
    window.addEventListener("estudos-atualizados", reler);
    return () => window.removeEventListener("estudos-atualizados", reler);
  }, [consulta.revalidar]);
  const originalDaMateria = curso?.subjects.find((item) => item.id === materiaEditada?.id);
  const edicaoSuja =
    !!materiaEditada && JSON.stringify(materiaEditada) !== JSON.stringify(originalDaMateria);
  useProtegerRascunho(
    (janela.aberta === "materia" && (nome.trim().length > 0 || assunto.trim().length > 0)) ||
      (janela.aberta === "editar-materia" && edicaoSuja),
  );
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
    if (guardarDesfazer) setDesfazer({ linha, anterior: linha.state });
    await consulta.revalidar();
    return true;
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
    janela.abrir("materia");
  }
  async function salvarMateria(e: FormEvent) {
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
      setNome("");
      setAssunto("");
      janela.fechar();
    }
  }
  async function salvarEdicao(e: FormEvent) {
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
      setMateriaEditada(null);
      janela.fechar();
    }
  }
  async function adicionarAulas(e: FormEvent) {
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
    if (await mudar({ ...curso, subjects })) janela.fechar();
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
  async function excluir() {
    if (!linha) return;
    if (
      await enviar({
        command: "excluirCurso",
        entity_id: linha.id,
        observed_version: linha.version,
        changes: { deleted: { seen: false, next: true } },
      })
    ) {
      janela.fechar();
      setSelecionado(linhas.find((item) => item.id !== linha.id)?.id ?? linha.id);
      setExcluido({ id: linha.id, version: linha.version + 1 });
      setAviso("Curso excluído. Projeto, caderno e notas continuam guardados.");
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
  const progresso =
    curso &&
    contagemDeAulas(
      curso.subjects.map((materia) =>
        materia.lessons.map((aula) => ({ concluida: aula.completed })),
      ),
    );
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
  return (
    <main className="estudos">
      <header className="estudos-cabecalho">
        <div>
          <h1>Estudos</h1>
          <p>{curso?.name ?? "Cursos e matérias"}</p>
        </div>
        <AcaoDoCabecalho />
        <Botao
          ref={novoCurso}
          {...antesDaCarga}
          data-comando="estudos.novo"
          onClick={() => janela.abrir("curso")}
        >
          <Icone nome="mais" /> Novo curso
        </Botao>
      </header>
      {consulta.erro && (
        <p role="alert">
          {consulta.erro instanceof FalhaDeDados && consulta.erro.codigo === "sem_permissao"
            ? "Você não tem permissão para ver os cursos."
            : "Não foi possível carregar os cursos."}{" "}
          <Botao variante="texto" onClick={consulta.tentarDeNovo}>
            Tentar novamente
          </Botao>
        </p>
      )}
      {!consulta.dados && !consulta.erro && <p role="status">Carregando cursos…</p>}
      {consulta.dados && !linha && <p>Você ainda não criou um curso.</p>}
      {linha && !curso && <p role="alert">Não foi possível abrir este curso.</p>}
      {curso && linha && (
        <>
          {linhas.length > 1 && (
            <CampoEscolha
              id={`${idCampos}-curso-atual`}
              rotulo="Curso"
              value={linha.id}
              onChange={(e) => void escolherCurso(e.currentTarget.value)}
            >
              {linhas.map((item) => {
                let texto = "Curso";
                try {
                  texto = estadoDoCurso.parse(JSON.parse(item.state)).name;
                } catch {}
                return (
                  <option key={item.id} value={item.id}>
                    {texto}
                  </option>
                );
              })}
            </CampoEscolha>
          )}
          <div className="estudos-colunas">
            <section className="bloco estudos-materias">
              <header className="bloco-cabecalho">
                <h2>Matérias</h2>
                {progresso && progresso.contam > 0 && (
                  <BarraDeProgresso
                    aria-label="Progresso do curso"
                    valor={progresso.concluidas}
                    total={progresso.contam}
                  />
                )}
                {progresso && (
                  <span>
                    {progresso.contam
                      ? `${progresso.concluidas} de ${progresso.contam} aulas · ${progresso.porcentagem}%`
                      : "Sem aulas"}
                  </span>
                )}
              </header>
              {!curso.subjects.length && <p>Adicione uma matéria para começar.</p>}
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
                          janela.abrir("editar-materia");
                        }}
                      >
                        Editar
                      </Botao>
                    </div>
                    <p>{materia.subject}</p>
                    <p>
                      {materia.status === "a_comecar"
                        ? "A começar"
                        : materia.status === "em_andamento"
                          ? "Em andamento"
                          : "Concluída"}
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
                    <p>
                      {p.contam
                        ? `${p.concluidas} de ${p.contam} aulas · ${p.porcentagem}%`
                        : "Sem aulas"}
                    </p>
                    <ul>
                      {materia.lessons.map((aula) => {
                        // A caixa mostra o que a pessoa acabou de escolher enquanto o serviço responde.
                        const marcada =
                          marcando?.aulaId === aula.id ? marcando.concluida : aula.completed;
                        return (
                          <li key={aula.id}>
                            <Selecao
                              rotulo={`${aula.name} · ${aula.minutes} min`}
                              aria-label={`${marcada ? "Reabrir" : "Concluir"} ${aula.name}`}
                              checked={marcada}
                              disabled={ocupado}
                              onChange={(e) =>
                                void concluir(materia.id, aula.id, e.currentTarget.checked)
                              }
                            />
                          </li>
                        );
                      })}
                    </ul>
                    <div className="estudos-materia-acoes">
                      <PlanoDaMateria
                        cursoId={linha.id}
                        cursoNome={curso.name}
                        materia={materia}
                        fuso={fuso}
                      />
                      <SessoesAvulsasDaMateria curso={linha.id} materia={materia.id} fuso={fuso} />
                      <Botao
                        variante="contorno"
                        aria-label={`Adicionar aulas a ${materia.name}`}
                        onClick={() => {
                          setMateriaId(materia.id);
                          setQuantidade("1");
                          idsDasAulas.current = [];
                          janela.abrir("aulas");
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
              <aside className="bloco estudos-resumo">
                <h2>{curso.name}</h2>
                {curso.project_id && (
                  <Botao variante="texto" onClick={() => cliente.navegacao.irPara("/projetos")}>
                    Ver projeto
                  </Botao>
                )}
                {!curso.project_id && (
                  <Botao variante="texto" onClick={() => janela.abrir("vincular")}>
                    Vincular a projeto
                  </Botao>
                )}
                <HabitoDoCurso key={linha.id} curso={linha.id} />
                <Botao variante="contorno" onClick={() => janela.abrir("excluir")}>
                  Excluir curso
                </Botao>
              </aside>
              <BlocosDoCurso
                key={linha.id}
                id={linha.id}
                curso={curso}
                fuso={fuso}
                prova={prova}
                ocupado={ocupado || marcando !== null}
                concluirAula={(materia, aula) => void concluir(materia, aula, true)}
              />
            </div>
          </div>
        </>
      )}
      {aviso && (
        <p role="status">
          {aviso}{" "}
          {excluido && (
            <Botao variante="texto" onClick={() => void restaurarCurso()}>
              Desfazer
            </Botao>
          )}
        </p>
      )}
      {erro && <p role="alert">{erro}</p>}
      {desfazer && (
        <p role="status">
          Aula atualizada.{" "}
          <Botao variante="texto" onClick={() => void desfazerAula()}>
            Desfazer
          </Botao>
        </p>
      )}
      {janela.montar((aberta, fechar) => (
        <>
          {aberta === "vincular" && curso && (
            <JanelaDeProjeto
              fechar={fechar}
              ocupado={ocupado}
              escolher={(id) => {
                void mudar({ ...curso, project_id: id }).then((feito) => {
                  if (feito) fechar();
                });
              }}
            />
          )}
          {aberta === "curso" && (
            <PropostaDeEstudos
              projeto={null}
              nomeInicial=""
              aoFechar={fechar}
              aoCriar={(id) => {
                if (id) void escolherCurso(id);
                fechar();
                void consulta.revalidar();
              }}
            />
          )}
          {aberta === "materia" && (
            <Janela
              titulo="Nova matéria"
              fechar={fechar}
              temRascunho={!!nome.trim() || !!assunto.trim()}
            >
              <form onSubmit={(e) => void salvarMateria(e)}>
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
                <Botao type="submit" disabled={ocupado}>
                  Salvar
                </Botao>
              </form>
            </Janela>
          )}
          {aberta === "editar-materia" && materiaEditada && (
            <Janela titulo="Editar matéria" fechar={fechar} temRascunho={edicaoSuja}>
              <form onSubmit={(e) => void salvarEdicao(e)}>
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
                {aviso && <p role="alert">{aviso}</p>}
                {erro && <p role="alert">{erro}</p>}
                <Botao type="submit" disabled={ocupado}>
                  Salvar
                </Botao>
              </form>
            </Janela>
          )}
          {aberta === "aulas" && (
            <Janela titulo="Adicionar aulas" fechar={fechar}>
              <form onSubmit={(e) => void adicionarAulas(e)}>
                <Campo
                  id={`${idCampos}-quantidade`}
                  rotulo="Quantidade"
                  type="number"
                  min={1}
                  max={100}
                  value={quantidade}
                  onChange={(e) => setQuantidade(e.currentTarget.value)}
                />
                <p>Cada aula começa com 30 minutos.</p>
                <Botao type="submit" disabled={ocupado}>
                  Adicionar
                </Botao>
              </form>
            </Janela>
          )}
          {aberta === "excluir" && (
            <Janela titulo="Excluir curso" fechar={fechar}>
              <p>O projeto, o caderno e as notas permanecem guardados.</p>
              {linha && <AvisoDoPlanoNaExclusao cursoId={linha.id} />}
              <Botao variante="contorno" onClick={fechar}>
                Cancelar
              </Botao>
              <Botao disabled={ocupado} onClick={() => void excluir()}>
                Excluir curso
              </Botao>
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
