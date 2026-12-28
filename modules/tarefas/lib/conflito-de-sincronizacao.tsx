/**
 * As duas escolhas que só a pessoa faz quando o Mac volta: qual valor fica em cada campo, e o que
 * fazer com o que ela escreveu numa tarefa que foi excluída em outro lugar. Nada se descarta
 * antes dela.
 */
import { diaCivil, type Fuso } from "@app/base/tempo";
import type { ConflitoNaFila, RascunhoNaFila } from "@app/cliente/envio";
import { Botao, Campo } from "@app/ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { recusaDaTarefa, type Situacao } from "../dominio.ts";
import { EscolhaPorCampo } from "./escolha-por-campo.tsx";
import { nomesDasSituacoes } from "./situacoes.ts";
import "./lista.css";
import "./conflito.css";

const rotulos: Record<string, string> = {
  title: "Título",
  description: "Descrição",
  due_on: "Prazo",
  due_time: "Hora",
  status: "Situação",
  board_move: "Movimento no Quadro",
};

/** O prazo como a lista escreve: dia, mês e ano, sem passar por fuso. */
const diaEscrito = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "UTC",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function escrever(campo: string, valor: unknown): string {
  if (campo === "board_move" && valor && typeof valor === "object" && "column" in valor) {
    const nomes: Record<string, string> = {
      open: "A fazer",
      in_progress: "Em andamento",
      done: "Concluída",
    };
    const coluna = valor.column;
    return typeof coluna === "string" ? (nomes[coluna] ?? "Mover cartão") : "Mover cartão";
  }
  if (campo === "board_move") return "Manter a coluna atual";
  if (typeof valor !== "string" || !valor) return campo === "due_on" ? "Sem data" : "Vazio";
  if (campo === "status") return nomesDasSituacoes[valor as Situacao] ?? valor;
  if (campo === "due_on") return diaEscrito.format(new Date(`${valor}T00:00:00Z`));
  return valor;
}

const quando = (momento: string, fuso: Fuso) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(momento));

/** O título recebe o foco: a janela trocou de assunto por um pedido da pessoa. */
function useTituloEmFoco() {
  const titulo = useRef<HTMLHeadingElement>(null);
  useEffect(() => titulo.current?.focus(), []);
  return titulo;
}

