/** A tela de Notas: cadernos e notas à esquerda, a nota aberta à direita. */

import { FalhaDeDados, FalhaGuardadaNaFila } from "@app/cliente/dados";
import {
  substituirEndereco,
  useCliente,
  useConsulta,
  useJanelaAberta,
  useProtegerRascunho,
  useRevalidar,
} from "@app/cliente/interface";
import { enviarLote, podeDesfazer, prepararLote } from "@app/cliente/lote";
import {
  AcaoDoCabecalho,
  avisoSemServico,
  Botao,
  CampoEscolha,
  Esqueleto,
  Icone,
  type NomeIcone,
  Selecao,
  servicoDesteMac,
  TelaEstado,
  tituloSemServico,
} from "@app/ui";
import { ConfirmarExclusao } from "@app/ui/confirmar-exclusao";
import { MenuDeContexto } from "@app/ui/menu-de-contexto";
import { BarraDeLote, contagemDoLote, useSelecaoMultipla } from "@app/ui/selecao-multipla";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { type NotaNaLista, respostaCadernos, respostaNota, respostaNotas } from "../contrato.ts";
import { escreverDocumento, lerDocumento, primeiraLinha } from "../dominio.ts";
import { ArquivoEmLeitura, type ArquivosLocais, type Previa } from "./arquivo-local.tsx";
import { excluirNota, restaurarNota, useComando } from "./comandos.ts";
import { Comparacao } from "./comparacao.tsx";
import { useEdicoes } from "./edicoes.ts";
import { Arquivadas, Excluidas } from "./guardadas.tsx";
import {
  type CadernoVisto,
  JanelaDeExclusao,
  JanelaDeNome,
  JanelaDeNotaRapida,
  JanelaDeTextoPorSalvar,
} from "./janelas.tsx";
import { type ExtraDaNota, NotaAberta, VoltaDaNota } from "./nota.tsx";
import type { Problema } from "./salvamento.ts";
import { quando, tituloNaLista } from "./textos.ts";

/** Todas, só as sem caderno, as guardadas à parte, ou o identificador de um caderno. */
type Filtro = "todas" | "quick" | "arquivadas" | "excluidas" | (string & {});
const GUARDADAS = new Set<Filtro>(["arquivadas", "excluidas"]);

type Janela =
  | { tipo: "rapida" }
  | { tipo: "novo" }
  | { tipo: "nao-salva" }
  | { tipo: "renomear" | "excluir"; caderno: CadernoVisto };

const ESTREITA = "(max-width: 719px)";
const observarLargura = (avisar: () => void) => {
  const consulta = window.matchMedia(ESTREITA);
  consulta.addEventListener("change", avisar);
  return () => consulta.removeEventListener("change", avisar);
};

/** O que a linha da lista diz no lugar da data enquanto a nota tem um problema. */
function alertaDaNota(problema: Problema | null | undefined) {
  if (!problema) return null;
  return problema.semConfirmacao ? "Sem confirmação" : "Não foi salvo";
}

function linhaDoRascunho(conteudo: string) {
  const lido = lerDocumento(conteudo);
  return "documento" in lido ? primeiraLinha(lido.documento) : "";
}

