"use client";

import { type ReactNode, type Ref, useEffect, useId, useImperativeHandle, useRef } from "react";
import {
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Icone,
  type NomeIcone,
} from "./interface.tsx";
/**
 * Janela de confirmação de uma operação externa, do pedido ao resultado. É só desenho: recebe tudo
 * por parâmetro, e quem fala com o servidor é o módulo que a usa. Os estilos entram por
 * `@app/ui/confirmacao.css`, depois de `@app/ui/estilos.css`.
 */
import { avisoSemServico } from "./servico-parado.ts";

export interface ServicoDaConfirmacao {
  /** Como a pessoa conhece o serviço: "ClickUp", "Agenda". */
  nome: string;
  /** O artigo do nome, para "no ClickUp" e "na Agenda". */
  artigo?: "o" | "a";
  /** O que muda lá, com artigo: "a tarefa", "o compromisso". */
  item?: string;
}

export interface MudancaDaConfirmacao {
  campo: string;
  antes: string;
  depois: string;
  /** O que a proposta anterior dizia, quando a origem mudou. */
  anterior?: string | undefined;
}

export type SituacaoDaConfirmacao =
  | {
      tipo: "proposta";
      /** O verbo do botão que confirma, como veio na operação. */
      verbo: string;
      /** Por que a operação voltou para a pessoa. */
      motivo?:
        | "versao_mudou"
        | "pessoas_mudaram"
        | "conferindo"
        | "nao_feita"
        | "esperar"
        | "sem_resposta"
        | undefined;
      /** Passaram os 10 minutos: conferir de novo antes de confirmar. */
      vencida?: boolean;
      enviando?: boolean;
      confirmacaoDesabilitada?: boolean;
      aoConfirmar: () => void;
      aoCancelar: () => void;
      aoConferirDeNovo: () => void;
    }
  /** `conferindo` só é verdade enquanto uma conferência roda. */
  | { tipo: "incerta"; conferindo: boolean }
  | {
      tipo: "recusada";
      motivo?: string | undefined;
      /** Volta ao que a pessoa escreveu, quando há para onde voltar. */
      aoCorrigir?: (() => void) | undefined;
    }
  | {
      tipo: "a_conferir";
      enviando?: boolean;
      aoEncerrar: () => void;
      /** Ausente enquanto o serviço ainda pode concluir a ação: não se oferece botão que falha. */
      aoProporDeNovo?: (() => void) | undefined;
      /**
       * Enquanto ele falta, desde quando dará, já no fuso da pessoa, como vem depois de "a partir":
       * "das 14:30", ou "de amanhã, às 00:30" quando for outro dia.
       */
      podeProporAPartirDe?: string | undefined;
    }
  | { tipo: "feita" }
  | { tipo: "cancelada" }
  /** A pessoa encerrou a conferência: não se sabe se foi feito. */
  | { tipo: "encerrada" };

export interface ConfirmacaoDeOperacaoProps {
  ref?: Ref<HTMLDialogElement>;
  /** Para onde o foco volta se quem abriu a janela sumir. */
  focoAlternativoRef?: React.RefObject<HTMLElement | null>;
  /** O nome da janela: "Tarefa do ClickUp". */
  titulo: string;
  servico: ServicoDaConfirmacao;
  situacao: SituacaoDaConfirmacao;
  /** De onde o que vai mudar é. `clickup` é a única origem com cor própria. */
  origem?: { texto: string; tom?: "clickup" } | undefined;
  /** O nome do que vai mudar. */
  objeto?: string | undefined;
  conta?: string | undefined;
  destino?: string | undefined;
  mudancas?: MudancaDaConfirmacao[] | undefined;
  consequencia?: string | undefined;
  irreversivel?: boolean;
  /** Endereço da origem para uma conferência manual. */
  linkConferencia?: { href: string; texto: string } | undefined;
  /** Sem rede, nada é confirmado nem fica na fila. */
  semRede?: boolean;
  /** Uma ação da janela que não chegou ao serviço. */
  erro?: string | null | undefined;
  /** Fechar a janela não confirma nem cancela. */
  aoFechar: () => void;
}

const inicialMaiuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);

interface Recado {
  icone: NomeIcone;
  tom: "alerta" | "erro" | "neutro" | "feito";
  texto: string;
  girando?: boolean;
}

