import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useProtegerRascunho } from "@app/cliente/interface";
import { criarOperacoesPrivadas } from "@app/cliente/privadas";
import { avisoSemConcluir, Botao, Campo, PerguntaDeDescarte, Selecao } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { SituacaoDoCofre } from "../contrato.ts";
import { recusaDaSenhaDoCofre, SENHA_MAXIMA, senhaDoCofreAceita } from "../dominio.ts";
import { mensagemDaCota } from "./cota.ts";
import { prepararAbertura, prepararTroca } from "./formato.ts";
import { useFocoDaPergunta } from "./pergunta.ts";

type SituacaoConfirmada = Exclude<SituacaoDoCofre, { state: "empty" }>;
type Via = "senha" | "recuperacao";
type Preparado = Awaited<ReturnType<typeof prepararTroca>>;
type Passo = "credencial" | "senha" | "guardar" | "confirmar";

/**
 * Recusas com que o serviço diz que nada foi gravado. Sem resposta e falha dele ficam de fora, e
 * também `sem_sessao`, `aceite_pendente`, `conta_suspensa`, `conta_excluida` e
 * `app_desatualizado`: o app do Mac pode devolver esses cinco no lugar do recibo de uma troca já
 * gravada, porque a recusa é de outro pedido ou o acesso mudou no meio.
 */
const NADA_GRAVADO = [
  "sem_permissao",
  "invalido",
  "nao_encontrado",
  "modulo_desativado",
  "modulo_desligado",
  "limite_gravacoes_conta_nova",
];

