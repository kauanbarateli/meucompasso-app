"use client";

import { criarOperacao, type Operacao } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { avisoSemConcluir, avisoSemServico, Bloco, Botao } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { type ResumoDaReuniao, respostaResumoDaReuniao } from "../contrato.ts";

export function Resumo({
  id,
  revisao,
  atualizarTranscricao,
  irParaFala,
  tempos,
}: {
  id: string;
  revisao: number;
  atualizarTranscricao(): void;
  irParaFala(id: string): void;
  tempos: ReadonlyMap<string, string>;
}) {
  const cliente = useCliente();
  const [dados, definir] = useState<ResumoDaReuniao | null>(null);
  const [erro, avisar] = useState("");
  const [mensagem, informar] = useState("");
  const [ocupado, ocupar] = useState(false);
  const [tentativa, reler] = useState(0);
  const pendente = useRef<{ chave: string; operacao: Operacao } | null>(null);
  const emCurso = useRef(false);
  useEffect(() => {
    void tentativa;
    let cancelado = false;
    let prazo: ReturnType<typeof setTimeout> | undefined;
    async function carregar() {
      try {
        let resposta = respostaResumoDaReuniao.parse(
          await cliente.dados.consultar("resumoDaReuniao", { id }),
        );
        if (!["gerando", "executando"].includes(resposta.status) && resposta.revision === revisao) {
          resposta = respostaResumoDaReuniao.parse(
            await cliente.dados.consultar("resumoDaReuniao", { id, estimate: "1" }),
          );
        }
        if (cancelado) return;
        definir(resposta);
        avisar("");
        if (["gerando", "executando"].includes(resposta.status))
          prazo = setTimeout(() => void carregar(), 2000);
      } catch (causa) {
        if (!cancelado)
          avisar(
            avisoSemServico("Não foi possível carregar o resumo. Confira sua conexão.", causa),
          );
      }
    }
    void carregar();
    return () => {
      cancelado = true;
      if (prazo) clearTimeout(prazo);
    };
  }, [cliente.dados, id, revisao, tentativa]);

  async function executar(acao: "gerar" | "apagar") {
    if (!dados || emCurso.current) return;
    if (acao === "gerar" && dados.estimated_cents === null) return;
    const chave = `${acao}:${dados.revision}:${dados.version}:${dados.estimated_cents}`;
    if (pendente.current?.chave !== chave) {
      const comando: Parameters<typeof criarOperacao>[0] =
        acao === "gerar"
          ? {
              command: "gerarResumoDaReuniao",
              entity_id: id,
              observed_version: null,
              changes: {
                revision: { next: dados.revision },
                summary_version: { next: dados.version },
                estimated_cents: { next: dados.estimated_cents },
                ...(dados.status === "pronto" && { replace: { next: true } }),
              },
            }
          : {
              command: "apagarResumoDaReuniao",
              entity_id: id,
              observed_version: dados.version,
              changes: { status: { seen: dados.status, next: "vazio" } },
            };
      pendente.current = { chave, operacao: criarOperacao(comando, cliente) };
    }
    emCurso.current = true;
    ocupar(true);
    informar("");
    try {
      const recibo = await cliente.dados.enviar(pendente.current.operacao);
      pendente.current = null;
      if (recibo.result !== "applied")
        informar(recibo.message ?? "Não foi possível alterar o resumo.");
      reler((n) => n + 1);
    } catch (causa) {
      informar(avisoSemConcluir("Sem resposta. Confira a conexão e tente novamente.", causa));
    } finally {
      emCurso.current = false;
      ocupar(false);
    }
  }
  const gerando = dados && ["gerando", "executando"].includes(dados.status);
  const permitido = dados?.availability === "disponivel";
  const custo =
    dados?.estimated_cents === null || dados?.estimated_cents === undefined
      ? null
      : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
          dados.estimated_cents / 100,
        );
  if (dados && dados.revision !== revisao) {
    return (
      <Bloco titulo="Resumo">
        <p role="status">
          A transcrição mudou. Atualize a leitura para ver o resumo desta revisão.
        </p>
        <Botao variante="contorno" onClick={atualizarTranscricao}>
          Atualizar transcrição
        </Botao>
      </Bloco>
    );
  }
  return (
    <Bloco titulo="Resumo">
      {!dados && !erro && <p role="status">Carregando resumo…</p>}
      {erro && <p role="alert">{erro}</p>}
      {mensagem && <p role="alert">{mensagem}</p>}
      {erro && (
        <Botao variante="contorno" onClick={() => reler((n) => n + 1)}>
          Tentar novamente
        </Botao>
      )}
      {dados && (
        <>
          {gerando && <p role="status">Gerando resumo…</p>}
          {dados.status === "vazio" && <p>Ainda não há resumo desta reunião.</p>}
          {dados.status === "falhou" && (
            <p role="status">Não foi possível gerar o resumo. Tente de novo.</p>
          )}
          {dados.status === "desatualizado" && (
            <p role="status">O resumo está desatualizado porque a transcrição mudou.</p>
          )}
          {dados.points.length > 0 ? (
            <ul className="transcricao-pontos">
              {dados.points.map((ponto) => (
                <li key={JSON.stringify(ponto)}>
                  <p>{ponto.texto}</p>
                  {ponto.falas.map((fala) => (
                    <Botao key={fala} variante="texto" onClick={() => irParaFala(fala)}>
                      Ver fala {tempos.get(fala) ?? "na transcrição"}
                    </Botao>
                  ))}
                </li>
              ))}
            </ul>
          ) : dados.status === "pronto" ? (
            <p>Nenhum ponto pôde ser ligado às falas desta revisão.</p>
          ) : null}
          {!permitido && !gerando && (
            <p>
              {dados.availability === "teto_atingido"
                ? "O limite mensal da inteligência artificial foi atingido."
                : dados.availability === "sem_fontes"
                  ? "Para gerar um resumo, autorize o Drive nos Ajustes de inteligência artificial."
                  : "A geração de resumo está indisponível. Confira os Ajustes de inteligência artificial."}
            </p>
          )}
          {permitido && !gerando && custo && (
            <p>
              Custo previsto: até {custo}
              {dados.parts && dados.parts > 1 ? ` · ${dados.parts} partes` : ""}.
            </p>
          )}
          <div className="transcricao-acoes">
            {permitido && !gerando && (
              <Botao variante="contorno" disabled={ocupado} onClick={() => void executar("gerar")}>
                {dados.status === "vazio" ? "Gerar resumo" : "Gerar de novo"}
              </Botao>
            )}
            {dados.version !== null && !gerando && dados.status !== "vazio" && (
              <Botao variante="texto" disabled={ocupado} onClick={() => void executar("apagar")}>
                Apagar resumo
              </Botao>
            )}
          </div>
        </>
      )}
    </Bloco>
  );
}
