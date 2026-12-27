"use client";

/**
 * As ações que o assistente e os agentes propuseram (ADR 0127). Cada uma é confirmada ou recusada
 * sozinha, por um clique aqui: nada que foi digitado ou lido confirma.
 */
import { type Centavos, formatarReais } from "@app/base/dinheiro";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import {
  Bloco,
  Botao,
  Dialogo,
  DialogoCabecalho,
  DialogoCorpo,
  DialogoRodape,
  Esqueleto,
} from "@app/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type PropostaNaTela, respostaDasPropostas } from "../contrato.ts";

/** A janela do serviço de origem, que quem monta o app fornece. */
export type JanelaDaOrigem = (pedido: {
  proposta: PropostaNaTela;
  preparar: (operacao: string) => Promise<{ result: string; message: string | null }>;
  aoMudar: () => void;
  aoFechar: () => void;
}) => ReactNode;

const CONSULTA = "propostasDoAssistente";
const SEM_RESPOSTA = "Sem resposta. Confira a conexão com a internet e tente de novo.";
const QUEM: Record<string, string> = {
  "agente-claude-code": "Proposta pelo Claude Code",
  "agente-codex": "Proposta pelo Codex",
};
const SITUACAO = {
  pendente: "Esperando você",
  confirmada: "Feita",
  recusada: "Recusada",
  cancelada: "Cancelada",
  desfeita: "Desfeita",
} as const;

const quem = (proposta: PropostaNaTela) =>
  proposta.origin === "agente"
    ? (QUEM[proposta.agent_client ?? ""] ?? "Proposta por um agente")
    : "Proposta pelo Timbro";

const dia = (valor: string) => `${valor.slice(8, 10)}/${valor.slice(5, 7)}/${valor.slice(0, 4)}`;

type Campo = NonNullable<PropostaNaTela["summary"]>["campos"][number];

