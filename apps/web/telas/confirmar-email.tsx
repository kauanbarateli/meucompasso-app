"use client";

import { Bloco, Botao } from "@app/ui";
import { useEffect, useRef, useState } from "react";
import { CascaDaEntrada } from "./entrada.tsx";

type Estado = "pronto" | "enviando" | "confirmado" | "recusado" | "sem_resposta";

export function ConfirmarEmail({ nome }: { nome: string }) {
  const token = useRef("");
  const [estado, setEstado] = useState<Estado>("pronto");
  useEffect(() => {
    token.current = window.location.hash.slice(1);
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);

  async function confirmar() {
    if (!token.current || estado === "enviando") return;
    setEstado("enviando");
    try {
      const resposta = await fetch("/api/confirmar-email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: token.current }),
        signal: AbortSignal.timeout(15_000),
      });
      setEstado(resposta.ok ? "confirmado" : resposta.status === 400 ? "recusado" : "sem_resposta");
    } catch {
      setEstado("sem_resposta");
    }
  }

  return (
    <CascaDaEntrada nome={nome}>
      <Bloco titulo="Confirmar e-mail">
        {estado === "confirmado" ? (
          <p role="status">E-mail confirmado.</p>
        ) : estado === "recusado" ? (
          <p role="alert">
            Não foi possível confirmar. Abra o link no aparelho em que a conta está aberta ou digite
            o código nele.
          </p>
        ) : (
          <>
            <p>Confirme neste aparelho se sua conta estiver aberta aqui.</p>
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
      </Bloco>
    </CascaDaEntrada>
  );
}
