/** "Nova nota rápida" e as janelas dos cadernos. */
import { useCliente, useHistoricoDoDialogo, useProtegerRascunho } from "@app/cliente/interface";
import {
  AreaDeTexto,
  Botao,
  Campo,
  CampoEscolha,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
} from "@app/ui";
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { LIMITES } from "../contrato.ts";
import { documentoDoTexto, emUmaLinha } from "../dominio.ts";
import { criarCaderno, excluirCaderno, renomearCaderno, useComando } from "./comandos.ts";
import type { useEdicoes } from "./edicoes.ts";

/** A moldura comum: fechar passa pelo histórico, e o texto por salvar pede confirmação. */
function Janela({
  titulo,
  sujo,
  enviando,
  acao,
  perigo = false,
  aoEnviar,
  aoFechar,
  className,
  children,
}: {
  className?: string;
  titulo: string;
  sujo: boolean;
  enviando: boolean;
  acao: string;
  perigo?: boolean;
  /** Devolve verdadeiro quando entrou, e a janela fecha. */
  aoEnviar: () => Promise<boolean>;
  aoFechar: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const [perguntando, setPerguntando] = useState(false);
  const feito = useRef(false);
  const sujoAgora = useRef(sujo);
  sujoAgora.current = sujo;
  const ocupada = useRef(enviando);
  ocupada.current = enviando;
  useProtegerRascunho(sujo);
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);

  const { fechar, finalizar } = useHistoricoDoDialogo({
    dialogoRef,
    segurar: () => ocupada.current || (sujoAgora.current && !feito.current),
    aoImpedirVolta: () => voltar(),
    aoFechar,
  });
  function voltar() {
    if (ocupada.current) return;
    if (perguntando) setPerguntando(false);
    else if (sujoAgora.current) setPerguntando(true);
    else fechar();
  }

  return (
    <Dialogo
      ref={dialogoRef}
      className={className}
      aria-labelledby={`${id}-titulo`}
      onCancel={(evento) => {
        evento.preventDefault();
        voltar();
      }}
      onClose={finalizar}
    >
      <form
        noValidate
        onSubmit={(evento: FormEvent) => {
          evento.preventDefault();
          void aoEnviar().then((entrou) => {
            if (!entrou) return;
            feito.current = true;
            // A tela ainda não se redesenhou depois do envio, e o diálogo se seguraria aberto.
            ocupada.current = false;
            fechar();
          });
        }}
      >
        <DialogoCabecalho>
          <h2 id={`${id}-titulo`}>{titulo}</h2>
          <Botao
            variante="texto"
            className="botao-icone dialogo-fechar"
            aria-label="Fechar"
            onClick={voltar}
          >
            <Icone nome="fechar" />
          </Botao>
        </DialogoCabecalho>
        {perguntando && (
          <>
            <DialogoCorpo>
              <p role="alert">Descartar o que você escreveu?</p>
            </DialogoCorpo>
            <DialogoRodape>
              <Botao variante="texto" autoFocus onClick={() => setPerguntando(false)}>
                Continuar escrevendo
              </Botao>
              <Botao
                variante="contorno"
                onClick={() => {
                  sujoAgora.current = false;
                  fechar();
                }}
              >
                Descartar
              </Botao>
            </DialogoRodape>
          </>
        )}
        <DialogoCorpo hidden={perguntando}>{children}</DialogoCorpo>
        <DialogoRodape hidden={perguntando}>
          <Botao variante="texto" onClick={voltar}>
            Cancelar
          </Botao>
          <Botao type="submit" variante={perigo ? "perigo" : "principal"} carregando={enviando}>
            {acao}
          </Botao>
        </DialogoRodape>
      </form>
    </Dialogo>
  );
}

export function JanelaDeNotaRapida({
  edicoes,
  aoFechar,
  aoCriar,
  antesDeFechar,
}: {
  antesDeFechar?: RefObject<(() => Promise<boolean>) | null> | undefined;
  edicoes: ReturnType<typeof useEdicoes>;
  aoFechar: () => void;
  aoCriar?: (id: string) => void;
}) {
  const { ids } = useCliente();
  const base = useId();
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // Um identificador por janela: salvar de novo depois de uma falha não cria duas.
  const [id] = useState(() => ids.novo());
  const campo = useRef<HTMLTextAreaElement>(null);

  async function salvar() {
    if (!texto.trim()) {
      setErro("Escreva o que você quer guardar.");
      campo.current?.focus();
      return false;
    }
    setEnviando(true);
    const content = documentoDoTexto(texto);
    const { salvamento } = edicoes.abrir(
      { id, version: null, title: "", content, notebook_id: null },
      null,
    );
    salvamento.digitar({ title: "", content });
    await salvamento.salvarJa();
    setEnviando(false);
    const problema = salvamento.problema();
    setErro(problema?.mensagem ?? null);
    if (!problema) aoCriar?.(id);
    return !problema;
  }

  const aoSair = useRef(salvar);
  aoSair.current = salvar;
  useEffect(() => {
    if (!antesDeFechar) return;
    antesDeFechar.current = async () => !campo.current?.value.trim() || aoSair.current();
    return () => {
      antesDeFechar.current = null;
    };
  }, [antesDeFechar]);

  return (
    <Janela
      className="notas-nota-rapida"
      titulo="Nova nota"
      acao="Salvar"
      sujo={texto.trim() !== ""}
      enviando={enviando}
      aoEnviar={salvar}
      aoFechar={() => {
        // Fechada sem entrar, o que ficou é descartado junto.
        if (edicoes.notas.get(id)?.salvamento.pendente()) edicoes.descartar(id);
        aoFechar();
      }}
    >
      <AreaDeTexto
        id={`${base}-texto`}
        rotulo="Anotação"
        ref={campo}
        rows={1}
        autoFocus
        value={texto}
        erro={erro ?? undefined}
        onChange={(evento) => {
          setTexto(evento.currentTarget.value);
          setErro(null);
        }}
      />
    </Janela>
  );
}