function Campos({ campos, mostrar }: { campos: readonly Campo[]; mostrar: () => void }) {
  return (
    <dl className="assistente-proposta-campos">
      {campos.map((campo) => (
        <div key={campo.rotulo}>
          <dt>{campo.rotulo}</dt>
          <dd>
            {"texto" in campo ? (
              campo.texto
            ) : "dia" in campo ? (
              dia(campo.dia)
            ) : "centavos" in campo ? (
              formatarReais(campo.centavos as Centavos)
            ) : (
              <>
                Oculto{" "}
                <Botao variante="texto" onClick={mostrar}>
                  Mostrar o valor
                </Botao>
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Dinheiro pede uma janela própria, com nome, valor e data, e o foco fora do botão que confirma. */
function JanelaDoPagamento({
  proposta,
  ocupada,
  mostrar,
  confirmar,
  aoFechar,
}: {
  proposta: PropostaNaTela;
  ocupada: boolean;
  mostrar: () => void;
  confirmar: () => void;
  aoFechar: () => void;
}) {
  const janela = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!janela.current?.open) janela.current?.showModal();
  }, []);
  const resumo = proposta.summary;
  return (
    <Dialogo ref={janela} aria-label="Registrar pagamento" onClose={aoFechar}>
      <DialogoCabecalho>
        <h2>Registrar pagamento</h2>
      </DialogoCabecalho>
      <DialogoCorpo>
        {resumo && <Campos campos={resumo.campos} mostrar={mostrar} />}
        {resumo && <p>{resumo.consequencia}</p>}
        {proposta.refusal && <p role="alert">{proposta.refusal}</p>}
      </DialogoCorpo>
      <DialogoRodape>
        <Botao variante="texto" onClick={() => janela.current?.close()}>
          Voltar
        </Botao>
        <Botao
          aria-disabled={!proposta.seal || ocupada}
          carregando={ocupada}
          onClick={() => proposta.seal && confirmar()}
        >
          Confirmar pagamento
        </Botao>
      </DialogoRodape>
    </Dialogo>
  );
}

export function AcoesPropostas({
  conversa,
  janelaDaOrigem,
}: {
  /** Na conversa, só as daquela resposta, sem o histórico. */
  conversa?: string;
  janelaDaOrigem?: JanelaDaOrigem | undefined;
}) {
  const cliente = useCliente();
  const consulta = useConsulta(CONSULTA, {
    mudaComDia: false,
    validar: respostaDasPropostas.parse,
  });
  const [ocupada, ocupar] = useState<string | null>(null);
  const [falha, avisar] = useState("");
  const [aviso, confirmar] = useState("");
  const [aberta, abrir] = useState<string | null>(null);
  /** O valor que a pessoa pediu para ver: a resposta com ele vale só para esta proposta. */
  const [revelada, revelar] = useState<PropostaNaTela | null>(null);
  const emCurso = useRef(false);

  async function enviar(
    proposta: PropostaNaTela,
    command: string,
    changes: Record<string, { seen?: unknown; next: unknown }>,
  ) {
    const operacao: Operacao = criarOperacao(
      { command, entity_id: proposta.id, observed_version: proposta.version, changes },
      cliente,
    );
    return cliente.dados.enviar(operacao);
  }

  async function decidir(
    proposta: PropostaNaTela,
    command: string,
    changes: Record<string, { seen?: unknown; next: unknown }>,
    feito: string,
  ) {
    if (emCurso.current) return;
    emCurso.current = true;
    ocupar(proposta.id);
    avisar("");
    confirmar("");
    try {
      const recibo = await enviar(proposta, command, changes);
      revelar(null);
      await consulta.revalidar();
      if (recibo.result !== "applied")
        return avisar(recibo.message ?? "A proposta mudou. Confira e tente de novo.");
      abrir(null);
      confirmar(feito);
    } catch {
      avisar(SEM_RESPOSTA);
    } finally {
      emCurso.current = false;
      ocupar(null);
    }
  }

  async function mostrar(proposta: PropostaNaTela) {
    avisar("");
    try {
      const dados = respostaDasPropostas.parse(
        await cliente.dados.consultar(CONSULTA, { revelar: proposta.id }, { somenteServico: true }),
      );
      revelar(dados.proposals.find((item) => item.id === proposta.id) ?? null);
    } catch {
      avisar(SEM_RESPOSTA);
    }
  }

  const { dados, erro } = consulta;
  const proibida =
    erro instanceof FalhaDeDados && ["sem_sessao", "sem_permissao"].includes(erro.codigo);
  const todas = (dados?.proposals ?? [])
    .filter((proposta) => !conversa || proposta.conversation_id === conversa)
    .map((proposta) =>
      revelada?.id === proposta.id && revelada.version === proposta.version ? revelada : proposta,
    );
  const pendentes = todas.filter((proposta) => proposta.state === "pendente");
  const decididas = conversa ? [] : todas.filter((proposta) => proposta.state !== "pendente");
  const emJanela = todas.find((proposta) => proposta.id === aberta);
  // Na conversa sem proposta não há o que mostrar.
  if (conversa && !todas.length) return null;

  const confirmarEsta = (proposta: PropostaNaTela) =>
    void decidir(
      proposta,
      "confirmarProposta",
      {
        status: { seen: "pendente", next: "confirmada" },
        seal: { seen: null, next: proposta.seal },
      },
      "Feito.",
    );

  return (
    <Bloco titulo="Ações propostas" icone="permissao" className="assistente-ajustes">
      {erro ? (
        <div className="assistente-estado">
          <p role="status">
            {proibida
              ? "Você não pode ver as ações propostas nesta sessão."
              : "Não foi possível carregar as ações propostas."}
          </p>
          {!proibida && (
            <Botao variante="contorno" onClick={consulta.tentarDeNovo}>
              Tentar de novo
            </Botao>
          )}
        </div>
      ) : !dados ? (
        <Esqueleto rotulo="Carregando as ações propostas…" />
      ) : (
        <>
          {!pendentes.length && !conversa && <p>Nenhuma ação esperando a sua confirmação.</p>}
          <ul className="assistente-propostas" aria-label="Ações esperando a sua confirmação">
            {pendentes.map((proposta) => (
              <li key={proposta.id}>
                <h3>{proposta.summary?.titulo ?? proposta.title}</h3>
                <p className="assistente-proposta-origem">
                  {quem(proposta)} · {proposta.summary?.destino ?? proposta.destination}
                </p>
                {proposta.summary && (
                  <>
                    <Campos
                      campos={proposta.summary.campos}
                      mostrar={() => void mostrar(proposta)}
                    />
                    <p>{proposta.summary.consequencia}</p>
                    {proposta.summary.fonte && (
                      <a href={proposta.summary.fonte.destino}>
                        Abrir {proposta.summary.fonte.titulo}
                      </a>
                    )}
                  </>
                )}
                {proposta.refusal && <p role="status">{proposta.refusal}</p>}
                <div className="assistente-estado">
                  <Botao
                    variante="texto"
                    aria-disabled={ocupada !== null}
                    onClick={() =>
                      void decidir(
                        proposta,
                        "recusarProposta",
                        { status: { seen: "pendente", next: "recusada" } },
                        "Recusada. Nada foi alterado.",
                      )
                    }
                  >
                    Recusar
                  </Botao>
                  {proposta.summary && proposta.risk === "reversivel" && (
                    <Botao
                      aria-disabled={ocupada !== null}
                      carregando={ocupada === proposta.id}
                      onClick={() => confirmarEsta(proposta)}
                    >
                      Confirmar
                    </Botao>
                  )}
                  {proposta.summary && proposta.risk === "financeira" && (
                    <Botao variante="contorno" onClick={() => abrir(proposta.id)}>
                      Conferir o pagamento
                    </Botao>
                  )}
                  {proposta.summary && proposta.risk === "externa" && janelaDaOrigem && (
                    <Botao variante="contorno" onClick={() => abrir(proposta.id)}>
                      Conferir e confirmar
                    </Botao>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {decididas.length > 0 && (
            <>
              <h3>Histórico</h3>
              <ul className="assistente-propostas">
                {decididas.map((proposta) => (
                  <li key={proposta.id}>
                    <p className="assistente-fonte-nome">{proposta.title}</p>
                    <p className="assistente-proposta-origem">
                      {SITUACAO[proposta.state]} · {quem(proposta)} · {proposta.destination}
                      {proposta.decided_at && (
                        <>
                          {" · "}
                          <time dateTime={proposta.decided_at}>
                            {new Date(proposta.decided_at).toLocaleDateString("pt-BR")}
                          </time>
                        </>
                      )}
                    </p>
                    {proposta.state === "confirmada" && proposta.risk === "reversivel" && (
                      <Botao
                        variante="texto"
                        aria-disabled={ocupada !== null}
                        onClick={() =>
                          void decidir(
                            proposta,
                            "desfazerProposta",
                            { status: { seen: "confirmada", next: "desfeita" } },
                            "Desfeito.",
                          )
                        }
                      >
                        Desfazer
                      </Botao>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div aria-live="polite">{aviso}</div>
          {falha && <p role="alert">{falha}</p>}
        </>
      )}
      {emJanela?.risk === "financeira" && emJanela.state === "pendente" && (
        <JanelaDoPagamento
          proposta={emJanela}
          ocupada={ocupada === emJanela.id}
          mostrar={() => void mostrar(emJanela)}
          confirmar={() => confirmarEsta(emJanela)}
          aoFechar={() => abrir(null)}
        />
      )}
      {emJanela?.risk === "externa" &&
        janelaDaOrigem?.({
          proposta: emJanela,
          preparar: async (operacao) => {
            // A releitura pode ter andado a versão: vale a de agora.
            const atual = respostaDasPropostas
              .parse(await cliente.dados.consultar(CONSULTA, {}, { somenteServico: true }))
              .proposals.find((item) => item.id === emJanela.id);
            return enviar(atual ?? emJanela, "prepararProposta", {
              operation_id: { seen: (atual ?? emJanela).operation_id, next: operacao },
            });
          },
          aoMudar: () => void consulta.revalidar(),
          aoFechar: () => {
            abrir(null);
            void consulta.revalidar();
          },
        })}
    </Bloco>
  );
}
