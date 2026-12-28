"use client";

import {
  useCliente,
  useConsulta,
  useJanelaAberta,
  useJanelaComRascunho,
  useMemoriaDaConta,
} from "@app/cliente/interface";
import {
  avisoSemServico,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  Icone,
  PerguntaDeDescarte,
  useCliqueAntesDaCarga,
} from "@app/ui";
import { useEffect, useRef, useState } from "react";
import {
  type AjustesDaIa,
  type RespostaDoDia,
  respostaAjustesDaIa,
  respostaDoDia,
} from "../contrato.ts";
import { ConversasAnteriores, PerguntaLivre } from "./conversa-tela.tsx";
import type { JanelaDaOrigem } from "./propostas-tela.tsx";
import "./perguntar.css";

type Estado =
  | { tipo: "inicio" }
  | { tipo: "carregando" }
  | { tipo: "falha"; causa?: unknown }
  | { tipo: "resposta"; dados: RespostaDoDia }
  | { tipo: "livre"; texto: string; original: string }
  | { tipo: "conversas" };

/** A coluna de projeto que a casca já dá à Lista de Tarefas: a mesma leitura, sem relação nova. */
type ProjetoDaTarefa = { useValor: () => (tarefa: string) => string };
type Registro = Extract<RespostaDoDia, { situacao: "encontrada" }>["registros"][number];

const useSemProjeto = () => () => "";

/** "11:00" vira "11h"; "11:30", "11h30". */
const horaCurta = (hora: string) => {
  const [horas, minutos] = hora.split(":");
  return `${Number(horas)}h${minutos === "00" ? "" : minutos}`;
};

/** A primeira da lista em destaque (26-2564). Tudo vem da leitura de Tarefas, nunca da IA. */
function ProximaTarefa({
  item,
  useProjeto,
  abrir,
}: {
  item: Registro;
  useProjeto: ProjetoDaTarefa["useValor"];
  abrir: (destino: string) => void;
}) {
  const projeto = useProjeto()(item.id);
  const origem = item.origem && (item.origem === "ClickUp" ? "no ClickUp" : `em ${item.origem}`);
  const prazo = item.hora && `com prazo às ${horaCurta(item.hora)}`;
  // A hora de uma atrasada é de outro dia: dizê-la aqui pareceria a de hoje.
  const situacao = item.atrasada
    ? ["atrasada", origem].filter(Boolean).join(", ")
    : [prazo, origem].filter(Boolean).join(" ");
  const detalhe = projeto
    ? [projeto, situacao].filter(Boolean).join(", ")
    : situacao.charAt(0).toUpperCase() + situacao.slice(1);
  return (
    <div className="assistente-proxima">
      <p>
        A primeira é{" "}
        <a
          href={item.destino}
          onClick={(evento) => {
            evento.preventDefault();
            abrir(item.destino);
          }}
        >
          {item.titulo}
        </a>
      </p>
      {detalhe && <p>{detalhe}.</p>}
    </div>
  );
}

/** O aviso descreve somente fontes que podem participar da pergunta livre. */
export function AvisoDasFontes({ ajustes }: { ajustes: AjustesDaIa | undefined }) {
  if (!ajustes) return <p role="status">Consultando os ajustes da inteligência artificial.</p>;
  if (!ajustes.provider)
    return <p role="status">A pergunta livre está indisponível: não há fornecedor configurado.</p>;
  const fontes = ajustes.sources.filter(
    (fonte) =>
      fonte.authorized &&
      fonte.available &&
      !("module" in fonte.source && fonte.source.module === "arquivos"),
  );
  return (
    <section aria-label="Dados enviados à inteligência artificial">
      <p>Fornecedor: {ajustes.provider}.</p>
      {fontes.length ? (
        <ul>
          {fontes.map((fonte) => (
            <li key={JSON.stringify(fonte.source)}>
              {fonte.label}: {fonte.data}
            </li>
          ))}
        </ul>
      ) : (
        <p>Nenhuma fonte está autorizada para perguntas.</p>
      )}
    </section>
  );
}