/** Excluir com texto por salvar pergunta antes: o que não entrou no serviço não volta. */
export function JanelaDeTextoPorSalvar({
  aoExcluir,
  aoFechar,
}: {
  aoExcluir: () => void;
  aoFechar: () => void;
}) {
  return (
    <Janela
      titulo="Excluir nota"
      perigo
      acao="Excluir mesmo assim"
      sujo={false}
      enviando={false}
      aoFechar={aoFechar}
      aoEnviar={async () => {
        aoExcluir();
        return true;
      }}
    >
      <p>
        O que você escreveu ainda não foi salvo. Se excluir agora, esse texto se perde e não volta
        com a nota.
      </p>
    </Janela>
  );
}

export interface CadernoVisto {
  id: string;
  version: number;
  name: string;
}

export function JanelaDeNome({
  caderno,
  aoFeito,
  aoFechar,
}: {
  /** Ausente: caderno novo. */
  caderno: CadernoVisto | null;
  aoFeito: (id: string) => void;
  aoFechar: () => void;
}) {
  const { ids } = useCliente();
  const base = useId();
  const original = caderno?.name ?? "";
  const [nome, setNome] = useState(original);
  const [erro, setErro] = useState<string | null>(null);
  const [id] = useState(() => caderno?.id ?? ids.novo());
  const { enviar, enviando } = useComando();

  return (
    <Janela
      titulo={caderno ? "Renomear caderno" : "Novo caderno"}
      acao="Salvar"
      sujo={nome.trim() !== original}
      enviando={enviando}
      aoFechar={aoFechar}
      aoEnviar={async () => {
        const escrito = nome.trim();
        if (!escrito) {
          setErro("Dê um nome ao caderno.");
          return false;
        }
        if (caderno && escrito === original) return true;
        const motivo = await enviar(
          caderno ? renomearCaderno(caderno, escrito) : criarCaderno(id, escrito),
        );
        setErro(motivo);
        if (!motivo) aoFeito(id);
        return !motivo;
      }}
    >
      <Campo
        id={`${base}-nome`}
        rotulo="Nome do caderno"
        autoComplete="off"
        maxLength={LIMITES.nomeDoCaderno}
        autoFocus
        value={nome}
        erro={erro ?? undefined}
        onChange={(evento) => {
          setNome(emUmaLinha(evento.currentTarget.value));
          setErro(null);
        }}
      />
    </Janela>
  );
}

export function JanelaDeExclusao({
  local = false,
  caderno,
  outros,
  aoFeito,
  aoFechar,
}: {
  local?: boolean;
  caderno: CadernoVisto;
  outros: readonly CadernoVisto[];
  aoFeito: () => void;
  aoFechar: () => void;
}) {
  const base = useId();
  const [destino, setDestino] = useState("quick");
  const [erro, setErro] = useState<string | null>(null);
  const { enviar, enviando } = useComando();

  return (
    <Janela
      titulo="Excluir caderno"
      perigo
      acao="Excluir"
      sujo={false}
      enviando={enviando}
      aoFechar={aoFechar}
      aoEnviar={async () => {
        const motivo = await enviar(excluirCaderno(caderno, destino));
        setErro(motivo);
        if (!motivo) aoFeito();
        return !motivo;
      }}
    >
      <CampoEscolha
        id={`${base}-destino`}
        rotulo={`Para onde vão as notas de ${caderno.name}?`}
        value={destino}
        erro={erro ?? undefined}
        onChange={(evento) => setDestino(evento.currentTarget.value)}
      >
        <option value="quick">Notas rápidas</option>
        {outros.map((outro) => (
          <option key={outro.id} value={outro.id}>
            {outro.name}
          </option>
        ))}
        <option value="trash">{local ? "Excluídas" : "Excluídas, por 30 dias"}</option>
      </CampoEscolha>
      {erro && (
        <p className="nota-erro" role="alert">
          {erro}
        </p>
      )}
    </Janela>
  );
}