export function TelaNotas({
  fuso,
  extras = [],
  vinculada,
  voltarAoProjeto,
  arquivos,
}: {
  fuso?: string | undefined;
  extras?: readonly ExtraDaNota[];
  vinculada?: string | undefined;
  voltarAoProjeto?: (() => void) | undefined;
  arquivos?: ArquivosLocais;
}) {
  const { dados: porta, ids, relogio, semInternet, navegacao } = useCliente();
  const navegacaoAtual = useRef(navegacao);
  navegacaoAtual.current = navegacao;
  const destinoId = useId();
  const revalidar = useRevalidar();
  const cadernos = useConsulta("cadernos", {
    mudaComDia: false,
    validar: (valor) => respostaCadernos.parse(valor),
  });
  const todas = useConsulta("notas", {
    mudaComDia: false,
    validar: (valor) => respostaNotas.parse(valor),
  });
  const edicoes = useEdicoes();
  const { enviar } = useComando();
  const estreita = useSyncExternalStore(
    observarLargura,
    () => window.matchMedia(ESTREITA).matches,
    () => false,
  );

  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [loteEmCurso, setLoteEmCurso] = useState(false);
  const exclusaoEmLote = useJanelaAberta<HTMLElement>();
  const [destinoDoLote, setDestinoDoLote] = useState("");
  const [resultadoDoLote, setResultadoDoLote] = useState<{
    texto: string;
    falhas: Array<{ id: string; texto: string }>;
    inversos: Array<{
      id: string;
      titulo: string;
      versao: number;
      campo: "archived" | "notebook_id";
      antes: string | boolean | null;
      depois: string | boolean | null;
      depoisDe?: string;
    }>;
  } | null>(null);
  useProtegerRascunho(loteEmCurso);
  const [aberta, setAberta] = useState<string | null>(null);
  useEffect(() => {
    const abrirCaderno = () => {
      const url = new URL(location.href);
      const id = url.searchParams.get("caderno");
      if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) return;
      url.searchParams.delete("caderno");
      substituirEndereco(navegacaoAtual.current, url);
      setFiltro(id);
    };
    abrirCaderno();
    window.addEventListener("popstate", abrirCaderno);
    return () => window.removeEventListener("popstate", abrirCaderno);
  }, []);
  /** A nota cujas versões estão lado a lado no painel. */
  const [comparando, setComparando] = useState<string | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{
    texto: string;
    desfazer?: () => void;
    nota?: string;
  } | null>(null);
  // O aviso da cópia pertence à nota que foi editada, sem interferir no Desfazer de uma exclusão.
  useEffect(() => {
    if (aviso?.nota && aviso.nota !== aberta) setAviso(null);
  }, [aviso, aberta]);
  const janela = useJanelaAberta<Janela>();
  const [recorte, setRecorte] = useState<{ filtro: Filtro; itens: NotaNaLista[] } | null>(null);
  const cartoes = useRef(new Map<string, HTMLButtonElement>());
  const anterior = useRef<string | null>(null);
  const pedida = useRef<string | null>(null);
  const leitura = useRef(0);
  const [previa, mostrarPrevia] = useState<Previa | null>(null);
  const somenteLeitura = previa && previa.id === aberta ? previa : null;
  const revisao = arquivos?.revisao;
  const arquivosAtuais = useRef(arquivos);
  arquivosAtuais.current = arquivos;
  const pastaAusente = [cadernos.erro, todas.erro].some(
    (erro) => erro instanceof FalhaDeDados && ["pasta_ausente", "sem_pasta"].includes(erro.codigo),
  );
  useEffect(() => {
    if (pastaAusente) arquivosAtuais.current?.indisponivel();
  }, [pastaAusente]);

  // Passado o que a primeira lista traz, o caderno é pedido ao serviço.
  const truncada = todas.dados?.mais ?? false;
  useEffect(() => {
    if (filtro === "todas" || GUARDADAS.has(filtro) || !truncada) return;
    let vigente = true;
    void porta
      .consultar("notas", { notebook: filtro })
      .then((valor) => {
        if (vigente) setRecorte({ filtro, itens: respostaNotas.parse(valor).items });
      })
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [porta, filtro, truncada]);

  // A busca e os endereços pedem uma nota por `?nota=`. O parâmetro é usado uma vez: depois de
  // fechar a nota, recarregar a tela não a reabre.
  const abrirPedida = useRef(abrir);
  abrirPedida.current = abrir;
  useEffect(() => {
    if (!vinculada) return;
    setFiltro("todas");
    void abrirPedida.current(vinculada);
  }, [vinculada]);
  useEffect(() => {
    const ler = () => {
      const url = new URL(location.href);
      const id = url.searchParams.get("nota");
      if (!id) return;
      url.searchParams.delete("nota");
      substituirEndereco(navegacaoAtual.current, url);
      void abrirPedida.current(id);
    };
    ler();
    window.addEventListener("popstate", ler);
    return () => window.removeEventListener("popstate", ler);
  }, []);

  // Fechada a nota, o foco volta ao cartão dela.
  useEffect(() => {
    if (!aberta && anterior.current) cartoes.current.get(anterior.current)?.focus();
    anterior.current = aberta;
  }, [aberta]);

  const lista = cadernos.dados?.items ?? [];
  const lidas = todas.dados?.items ?? [];
  const doFiltro =
    truncada && recorte?.filtro === filtro && filtro !== "todas"
      ? recorte.itens
      : lidas.filter((nota) => filtro === "todas" || (nota.notebook_id ?? "quick") === filtro);
  const selecao = useSelecaoMultipla(doFiltro.map((nota) => nota.id));
  /** As que ainda não existem no serviço aparecem na lista, para não sumirem da vista. */
  const novas = [...edicoes.notas.values()].filter(
    ({ salvamento }) =>
      salvamento.versao() === null &&
      salvamento.pendente() &&
      (filtro === "todas" || (salvamento.caderno() ?? "quick") === filtro),
  );
  const nomeDoCaderno = (id: string | null) =>
    lista.find((caderno) => caderno.id === id)?.name ?? "Notas rápidas";
  const agora = () => relogio.agora();
  const cadernoAberto = lista.find((caderno) => caderno.id === filtro);

  function fechar() {
    pedida.current = null;
    const edicao = aberta && edicoes.notas.get(aberta);
    // Nota nova que ficou vazia não é guardada.
    if (edicao && edicao.salvamento.versao() === null && !edicao.salvamento.pendente()) {
      edicoes.descartar(edicao.salvamento.id);
    }
    setComparando(null);
    setAberta(null);
  }

  // Ao mudar para tela larga, desmontar o botão não deve fechar a nota.
  function fecharSeEstreita() {
    if (window.matchMedia(ESTREITA).matches) fechar();
  }

  /** O que ainda não foi salvo vale mais que o que está no serviço. */
  async function abrir(id: string, verNota = false, relendo = false) {
    const vez = ++leitura.current;
    setFalha(null);
    pedida.current = id;
    if (edicoes.notas.get(id)?.salvamento.pendente()) {
      setComparando(null);
      setAberta(id);
      return;
    }
    try {
      const resposta = await porta.consultar("nota", { id });
      const nota = respostaNota.nullable().parse(resposta);
      // Outra foi pedida enquanto esta era lida.
      if (pedida.current !== id || vez !== leitura.current) return;
      if (arquivos) {
        const anterior = edicoes.notas.get(id)?.salvamento;
        // A pessoa pode voltar a escrever enquanto o disco responde.
        if (anterior?.pendente() || anterior?.situacao() === "salvando") return;
        if (!nota && relendo) {
          edicoes.descartar(id);
          fechar();
          setAviso({ texto: "Esta nota saiu da pasta." });
          return;
        }
        if (nota?.somente_leitura) {
          const caminho =
            resposta &&
            typeof resposta === "object" &&
            "caminho" in resposta &&
            typeof resposta.caminho === "string"
              ? resposta.caminho
              : null;
          edicoes.descartar(id);
          mostrarPrevia(caminho ? { ...nota, caminho } : nota);
          setAberta(id);
          return;
        }
        mostrarPrevia(null);
      }
      // Com versões esperando, a nota abre na comparação.
      if (!arquivos && nota && nota.versoes > 0 && !verNota) {
        edicoes.descartar(id);
        setComparando(id);
        setAberta(id);
        return;
      }
      if (nota?.content == null) {
        setFalha(
          nota
            ? // Com o serviço no ar, a nota que não vem não é serviço parado.
              !arquivos && (semInternet || !servicoDesteMac())
              ? avisoSemServico(
                  "Esta nota não abre sem internet ou não pôde ser lida.",
                  undefined,
                  "A nota não abre agora.",
                )
              : "A nota não abre agora."
            : "Esta nota não existe mais.",
        );
        revalidar(["notas"]);
        return;
      }
      edicoes.abrir({ ...nota, content: nota.content }, nota.changed_at, nota.archived);
      setComparando(null);
      setAberta(id);
    } catch (erro) {
      if (
        arquivos &&
        erro instanceof FalhaDeDados &&
        ["pasta_ausente", "sem_pasta"].includes(erro.codigo)
      )
        arquivos.indisponivel();
      else if (pedida.current === id && vez === leitura.current)
        setFalha("Não foi possível abrir a nota.");
    }
  }

  // O observador também avisa sobre as gravações do próprio app. Nunca substituir um rascunho.
  const revisaoAnterior = useRef(revisao);
  const reler = useRef(abrir);
  reler.current = abrir;
  useEffect(() => {
    if (revisaoAnterior.current === revisao) return;
    revisaoAnterior.current = revisao;
    if (revisao === undefined || !aberta || pedida.current !== aberta) return;
    const atual = edicoes.notas.get(aberta)?.salvamento;
    if (
      atual &&
      (atual.versao() === null ||
        atual.pendente() ||
        atual.situacao() === "salvando" ||
        atual.aParte())
    )
      return;
    void reler.current(aberta, false, true);
  }, [revisao, aberta, edicoes.notas]);

  // Quem chega por uma ligação traz a nota no endereço; lida, ela sai dele.
  // biome-ignore lint/correctness/useExhaustiveDependencies: só na chegada à tela.
  useEffect(() => {
    const endereco = new URL(location.href);
    const pedidaNoEndereco = endereco.searchParams.get("nota");
    if (!pedidaNoEndereco) return;
    endereco.searchParams.delete("nota");
    substituirEndereco(navegacaoAtual.current, endereco);
    void abrir(pedidaNoEndereco);
  }, []);

  function criar() {
    const id = ids.novo();
    pedida.current = id;
    edicoes.abrir(
      {
        id,
        version: null,
        title: "",
        content: escreverDocumento([]),
        notebook_id: cadernoAberto?.id ?? null,
      },
      null,
    );
    setFalha(null);
    setComparando(null);
    setAberta(id);
  }

  async function mover(destino: string | null) {
    const edicao = aberta && edicoes.notas.get(aberta);
    if (!edicao) return;
    const motivo = await edicao.salvamento.mover(destino);
    setAviso({ texto: motivo ?? `Nota movida para ${nomeDoCaderno(destino)}.` });
    revalidar(["cadernos", "notas"]);
  }

  async function arquivar() {
    const edicao = aberta && edicoes.notas.get(aberta);
    if (!edicao) return;
    const arquivada = !edicao.arquivada;
    const motivo = await edicao.salvamento.arquivar(arquivada);
    if (!motivo) edicao.arquivada = arquivada;
    setAviso({ texto: motivo ?? (arquivada ? "Nota arquivada." : "Nota desarquivada.") });
    revalidar(["cadernos", "notas"]);
  }

  async function excluir(confirmado = false) {
    const edicao = aberta && edicoes.notas.get(aberta);
    if (!edicao) return;
    const { salvamento } = edicao;
    await salvamento.salvarJa();
    if (!confirmado && salvamento.pendente()) {
      janela.abrir({ tipo: "nao-salva" });
      return;
    }
    // A que já foi excluída em outro lugar não se exclui de novo: só sai desta tela.
    const versao = salvamento.problema()?.tipo === "excluida" ? null : salvamento.versao();
    if (versao !== null) {
      const motivo = await enviar(excluirNota(salvamento.id, versao));
      if (motivo) {
        setAviso({ texto: motivo });
        return;
      }
    }
    edicoes.descartar(salvamento.id);
    setAberta(null);
    revalidar(["cadernos", "notas", "notasExcluidas"]);
    if (versao === null) return;
    setAviso({
      texto: arquivos ? "Nota em Excluídas." : "Nota em Excluídas por 30 dias.",
      desfazer: () => {
        void enviar(restaurarNota(salvamento.id, versao + 1)).then((motivo) => {
          setAviso({ texto: motivo ?? "Nota restaurada." });
          revalidar(["cadernos", "notas", "notasExcluidas"]);
        });
      },
    });
  }

  function devolverFocoDoLote(id?: string) {
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      (id ? cartoes.current.get(id) : null)?.focus();
      if (document.activeElement === document.body)
        document.querySelector<HTMLElement>(".notas-topo h1")?.focus();
    });
  }

  async function organizarSelecionadas(
    campo: "archived" | "notebook_id",
    depois: boolean | string | null,
  ) {
    if (loteEmCurso) return;
    const selecionadas = doFiltro.filter((nota) => selecao.escolhidos.has(nota.id));
    const comTextoPendente = selecionadas.filter((nota) =>
      edicoes.notas.get(nota.id)?.salvamento.pendente(),
    );
    const prontas = selecionadas.filter(
      (nota) => !edicoes.notas.get(nota.id)?.salvamento.pendente(),
    );
    const antesPorId = new Map(
      prontas.map((nota) => [nota.id, campo === "archived" ? nota.archived : nota.notebook_id]),
    );
    const trabalhos = prepararLote(
      prontas.map((nota) => ({
        titulo: tituloNaLista(nota.title, nota.first_line),
        comando: {
          command: "organizarNota",
          entity_id: nota.id,
          observed_version: nota.version,
          changes: { [campo]: { seen: antesPorId.get(nota.id), next: depois } },
        },
      })),
      { ids, relogio },
    );
    setLoteEmCurso(true);
    try {
      const resultado = await enviarLote(trabalhos, porta, {
        simultaneos: 1,
        acompanhamento: { conta: porta.conta, acao: "Lote de notas" },
      });
      const naFila = resultado.falhas.filter(({ erro }) => erro instanceof FalhaGuardadaNaFila);
      const inversos = [
        ...resultado.enviados
          .filter(({ resposta }) => podeDesfazer(resposta))
          .map(({ trabalho, resposta }) => ({
            id: trabalho.id,
            titulo: trabalho.titulo,
            versao: resposta.version ?? 0,
            campo,
            antes: antesPorId.get(trabalho.id) ?? null,
            depois,
          })),
        ...naFila.map(({ trabalho }) => ({
          id: trabalho.id,
          titulo: trabalho.titulo,
          versao: trabalho.pedido.observed_version ?? 1,
          campo,
          antes: antesPorId.get(trabalho.id) ?? null,
          depois,
          depoisDe: trabalho.pedido.operation_id,
        })),
      ];
      setResultadoDoLote({
        texto: `${campo === "archived" ? contagemDoLote(resultado.enviados.length, "nota arquivada", "notas arquivadas") : contagemDoLote(resultado.enviados.length, "nota movida", "notas movidas")}.${naFila.length ? ` ${naFila.length} na fila deste Mac.` : ""}`,
        inversos,
        falhas: [
          ...resultado.falhas
            .filter(({ erro }) => !(erro instanceof FalhaGuardadaNaFila))
            .map(({ trabalho }) => ({ id: trabalho.id, texto: trabalho.titulo })),
          ...comTextoPendente.map((nota) => ({
            id: nota.id,
            texto: `${tituloNaLista(nota.title, nota.first_line)}: salve o texto antes de organizar.`,
          })),
        ],
      });
      selecao.limpar();
      devolverFocoDoLote(selecionadas[0]?.id);
      revalidar(["notas", "cadernos"]);
    } finally {
      setLoteEmCurso(false);
    }
  }
  async function excluirSelecionadas() {
    if (loteEmCurso) return;
    const selecionadas = doFiltro.filter((nota) => selecao.escolhidos.has(nota.id));
    const pendentes = selecionadas.filter((nota) =>
      edicoes.notas.get(nota.id)?.salvamento.pendente(),
    );
    const prontas = selecionadas.filter(
      (nota) => !edicoes.notas.get(nota.id)?.salvamento.pendente(),
    );
    const trabalhos = prepararLote(
      prontas.map((nota) => ({
        titulo: tituloNaLista(nota.title, nota.first_line),
        comando: excluirNota(nota.id, nota.version),
      })),
      { ids, relogio },
    );
    setLoteEmCurso(true);
    try {
      const resultado = await enviarLote(trabalhos, porta, {
        simultaneos: 1,
        acompanhamento: { conta: porta.conta, acao: "Lote de notas" },
      });
      for (const { trabalho } of resultado.enviados) {
        edicoes.descartar(trabalho.id);
        if (aberta === trabalho.id) setAberta(null);
      }
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "nota excluída", "notas excluídas")}.`,
        inversos: [],
        falhas: [
          ...resultado.falhas.map(({ trabalho, erro }) => ({
            id: trabalho.id,
            texto:
              erro instanceof FalhaGuardadaNaFila
                ? `${trabalho.titulo}: guardada na fila deste Mac.`
                : trabalho.titulo,
          })),
          ...pendentes.map((nota) => ({
            id: nota.id,
            texto: `${tituloNaLista(nota.title, nota.first_line)}: salve o texto antes de excluir.`,
          })),
        ],
      });
      selecao.limpar();
      devolverFocoDoLote(selecionadas[0]?.id);
      revalidar(["notas", "cadernos", "notasExcluidas"]);
    } finally {
      setLoteEmCurso(false);
    }
  }
  async function desfazerNotas() {
    if (!resultadoDoLote || loteEmCurso) return;
    const trabalhos = prepararLote(
      resultadoDoLote.inversos.map((item) => ({
        titulo: item.titulo,
        comando: {
          command: "organizarNota",
          entity_id: item.id,
          observed_version: item.versao,
          changes: { [item.campo]: { seen: item.depois, next: item.antes } },
        },
      })),
      { ids, relogio },
    );
    const comDependencias = trabalhos.map((trabalho) => {
      const anterior = resultadoDoLote.inversos.find((item) => item.id === trabalho.id)?.depoisDe;
      return anterior ? { ...trabalho, pedido: { ...trabalho.pedido, after: anterior } } : trabalho;
    });
    setLoteEmCurso(true);
    try {
      const resultado = await enviarLote(comDependencias, porta, {
        simultaneos: 1,
        acompanhamento: { conta: porta.conta, acao: "Lote de notas" },
      });
      setResultadoDoLote({
        texto: `${contagemDoLote(resultado.enviados.length, "nota desfeita", "notas desfeitas")}.`,
        inversos: [],
        falhas: resultado.falhas.map(({ trabalho, erro }) => ({
          id: trabalho.id,
          texto:
            erro instanceof FalhaGuardadaNaFila
              ? `${trabalho.titulo}: guardada na fila deste Mac.`
              : trabalho.titulo,
        })),
      });
      devolverFocoDoLote(resultadoDoLote.inversos[0]?.id);
      revalidar(["notas", "cadernos"]);
    } finally {
      setLoteEmCurso(false);
    }
  }

  if (!cadernos.dados || !todas.dados) {
    const semPermissao = [cadernos.erro, todas.erro].some(
      (erro) => erro instanceof FalhaDeDados && erro.codigo === "sem_permissao",
    );
    return (
      <div className="notas">
        <header className="notas-topo">
          <div>
            <h1 tabIndex={arquivos ? -1 : undefined}>Notas</h1>
          </div>
          <AcaoDoCabecalho />
          <Botao data-comando="notas.nova" disabled>
            <Icone nome="mais" /> Nova nota
          </Botao>
        </header>
        {semPermissao ? (
          <TelaEstado
            titulo="Sem permissão"
            descricao="Você não tem permissão para ver estas notas."
            icone="permissao"
          />
        ) : cadernos.erro || todas.erro ? (
          <TelaEstado titulo="Notas" descricao="Não foi possível carregar as notas." icone="erro">
            <Botao
              variante="contorno"
              onClick={() => {
                cadernos.tentarDeNovo();
                todas.tentarDeNovo();
              }}
            >
              Tentar de novo
            </Botao>
          </TelaEstado>
        ) : (
          <Esqueleto rotulo="Carregando notas" />
        )}
      </div>
    );
  }

  const edicao = aberta && edicoes.notas.get(aberta);
  const total = cadernos.dados.total;
  const alteracoes = [...edicoes.notas.values()].some(
    ({ salvamento }) => salvamento.pendente() || salvamento.situacao() === "neste_mac",
  );
  const emComparacao = !arquivos && comparando !== null && comparando === aberta;
  const versoesDaAberta = lidas.find(({ id }) => id === aberta)?.versoes ?? 0;
  const escolher = (novo: Filtro) => () => {
    // A folha de uma nota ativa ao lado de Esvaziar dá a impressão de que ela também será apagada.
    if (arquivos && novo === "excluidas") fechar();
    setFiltro(novo);
  };
  const linhaDeCaderno = (id: Filtro, nome: string, total: number | null, icone: NomeIcone) => (
    <li key={id}>
      <button
        type="button"
        className="notas-caderno"
        aria-pressed={filtro === id}
        onClick={escolher(id)}
      >
        <Icone nome={icone} />
        <span>{nome}</span>
        {total !== null && <span className="notas-total">{total}</span>}
      </button>
    </li>
  );
  const cartao = (
    id: string,
    titulo: string,
    caderno: string,
    detalhe: string,
    alerta: string | null,
    versoes = 0,
  ) => (
    <li key={id} className="notas-linha">
      {doFiltro.some((nota) => nota.id === id) && (
        <Selecao
          somenteCaixa
          data-selecao-lote=""
          rotulo={`Selecionar ${titulo}`}
          checked={selecao.escolhidos.has(id)}
          onChange={() => {}}
          onKeyDown={(evento) => selecao.teclado(evento, id)}
          onClick={(evento) =>
            selecao.escolher(id, { intervalo: evento.shiftKey, adicionar: true })
          }
        />
      )}
      <MenuDeContexto
        rotulo={`Menu da nota ${titulo}`}
        acoes={[{ id: "abrir", texto: "Abrir", executar: () => cartoes.current.get(id)?.click() }]}
      >
        <button
          type="button"
          className="notas-cartao"
          aria-current={aberta === id ? "true" : undefined}
          ref={(elemento) => {
            if (elemento) {
              cartoes.current.set(id, elemento);
              selecao.elementos.current.set(id, elemento);
            } else {
              cartoes.current.delete(id);
              selecao.elementos.current.delete(id);
            }
          }}
          onKeyDown={(evento) => selecao.teclado(evento, id)}
          onClick={(evento) => {
            if (evento.shiftKey || evento.metaKey || evento.ctrlKey) {
              evento.preventDefault();
              selecao.escolher(id, {
                intervalo: evento.shiftKey,
                adicionar: evento.metaKey || evento.ctrlKey,
              });
            } else void abrir(id);
          }}
        >
          <Icone nome="nota" className="notas-simbolo" />
          <span className="notas-cartao-titulo">{titulo}</span>
          <span className="notas-cartao-caderno">
            {caderno} ·{" "}
            <span title={alerta ? undefined : detalhe}>{alerta ?? detalhe.split(",")[0]}</span>
          </span>
          <Icone nome="avancar" tamanho={14} className="notas-seta" />
          {!arquivos && versoes > 0 && <span className="notas-cartao-versoes">≠ Duas versões</span>}
        </button>
      </MenuDeContexto>
    </li>
  );

  return (
    <div className="notas" data-aberta={edicao || somenteLeitura || emComparacao ? "" : undefined}>
      <header className="notas-topo">
        <div>
          <h1 tabIndex={-1}>Notas</h1>
          <p>
            {total} {total === 1 ? "nota" : "notas"}
            {!arquivos && alteracoes && " · Alterações locais"}
            {!arquivos && semInternet && ` · ${tituloSemServico("Sem internet")}`}
          </p>
        </div>
        <AcaoDoCabecalho />
        {voltarAoProjeto && (
          <Botao variante="texto" onClick={voltarAoProjeto}>
            Voltar ao projeto
          </Botao>
        )}
        <Botao data-comando="notas.nova" onClick={criar}>
          <Icone nome="mais" /> Nova nota
        </Botao>
      </header>

      {falha && (
        <p role="alert" className="nota-problema">
          {falha}
        </p>
      )}

      <div className="notas-aviso">
        <span role="status">{aviso?.texto}</span>
        {aviso?.desfazer && (
          <Botao variante="texto" onClick={aviso.desfazer}>
            Desfazer
          </Botao>
        )}
      </div>

      <BarraDeLote
        texto={
          selecao.escolhidos.size
            ? contagemDoLote(selecao.escolhidos.size, "nota selecionada", "notas selecionadas")
            : undefined
        }
      >
        <Botao
          variante="contorno"
          aria-label="Arquivar selecionadas"
          disabled={loteEmCurso}
          onClick={() => void organizarSelecionadas("archived", true)}
        >
          Arquivar
        </Botao>
        <Botao
          variante="contorno"
          aria-label="Excluir selecionadas"
          disabled={loteEmCurso}
          onClick={(evento) => exclusaoEmLote.abrir(evento.currentTarget)}
        >
          Excluir
        </Botao>
        <Botao
          variante="contorno"
          onClick={() => {
            const foco = [...selecao.escolhidos][0];
            selecao.limpar();
            devolverFocoDoLote(foco);
          }}
        >
          Limpar seleção
        </Botao>
        <div className="barra-lote-destino">
          <CampoEscolha
            variante="linha"
            id={destinoId}
            rotulo="Destino"
            value={destinoDoLote}
            onChange={(evento) => setDestinoDoLote(evento.currentTarget.value)}
          >
            <option value="">Escolha o destino</option>
            <option value="quick">Notas rápidas</option>
            {lista.map((caderno) => (
              <option key={caderno.id} value={caderno.id}>
                {caderno.name}
              </option>
            ))}
          </CampoEscolha>
          <Botao
            variante="contorno"
            aria-label="Mover selecionadas"
            disabled={loteEmCurso || !destinoDoLote}
            onClick={() =>
              void organizarSelecionadas(
                "notebook_id",
                destinoDoLote === "quick" ? null : destinoDoLote,
              )
            }
          >
            Mover
          </Botao>
        </div>
      </BarraDeLote>
      {exclusaoEmLote.montar((acionador, fechar) => (
        <ConfirmarExclusao
          quantidade={selecao.escolhidos.size}
          nome={selecao.escolhidos.size === 1 ? "nota" : "notas"}
          acionador={acionador}
          aoFechar={fechar}
          aoConfirmar={() => void excluirSelecionadas()}
        />
      ))}
      <BarraDeLote texto={resultadoDoLote?.texto} falhas={resultadoDoLote?.falhas}>
        {resultadoDoLote && resultadoDoLote.inversos.length > 0 && (
          <Botao variante="contorno" disabled={loteEmCurso} onClick={() => void desfazerNotas()}>
            Desfazer
          </Botao>
        )}
      </BarraDeLote>
      <div className="notas-colunas">
        <div className="notas-indice">
          <section aria-labelledby="notas-recentes">
            <h2 id="notas-recentes" tabIndex={arquivos ? -1 : undefined}>
              {filtro === "excluidas"
                ? "Excluídas"
                : filtro === "arquivadas"
                  ? "Arquivadas"
                  : filtro === "todas"
                    ? "Recentes"
                    : nomeDoCaderno(filtro === "quick" ? null : filtro)}
            </h2>
            {filtro === "excluidas" ? (
              <Excluidas
                local={!!arquivos}
                agora={agora}
                fuso={fuso}
                aoRestaurar={(texto) => setAviso({ texto })}
              />
            ) : filtro === "arquivadas" ? (
              <Arquivadas
                marca={todas.dados}
                cartao={(nota) =>
                  cartao(
                    nota.id,
                    tituloNaLista(nota.title, nota.first_line),
                    nota.notebook_name ?? "Notas rápidas",
                    quando(nota.changed_at, agora(), fuso),
                    null,
                    nota.versoes,
                  )
                }
              />
            ) : (
              <>
                <ul className="notas-cartoes" aria-label="Notas">
                  {novas.map(({ salvamento }) => {
                    const { title, content } = salvamento.rascunho();
                    return cartao(
                      salvamento.id,
                      tituloNaLista(title, linhaDoRascunho(content)),
                      nomeDoCaderno(salvamento.caderno()),
                      "Salvando",
                      alertaDaNota(salvamento.problema()),
                    );
                  })}
                  {doFiltro.map((nota) => {
                    const emEdicao = edicoes.notas.get(nota.id)?.salvamento;
                    // O que foi digitado e ainda não voltou na lista aparece já.
                    const rascunho = emEdicao?.pendente() ? emEdicao.rascunho() : null;
                    return cartao(
                      nota.id,
                      rascunho
                        ? tituloNaLista(rascunho.title, linhaDoRascunho(rascunho.content))
                        : tituloNaLista(nota.title, nota.first_line),
                      nota.notebook_name ?? "Notas rápidas",
                      quando(nota.changed_at, agora(), fuso),
                      alertaDaNota(rascunho ? emEdicao?.problema() : null),
                      nota.versoes,
                    );
                  })}
                </ul>
                {!doFiltro.length && !novas.length && <p>Nenhuma nota aqui.</p>}
                {todas.dados.mais && filtro === "todas" && <p>Só as notas mais recentes.</p>}
              </>
            )}
            <Botao
              variante="texto"
              className="notas-rapida"
              onClick={() => janela.abrir({ tipo: "rapida" })}
            >
              <Icone nome="mais" /> Nova nota rápida
            </Botao>
          </section>
          <section aria-labelledby="notas-cadernos">
            <h2 id="notas-cadernos">Cadernos</h2>
            <ul className="notas-cadernos">
              {cadernos.dados.items.map((caderno) =>
                linhaDeCaderno(caderno.id, caderno.name, caderno.total, "livro"),
              )}
              {linhaDeCaderno("quick", "Notas rápidas", cadernos.dados.quick_total, "lista")}
              {linhaDeCaderno("todas", "Todas as notas", cadernos.dados.total, "lista")}
              {linhaDeCaderno("arquivadas", "Arquivadas", null, "arquivo")}
              {linhaDeCaderno("excluidas", "Excluídas", null, "arquivo")}
            </ul>
            <div className="notas-acoes-do-caderno">
              <Botao variante="texto" onClick={() => janela.abrir({ tipo: "novo" })}>
                Novo caderno
              </Botao>
              {cadernoAberto && (
                <>
                  <Botao
                    variante="texto"
                    onClick={() => janela.abrir({ tipo: "renomear", caderno: cadernoAberto })}
                  >
                    Renomear caderno
                  </Botao>
                  <Botao
                    variante="texto"
                    onClick={() => janela.abrir({ tipo: "excluir", caderno: cadernoAberto })}
                  >
                    Excluir caderno
                  </Botao>
                </>
              )}
            </div>
          </section>
        </div>

        <section className="notas-painel" tabIndex={-1} aria-label="Nota aberta">
          {somenteLeitura && arquivos ? (
            <>
              {estreita && <VoltaDaNota aoFechar={fecharSeEstreita} />}
              <ArquivoEmLeitura key={somenteLeitura.id} nota={somenteLeitura} arquivos={arquivos} />
            </>
          ) : emComparacao ? (
            <>
              {estreita && <VoltaDaNota aoFechar={fecharSeEstreita} />}
              <Comparacao
                key={aberta}
                id={aberta}
                marca={todas.dados}
                agora={agora}
                fuso={fuso}
                aoVerNota={() => void abrir(aberta, true)}
                aoEscolher={(texto, restam) => {
                  setAviso({ texto });
                  if (!restam) void abrir(aberta, true);
                }}
              />
            </>
          ) : edicao ? (
            <NotaAberta
              aoVoltar={estreita ? fecharSeEstreita : undefined}
              key={arquivos ? edicao.salvamento.id : edicao.numero}
              local={!!arquivos}
              edicao={edicao}
              rascunhoOcupado={
                edicao.salvamento.versao() === null &&
                [...edicoes.notas.values()].some(
                  (outra) =>
                    outra !== edicao &&
                    outra.salvamento.versao() === null &&
                    outra.salvamento.pendente() &&
                    outra.noRascunho.guardadas.has("nova-nota"),
                )
              }
              nome={nomeDoCaderno(edicao.salvamento.caderno())}
              cadernos={lista}
              alteradaEm={lidas.find(({ id }) => id === aberta)?.changed_at ?? edicao.alteradaEm}
              agora={agora}
              fuso={fuso}
              extras={extras}
              aoMudarDeCaderno={(destino) => void mover(destino)}
              aoExcluir={() => void excluir()}
              aoArquivar={() => void arquivar()}
              aoVerAtual={() => {
                if (!aberta) return;
                edicoes.descartar(aberta);
                setAberta(null);
                void abrir(aberta);
              }}
              aoGuardarAParte={() => {
                if (!aberta) return;
                if (arquivos) {
                  setAviso({
                    nota: aberta,
                    texto: "As duas versões foram guardadas. Seu texto está na cópia de conflito.",
                  });
                  revalidar(["cadernos", "notas"]);
                  void abrir(aberta, false, true);
                  return;
                }
                edicoes.descartar(aberta);
                setComparando(aberta);
                revalidar(["notas"]);
              }}
              aoComparar={
                !arquivos && versoesDaAberta > 0 ? () => aberta && setComparando(aberta) : undefined
              }
            />
          ) : (
            <TelaEstado titulo="Nenhuma nota aberta" icone="nota" />
          )}
        </section>
      </div>

      {janela.montar((pedida, fechar) => (
        <>
          {pedida.tipo === "rapida" && (
            <JanelaDeNotaRapida
              antesDeFechar={arquivos?.rapida}
              edicoes={edicoes}
              aoFechar={() => {
                fechar();
                revalidar(["cadernos", "notas"]);
              }}
            />
          )}
          {(pedida.tipo === "novo" || pedida.tipo === "renomear") && (
            <JanelaDeNome
              caderno={pedida.tipo === "renomear" ? pedida.caderno : null}
              aoFeito={(id) => {
                setFiltro(id);
                revalidar(["cadernos", "notas"]);
              }}
              aoFechar={fechar}
            />
          )}
          {pedida.tipo === "nao-salva" && (
            <JanelaDeTextoPorSalvar aoExcluir={() => void excluir(true)} aoFechar={fechar} />
          )}
          {pedida.tipo === "excluir" && (
            <JanelaDeExclusao
              local={!!arquivos}
              caderno={pedida.caderno}
              outros={lista.filter(({ id }) => id !== pedida.caderno.id)}
              aoFeito={() => {
                setFiltro("todas");
                setAviso({ texto: "Caderno excluído." });
                revalidar(["cadernos", "notas", "notasExcluidas"]);
              }}
              aoFechar={fechar}
            />
          )}
        </>
      ))}
    </div>
  );
}
