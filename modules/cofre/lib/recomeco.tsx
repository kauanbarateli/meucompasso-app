import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useProtegerRascunho } from "@app/cliente/interface";
import { criarOperacoesPrivadas } from "@app/cliente/privadas";
import { Botao, Campo, Icone, PerguntaDeDescarte, Selecao } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import type { SituacaoDoCofre } from "../contrato.ts";
import { mensagemDaCota } from "./cota.ts";
import { useFocoDaPergunta } from "./pergunta.ts";

type SituacaoConfirmada = Exclude<SituacaoDoCofre, { state: "empty" }>;

/** A senha da conta e o pedido só existem na memória desta tela. */
export function RecomecoDoCofre({
  dados,
  aoCancelar,
  aoConcluir,
}: {
  dados: SituacaoConfirmada;
  aoCancelar: () => void;
  aoConcluir: () => void;
}) {
  const cliente = useCliente();
  const [senha, setSenha] = useState("");
  const [confirmado, setConfirmado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [incerto, setIncerto] = useState(false);
  const [perguntando, setPerguntando] = useState(false);
  const foco = useFocoDaPergunta(perguntando);
  const continuarRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (perguntando) continuarRef.current?.focus();
  }, [perguntando]);
  const [erro, setErro] = useState("");
  const operacao = useRef<Operacao | null>(null);
  const ativa = useRef(true);
  const enviando = useRef(false);
  const titulo = useRef<HTMLHeadingElement>(null);
  useProtegerRascunho(Boolean(senha) || incerto);
  useEffect(() => {
    ativa.current = true;
    titulo.current?.focus();
    return () => {
      ativa.current = false;
      operacao.current = null;
    };
  }, []);

  async function apagar() {
    if (enviando.current || (!operacao.current && (!confirmado || !senha))) return;
    enviando.current = true;
    setOcupado(true);
    setErro("");
    try {
      operacao.current ??= criarOperacao(
        {
          command: "recomecarCofre",
          entity_id: dados.vault_id,
          observed_version: dados.revision,
          changes: {
            vault_id: { seen: null, next: dados.vault_id },
            revision: { seen: null, next: dados.revision },
            generation: { seen: null, next: dados.generation },
            account_password: { seen: null, next: senha },
            confirm: { seen: null, next: true },
          },
        },
        cliente,
      );
      setSenha("");
      setIncerto(true);
      const recibo = await criarOperacoesPrivadas(cliente.dados.conta).enviar(operacao.current);
      if (!ativa.current) return;
      if (recibo.result !== "applied") {
        setIncerto(false);
        operacao.current = null;
        setErro("O Cofre mudou. Abra esta tela novamente antes de recomeçar.");
        return;
      }
      operacao.current = null;
      aoConcluir();
    } catch (falha) {
      if (ativa.current) {
        const cota = mensagemDaCota(falha, cliente.relogio.agora());
        if (cota) {
          setIncerto(false);
          operacao.current = null;
          setErro(cota);
        } else if (falha instanceof FalhaDeDados && falha.codigo === "sem_permissao") {
          setIncerto(false);
          operacao.current = null;
          setErro(
            "Não foi possível confirmar. Confira a senha da conta ou aguarde para tentar de novo.",
          );
        } else setErro("Não recebemos o resultado. Tente de novo para conferir a mesma operação.");
      }
    } finally {
      enviando.current = false;
      if (ativa.current) setOcupado(false);
    }
  }

  return (
    <>
      {perguntando && (
        <PerguntaDeDescarte
          continuarRef={continuarRef}
          titulo="A exclusão pode ter sido concluída. Sair sem confirmar o resultado?"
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
        <h2 ref={titulo} tabIndex={-1}>
          Apagar o Cofre e recomeçar
        </h2>
        <p className="cofre-atencao">
          <Icone nome="aviso" tamanho={18} />
          <span>
            Todos os itens cifrados deste Cofre serão apagados definitivamente. Sem a senha e sem a
            chave, ninguém pode recuperá-los.
          </span>
        </p>
        <p>Os demais dados da conta continuam como estão.</p>
        <Campo
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          id="cofre-recomeco-senha"
          rotulo="Senha da conta"
          type="password"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          maxLength={1024}
          value={senha}
          disabled={ocupado || incerto}
          onChange={(evento) => setSenha(evento.target.value)}
        />
        <Selecao
          rotulo="Entendo que os itens serão apagados e não poderão ser recuperados."
          checked={confirmado}
          disabled={ocupado || incerto}
          onChange={(evento) => setConfirmado(evento.target.checked)}
        />
        <div className="cofre-acoes">
          <Botao
            variante="contorno"
            disabled={ocupado}
            onClick={() => {
              if (incerto) {
                setPerguntando(true);
                return;
              }
              aoCancelar();
            }}
          >
            Voltar
          </Botao>
          <Botao
            className="cofre-apagar"
            carregando={ocupado}
            disabled={!incerto && (!senha || !confirmado)}
            onClick={() => void apagar()}
          >
            {incerto ? "Tentar de novo" : "Apagar o Cofre"}
          </Botao>
        </div>
        {erro && (
          <p className="erro" role="alert">
            {erro}
          </p>
        )}
      </div>
    </>
  );
}