function recadoDe(
  situacao: SituacaoDaConfirmacao,
  { nome, artigo = "o", item = "o item" }: ServicoDaConfirmacao,
  semRede: boolean,
): Recado | null {
  const no = `n${artigo} ${nome}`;
  const oServico = `${inicialMaiuscula(artigo)} ${nome}`;
  const alerta = (texto: string): Recado => ({ icone: "aviso", tom: "alerta", texto });
  const precisaDeRede = situacao.tipo === "proposta" || situacao.tipo === "a_conferir";
  if (semRede && precisaDeRede)
    return {
      icone: "offline",
      tom: "neutro",
      texto: avisoSemServico(
        "Sem conexão. Nada é enviado agora nem fica na fila.",
        undefined,
        "Nada é enviado agora nem fica na fila.",
      ),
    };
  switch (situacao.tipo) {
    case "proposta":
      if (situacao.motivo === "conferindo")
        return {
          icone: "sincronizando",
          tom: "neutro",
          texto: `Estamos conferindo ${no}. Espere para confirmar.`,
          girando: true,
        };
      if (situacao.motivo === "pessoas_mudaram")
        return alerta(
          "As pessoas que podem ser avisadas mudaram. Olhe os nomes e escolha Conferir de novo.",
        );
      if (situacao.vencida && situacao.motivo === "nao_feita")
        return alerta(`Nada mudou ${no}. Confira de novo antes de confirmar.`);
      if (situacao.vencida)
        return alerta("Passaram 10 minutos. Confira de novo antes de confirmar.");
      if (situacao.motivo === "versao_mudou")
        return alerta(`${inicialMaiuscula(item)} mudou ${no}. Confira e confirme de novo.`);
      if (situacao.motivo === "nao_feita")
        return alerta(`Nada mudou ${no}. Se ainda quiser, confirme de novo.`);
      if (situacao.motivo === "esperar")
        return alerta(`${oServico} pediu para esperar. Confirme de novo daqui a pouco.`);
      if (situacao.motivo === "sem_resposta")
        return alerta(
          `${oServico} não respondeu. Nada foi enviado. Confirme de novo daqui a pouco.`,
        );
      return null;
    case "incerta": {
      const comeco = "Ainda não sabemos se a alteração foi feita.";
      return situacao.conferindo
        ? {
            icone: "sincronizando",
            tom: "neutro",
            texto: `${comeco} Estamos conferindo ${no}.`,
            girando: true,
          }
        : { icone: "informacao", tom: "neutro", texto: `${comeco} Vamos conferir de novo ${no}.` };
    }
    case "recusada": {
      const motivo = situacao.motivo ? ` ${situacao.motivo}` : "";
      return { icone: "erro", tom: "erro", texto: `${oServico} recusou a alteração.${motivo}` };
    }
    case "a_conferir": {
      if (situacao.aoProporDeNovo)
        return alerta(
          `Não foi possível confirmar o resultado. Confira ${item} ${no} antes de decidir.`,
        );
      const desde = situacao.podeProporAPartirDe;
      return alerta(
        `${nome ? oServico : "O serviço"} ainda pode concluir esta ação. ${
          desde
            ? `Você poderá propor de novo a partir ${desde}.`
            : `Confira ${item} ${nome ? no : "no serviço"} antes de encerrar.`
        }`,
      );
    }
    case "feita":
      return { icone: "concluido", tom: "feito", texto: `A alteração foi feita ${no}.` };
    case "cancelada":
      return {
        icone: "informacao",
        tom: "neutro",
        texto: "A proposta foi cancelada. Nada foi enviado.",
      };
    case "encerrada":
      return {
        icone: "informacao",
        tom: "neutro",
        texto: `Conferência encerrada por você. Não confirmamos se ${item} está ${no}.`,
      };
  }
}

