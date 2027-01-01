import { lerProduto } from "@app/base/produto";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import {
  useCliente,
  useConsulta,
  useHistoricoDoDialogo,
  useJanelaAberta,
} from "@app/cliente/interface";
import { criarOperacoesPrivadas } from "@app/cliente/privadas";
import {
  avisoSemServico,
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  PerguntaDeDescarte,
  Selecao,
  TelaEstado,
  tituloSemServico,
} from "@app/ui";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { z } from "zod";
import { situacaoDoCofre } from "../contrato.ts";
import {
  normalizarSenhaDoCofre,
  recusaDaSenhaDoCofre,
  SENHA_MAXIMA,
  SENHA_MINIMA,
  senhaDoCofreAceita,
} from "../dominio.ts";
import { type CofreAberto, CofreAbertoNaTela } from "./aberto.tsx";
import { mensagemDaCota } from "./cota.ts";
import { prepararAbertura, prepararConfiguracao } from "./formato.ts";
import { useFocoDaPergunta } from "./pergunta.ts";
import { RecomecoDoCofre } from "./recomeco.tsx";
import { TrocaDoCofre } from "./troca.tsx";
import "./cofre.css";

type Preparado = Awaited<ReturnType<typeof prepararConfiguracao>>;
type Passo =
  "bloqueado" | "senha" | "guardar" | "confirmar" | "acesso" | "aberto" | "trocar" | "recomecar";
type Configuracao = {
  operacao: Operacao;
  preparado: Preparado;
  revisao?: number;
  confirmar?: Operacao;
};

const ANOTADA = "Anotei a chave e vou guardá-la longe deste aparelho.";
const PRAZO_DE_INATIVIDADE_MS = 300_000;

function useSituacaoDoCofre(perguntar = true) {
  return useConsulta("situacaoDoCofre", {
    ligada: perguntar,
    mudaComDia: false,
    validade: 60_000,
    segurarEntrada: true,
    validar: (valor) => situacaoDoCofre.parse(valor),
  });
}

function recusaDefinitiva(erro: unknown) {
  return (
    erro instanceof FalhaDeDados &&
    [
      "sem_sessao",
      "sem_permissao",
      "nao_encontrado",
      "modulo_desativado",
      "modulo_desligado",
      "conta_suspensa",
      "conta_excluida",
      "aceite_pendente",
    ].includes(erro.codigo)
  );
}

/** Para quem decide uma vez só: falso até a situação do Cofre chegar, ou falhar. */
export function useCofreRespondeu(perguntar = true) {
  const situacao = useSituacaoDoCofre(perguntar);
  return Boolean(situacao.dados || situacao.erro);
}

/** Quem já sabe que a conta está sem o Cofre passa `false`, e nada é perguntado. */
export function useCofreLiberado(perguntar = true) {
  const situacao = useSituacaoDoCofre(perguntar);
  // A tela aberta permanece montada para anunciar a perda antes de ocultar o acesso.
  const naTela = typeof location !== "undefined" && location.pathname === "/cofre";
  // Sem perguntar, uma resposta antiga não mantém o Cofre no menu.
  return Boolean(situacao.dados && (naTela || (perguntar && !recusaDefinitiva(situacao.erro))));
}

function sortearAte(limite: number) {
  const bytes = new Uint8Array(1);
  for (;;) {
    const numero = crypto.getRandomValues(bytes)[0] ?? 0;
    if (numero < 256 - (256 % limite)) return numero % limite;
  }
}

function doisGrupos(): [number, number] {
  const primeiro = sortearAte(9);
  const outro = sortearAte(8);
  const segundo = outro >= primeiro ? outro + 1 : outro;
  return primeiro < segundo ? [primeiro, segundo] : [segundo, primeiro];
}

function grupoDigitado(texto: string) {
  return texto.trim().toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
}

function forca(senha: string) {
  const pontos = [...normalizarSenhaDoCofre(senha)];
  if (!senhaDoCofreAceita(senha) || new Set(pontos).size < 8) return "Senha fraca";
  return pontos.length >= 24 ? "Senha forte" : "Senha razoável";
}

