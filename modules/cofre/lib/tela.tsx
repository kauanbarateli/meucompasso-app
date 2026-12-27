import { lerProduto } from "@app/base/produto";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useHistoricoDoDialogo } from "@app/cliente/interface";
import { criarOperacoesPrivadas } from "@app/cliente/privadas";
import {
  Botao,
  Campo,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  Selecao,
  TelaEstado,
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
import { prepararAbertura, prepararConfiguracao } from "./formato.ts";
import "./cofre.css";

type Preparado = Awaited<ReturnType<typeof prepararConfiguracao>>;
type Passo = "bloqueado" | "senha" | "guardar" | "confirmar" | "acesso" | "aberto";
type Configuracao = {
  operacao: Operacao;
  preparado: Preparado;
  revisao?: number;
  confirmar?: Operacao;
};

const ANOTADA = "Anotei a chave e vou guardá-la longe deste aparelho.";

function useSituacaoDoCofre() {
  return useConsulta("situacaoDoCofre", {
    mudaComDia: false,
    validade: 60_000,
    validar: (valor) => situacaoDoCofre.parse(valor),
  });
}

export function useCofreLiberado() {
  const situacao = useSituacaoDoCofre();
  return Boolean(situacao.dados && !situacao.erro);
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
        <Botao variante="texto" aria-label="Fechar" onClick={fechar}>
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      <DialogoCorpo>
        <p>O acesso é separado da sua conta do {lerProduto().nome}.</p>
        <p>O bloqueio está previsto ao sair ou após 5 minutos sem uso.</p>
        <p>A busca geral e o Timbro ficam fora do Cofre.</p>
      </DialogoCorpo>
      <DialogoRodape>
        <Botao onClick={fechar}>Entendi</Botao>
      </DialogoRodape>
    </Dialogo>
  );
}

