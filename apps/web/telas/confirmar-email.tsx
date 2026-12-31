"use client";

import { lerProduto } from "@app/base/produto";
import { MolduraDaEntrada, PAINEL_DA_ENTRADA, RodapeLegal } from "@app/conta/interface";
import { Botao } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { Assinatura } from "./assinatura.tsx";

type Estado = "pronto" | "enviando" | "confirmado" | "recusado" | "sem_resposta";

export function ConfirmarEmail({ nome }: { nome: string }) {
  const token = useRef("");
  const pedido = useRef<AbortController | null>(null);
  const [estado, setEstado] = useState<Estado>("pronto");
  useEffect(() => {
    const esquecer = () => {
      token.current = "";
      pedido.current?.abort();
      setEstado("recusado");
    };
    const lerLink = () => {
      const novo = window.location.hash.slice(1);
      if (!novo) return;
      pedido.current?.abort();
      token.current = novo;
      window.history.replaceState(null, "", window.location.pathname);
      setEstado("pronto");
    };
    const aoVoltar = (evento: PageTransitionEvent) => {
      if (evento.persisted) esquecer();
    };
    if (window.location.hash) lerLink();
    else esquecer();
    window.addEventListener("hashchange", lerLink);
    window.addEventListener("pagehide", esquecer);
    window.addEventListener("pageshow", aoVoltar);
    return () => {
      pedido.current?.abort();
      window.removeEventListener("hashchange", lerLink);
      window.removeEventListener("pagehide", esquecer);
      window.removeEventListener("pageshow", aoVoltar);
    };
  }, []);

  async function confirmar() {
    if (!token.current || estado === "enviando") return;
    setEstado("enviando");
    const abortar = new AbortController();
    pedido.current = abortar;
    try {
      const resposta = await fetch("/api/confirmar-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: token.current }),
        signal: AbortSignal.any([abortar.signal, AbortSignal.timeout(15_000)]),
      });
      if (!abortar.signal.aborted)
        setEstado(
          resposta.ok ? "confirmado" : resposta.status === 400 ? "recusado" : "sem_resposta",
        );
    } catch {
      if (!abortar.signal.aborted) setEstado("sem_resposta");
    }
  }

  return (
    <MolduraDaEntrada
      marca={<Assinatura nome={nome} endereco={lerProduto().marca.assinatura} />}
      painel={PAINEL_DA_ENTRADA}
      rodape={<RodapeLegal />}
      titulo={estado === "confirmado" ? "Tudo pronto" : "Confirme seu e-mail"}
      chave={estado === "confirmado" || estado === "recusado" ? estado : "confirmar"}
      explicacao={
        estado !== "confirmado" && estado !== "recusado"
          ? "Confirme neste aparelho se sua conta estiver aberta aqui."
          : undefined
      }
    >
      {estado === "confirmado" ? (
        <p role="status">E-mail confirmado.</p>
      ) : estado === "recusado" ? (
        <p role="alert">
          Não foi possível confirmar. Abra o link no aparelho em que a conta está aberta ou digite o
          código nele.
        </p>
      ) : (
        <>
          {estado === "sem_resposta" && (
            <p role="alert">Sem resposta. Confira a conexão e tente de novo.</p>
          )}
          <Botao
            variante="horizonte"
            carregando={estado === "enviando"}
            onClick={() => void confirmar()}
          >
            Confirmar e-mail
          </Botao>
        </>
      )}
      {estado === "confirmado" && (
        <div className="moldura-acoes">
          <a href="/" className="botao botao--horizonte">
            Ir para o Painel
          </a>
        </div>
      )}
    </MolduraDaEntrada>
  );
}
