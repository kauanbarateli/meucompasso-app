/** A primeira tarefa, no primeiro acesso: só o título, para hoje, e a saída sem escrever. */
import type { Fuso } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useProtegerRascunho } from "@app/cliente/interface";
import { Botao, Campo, useAdotarCampo, useHidratado } from "@app/ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { Tarefa } from "../dominio.ts";
import { terminarEnvio } from "./retomada.ts";
import { SalvamentoRecusado } from "./salvamento.ts";
import { recusaDoTitulo } from "./titulo.ts";
import { useSalvamento } from "./usar-salvamento.ts";

export function PrimeiraTarefa({
  fuso,
  aoDigitar,
  aoSalvar,
  aoPular,
  aoOcupar,
}: {
  /** Nulo enquanto a conta não foi lida: sem o fuso não há "hoje". */
  fuso: Fuso | null;
  aoDigitar: (titulo: string) => void;
  /** Há recibo: a tarefa existe, agora ou já antes de recarregar. */
  aoSalvar: (tarefa: Tarefa) => void;
  aoPular: () => void;
  aoOcupar?: (ocupado: boolean) => void;
}) {
  const hidratado = useHidratado();
  const { aceitesConfirmados = 0 } = useCliente();
  const campo = useRef<HTMLInputElement>(null);
  const emAndamento = useRef(false);
  const id = useId();
  const [titulo, setTitulo] = useState("");
  const [erroDoTitulo, setErroDoTitulo] = useState<string | null>(null);
  const [falha, setFalha] = useState<string | null>(null);
  const [aceitePendente, setAceitePendente] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const botaoDeSalvar = useRef<HTMLButtonElement>(null);
  const aceitesVistos = useRef(aceitesConfirmados);
  useAdotarCampo(campo, (valor) => {
    if (typeof valor === "string") {
      setTitulo(valor);
      aoDigitar(valor);
    }
  });
  useEffect(() => {
    if (aceitesVistos.current === aceitesConfirmados) return;
    aceitesVistos.current = aceitesConfirmados;
    if (!aceitePendente) return;
    setAceitePendente(false);
    setFalha(null);
    botaoDeSalvar.current?.focus();
  }, [aceitesConfirmados, aceitePendente]);
  useProtegerRascunho(titulo.length > 0);
  const { salvar, aviso } = useSalvamento(
    aoSalvar,
    () => campo.current?.value ?? "",
    true,
    () => campo.current !== null && document.activeElement === campo.current,
  );

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (emAndamento.current || !fuso) return;
    const recusa = recusaDoTitulo(titulo);
    if (recusa) {
      setErroDoTitulo(recusa);
      campo.current?.focus();
      return;
    }
    emAndamento.current = true;
    setEnviando(true);
    aoOcupar?.(true);
    setFalha(null);
    setAceitePendente(false);
    // Só volta a liberar quando não salva: depois de salvar, a tela troca.
    const liberar = () => {
      emAndamento.current = false;
      setEnviando(false);
      aoOcupar?.(false);
    };
    try {
      const tarefa = await salvar({ title: titulo, description: "", escolha: "hoje" }, fuso);
      if (tarefa) aoSalvar(tarefa);
      else liberar();
    } catch (erro) {
      setAceitePendente(erro instanceof FalhaDeDados && erro.codigo === "aceite_pendente");
      setFalha(
        erro instanceof FalhaDeDados || erro instanceof SalvamentoRecusado
          ? erro.message
          : "Não foi possível salvar. Tente de novo.",
      );
      liberar();
    }
  }

  return (
    <form method="post" noValidate className="primeira-tarefa" onSubmit={enviar}>
      <Campo
        ref={campo}
        id={id}
        rotulo="Título da tarefa"
        placeholder="Ex. Enviar a proposta para a Ana"
        autoComplete="off"
        erro={erroDoTitulo ?? undefined}
        aria-describedby={aviso ? `${id}-aviso` : undefined}
        value={titulo}
        readOnly={enviando}
        onChange={(evento) => {
          setTitulo(evento.currentTarget.value);
          setErroDoTitulo(null);
          aoDigitar(evento.currentTarget.value);
        }}
      />
      {aviso && (
        <span id={`${id}-aviso`} role="alert" className="tarefa-aviso">
          {aviso}
        </span>
      )}
      {falha && (
        <span role="alert" className="erro">
          {falha}
          {aceitePendente && (
            <>
              {" "}
              <a href="/aceite" target="_blank" rel="noopener noreferrer">
                Ler e aceitar os textos
              </a>
            </>
          )}
        </span>
      )}
      <div className="primeira-tarefa-acoes">
        <Botao
          ref={botaoDeSalvar}
          type="submit"
          variante="horizonte"
          carregando={enviando}
          disabled={!hidratado || !fuso}
        >
          Salvar no painel
        </Botao>
        <Botao
          variante="texto"
          className="primeira-tarefa-pular"
          onClick={() => {
            terminarEnvio();
            aoPular();
          }}
        >
          Fazer depois
        </Botao>
      </div>
    </form>
  );
}