export function TelaDoCofre() {
  const cliente = useCliente();
  const situacao = useSituacaoDoCofre();
  const [passo, setPasso] = useState<Passo>("bloqueado");
  const [senha, setSenha] = useState("");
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
  const [acionador, setAcionador] = useState<HTMLElement | null>(null);
  const [aberto, setAberto] = useState<CofreAberto | null>(null);
  const abertoAtual = useRef<CofreAberto | null>(null);
  const edicao = useRef(false);
  const ultimaAtividade = useRef(Date.now());
  const contaAnterior = useRef(cliente.dados.conta);
  const operacao = useRef<Configuracao | null>(null);
  const trabalho = useRef<AbortController | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (contaAnterior.current !== cliente.dados.conta) {
      contaAnterior.current = cliente.dados.conta;
      setAberto(null);
      setSenha("");
      setConfigurado(false);
      setPasso("bloqueado");
    }
    const descartar = () => {
      trabalho.current?.abort();
      trabalho.current = null;
      operacao.current = null;
      const anterior = abertoAtual.current;
      abertoAtual.current = null;
      anterior?.controle.abort();
      if (anterior)
        void criarOperacoesPrivadas(anterior.conta)
          .executar("bloquearCofre", {
            vault_id: anterior.cofre,
            generation: anterior.geracao,
            authorization: anterior.passe,
          })
          .catch(() => {});
    };
    const saiu = () => {
      const perdeu = edicao.current;
      descartar();
      // O navegador pode congelar o documento logo depois de pagehide.
      flushSync(() => {
        setSenha("");
        setAberto(null);
        setRevelada("");
        setPrimeiro("");
        setSegundo("");
        setOcupado(false);
        if (perdeu) setAviso("O Cofre foi bloqueado e a edição não salva foi perdida.");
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
  }, [cliente.dados.conta]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: não reinicia o relógio por uma repintura.
  useEffect(() => {
    if (!aberto) return;
    ultimaAtividade.current = Date.now();
    const verificar = () => {
      const agora = Date.now();
      if (agora < ultimaAtividade.current || agora - ultimaAtividade.current >= 300_000) {
        const perdeu = edicao.current;
        interromper();
        if (perdeu) setAviso("O Cofre foi bloqueado e a edição não salva foi perdida.");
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
  }, [aberto]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a falha encerra imediatamente a sessão aberta.
  useEffect(() => {
    if (situacao.erro && abertoAtual.current) interromper();
  }, [situacao.erro]);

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
    setErro("");
    setAviso("");
    setEntendeu(false);
    setAnotada(false);
    setSalva(false);
    setRetomada(pendente);
    setPasso(confirmado ? "acesso" : "senha");
  }

  function interromper() {
    trabalho.current?.abort();
    trabalho.current = null;
    operacao.current = null;
    const anterior = abertoAtual.current;
    abertoAtual.current = null;
    anterior?.controle.abort();
    if (anterior)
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
    void situacao.revalidar();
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
          falha instanceof FalhaDeDados && falha.codigo === "sem_permissao"
            ? "Não foi possível desbloquear. Confira a senha ou aguarde para tentar de novo."
            : falha instanceof FalhaDeDados
              ? "A conexão foi interrompida. Tente de novo."
              : "Não foi possível concluir esta etapa. Tente de novo.",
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
        controle: new AbortController(),
      };
      abertoAtual.current = sessao;
      setAberto(sessao);
      setPasso("aberto");
    });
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

  const emAndamento = passo !== "bloqueado" && passo !== "acesso" && passo !== "aberto";
  const abrirProtecao = (evento: MouseEvent<HTMLButtonElement>) =>
    setAcionador(evento.currentTarget);
  const codigo = situacao.erro instanceof FalhaDeDados ? situacao.erro.codigo : undefined;
  const indisponivel =
    codigo === "nao_encontrado" || codigo === "sem_permissao" || codigo === "modulo_desativado";
  const semInternet =
    codigo === "sem_internet" ||
    (codigo === "sem_resposta" && typeof navigator !== "undefined" && navigator.onLine === false);
  if (indisponivel) {
    return (
      <TelaEstado
        titulo="Página indisponível"
        descricao="Este acesso não está disponível para a sua conta."
        icone="permissao"
      />
    );
  }

  return (
    <div className="cofre-tela" data-assistente="fechado">
      <header className="cofre-cabecalho">
        <div>
          <h1 tabIndex={-1}>Cofre</h1>
          <p>Espaço privado</p>
        </div>
        {passo === "aberto" && (
          <Botao
            onClick={() => {
              if (
                edicao.current &&
                !window.confirm("Descartar a edição que ainda não foi salva e bloquear?")
              )
                return;
              interromper();
            }}
          >
            Bloquear
          </Botao>
        )}
        {situacao.dados && !situacao.erro && passo === "bloqueado" && (
          <Botao onClick={iniciar}>
            <Icone nome="permissao" tamanho={16} />
            {rotulo}
          </Botao>
        )}
      </header>
      {!situacao.dados || situacao.erro ? (
        <TelaEstado
          titulo={
            semInternet ? "Sem internet" : situacao.erro ? "Cofre indisponível" : "Abrindo o Cofre"
          }
          descricao={
            semInternet
              ? "Conecte-se para continuar."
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
        <CofreAbertoNaTela aberto={aberto} edicao={edicao} />
      ) : (
        <section
          className={`cofre-cartao${passo === "bloqueado" ? " cofre-cartao--bloqueado" : ""}`}
          aria-label="Acesso privado"
        >
          {passo === "bloqueado" && (
            <>
              <span className="cofre-icone">
                <Icone nome="permissao" />
              </span>
              <h2>Cofre bloqueado</h2>
              <p>O acesso ao Cofre é separado da sua conta.</p>
              <p>
                {confirmado
                  ? "Use a senha própria do Cofre."
                  : pendente
                    ? "A configuração está pendente."
                    : "Crie uma senha própria e guarde a chave de recuperação."}
              </p>
              <Botao className="cofre-acao-principal" onClick={iniciar}>
                {rotulo}
              </Botao>
              <Botao variante="texto" onClick={abrirProtecao}>
                Ver proteção
              </Botao>
            </>
          )}
          {passo === "acesso" && (
            <>
              <h2 ref={titulo} tabIndex={-1}>
                Senha do Cofre
              </h2>
              <p>Digite a senha que você criou para o Cofre.</p>
              <p>
                Este aparelho pode não ter configurado este Cofre. Confirme que você o reconhece
                antes de guardar itens.
              </p>
              <Campo
                id="cofre-senha-abertura"
                rotulo="Senha do Cofre"
                type="password"
                autoComplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                value={senha}
                disabled={ocupado}
                onChange={(evento) => setSenha(evento.target.value)}
              />
              <div className="cofre-acoes">
                <Botao variante="contorno" onClick={interromper}>
                  Voltar
                </Botao>
                <Botao carregando={ocupado} disabled={!senha} onClick={abrirCofre}>
                  Desbloquear
                </Botao>
              </div>
            </>
          )}
          {passo === "senha" && (
            <>
              <p>Passo 1 de 3</p>
              <h2 ref={titulo} tabIndex={-1}>
                Crie a senha do Cofre
              </h2>
              <p id="cofre-orientacao">
                Use uma senha diferente da senha da conta com pelo menos {SENHA_MINIMA} caracteres.
                Espaços podem ficar no meio da senha.
              </p>
              {retomada && <p>A chave anterior será substituída ao gerar uma nova.</p>}
              <Campo
                id="cofre-senha-propria"
                rotulo="Senha do Cofre"
                type="password"
                autoComplete="off"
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
              <p>Passo 2 de 3</p>
              <h2 ref={titulo} tabIndex={-1}>
                Guarde a chave de recuperação
              </h2>
              <p>
                Guarde-a longe deste aparelho e separada da senha. Esta é a única vez que você
                poderá vê-la.
              </p>
              {retomada && <p>A chave anterior não vale mais.</p>}
              <output className="cofre-chave" aria-label="Chave de recuperação">
                <code>{revelada}</code>
              </output>
              <div className="cofre-acoes">
                <Botao variante="contorno" onClick={() => void copiar()}>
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
              <p>Passo 3 de 3</p>
              <h2 ref={titulo} tabIndex={-1}>
                Confirme a chave que guardou
              </h2>
              <p>Digite os dois grupos indicados.</p>
              <div className="cofre-acoes">
                <Campo
                  id="cofre-grupo-um"
                  rotulo={`Grupo ${grupos[0] + 1}`}
                  value={primeiro}
                  disabled={ocupado}
                  maxLength={4}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(evento) => setPrimeiro(evento.target.value)}
                />
                <Campo
                  id="cofre-grupo-dois"
                  rotulo={`Grupo ${grupos[1] + 1}`}
                  value={segundo}
                  disabled={ocupado}
                  maxLength={4}
                  autoComplete="off"
                  spellCheck={false}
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
            <Botao variante="texto" onClick={interromper}>
              Interromper configuração
            </Botao>
          )}
          {erro && (
            <p className="erro" role="alert">
              {erro}
            </p>
          )}
          {aviso && <p role="status">{aviso}</p>}
        </section>
      )}
      {acionador && <SobreAProtecao acionador={acionador} aoFechar={() => setAcionador(null)} />}
    </div>
  );
}