function SobreAProtecao({ acionador, aoFechar }: { acionador: HTMLElement; aoFechar: () => void }) {
  const referencia = useRef<HTMLDialogElement>(null);
  const { fechar, finalizar } = useHistoricoDoDialogo({ dialogoRef: referencia, aoFechar });
  useEffect(() => {
    if (!referencia.current?.open) referencia.current?.showModal();
  }, []);
  return (
    <Dialogo
      ref={referencia}
      acionador={acionador}
      className="cofre-protecao"
      aria-labelledby="cofre-protecao-titulo"
      onClose={finalizar}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
    >
      <DialogoCabecalho>
        <h2 id="cofre-protecao-titulo">Proteção do Cofre</h2>
        <Botao variante="texto" className="dialogo-fechar" aria-label="Fechar" onClick={fechar}>
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p>O acesso é separado da sua conta do {lerProduto().nome}.</p>
        <p>
          O bloqueio está previsto ao sair ou após {PRAZO_DE_INATIVIDADE_MS / 60_000} minutos sem
          uso.
        </p>
        <p>A busca geral e o Timbro ficam fora do Cofre.</p>
      </DialogoCorpo>
      <DialogoRodape>
        <Botao onClick={fechar}>Entendi</Botao>
      </DialogoRodape>
    </Dialogo>
  );
}