function Par({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="confirmacao-par">
      <dt>{rotulo}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function ConfirmacaoDeOperacao({
  ref,
  focoAlternativoRef,
  titulo,
  servico,
  situacao,
  origem,
  objeto,
  conta,
  destino,
  mudancas = [],
  consequencia,
  irreversivel = false,
  linkConferencia,
  semRede = false,
  erro,
  aoFechar,
}: ConfirmacaoDeOperacaoProps) {
  const idDoTitulo = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const seguro = useRef<HTMLButtonElement>(null);
  const fechar = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => dialogo.current as HTMLDialogElement, []);

  // O foco nunca começa na confirmação; a conferir à mão, não começa em nenhuma das duas decisões.
  const focoSeguro = situacao.tipo === "a_conferir" ? fechar : seguro;

  // Outro conteúdo ou outro estado pede outra leitura: o foco sai do botão que confirma.
  const leitura = JSON.stringify([
    situacao.tipo,
    situacao.tipo === "proposta" && [situacao.vencida, situacao.motivo],
    conta,
    destino,
    mudancas,
  ]);
  const lida = useRef(leitura);
  useEffect(() => {
    if (lida.current === leitura) return;
    lida.current = leitura;
    if (dialogo.current?.open) focoSeguro.current?.focus();
  }, [leitura, focoSeguro]);

  const recado = recadoDe(situacao, servico, semRede);
  const proposta = situacao.tipo === "proposta" ? situacao : null;
  // Durante a releitura só a confirmação espera: desistir continua valendo.
  const cancelarEspera = proposta?.enviando === true && proposta.motivo !== "conferindo";
  const varias = mudancas.length > 1;

  return (
    <Dialogo
      ref={dialogo}
      className="confirmacao"
      aria-labelledby={idDoTitulo}
      focoInicialRef={focoSeguro}
      {...(focoAlternativoRef ? { focoAlternativoRef } : {})}
      onClose={aoFechar}
    >
      <DialogoCabecalho>
        <h2 id={idDoTitulo}>{titulo}</h2>
        <Botao
          ref={fechar}
          variante="texto"
          className="dialogo-fechar"
          aria-label="Fechar"
          onClick={() => dialogo.current?.close()}
        >
          <Icone nome="fechar" tamanho={18} />
        </Botao>
      </DialogoCabecalho>

      <DialogoCorpo>
        {origem && (
          <p
            className={`confirmacao-origem${origem.tom ? ` confirmacao-origem--${origem.tom}` : ""}`}
          >
            <Icone nome="vinculo" tamanho={17} />
            <span>{origem.texto}</span>
          </p>
        )}
        {objeto && <h3 className="confirmacao-objeto">{objeto}</h3>}
        <dl className="confirmacao-pares">
          {conta && <Par rotulo="Conta">{conta}</Par>}
          {destino && <Par rotulo="Destino">{destino}</Par>}
          {mudancas.map((mudanca) => (
            <div className="confirmacao-mudanca" key={mudanca.campo}>
              <Par rotulo={varias ? `${inicialMaiuscula(mudanca.campo)}, antes` : "Antes"}>
                {mudanca.antes || "Vazio"}
                {mudanca.anterior !== undefined && (
                  <span className="confirmacao-anterior">
                    Na proposta anterior: {mudanca.anterior || "Vazio"}
                  </span>
                )}
              </Par>
              <Par rotulo={varias ? `${inicialMaiuscula(mudanca.campo)}, depois` : "Depois"}>
                {mudanca.depois || "Vazio"}
              </Par>
            </div>
          ))}
        </dl>
        {(situacao.tipo === "a_conferir" || situacao.tipo === "incerta") && linkConferencia && (
          <p>
            <a href={linkConferencia.href} target="_blank" rel="noreferrer">
              {linkConferencia.texto}
            </a>
          </p>
        )}
        {proposta && consequencia && (
          <div className="confirmacao-consequencia">
            <p>{consequencia}</p>
          </div>
        )}
      </DialogoCorpo>

      {/* Fora da rolagem: quem confirma o que não se desfaz tem de ter o aviso à vista. */}
      {proposta && irreversivel && (
        <p
          className={`confirmacao-irreversivel${consequencia ? "" : " confirmacao-irreversivel--so"}`}
        >
          Não é possível desfazer esta ação.
        </p>
      )}

      {erro && (
        <p className="confirmacao-erro" role="alert">
          {erro}
        </p>
      )}

      {/* Fora da rolagem, para o recado não ficar escondido; e sempre presente, para ser lido. */}
      <div className="confirmacao-recado" role="status">
        {recado && (
          <p className={`confirmacao-recado--${recado.tom}`}>
            <Icone nome={recado.icone} className={recado.girando ? "icone--girar" : ""} />
            <span>{recado.texto}</span>
          </p>
        )}
      </div>

      <DialogoRodape>
        {proposta && (
          <>
            <Botao
              ref={seguro}
              variante="texto"
              className="dialogo-cancelar"
              aria-disabled={cancelarEspera || undefined}
              onClick={proposta.aoCancelar}
            >
              Cancelar
            </Botao>
            <Botao
              variante="horizonte"
              className="confirmacao-acao"
              carregando={proposta.enviando ?? false}
              disabled={semRede || (!proposta.vencida && proposta.confirmacaoDesabilitada)}
              onClick={proposta.vencida ? proposta.aoConferirDeNovo : proposta.aoConfirmar}
            >
              {proposta.vencida ? "Conferir de novo" : proposta.verbo}
            </Botao>
          </>
        )}
        {situacao.tipo === "a_conferir" && (
          <>
            <Botao
              variante="texto"
              className="dialogo-cancelar"
              disabled={semRede}
              aria-disabled={situacao.enviando || undefined}
              onClick={situacao.aoEncerrar}
            >
              Encerrar
            </Botao>
            {situacao.aoProporDeNovo && (
              <Botao
                variante="horizonte"
                className="confirmacao-acao"
                carregando={situacao.enviando ?? false}
                disabled={semRede}
                onClick={situacao.aoProporDeNovo}
              >
                Propor de novo
              </Botao>
            )}
          </>
        )}
        {situacao.tipo === "recusada" && situacao.aoCorrigir && (
          <Botao variante="contorno" onClick={situacao.aoCorrigir}>
            Voltar ao texto
          </Botao>
        )}
        {!proposta && situacao.tipo !== "a_conferir" && (
          <Botao
            ref={seguro}
            variante="texto"
            className="dialogo-cancelar"
            onClick={() => dialogo.current?.close()}
          >
            Fechar
          </Botao>
        )}
      </DialogoRodape>
    </Dialogo>
  );
}
