"use client";

/** No detalhe de uma tarefa: a reunião e a fala de onde ela veio. */
import { useCliente, useConsulta } from "@app/cliente/interface";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { respostaOrigemDaTarefa } from "../contrato.ts";
import "./sugestoes.css";

type Origem = z.infer<typeof respostaOrigemDaTarefa>["origem"];

const diaDaReuniao = (instante: string, fuso: string) =>
  new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "long", timeZone: fuso }).format(
    new Date(instante),
  );

export function OrigemDaReuniao({ tarefa }: { tarefa: { id: string } }) {
  const { dados: porta, navegacao } = useCliente();
  const { dados: regiao } = useConsulta<{ fuso: string }>("fusoDaConta", { mudaComDia: false });
  const [origem, setOrigem] = useState<Origem>(null);
  useEffect(() => {
    let vigente = true;
    setOrigem(null);
    void porta
      .consultar("origemDaReuniao", { id: tarefa.id })
      .then((valor) => {
        if (vigente) setOrigem(respostaOrigemDaTarefa.parse(valor).origem);
      })
      // Sem leitura, a tarefa abre sem a linha da origem.
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [porta, tarefa.id]);
  if (!origem || !regiao?.fuso) return null;
  const destino = `/drive?${new URLSearchParams({
    transcricao: origem.transcricao,
    ...(origem.fala && { fala: origem.fala }),
  })}`;
  return (
    <div className="sugestao">
      <p>
        Veio da reunião {origem.titulo}, de{" "}
        <time dateTime={origem.em}>{diaDaReuniao(origem.em, regiao.fuso)}</time>
        {origem.falante ? `. Quem disse: ${origem.falante}.` : "."}
      </p>
      {origem.regra && <p>Criada por uma regra pessoal, sem o seu clique.</p>}
      {origem.trecho && <blockquote>{origem.trecho}</blockquote>}
      {origem.mudou && <p role="status">A fala mudou desde o cadastro.</p>}
      <a
        href={destino}
        onClick={(evento) => {
          if (evento.metaKey || evento.ctrlKey || evento.shiftKey || evento.altKey) return;
          evento.preventDefault();
          navegacao.irPara(destino);
        }}
      >
        Abrir a fala na transcrição
      </a>
    </div>
  );
}