export function TelaDoCofre({
  observarFoco,
  voltarAoOnboarding,
}: {
  observarFoco?: (temCampo: boolean) => void;
  voltarAoOnboarding?: (() => void) | undefined;
} = {}) {
  const cliente = useCliente();
  const situacao = useSituacaoDoCofre();
  const [passo, setPasso] = useState<Passo>("bloqueado");
  const [senha, setSenha] = useState("");
  const [viaTroca, setViaTroca] = useState<"senha" | "recuperacao">("recuperacao");
  const [entendeu, setEntendeu] = useState(false);
  const [anotada, setAnotada] = useState(false);
  const [salva, setSalva] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState("");
  const [revelada, setRevelada] = useState("");
  const [grupos, setGrupos] = useState<[number, number]>([0, 1]);
  const [primeiro, setPrimeiro] = useState("");
  const [segundo, setSegundo] = useState("");
  const [retomada, setRetomada] = useState(false);
  const [configurado, setConfigurado] = useState(false);
  const sobreAProtecao = useJanelaAberta<HTMLElement>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a janela fecha na mudança de passo, não ao ser aberta.
  useEffect(() => {
    sobreAProtecao.fechar();
  }, [passo]);
  const [aberto, setAberto] = useState<CofreAberto | null>(null);
  const abertoAtual = useRef<CofreAberto | null>(null);
  const trocaIncerta = useRef(false);
  const edicao = useRef<() => boolean>(() => false);
  const [pergunta, setPergunta] = useState<"trocar" | "bloquear" | null>(null);
  const foco = useFocoDaPergunta(pergunta !== null, observarFoco);
  const continuarRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pergunta) continuarRef.current?.focus();
  }, [pergunta]);
  useEffect(() => {
    if (passo !== "aberto") setPergunta(null);
  }, [passo]);
  const ultimaAtividade = useRef(Date.now());
  const contaAnterior = useRef(cliente.dados.conta);
  const operacao = useRef<Configuracao | null>(null);
  const trabalho = useRef<AbortController | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const canalDeBloqueio = useRef<BroadcastChannel | null>(null);
  const sobProtecao = Boolean(aberto) || passo === "trocar" || passo === "recomecar";
  const protecaoAtual = useRef(sobProtecao);
  protecaoAtual.current = sobProtecao;
  const passoAtual = useRef(passo);
  passoAtual.current = passo;

  useEffect(() => {
    if (contaAnterior.current !== cliente.dados.conta) {
      contaAnterior.current = cliente.dados.conta;
      foco.limpar();
      setPergunta(null);
      setAberto(null);
      setSenha("");
      setConfigurado(false);
      setPasso("bloqueado");
    }
    const descartar = (keepalive = false) => {
      trabalho.current?.abort();
      trabalho.current = null;
      operacao.current = null;
      trocaIncerta.current = false;
      const anterior = abertoAtual.current;
      abertoAtual.current = null;
      anterior?.controle.abort();
      if (anterior)
        void criarOperacoesPrivadas(anterior.conta)
          .executar(
            "bloquearCofre",
            {
              vault_id: anterior.cofre,
              generation: anterior.geracao,
              authorization: anterior.passe,
            },
            { keepalive },
          )
          .catch(() => {});
    };
    const saiu = (evento: Event) => {
      const perdeu = edicao.current();
      const incerta = trocaIncerta.current;
      const trocando = passoAtual.current === "trocar";
      const estavaAberto = abertoAtual.current !== null;
      foco.limpar();
      descartar(evento.type === "pagehide");
      if (estavaAberto) canalDeBloqueio.current?.postMessage("bloquear");
      // O navegador pode congelar o documento logo depois de pagehide.
      flushSync(() => {
        setPergunta(null);
        setSenha("");
        setAberto(null);
        setRevelada("");
        setPrimeiro("");
        setSegundo("");
        setOcupado(false);
        if (perdeu) setAviso("O Cofre foi bloqueado e a edição não salva foi perdida.");
        else if (incerta)
          setAviso(
            "O Cofre foi bloqueado. A troca pode ter sido concluída; tente primeiro a senha nova.",
          );
        else if (trocando)
          setAviso("Esta troca não foi feita. Se você trocou em outra aba, vale a chave de lá.");
        setPasso("bloqueado");
      });
    };
    window.addEventListener("pagehide", saiu);
    window.addEventListener("casca:proteger", saiu);
    return () => {
      window.removeEventListener("pagehide", saiu);
      window.removeEventListener("casca:proteger", saiu);
      descartar();
    };
  }, [cliente.dados.conta, foco.limpar]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a identidade do canal só muda com a conta.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const canal = new BroadcastChannel(`cofre-bloqueio:${cliente.dados.conta}`);
    canalDeBloqueio.current = canal;
    canal.onmessage = (evento) => {
      if (evento.data !== "bloquear" || !protecaoAtual.current) return;
      const perdeu = edicao.current();
      const incerta = trocaIncerta.current;
      const trocando = passoAtual.current === "trocar";
      interromper(false);
      if (perdeu) setAviso("O Cofre foi bloqueado e a edição não salva foi perdida.");
      else if (incerta)
        setAviso(
          "O Cofre foi bloqueado. A troca pode ter sido concluída; tente primeiro a senha nova.",
        );
      else if (trocando)
        setAviso("Esta troca não foi feita. Se você trocou em outra aba, vale a chave de lá.");
    };
    return () => {
      canalDeBloqueio.current = null;
      canal.close();
    };
  }, [cliente.dados.conta]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: não reinicia o relógio por uma repintura.
  useEffect(() => {
    if (!sobProtecao) return;
    ultimaAtividade.current = Date.now();
    const verificar = () => {
      const agora = Date.now();
      if (
        agora < ultimaAtividade.current ||
        agora - ultimaAtividade.current >= PRAZO_DE_INATIVIDADE_MS
      ) {
        const perdeu = edicao.current();
        const incerta = trocaIncerta.current;
        const trocando = passoAtual.current === "trocar";
        // Inatividade pertence a esta aba; uma edição ativa em outra não é interrompida.
        interromper(false, false);
        if (perdeu) setAviso("O Cofre foi bloqueado e a edição não salva foi perdida.");
        else if (incerta)
          setAviso(
            "O Cofre foi bloqueado. A troca pode ter sido concluída; tente primeiro a senha nova.",
          );
        else if (trocando)
          setAviso("Esta troca não foi feita. Se você trocou em outra aba, vale a chave de lá.");
        return false;
      }
      return true;
    };
    const atividade = () => {
      if (verificar()) ultimaAtividade.current = Date.now();
    };
    const visibilidade = () => {
      if (!document.hidden) verificar();
    };
    const prazo = window.setInterval(verificar, 5_000);
    window.addEventListener("pointerdown", atividade);
    window.addEventListener("keydown", atividade);
    document.addEventListener("visibilitychange", visibilidade);
    return () => {
      clearInterval(prazo);
      window.removeEventListener("pointerdown", atividade);
      window.removeEventListener("keydown", atividade);
      document.removeEventListener("visibilitychange", visibilidade);
    };
  }, [sobProtecao]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a falha encerra imediatamente a sessão aberta.
  useEffect(() => {
    if (recusaDefinitiva(situacao.erro) && abertoAtual.current) {
      const perdeu = edicao.current();
      interromper();
      if (perdeu) setAviso("O Cofre foi bloqueado e a edição não salva foi perdida.");
    }
  }, [situacao.erro, aberto]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: só o retrato novo dispara o bloqueio.
  useEffect(() => {
    const atual = abertoAtual.current;
    const dados = situacao.dados;
    if (!dados || recusaDefinitiva(situacao.erro)) return;
    if (
      atual &&
      (dados.state !== "confirmed" ||
        dados.vault_id !== atual.cofre ||
        dados.generation !== atual.geracao)
    ) {
      if (
        trocaIncerta.current &&
        passo === "trocar" &&
        dados.state === "confirmed" &&
        dados.vault_id === atual.cofre
      ) {
        // A geração pode ser da própria troca sem resposta: preserve o pedido para repetir o recibo.
        atual.controle.abort();
        abertoAtual.current = null;
        setAberto(null);
        canalDeBloqueio.current?.postMessage("bloquear");
        return;
      }
      const perdeu = edicao.current();
      interromper();
      setConfigurado(false);
      setAviso(
        perdeu
          ? "O Cofre mudou em outro aparelho e a edição não salva foi perdida."
          : "O Cofre mudou em outro aparelho e foi bloqueado.",
      );
      return;
    }
    if ((passo === "trocar" || passo === "recomecar") && dados.state !== "confirmed") {
      trocaIncerta.current = false;
      setConfigurado(false);
      setPasso("bloqueado");
      setAviso("O Cofre foi alterado. Confira a situação antes de continuar.");
    }
  }, [situacao.dados, situacao.erro, passo]);

  useEffect(() => {
    if (passo !== "bloqueado") titulo.current?.focus();
  }, [passo]);

  const confirmado = configurado || situacao.dados?.state === "confirmed";
  const pendente = situacao.dados?.state === "unconfirmed";
  const rotulo = confirmado
    ? "Desbloquear"
    : pendente
      ? "Retomar configuração"
      : "Configurar Cofre";

  function iniciar() {
    void executar(async (sinal) => {
      const dados = situacaoDoCofre.parse(
        await cliente.dados.consultar("situacaoDoCofre", {}, { somenteServico: true }),
      );
      sinal.throwIfAborted();
      situacao.alterar(() => dados);
      setErro("");
      setAviso("");
      setEntendeu(false);
      setAnotada(false);
      setSalva(false);
      setConfigurado(dados.state === "confirmed");
      setRetomada(dados.state === "unconfirmed");
      setPasso(dados.state === "confirmed" ? "acesso" : "senha");
    });
  }

  function interromper(notificar = true, consultarServico = true) {
    foco.limpar();
    setPergunta(null);
    if (notificar && abertoAtual.current) canalDeBloqueio.current?.postMessage("bloquear");
    trabalho.current?.abort();
    trabalho.current = null;
    operacao.current = null;
    trocaIncerta.current = false;
    const anterior = abertoAtual.current;
    abertoAtual.current = null;
    anterior?.controle.abort();
    if (anterior && consultarServico)
      void criarOperacoesPrivadas(anterior.conta)
        .executar("bloquearCofre", {
          vault_id: anterior.cofre,
          generation: anterior.geracao,
          authorization: anterior.passe,
        })
        .catch(() => {});
    setAberto(null);
    setSenha("");
    setRevelada("");
    setPrimeiro("");
    setSegundo("");
    setErro("");
    setAviso("");
    setAnotada(false);
    setSalva(false);
    setOcupado(false);
    setPasso("bloqueado");
    if (consultarServico) void situacao.revalidar();
  }

  async function executar(acao: (sinal: AbortSignal) => Promise<void>) {
    if (trabalho.current) return;
    const controle = new AbortController();
    trabalho.current = controle;
    setOcupado(true);
    setErro("");
    try {
      await acao(controle.signal);
    } catch (falha) {
      if (!controle.signal.aborted) {
        setErro(
          mensagemDaCota(falha, cliente.relogio.agora()) ??
            (falha instanceof FalhaDeDados && falha.codigo === "sem_permissao"
              ? "Não foi possível desbloquear. Confira a senha ou aguarde para tentar de novo."
              : falha instanceof FalhaDeDados
                ? "A conexão foi interrompida. Tente de novo."
                : "Não foi possível concluir esta etapa. Tente de novo."),
        );
      }
    } finally {
      if (trabalho.current === controle) {
        trabalho.current = null;
        setOcupado(false);
      }
    }
  }

  function abrirCofre() {
    const dados = situacao.dados;
    if (dados?.state !== "confirmed" || !senha) return;
    void executar(async (sinal) => {
      const digitada = senha;
      setSenha("");
      const via = await prepararAbertura(cliente.dados.conta, dados, "senha", digitada, sinal);
      sinal.throwIfAborted();
      const porta = criarOperacoesPrivadas(cliente.dados.conta);
      const resposta = await porta.executar("abrirCofrePorSenha", {
        vault_id: dados.vault_id,
        verifier: via.verificador,
      });
      sinal.throwIfAborted();
      const envelope = z.object({ envelope: z.string() }).parse(resposta.data).envelope;
      const material = await via.abrir(envelope);
      sinal.throwIfAborted();
      const passe = await porta.executar("pedirPasseDoCofre", {
        vault_id: dados.vault_id,
        generation: dados.generation,
        proof: material.provaDoPasse,
      });
      sinal.throwIfAborted();
      if (!passe.authorization || !/^[A-Za-z0-9_-]{43}$/.test(passe.authorization))
        throw new Error("passe_invalido");
      const sessao = {
        conta: cliente.dados.conta,
        cofre: dados.vault_id,
        geracao: dados.generation,
        chave: material.itens,
        passe: passe.authorization,
        provaDoPasse: material.provaDoPasse,
        controle: new AbortController(),
      };
      abertoAtual.current = sessao;
      setAberto(sessao);
      setPasso("aberto");
    });
  }

  async function reautenticar(senhaDigitada: string) {
    const sessao = abertoAtual.current;
    const dados = situacao.dados;
    if (
      !sessao ||
      dados?.state !== "confirmed" ||
      dados.vault_id !== sessao.cofre ||
      dados.generation !== sessao.geracao
    )
      throw new Error("cofre_alterado");
    const sinal = sessao.controle.signal;
    const via = await prepararAbertura(cliente.dados.conta, dados, "senha", senhaDigitada, sinal);
    const porta = criarOperacoesPrivadas(cliente.dados.conta);
    const resposta = await porta.executar("abrirCofrePorSenha", {
      vault_id: dados.vault_id,
      verifier: via.verificador,
    });
    sinal.throwIfAborted();
    const envelope = z.object({ envelope: z.string() }).parse(resposta.data).envelope;
    const material = await via.abrir(envelope);
    sinal.throwIfAborted();
    if (material.provaDoPasse !== sessao.provaDoPasse) throw new Error("cofre_alterado");
    const passe = await porta.executar("pedirPasseDoCofre", {
      vault_id: sessao.cofre,
      generation: sessao.geracao,
      proof: material.provaDoPasse,
    });
    sinal.throwIfAborted();
    if (!passe.authorization) throw new Error("passe_invalido");
    sessao.passe = passe.authorization;
  }

  function continuarDaSenha() {
    void executar(async (sinal) => {
      let tentativa = operacao.current;
      if (!tentativa) {
        if (!entendeu || !senhaDoCofreAceita(senha)) return;
        const preparando = prepararConfiguracao(cliente.dados.conta, senha, sinal);
        setSenha("");
        const preparado = await preparando;
        sinal.throwIfAborted();
        const campos = { ...preparado.configuracao, vault_id: preparado.cofre };
        tentativa = {
          preparado,
          operacao: criarOperacao(
            {
              command: "configurarCofre",
              entity_id: cliente.ids.novo(),
              observed_version: null,
              changes: Object.fromEntries(
                Object.entries(campos).map(([campo, next]) => [campo, { next }]),
              ),
            },
            cliente,
          ),
        };
        operacao.current = tentativa;
      }
      const recibo = await cliente.dados.enviar(tentativa.operacao);
      sinal.throwIfAborted();
      if (recibo.result !== "applied" || !recibo.version) {
        interromper();
        setErro("A configuração mudou. Abra o Cofre novamente.");
        return;
      }
      tentativa.revisao = recibo.version;
      setRevelada(tentativa.preparado.chave);
      setGrupos(doisGrupos());
      setPasso("guardar");
      void situacao.revalidar();
    });
  }

  function confirmar() {
    const tentativa = operacao.current;
    if (!tentativa?.revisao) return;
    const partes = tentativa.preparado.chave.split("-");
    if (
      grupoDigitado(primeiro) !== partes[grupos[0]] ||
      grupoDigitado(segundo) !== partes[grupos[1]]
    ) {
      setErro("Os grupos não conferem. Confira a chave que você guardou.");
      return;
    }
    void executar(async (sinal) => {
      const revisao = tentativa.revisao;
      if (!revisao) return;
      const id = tentativa.preparado.cofre;
      tentativa.confirmar ??= criarOperacao(
        {
          command: "confirmarCofre",
          entity_id: tentativa.operacao.entity_id,
          observed_version: revisao,
          changes: {
            vault_id: { seen: id, next: id },
            revision: { seen: revisao, next: revisao },
            state: { seen: "unconfirmed", next: "confirmed" },
          },
        },
        cliente,
      );
      const recibo = await cliente.dados.enviar(tentativa.confirmar);
      sinal.throwIfAborted();
      interromper();
      if (recibo.result === "applied") {
        setConfigurado(true);
        setAviso("Chave confirmada. O Cofre foi configurado.");
      } else setErro("A configuração mudou. Abra o Cofre novamente.");
    });
  }

  async function copiar() {
    const atual = operacao.current;
    try {
      await navigator.clipboard.writeText(revelada);
      if (operacao.current !== atual) return;
      setSalva(true);
      setAviso("Chave copiada.");
    } catch {
      if (operacao.current !== atual) return;
      setAviso("Não foi possível copiar. Você pode anotar, imprimir ou guardar em arquivo.");
    }
  }

  function baixar() {
    const endereco = URL.createObjectURL(new Blob([`${revelada}\n`], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = endereco;
    link.download = "chave-do-cofre.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(endereco), 1_000);
    setSalva(true);
  }

  function imprimir() {
    document.documentElement.setAttribute("data-imprimir-cofre", "");
    try {
      window.print();
      setSalva(true);
    } finally {
      document.documentElement.removeAttribute("data-imprimir-cofre");
    }
  }

  const emAndamento =
    passo !== "bloqueado" &&
    passo !== "acesso" &&
    passo !== "aberto" &&
    passo !== "trocar" &&
    passo !== "recomecar";
  const abrirProtecao = (evento: MouseEvent<HTMLButtonElement>) =>
    sobreAProtecao.abrir(evento.currentTarget);
  const codigo = situacao.erro instanceof FalhaDeDados ? situacao.erro.codigo : undefined;
  const indisponivel =
    codigo === "nao_encontrado" || codigo === "sem_permissao" || codigo === "modulo_desativado";
  const semInternet =
    codigo === "sem_internet" ||
    (codigo === "sem_resposta" && typeof navigator !== "undefined" && navigator.onLine === false);
  if (indisponivel && !aberto) {
    return (
      <TelaEstado
        titulo="Página indisponível"
        descricao="Este acesso não está disponível para a sua conta."
        icone="permissao"
      >
        {aviso && <p role="status">{aviso}</p>}
      </TelaEstado>
    );
  }

  return (
    <div
      className="cofre-tela"
      data-assistente="fechado"
      data-sem-retorno-de-foco
      ref={foco.regiao}
      onFocusCapture={foco.aoFocar}
    >
      <header className="cofre-cabecalho">
        <div>
          <h1 tabIndex={-1}>Cofre</h1>
          <p>
            {passo === "aberto"
              ? "Espaço privado"
              : passo === "bloqueado" || passo === "acesso"
                ? "Acesso protegido"
                : "Proteção do Cofre"}
          </p>
        </div>
        {passo === "aberto" && (
          <div className="cofre-acoes">
            <Botao
              variante="contorno"
              onClick={() => {
                if (edicao.current()) setPergunta("trocar");
                else {
                  setViaTroca("senha");
                  setPasso("trocar");
                }
              }}
            >
              Trocar senha e chave
            </Botao>
            <Botao
              onClick={() => {
                if (edicao.current()) setPergunta("bloquear");
                else interromper();
              }}
            >
              <Icone nome="permissao" tamanho={16} />
              Bloquear
            </Botao>
          </div>
        )}
        {situacao.dados && !situacao.erro && passo === "bloqueado" && (
          <Botao variante="contorno" onClick={iniciar}>
            <Icone nome="permissao" tamanho={16} />
            {rotulo}
          </Botao>
        )}
      </header>
      {aviso && <p role="status">{aviso}</p>}
      {voltarAoOnboarding && (
        <Botao variante="texto" onClick={voltarAoOnboarding}>
          {confirmado ? "Continuar a configuração" : "Voltar à configuração"}
        </Botao>
      )}
      {(!situacao.dados || situacao.erro) &&
      !(
        situacao.dados &&
        (passo === "aberto" ||
          ((passo === "trocar" || passo === "recomecar") && !recusaDefinitiva(situacao.erro)))
      ) ? (
        <TelaEstado
          titulo={
            semInternet
              ? tituloSemServico("Sem internet")
              : situacao.erro
                ? "Cofre indisponível"
                : "Abrindo o Cofre"
          }
          descricao={
            semInternet
              ? avisoSemServico("Conecte-se para continuar.")
              : situacao.erro
                ? "Tente abrir o Cofre novamente."
                : "Lendo a configuração."
          }
          icone={semInternet ? "offline" : situacao.erro ? "erro" : "sincronizando"}
          andamento={!situacao.erro}
        >
          {situacao.erro && (
            <Botao variante="contorno" onClick={situacao.tentarDeNovo}>
              Tentar de novo
            </Botao>
          )}
        </TelaEstado>
      ) : passo === "aberto" && aberto && aberto.conta === cliente.dados.conta ? (
        <>
          {pergunta && (
            <PerguntaDeDescarte
              continuarRef={continuarRef}
              titulo={
                pergunta === "trocar"
                  ? "Descartar a edição não salva para trocar a senha?"
                  : "Descartar a edição que ainda não foi salva e bloquear?"
              }
              continuar={() => foco.continuar(() => setPergunta(null))}
              descartar={() => {
                const decisao = pergunta;
                setPergunta(null);
                if (decisao === "bloquear") interromper();
                else {
                  setViaTroca("senha");
                  setPasso("trocar");
                }
              }}
            />
          )}
          <div hidden={recusaDefinitiva(situacao.erro) || pergunta !== null}>
            <CofreAbertoNaTela
              aberto={aberto}
              edicao={edicao}
              aoAvisarCopia={setAviso}
              minutosParaBloquear={PRAZO_DE_INATIVIDADE_MS / 60_000}
              aoAbrirProtecao={abrirProtecao}
              reautenticar={reautenticar}
              aoRecusarPasse={() => {
                void situacao.revalidar();
              }}
            />
          </div>
        </>
      ) : (
        <section className="cofre-cartao" aria-label="Acesso privado">
          {passo === "bloqueado" && (
            <>
              <Icone nome="cofre" className="cofre-icone" />
              <h2>Cofre bloqueado</h2>
              <div>
                <p>O acesso ao Cofre é separado da sua conta.</p>
                <p>
                  {confirmado
                    ? "Use a senha própria do Cofre."
                    : pendente
                      ? "A configuração está pendente."
                      : "Crie uma senha própria e guarde a chave de recuperação."}
                </p>
              </div>
              <Botao onClick={iniciar}>
                <Icone nome="permissao-aberta" tamanho={16} />
                {rotulo}
              </Botao>
              <Botao variante="texto" onClick={abrirProtecao}>
                Ver proteção
              </Botao>
            </>
          )}
          {passo === "recomecar" && situacao.dados?.state === "confirmed" && (
            <RecomecoDoCofre
              key={cliente.dados.conta}
              dados={situacao.dados}
              aoCancelar={() => setPasso("acesso")}
              aoConcluir={() => {
                setConfigurado(false);
                interromper();
                setAviso("O Cofre foi apagado. Você pode criar outro quando quiser.");
              }}
            />
          )}
          {passo === "trocar" && situacao.dados?.state === "confirmed" && (
            <TrocaDoCofre
              key={cliente.dados.conta}
              dados={situacao.dados}
              via={viaTroca}
              relerSituacao={async () =>
                situacaoDoCofre.parse(
                  await cliente.dados.consultar("situacaoDoCofre", {}, { somenteServico: true }),
                )
              }
              aoCancelar={() => {
                trocaIncerta.current = false;
                setPasso(abertoAtual.current ? "aberto" : "acesso");
              }}
              aoMudarIncerteza={(incerta) => {
                trocaIncerta.current = incerta;
              }}
              aoConcluir={() => {
                interromper();
                setAviso("Senha e chave alteradas. Desbloqueie o Cofre com a nova senha.");
              }}
              aoDesatualizar={() => {
                interromper();
                setErro(
                  "O Cofre mudou em outro aparelho. Abra-o novamente antes de tentar a troca.",
                );
              }}
            />
          )}
          {passo === "acesso" && (
            <>
              <Icone nome="cofre" className="cofre-icone" />
              <h2 ref={titulo} tabIndex={-1}>
                Senha do Cofre
              </h2>
              <p>Digite a senha que você criou para o Cofre.</p>
              <p className="cofre-atencao">
                <Icone nome="aviso" tamanho={18} />
                <span>
                  Este aparelho pode não ter configurado este Cofre. Confirme que você o reconhece
                  antes de guardar itens.
                </span>
              </p>
              <Campo
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                id="cofre-senha-abertura"
                rotulo="Senha do Cofre"
                type="password"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                value={senha}
                disabled={ocupado}
                onChange={(evento) => setSenha(evento.target.value)}
              />
              <Botao
                variante="texto"
                disabled={ocupado}
                onClick={() => {
                  setSenha("");
                  setViaTroca("recuperacao");
                  setPasso("trocar");
                }}
              >
                Usar chave de recuperação
              </Botao>
              <Botao
                variante="texto"
                disabled={ocupado}
                onClick={() => {
                  setSenha("");
                  setPasso("recomecar");
                }}
              >
                Perdi a senha e a chave
              </Botao>
              <div className="cofre-acoes">
                <Botao variante="contorno" onClick={() => interromper(false)}>
                  Voltar
                </Botao>
                <Botao carregando={ocupado} disabled={!senha} onClick={abrirCofre}>
                  <Icone nome="permissao-aberta" tamanho={16} />
                  Desbloquear
                </Botao>
              </div>
            </>
          )}
          {passo === "senha" && (
            <>
              <p className="cofre-etapa">Passo 1 de 3</p>
              <h2 ref={titulo} tabIndex={-1}>
                Crie a senha do Cofre
              </h2>
              <p id="cofre-orientacao">
                Use uma senha diferente da senha da conta com pelo menos {SENHA_MINIMA} caracteres.
                Espaços podem ficar no meio da senha.
              </p>
              {retomada && (
                <p className="cofre-atencao">
                  A chave anterior será substituída ao gerar uma nova.
                </p>
              )}
              <Campo
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                id="cofre-senha-propria"
                rotulo="Senha do Cofre"
                type="password"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                disabled={ocupado || Boolean(operacao.current)}
                maxLength={SENHA_MAXIMA * 2}
                value={senha}
                onChange={(evento) => setSenha(evento.target.value)}
                aria-describedby="cofre-orientacao cofre-forca"
              />
              <p id="cofre-forca" aria-live="polite">
                {senha && (recusaDaSenhaDoCofre(senha) ?? forca(senha))}
              </p>
              <Selecao
                rotulo="Sem a senha e sem a chave, ninguém recupera o que está aqui, nem o suporte."
                checked={entendeu}
                disabled={ocupado}
                onChange={(evento) => setEntendeu(evento.target.checked)}
              />
              <Botao
                carregando={ocupado}
                disabled={!operacao.current && (!entendeu || !senhaDoCofreAceita(senha))}
                onClick={continuarDaSenha}
              >
                {operacao.current && !ocupado ? "Tentar de novo" : "Gerar chave"}
              </Botao>
            </>
          )}
          {passo === "guardar" && (
            <>
              <p className="cofre-etapa">Passo 2 de 3</p>
              <h2 ref={titulo} tabIndex={-1}>
                Guarde a chave de recuperação
              </h2>
              <p>
                Guarde-a longe deste aparelho e separada da senha. Esta é a única vez que você
                poderá vê-la.
              </p>
              {retomada && <p className="cofre-atencao">A chave anterior não vale mais.</p>}
              <output className="cofre-chave" aria-label="Chave de recuperação">
                <code>{revelada}</code>
              </output>
              <div className="cofre-acoes">
                <Botao variante="contorno" onClick={() => void copiar()}>
                  <Icone nome="copiar" tamanho={16} />
                  Copiar
                </Botao>
                <Botao variante="contorno" onClick={imprimir}>
                  Imprimir
                </Botao>
                <Botao variante="contorno" onClick={baixar}>
                  Guardar em arquivo
                </Botao>
              </div>
              <Selecao
                rotulo={ANOTADA}
                checked={anotada}
                onChange={(evento) => setAnotada(evento.target.checked)}
              />
              <Botao
                disabled={!salva && !anotada}
                onClick={() => {
                  setRevelada("");
                  setAviso("");
                  setPasso("confirmar");
                }}
              >
                Continuar
              </Botao>
            </>
          )}
          {passo === "confirmar" && (
            <>
              <p className="cofre-etapa">Passo 3 de 3</p>
              <h2 ref={titulo} tabIndex={-1}>
                Confirme a chave que guardou
              </h2>
              <p>Digite os dois grupos indicados.</p>
              <div className="cofre-grupos">
                <Campo
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  id="cofre-grupo-um"
                  rotulo={`Grupo ${grupos[0] + 1}`}
                  value={primeiro}
                  disabled={ocupado}
                  maxLength={4}
                  onChange={(evento) => setPrimeiro(evento.target.value)}
                />
                <Campo
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  id="cofre-grupo-dois"
                  rotulo={`Grupo ${grupos[1] + 1}`}
                  value={segundo}
                  disabled={ocupado}
                  maxLength={4}
                  onChange={(evento) => setSegundo(evento.target.value)}
                />
              </div>
              <div className="cofre-acoes">
                <Botao
                  variante="contorno"
                  disabled={ocupado}
                  onClick={() => {
                    setRevelada(operacao.current?.preparado.chave ?? "");
                    setPrimeiro("");
                    setSegundo("");
                    setErro("");
                    setPasso("guardar");
                  }}
                >
                  Voltar
                </Botao>
                <Botao
                  carregando={ocupado}
                  disabled={primeiro.length !== 4 || segundo.length !== 4}
                  onClick={confirmar}
                >
                  Confirmar chave
                </Botao>
              </div>
            </>
          )}
          {emAndamento && (
            <Botao variante="texto" onClick={() => interromper(false)}>
              Interromper configuração
            </Botao>
          )}
          {erro && (
            <p className="erro" role="alert">
              {erro}
            </p>
          )}
        </section>
      )}
      {sobreAProtecao.montar((acionador, fechar) => (
        <SobreAProtecao acionador={acionador} aoFechar={fechar} />
      ))}
    </div>
  );
}