function Janela({
  acionador,
  aoFechar,
  semInternet,
  janelaDaOrigem,
  projetoDaTarefa,
}: {
  acionador: HTMLElement;
  aoFechar: () => void;
  semInternet: boolean;
  janelaDaOrigem: JanelaDaOrigem | undefined;
  projetoDaTarefa: ProjetoDaTarefa | undefined;
}) {
  const dialogoRef = useRef<HTMLDialogElement>(null);
  const { dados: porta, navegacao } = useCliente();
  const [estado, setEstado] = useState<Estado>({ tipo: "inicio" });
  const [pergunta, setPergunta] = useState<"hoje" | "avisos">("hoje");
  const destino = useRef<string | null>(null);
  const [rascunho, publicar] = useMemoriaDaConta(
    "assistente:pergunta",
    () => ({ texto: "" }),
    (valor) => valor.texto !== "",
  );
  const texto = rascunho.texto;
  const rascunhoAtual = useRef(rascunho);
  rascunhoAtual.current = rascunho;
  const escrever = (valor: string) => {
    rascunho.texto = valor;
    publicar();
  };
  const ajustes = useConsulta("ajustesDeIa", {
    mudaComDia: false,
    validar: respostaAjustesDaIa.parse,
  });
  const fornecedor = ajustes.dados?.provider ?? null;
  useEffect(() => {
    if (!dialogoRef.current?.open) dialogoRef.current?.showModal();
  }, []);
  const protecao = useJanelaComRascunho({
    dialogoRef,
    mudou: () => rascunhoAtual.current.texto !== "",
    ocupado: () => false,
    aoFechar: () => {
      aoFechar();
      const alvo = destino.current;
      if (alvo) setTimeout(() => navegacao.irPara(alvo));
    },
  });
  const { fechar, finalizar } = protecao;
  async function perguntar(tipo: "hoje" | "avisos") {
    setPergunta(tipo);
    if (semInternet) {
      setEstado({ tipo: "falha" });
      return;
    }
    setEstado({ tipo: "carregando" });
    try {
      const dados = respostaDoDia.parse(
        await porta.consultar(
          tipo === "hoje" ? "respostaProntaDeHoje" : "respostaProntaDeAvisos",
          {},
          { somenteServico: true },
        ),
      );
      setEstado({ tipo: "resposta", dados });
    } catch (causa) {
      setEstado({ tipo: "falha", causa });
    }
  }
  const ir = (endereco: string) => {
    destino.current = endereco;
    fechar();
  };
  const resultado = estado.tipo === "resposta" ? estado.dados : null;
  const registros = resultado?.situacao === "encontrada" ? resultado.registros : [];
  // Só a pergunta pelo dia tem destaque; os avisos continuam uma lista.
  const proxima = pergunta === "hoje" ? registros[0] : undefined;
  const demais = proxima ? registros.slice(1) : registros;
  return (
    <Dialogo
      ref={dialogoRef}
      aria-label="Timbro"
      className="assistente-janela"
      acionador={acionador}
      onCancel={(evento) => {
        evento.preventDefault();
        fechar();
      }}
      onClose={finalizar}
    >
      <DialogoCabecalho>
        <h2>Timbro</h2>
        <Botao
          variante="texto"
          className="botao-icone dialogo-fechar"
          aria-label="Fechar"
          onClick={fechar}
        >
          <Icone nome="fechar" />
        </Botao>
      </DialogoCabecalho>
      {protecao.perguntando && (
        <DialogoCorpo>
          <PerguntaDeDescarte
            continuarRef={protecao.continuarRef}
            continuar={() => {
              destino.current = null;
              protecao.continuar();
            }}
            descartar={() => {
              escrever("");
              protecao.descartar();
            }}
          />
        </DialogoCorpo>
      )}
      <DialogoCorpo hidden={protecao.perguntando}>
        {estado.tipo === "inicio" ? (
          <>
            <p className="assistente-introducao">O que você quer fazer agora?</p>
            <div className="assistente-sugestoes">
              <button type="button" onClick={() => ir("/financas")}>
                <Icone nome="tarefas" />
                Revisar os custos da campanha
                <Icone nome="avancar" />
              </button>
              <button type="button" disabled={semInternet} onClick={() => void perguntar("avisos")}>
                <Icone nome="sino" />
                Ver meus próximos avisos
                <Icone nome="avancar" />
              </button>
              <button type="button" onClick={() => ir("/biblioteca")}>
                <Icone nome="livro" />
                Registrar a leitura de hoje
                <Icone nome="avancar" />
              </button>
            </div>
            {semInternet && (
              <p role="status">{avisoSemServico("Para perguntar, conecte o Mac à internet.")}</p>
            )}
            <button
              type="button"
              className="assistente-pergunta"
              disabled={semInternet}
              onClick={() => void perguntar("hoje")}
            >
              <span>O que falta fazer hoje?</span>
              <Icone nome="seta" tamanho={20} />
            </button>
            {(ajustes.dados || !semInternet) && <AvisoDasFontes ajustes={ajustes.dados} />}
            <form
              className="assistente-livre"
              onSubmit={(evento) => {
                evento.preventDefault();
                const escrita = texto.trim();
                if (!escrita || semInternet || !fornecedor) return;
                setEstado({ tipo: "livre", texto: escrita, original: texto });
              }}
            >
              <input
                type="text"
                aria-label="Sua pergunta"
                placeholder="Escreva sua pergunta"
                maxLength={2000}
                disabled={semInternet || !fornecedor}
                value={texto}
                onChange={(evento) => {
                  escrever(evento.currentTarget.value);
                }}
              />
              <Botao type="submit" disabled={semInternet || !fornecedor || !texto.trim()}>
                Perguntar
              </Botao>
            </form>
            <Botao
              variante="texto"
              disabled={semInternet}
              onClick={() => setEstado({ tipo: "conversas" })}
            >
              Conversas anteriores
            </Botao>
          </>
        ) : estado.tipo === "livre" ? (
          <PerguntaLivre
            pergunta={estado.texto}
            aoGuardar={() => {
              if (rascunhoAtual.current.texto === estado.original) escrever("");
            }}
            aoVoltar={() => setEstado({ tipo: "inicio" })}
            ir={ir}
            janelaDaOrigem={janelaDaOrigem}
          />
        ) : estado.tipo === "conversas" ? (
          <ConversasAnteriores
            aoVoltar={() => setEstado({ tipo: "inicio" })}
            ir={ir}
            janelaDaOrigem={janelaDaOrigem}
          />
        ) : (
          <>
            <p className="assistente-balao">
              {pergunta === "hoje" ? "O que falta fazer hoje?" : "Quais são meus próximos avisos?"}
            </p>
            {estado.tipo === "carregando" && <p role="status">Consultando suas fontes…</p>}
            {estado.tipo === "falha" && (
              <div role="alert">
                <p>
                  {avisoSemServico(
                    "Não foi possível consultar. Confira a internet e tente de novo.",
                    estado.causa,
                  )}
                </p>
                <Botao variante="contorno" onClick={() => void perguntar(pergunta)}>
                  Tentar de novo
                </Botao>
              </div>
            )}
            {resultado?.situacao === "indisponivel" && (
              <p role="status">Não foi possível consultar esta fonte.</p>
            )}
            {resultado?.situacao === "sem_permissao" && (
              <p role="status">
                Não consultei {resultado.fonte}. Confira a área em{" "}
                <a
                  href="/ajustes/areas"
                  onClick={(evento) => {
                    evento.preventDefault();
                    ir("/ajustes/areas");
                  }}
                >
                  Ajustes
                </a>{" "}
                ou revise as permissões deste dispositivo.
              </p>
            )}
            {resultado?.situacao === "encontrada" && (
              <>
                <h3>
                  {pergunta === "hoje"
                    ? resultado.total === 0
                      ? "Você não tem tarefas em aberto hoje."
                      : `Você tem ${resultado.total} ${resultado.total === 1 ? "tarefa em aberto" : "tarefas em aberto"}.`
                    : resultado.total === 0
                      ? "Não encontrei avisos que eu possa mostrar."
                      : `Encontrei ${resultado.total} ${resultado.total === 1 ? "aviso" : "avisos"}.`}
                </h3>
                {proxima && (
                  <ProximaTarefa
                    item={proxima}
                    useProjeto={projetoDaTarefa?.useValor ?? useSemProjeto}
                    abrir={ir}
                  />
                )}
                {demais.length > 0 && (
                  <ul
                    className="assistente-fontes"
                    aria-label={pergunta === "hoje" ? "Tarefas consultadas" : "Avisos consultados"}
                  >
                    {demais.map((item) => (
                      <li key={item.id}>
                        <a
                          href={item.destino}
                          onClick={(evento) => {
                            evento.preventDefault();
                            ir(item.destino);
                          }}
                        >
                          {item.titulo}
                        </a>
                        {item.hora && ` — ${item.hora.slice(0, 5)}`}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <div className="assistente-acoes assistente-acoes-da-resposta">
              <Botao variante="texto" onClick={() => setEstado({ tipo: "inicio" })}>
                Outra pergunta
              </Botao>
              {pergunta === "hoje" && <Botao onClick={() => ir("/tarefas")}>Abrir tarefas</Botao>}
            </div>
          </>
        )}
      </DialogoCorpo>
    </Dialogo>
  );
}

export function AssistenteFlutuante({
  semInternet = false,
  janelaDaOrigem,
  projetoDaTarefa,
}: {
  semInternet?: boolean;
  /** A janela em que a origem confirma a ação externa que o assistente propôs. */
  janelaDaOrigem?: JanelaDaOrigem;
  /** Fixa enquanto a tela existir: o `useValor` dela é um hook. */
  projetoDaTarefa?: ProjetoDaTarefa;
}) {
  const janela = useJanelaAberta<HTMLElement>();
  const botao = useRef<HTMLButtonElement>(null);
  const antesDaCarga = useCliqueAntesDaCarga(botao, "assistente-flutuante");
  return (
    <>
      <button
        ref={botao}
        {...antesDaCarga}
        type="button"
        className="assistente-flutuante"
        aria-label="Perguntar ao Timbro"
        aria-haspopup="dialog"
        onClick={(evento) => janela.abrir(evento.currentTarget)}
      >
        <span className="assistente-marca">
          <img src={new URL("./marca-do-assistente.svg", import.meta.url).href} alt="" />
        </span>
      </button>
      {janela.montar((acionador, fechar) => (
        <Janela
          acionador={acionador}
          aoFechar={fechar}
          semInternet={semInternet}
          janelaDaOrigem={janelaDaOrigem}
          projetoDaTarefa={projetoDaTarefa}
        />
      ))}
    </>
  );
}