/** A chave, as provas e a operação pendente vivem apenas enquanto esta tela estiver montada. */
export function TrocaDoCofre({
  dados,
  via,
  aoCancelar,
  aoConcluir,
  aoDesatualizar,
  aoMudarIncerteza,
  relerSituacao,
}: {
  dados: SituacaoConfirmada;
  via: Via;
  aoCancelar: () => void;
  aoConcluir: () => void;
  aoDesatualizar: () => void;
  aoMudarIncerteza: (incerta: boolean) => void;
  relerSituacao: () => Promise<SituacaoDoCofre>;
}) {
  const cliente = useCliente();
  const [passo, setPasso] = useState<Passo>("credencial");
  const [credencial, setCredencial] = useState("");
  const [senha, setSenha] = useState("");
  const [anotada, setAnotada] = useState(false);
  const [primeiro, setPrimeiro] = useState("");
  const [segundo, setSegundo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [incerto, setIncerto] = useState(false);
  const [perguntando, setPerguntando] = useState(false);
  const foco = useFocoDaPergunta(perguntando);
  const continuarRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (perguntando) continuarRef.current?.focus();
  }, [perguntando]);
  const [erro, setErro] = useState("");
  const [chaveVisivel, setChaveVisivel] = useState(true);
  const referencia = useRef(dados);
  const anterior = useRef<{ credencial: string; envelope: string } | null>(null);
  const preparado = useRef<Preparado | null>(null);
  const operacao = useRef<Operacao | null>(null);
  const trabalho = useRef<AbortController | null>(null);
  const grupos = useRef<[number, number]>([0, 1]);
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    void passo;
    titulo.current?.focus();
  }, [passo]);
  useProtegerRascunho(passo !== "credencial");
  useEffect(() => {
    if (passo !== "guardar" || !chaveVisivel) return;
    const prazo = setTimeout(() => setChaveVisivel(false), 300_000);
    return () => clearTimeout(prazo);
  }, [passo, chaveVisivel]);

  useEffect(
    () => () => {
      trabalho.current?.abort();
      anterior.current = null;
      preparado.current = null;
      operacao.current = null;
    },
    [],
  );

  function executar(acao: (sinal: AbortSignal) => Promise<void>) {
    if (trabalho.current) return;
    const controle = new AbortController();
    trabalho.current = controle;
    setOcupado(true);
    setErro("");
    void acao(controle.signal)
      .catch((falha: unknown) => {
        if (!controle.signal.aborted) {
          setErro(
            mensagemDaCota(falha, cliente.relogio.agora()) ??
              (falha instanceof FalhaDeDados && falha.codigo === "sem_permissao"
                ? "Não foi possível conferir. Verifique os dados ou aguarde para tentar de novo."
                : avisoSemConcluir(
                    "Não foi possível concluir. Confira a conexão e tente de novo.",
                    falha,
                  )),
          );
        }
      })
      .finally(() => {
        if (trabalho.current === controle) {
          trabalho.current = null;
          setOcupado(false);
        }
      });
  }

  function conferirVia() {
    if (!credencial) return;
    executar(async (sinal) => {
      const digitada = credencial;
      setCredencial("");
      const atual = await relerSituacao();
      sinal.throwIfAborted();
      if (
        atual.state !== "confirmed" ||
        atual.vault_id !== dados.vault_id ||
        atual.generation !== dados.generation
      ) {
        aoDesatualizar();
        return;
      }
      referencia.current = atual;
      const abertura = await prepararAbertura(cliente.dados.conta, atual, via, digitada, sinal);
      sinal.throwIfAborted();
      const resposta = await criarOperacoesPrivadas(cliente.dados.conta).executar(
        via === "senha" ? "abrirCofrePorSenha" : "abrirCofrePorRecuperacao",
        { vault_id: atual.vault_id, verifier: abertura.verificador },
      );
      sinal.throwIfAborted();
      const envelope = z.object({ envelope: z.string() }).parse(resposta.data).envelope;
      anterior.current = { credencial: digitada, envelope };
      setPasso("senha");
    });
  }

  function gerar() {
    const entrada = anterior.current;
    if (!entrada || !senhaDoCofreAceita(senha)) return;
    executar(async (sinal) => {
      const nova = senha;
      setSenha("");
      const resultado = await prepararTroca(
        cliente.dados.conta,
        referencia.current,
        via,
        entrada.credencial,
        entrada.envelope,
        nova,
        sinal,
      );
      sinal.throwIfAborted();
      anterior.current = null;
      preparado.current = resultado;
      const bytes = crypto.getRandomValues(new Uint8Array(2));
      const primeiroGrupo = (bytes[0] ?? 0) % 9;
      const outro = (bytes[1] ?? 0) % 8;
      const segundoGrupo = outro >= primeiroGrupo ? outro + 1 : outro;
      grupos.current =
        primeiroGrupo < segundoGrupo
          ? [primeiroGrupo, segundoGrupo]
          : [segundoGrupo, primeiroGrupo];
      setPasso("guardar");
    });
  }

  function confirmar() {
    const pronta = preparado.current;
    if (!pronta) return;
    const partes = pronta.chave.split("-");
    const normalizar = (texto: string) =>
      texto.trim().toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
    if (
      normalizar(primeiro) !== partes[grupos.current[0]] ||
      normalizar(segundo) !== partes[grupos.current[1]]
    ) {
      setErro("Os grupos não conferem. Confira a chave que você guardou.");
      return;
    }
    executar(async (sinal) => {
      const nova = pronta.configuracao;
      const dados = referencia.current;
      const campos = {
        vault_id: dados.vault_id,
        revision: dados.revision,
        generation: dados.generation,
        verifier: pronta.verificadorAtual,
        proof: pronta.provaDaChave,
        password_salt: nova.password_salt,
        password_envelope: nova.password_envelope,
        password_verifier_hash: nova.password_verifier_hash,
        recovery_envelope: nova.recovery_envelope,
        recovery_verifier_hash: nova.recovery_verifier_hash,
      };
      operacao.current ??= criarOperacao(
        {
          command: via === "senha" ? "trocarCofrePorSenha" : "trocarCofrePorRecuperacao",
          entity_id: dados.vault_id,
          observed_version: dados.revision,
          changes: Object.fromEntries(
            Object.entries(campos).map(([nome, next]) => [nome, { seen: null, next }]),
          ),
        },
        cliente,
      );
      // Verdadeiro quando um envio anterior ficou sem resposta: uma recusa agora não o desfaz.
      const emDuvida = incerto;
      setIncerto(true);
      aoMudarIncerteza(true);
      const recibo = await criarOperacoesPrivadas(cliente.dados.conta)
        .enviar(operacao.current)
        .catch((falha: unknown) => {
          const nadaFoiGravado =
            falha instanceof FalhaDeDados && NADA_GRAVADO.includes(falha.codigo);
          if (!sinal.aborted && !emDuvida && nadaFoiGravado) {
            setIncerto(false);
            aoMudarIncerteza(false);
          }
          throw falha;
        });
      sinal.throwIfAborted();
      if (recibo.result !== "applied") {
        anterior.current = null;
        preparado.current = null;
        operacao.current = null;
        aoDesatualizar();
        return;
      }
      anterior.current = null;
      preparado.current = null;
      operacao.current = null;
      aoConcluir();
    });
  }

  function cancelar() {
    if (incerto) {
      setPerguntando(true);
      return;
    }
    aoCancelar();
  }

  return (
    <>
      {perguntando && (
        <PerguntaDeDescarte
          continuarRef={continuarRef}
          titulo="A troca pode ter sido concluída. Guarde a chave nova e a anterior até confirmar qual funciona. Sair agora?"
          rotuloContinuar="Continuar"
          rotuloDescartar="Sair"
          continuar={() => foco.continuar(() => setPerguntando(false))}
          descartar={aoCancelar}
        />
      )}
      <div
        className="cofre-passo"
        ref={foco.regiao}
        hidden={perguntando}
        onFocusCapture={foco.aoFocar}
      >
        {passo === "credencial" && (
          <>
            <h2 ref={titulo} tabIndex={-1}>
              {via === "senha" ? "Confirme a senha do Cofre" : "Use a chave de recuperação"}
            </h2>
            <p>
              {via === "senha"
                ? "Digite a senha atual para trocá-la."
                : "Digite a chave que você guardou para recuperar o acesso."}
            </p>
            <Campo
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              id="cofre-troca-credencial"
              rotulo={via === "senha" ? "Senha atual do Cofre" : "Chave de recuperação"}
              type="password"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              value={credencial}
              disabled={ocupado}
              onChange={(evento) => setCredencial(evento.target.value)}
            />
            <Botao carregando={ocupado} disabled={!credencial} onClick={conferirVia}>
              Continuar
            </Botao>
          </>
        )}
        {passo === "senha" && (
          <>
            <h2 ref={titulo} tabIndex={-1}>
              Escolha a nova senha do Cofre
            </h2>
            <p>
              Use uma senha diferente da senha da conta. A senha e a chave anteriores deixam de
              valer depois da confirmação.
            </p>
            <Campo
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              id="cofre-troca-nova-senha"
              rotulo="Nova senha do Cofre"
              type="password"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              maxLength={SENHA_MAXIMA * 2}
              value={senha}
              disabled={ocupado}
              onChange={(evento) => setSenha(evento.target.value)}
            />
            {senha && <p className="erro">{recusaDaSenhaDoCofre(senha)}</p>}
            <Botao carregando={ocupado} disabled={!senhaDoCofreAceita(senha)} onClick={gerar}>
              Gerar nova chave
            </Botao>
          </>
        )}
        {passo === "guardar" && (
          <>
            <h2 ref={titulo} tabIndex={-1}>
              Guarde a nova chave
            </h2>
            <p>
              Anote-a e guarde-a longe deste aparelho. A chave anterior só deixa de valer depois da
              confirmação.
            </p>
            <output className="cofre-chave" aria-label="Nova chave de recuperação">
              <code>{chaveVisivel ? preparado.current?.chave : "Chave oculta"}</code>
            </output>
            {!chaveVisivel && (
              <Botao variante="contorno" onClick={() => setChaveVisivel(true)}>
                Mostrar chave
              </Botao>
            )}
            <Selecao
              rotulo="Anotei a nova chave e vou guardá-la longe deste aparelho."
              checked={anotada}
              onChange={(evento) => setAnotada(evento.target.checked)}
            />
            <Botao disabled={!anotada} onClick={() => setPasso("confirmar")}>
              Continuar
            </Botao>
          </>
        )}
        {passo === "confirmar" && (
          <>
            <h2 ref={titulo} tabIndex={-1}>
              Confirme a nova chave
            </h2>
            <p>Digite os dois grupos indicados da chave que guardou.</p>
            <div className="cofre-grupos">
              <Campo
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                id="cofre-troca-primeiro"
                rotulo={`Grupo ${grupos.current[0] + 1}`}
                value={primeiro}
                maxLength={4}
                disabled={ocupado}
                onChange={(evento) => setPrimeiro(evento.target.value)}
              />
              <Campo
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                id="cofre-troca-segundo"
                rotulo={`Grupo ${grupos.current[1] + 1}`}
                value={segundo}
                maxLength={4}
                disabled={ocupado}
                onChange={(evento) => setSegundo(evento.target.value)}
              />
            </div>
            <div className="cofre-acoes">
              <Botao
                variante="contorno"
                disabled={ocupado || incerto}
                onClick={() => setPasso("guardar")}
              >
                Voltar
              </Botao>
              <Botao
                carregando={ocupado}
                disabled={primeiro.length !== 4 || segundo.length !== 4}
                onClick={confirmar}
              >
                {incerto ? "Tentar de novo" : "Confirmar troca"}
              </Botao>
            </div>
          </>
        )}
        <Botao variante="texto" disabled={ocupado} onClick={cancelar}>
          Cancelar
        </Botao>
        {erro && (
          <p className="erro" role="alert">
            {erro}
          </p>
        )}
      </div>
    </>
  );
}