export function ResolverConflito({
  conflito,
  fuso,
  ocupado = false,
  erro,
  aoSalvar,
  aoVoltar,
}: {
  conflito: ConflitoNaFila;
  fuso: Fuso;
  ocupado?: boolean;
  erro?: string | null;
  aoSalvar: (escolhas: Record<string, "meu" | "outro">) => void;
  aoVoltar: () => void;
}) {
  const nome = useId();
  const titulo = useTituloEmFoco();
  // Nenhum vem marcado: a tela não escolhe pela pessoa.
  const [escolhas, setEscolhas] = useState<Record<string, "meu" | "outro">>({});
  const falta = conflito.acaoDaFila
    ? !escolhas.acao
    : conflito.campos.some(({ campo }) => !escolhas[campo]);

  function salvar(evento: FormEvent) {
    evento.preventDefault();
    if (!falta && !ocupado) aoSalvar(escolhas);
  }

  return (
    <form className="tarefa-alerta conflito" aria-labelledby={`${nome}-titulo`} onSubmit={salvar}>
      <h3 id={`${nome}-titulo`} ref={titulo} tabIndex={-1}>
        {conflito.titulo}
      </h3>
      {conflito.acaoDaFila ? (
        <>
          <p>
            {conflito.frase ??
              (conflito.acaoDaFila === "exclusao"
                ? "Esta tarefa mudou desde que você pediu a exclusão."
                : "O serviço não aceitou esta alteração.")}
          </p>
          <EscolhaPorCampo
            legenda="O que fazer?"
            nome={`${nome}-acao`}
            escolha={escolhas.acao}
            aoEscolher={(lado) => setEscolhas({ acao: lado })}
            opcoes={
              conflito.acaoDaFila === "exclusao"
                ? [
                    { valor: "meu", rotulo: "Excluir assim mesmo" },
                    { valor: "outro", rotulo: "Manter o que está no outro aparelho" },
                  ]
                : [{ valor: "outro", rotulo: "Descartar esta alteração" }]
            }
          />
        </>
      ) : (
        <p>Mudou neste Mac e no outro aparelho. Escolha o que fica em cada campo.</p>
      )}
      {conflito.aviso && <p>{conflito.aviso}</p>}
      {conflito.acaoDaFila === "exclusao" && conflito.campos.length > 0 && (
        <section aria-label="O que está no outro aparelho">
          <p>O que está no outro aparelho:</p>
          <dl>
            {conflito.campos.map(({ campo, rotulo, outro, textos }) => (
              <div key={campo}>
                <dt>{rotulo ?? rotulos[campo] ?? campo}</dt>
                <dd>{textos?.outro ?? escrever(campo, outro)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {!conflito.acaoDaFila &&
        conflito.campos.map(
          ({ campo, rotulo, meu, meuMomento, outro, outroMomento, meuIndisponivel, textos }) => {
            const dia = conflito.campos.find((item) => item.campo === "due_on");
            const hora = conflito.campos.find((item) => item.campo === "due_time");
            const junto = Boolean(dia && hora);
            if (junto && campo === "due_time") return null;
            if (conflito.movimentoSituacao && campo === "board_move") return null;
            const prazo = junto && campo === "due_on";
            const apresentar = (lado: "meu" | "outro") =>
              prazo && dia && hora
                ? `${escrever("due_on", dia[lado])} · ${escrever("due_time", hora[lado])}`
                : (textos?.[lado] ?? escrever(campo, lado === "meu" ? meu : outro));
            return (
              <EscolhaPorCampo
                key={campo}
                legenda={
                  prazo
                    ? "Prazo e hora"
                    : conflito.movimentoSituacao && campo === "status"
                      ? "Situação e movimento"
                      : (rotulo ?? rotulos[campo] ?? campo)
                }
                nome={`${nome}-${campo}`}
                escolha={escolhas[campo]}
                aoEscolher={(lado) =>
                  setEscolhas((anteriores) => ({
                    ...anteriores,
                    [campo]: lado,
                    ...(prazo ? { due_time: lado } : {}),
                    ...(conflito.movimentoSituacao && campo === "status"
                      ? { board_move: lado }
                      : {}),
                  }))
                }
                opcoes={[
                  ...(!meuIndisponivel
                    ? [
                        {
                          valor: "meu" as const,
                          rotulo: (
                            <span className="conflito-lado">
                              <strong>Neste Mac</strong>
                              <span className="conflito-valor">{apresentar("meu")}</span>
                              <small>{quando(meuMomento, fuso)}</small>
                            </span>
                          ),
                        },
                      ]
                    : []),
                  {
                    valor: "outro",
                    rotulo: (
                      <span className="conflito-lado">
                        <strong>No outro aparelho</strong>
                        <span className="conflito-valor">{apresentar("outro")}</span>
                        {outroMomento && <small>{quando(outroMomento, fuso)}</small>}
                      </span>
                    ),
                  },
                ]}
              />
            );
          },
        )}
      {erro && (
        <p role="alert" className="erro">
          {erro}
        </p>
      )}
      <div className="tarefa-acoes">
        <Botao type="submit" disabled={falta} carregando={ocupado}>
          Salvar
        </Botao>
        <Botao variante="texto" disabled={ocupado} onClick={aoVoltar}>
          Voltar
        </Botao>
      </div>
    </form>
  );
}

export function RascunhoRecuperado({
  rascunho,
  tituloConhecido = "",
  fuso,
  ocupado = false,
  erro,
  aoCriarDeNovo,
  aoDescartar,
  aoVoltar,
}: {
  rascunho: RascunhoNaFila;
  /** O título que a tarefa tinha, quando a tela ainda o sabe. */
  tituloConhecido?: string | undefined;
  fuso: Fuso;
  ocupado?: boolean;
  erro?: string | null;
  aoCriarDeNovo: (campos: {
    title: string;
    description: string;
    due_on: string | null;
    due_time?: string | null;
  }) => void;
  aoDescartar: () => void;
  aoVoltar: () => void;
}) {
  const nome = useId();
  const cabecalho = useTituloEmFoco();
  const { escrito } = rascunho;
  const [titulo, setTitulo] = useState(
    typeof escrito.title === "string" ? escrito.title : tituloConhecido,
  );
  const [recusa, setRecusa] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const manter = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmando) manter.current?.focus();
  }, [confirmando]);

  function criar(evento: FormEvent) {
    evento.preventDefault();
    if (ocupado) return;
    const campos = {
      title: titulo,
      description: typeof escrito.description === "string" ? escrito.description : "",
      due_on: typeof escrito.due_on === "string" ? escrito.due_on : null,
      ...(typeof escrito.due_on === "string" && typeof escrito.due_time === "string"
        ? { due_time: escrito.due_time }
        : {}),
    };
    const motivo = recusaDaTarefa({
      ...campos,
      due_on: campos.due_on ? diaCivil(campos.due_on) : null,
    });
    setRecusa(motivo);
    if (!motivo) aoCriarDeNovo(campos);
  }

  return (
    <form
      className="tarefa-alerta conflito"
      aria-labelledby={`${nome}-titulo`}
      noValidate
      onSubmit={criar}
    >
      <h3 id={`${nome}-titulo`} ref={cabecalho} tabIndex={-1}>
        Excluída em outro lugar
      </h3>
      <p>O que você fez neste Mac, em {quando(rascunho.momento, fuso)}, está guardado aqui.</p>
      <dl>
        {Object.entries(escrito).map(([campo, valor]) => (
          <div key={campo}>
            <dt>{rotulos[campo] ?? campo}</dt>
            <dd className="conflito-valor">{escrever(campo, valor)}</dd>
          </div>
        ))}
      </dl>
      {erro && (
        <p role="alert" className="erro">
          {erro}
        </p>
      )}
      {confirmando ? (
        <>
          <p>Descartar apaga o que está acima. Não dá para desfazer.</p>
          <div className="tarefa-acoes">
            <Botao ref={manter} variante="contorno" onClick={() => setConfirmando(false)}>
              Manter
            </Botao>
            <Botao carregando={ocupado} onClick={aoDescartar}>
              Confirmar descarte
            </Botao>
          </div>
        </>
      ) : (
        <>
          <Campo
            id={`${nome}-novo`}
            rotulo="Título da nova tarefa"
            erro={recusa ?? undefined}
            autoComplete="off"
            value={titulo}
            onChange={(evento) => setTitulo(evento.currentTarget.value)}
          />
          <div className="tarefa-acoes">
            <Botao type="submit" carregando={ocupado}>
              Criar de novo
            </Botao>
            <Botao variante="contorno" disabled={ocupado} onClick={() => setConfirmando(true)}>
              Descartar
            </Botao>
            <Botao variante="texto" disabled={ocupado} onClick={aoVoltar}>
              Voltar
            </Botao>
          </div>
        </>
      )}
    </form>
  );
}
