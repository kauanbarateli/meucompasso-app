"use client";

import { criarOperacao, FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { avisoSemConcluir, avisoSemServico, Botao, Esqueleto } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { type ConversaNaTela, respostaDasConversas, voltaDaPerguntaLivre } from "../contrato.ts";
import { AcoesPropostas, type JanelaDaOrigem } from "./propostas-tela.tsx";
import { depoisDaPergunta, fontesDaResposta } from "./situacao-da-pergunta.ts";

const HISTORICO = "conversasDoAssistente";
const fraseDaFalha = (erro: unknown) =>
  avisoSemConcluir("Sem resposta. Confira a conexão com a internet e tente de novo.", erro);

type Ir = (endereco: string) => void;

function LinkInterno({ para, ir, texto }: { para: string; ir: Ir; texto: string }) {
  return (
    <a
      href={para}
      onClick={(evento) => {
        evento.preventDefault();
        ir(para);
      }}
    >
      {texto}
    </a>
  );
}

/** A resposta, o que ela consultou e, embaixo, o que ela propôs. */
function Resposta({
  conversa,
  ir,
  janelaDaOrigem,
}: {
  conversa: ConversaNaTela;
  ir: Ir;
  janelaDaOrigem: JanelaDaOrigem | undefined;
}) {
  const { resposta, estado } = conversa;
  if (!resposta)
    return (
      <p role="status">
        {estado === "preparando"
          ? "A resposta ainda está sendo preparada."
          : estado === "indisponivel"
            ? "Esta pergunta ficou sem resposta."
            : "Esta resposta usa uma fonte que você não pode ver agora."}
      </p>
    );
  const fontes = fontesDaResposta(resposta.referencias);
  return (
    <>
      <p className="assistente-resposta">{resposta.texto}</p>
      {fontes.length > 0 && (
        <ul className="assistente-fontes" aria-label="Fontes consultadas">
          {fontes.map(({ chave, nome, destino }) => (
            <li key={chave}>
              {destino ? <LinkInterno para={destino} ir={ir} texto={nome} /> : nome}
            </li>
          ))}
        </ul>
      )}
      <AcoesPropostas conversa={conversa.id} janelaDaOrigem={janelaDaOrigem} />
    </>
  );
}

type Envio =
  | { tipo: "enviando" }
  | { tipo: "sem_resposta"; causa: unknown }
  | { tipo: "preparando" }
  | { tipo: "aviso"; texto: string; naoConsultadas: string[]; consultadasEmParte: string[] }
  | {
      tipo: "respondida";
      conversa: ConversaNaTela;
      naoConsultadas: string[];
      consultadasEmParte: string[];
    };

export function PerguntaLivre({
  pergunta,
  aoVoltar,
  ir,
  janelaDaOrigem,
  aoGuardar,
}: {
  pergunta: string;
  aoGuardar: () => void;
  aoVoltar: () => void;
  ir: Ir;
  janelaDaOrigem: JanelaDaOrigem | undefined;
}) {
  const cliente = useCliente();
  const [envio, setEnvio] = useState<Envio>({ tipo: "enviando" });
  /** O mesmo id enquanto não se sabe o fim: repetir não chama o fornecedor duas vezes. */
  const pedido = useRef<string | null>(null);
  const emCurso = useRef(false);

  async function enviar() {
    if (emCurso.current) return;
    emCurso.current = true;
    setEnvio({ tipo: "enviando" });
    pedido.current ??= cliente.ids.novo();
    const id = pedido.current;
    try {
      const volta = voltaDaPerguntaLivre.parse(
        await cliente.dados.consultar("perguntaLivre", { id, pergunta }, { somenteServico: true }),
      );
      if (["gravado", "respondida", "preparando", "sem_resultado"].includes(volta.situacao))
        aoGuardar();
      const naoConsultadas = volta.naoConsultadas ?? [];
      const consultadasEmParte = volta.consultadasEmParte ?? [];
      const depois = depoisDaPergunta(volta.situacao);
      if (depois.tipo === "preparando") return setEnvio(depois);
      if (depois.tipo === "aviso") {
        pedido.current = null;
        return setEnvio({ ...depois, naoConsultadas, consultadasEmParte });
      }
      const { conversas } = respostaDasConversas.parse(
        await cliente.dados.consultar(HISTORICO, {}, { somenteServico: true }),
      );
      const conversa = conversas.find((item) => item.id === id);
      if (!conversa) throw new Error("conversa_ausente");
      setEnvio({ tipo: "respondida", conversa, naoConsultadas, consultadasEmParte });
    } catch (causa) {
      setEnvio({ tipo: "sem_resposta", causa });
    } finally {
      emCurso.current = false;
    }
  }
  const comecou = useRef(false);
  useEffect(() => {
    if (comecou.current) return;
    comecou.current = true;
    void enviar();
  });

  return (
    <>
      <p className="assistente-balao">{pergunta}</p>
      {envio.tipo === "enviando" && <p role="status">Consultando suas fontes…</p>}
      {envio.tipo === "sem_resposta" && <p role="alert">{fraseDaFalha(envio.causa)}</p>}
      {envio.tipo === "preparando" && <p role="status">A resposta ainda está sendo preparada.</p>}
      {envio.tipo === "aviso" && <p role="alert">{envio.texto}</p>}
      {envio.tipo === "respondida" && (
        <Resposta conversa={envio.conversa} ir={ir} janelaDaOrigem={janelaDaOrigem} />
      )}
      {(envio.tipo === "respondida" || envio.tipo === "aviso") &&
        envio.naoConsultadas.length > 0 && (
          <p role="status">
            Não consultei: {envio.naoConsultadas.join(", ")}. Confira em{" "}
            <LinkInterno para="/ajustes/inteligencia-artificial" ir={ir} texto="Ajustes" />.
          </p>
        )}
      {(envio.tipo === "respondida" || envio.tipo === "aviso") &&
        envio.consultadasEmParte.length > 0 && (
          <p role="status">Consultei em parte: {envio.consultadasEmParte.join(", ")}.</p>
        )}
      <div className="assistente-acoes">
        <Botao variante="texto" onClick={aoVoltar}>
          Outra pergunta
        </Botao>
        {(envio.tipo === "sem_resposta" ||
          envio.tipo === "preparando" ||
          envio.tipo === "aviso") && (
          <Botao variante="contorno" onClick={() => void enviar()}>
            Tentar de novo
          </Botao>
        )}
      </div>
    </>
  );
}

export function ConversasAnteriores({
  aoVoltar,
  ir,
  janelaDaOrigem,
}: {
  aoVoltar: () => void;
  ir: Ir;
  janelaDaOrigem: JanelaDaOrigem | undefined;
}) {
  const cliente = useCliente();
  const consulta = useConsulta(HISTORICO, {
    mudaComDia: false,
    validar: respostaDasConversas.parse,
  });
  const [aberta, abrir] = useState<string | null>(null);
  const [confirmando, confirmar] = useState(false);
  const [falha, avisar] = useState("");
  const [apagando, ocupar] = useState(false);
  const conversa = consulta.dados?.conversas.find((item) => item.id === aberta);

  async function apagar(alvo: ConversaNaTela) {
    ocupar(true);
    avisar("");
    try {
      const recibo = await cliente.dados.enviar(
        criarOperacao(
          {
            command: "apagarConversaDoAssistente",
            entity_id: alvo.id,
            observed_version: alvo.version,
            changes: {},
          },
          cliente,
        ),
      );
      await consulta.revalidar();
      if (recibo.result !== "applied")
        return avisar(recibo.message ?? "A conversa mudou. Confira e tente de novo.");
      abrir(null);
      confirmar(false);
    } catch (causa) {
      avisar(fraseDaFalha(causa));
    } finally {
      ocupar(false);
    }
  }

  const sair = () => {
    avisar("");
    confirmar(false);
    if (aberta) abrir(null);
    else aoVoltar();
  };

  return (
    <>
      {conversa ? (
        <>
          <p className="assistente-balao">{conversa.pergunta}</p>
          <Resposta conversa={conversa} ir={ir} janelaDaOrigem={janelaDaOrigem} />
          {confirmando ? (
            <div>
              <p>Apagar esta conversa e as propostas dela?</p>
              <div className="assistente-acoes">
                <Botao variante="texto" onClick={() => confirmar(false)}>
                  Cancelar
                </Botao>
                <Botao
                  variante="perigo"
                  carregando={apagando}
                  onClick={() => void apagar(conversa)}
                >
                  Apagar
                </Botao>
              </div>
            </div>
          ) : (
            <Botao variante="texto" onClick={() => confirmar(true)}>
              Apagar conversa
            </Botao>
          )}
        </>
      ) : (
        <>
          <h3>Conversas anteriores</h3>
          {consulta.erro ? (
            <div role="alert">
              <p>
                {consulta.erro instanceof FalhaDeDados && consulta.erro.codigo !== "sem_resposta"
                  ? "Não foi possível carregar as conversas."
                  : avisoSemServico(
                      "Sem resposta. Confira a conexão com a internet e tente de novo.",
                      consulta.erro,
                    )}
              </p>
              <Botao variante="contorno" onClick={consulta.tentarDeNovo}>
                Tentar de novo
              </Botao>
            </div>
          ) : !consulta.dados ? (
            <Esqueleto rotulo="Carregando as conversas…" />
          ) : consulta.dados.conversas.length ? (
            <ul className="assistente-conversas">
              {consulta.dados.conversas.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => abrir(item.id)}>
                    {item.pergunta}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nenhuma conversa guardada.</p>
          )}
        </>
      )}
      {falha && <p role="alert">{falha}</p>}
      <div className="assistente-acoes">
        <Botao variante="texto" onClick={sair}>
          Voltar
        </Botao>
      </div>
    </>
  );
}
