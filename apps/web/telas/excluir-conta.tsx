"use client";

import { ExcluirConta } from "@app/conta/interface";
import { Botao } from "@app/ui";
import { useContext, useState } from "react";
import { ContaDoPerfil } from "./perfil-web.tsx";

export function ExcluirContaWeb() {
  const conta = useContext(ContaDoPerfil);
  return (
    <ExcluirConta
      pedir={async (senha) => {
        if (!conta) return "Não foi possível identificar sua conta.";
        const resposta = await fetch("/api/exclusao", {
          method: "POST",
          headers: { "content-type": "application/json", "x-app-account": conta },
          body: JSON.stringify({ senha }),
        });
        if (resposta.ok) {
          window.location.replace("/conta-suspensa");
          return null;
        }
        const corpo = (await resposta.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        return corpo?.error?.message ?? "Não foi possível concluir. Tente novamente.";
      }}
    />
  );
}

export function ContaSuspensa({
  conta,
  prazo,
  encerrado,
}: {
  conta: string;
  /** Já escrito, no fuso da conta. */
  prazo: string;
  /** Passado o prazo, não há o que oferecer. */
  encerrado: boolean;
}) {
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  async function desistir() {
    if (enviando) return;
    setEnviando(true);
    setFalha(null);
    try {
      const resposta = await fetch("/api/exclusao", {
        method: "DELETE",
        headers: { "x-app-account": conta },
      });
      if (resposta.ok) {
        window.location.replace("/");
        return;
      }
      const corpo = (await resposta.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setFalha(corpo?.error?.message ?? "Não foi possível desistir. Tente novamente.");
    } catch {
      setFalha("Sem resposta. Confira a conexão e tente novamente.");
    } finally {
      setEnviando(false);
    }
  }
  return (
    <main className="entrada">
      <h1>Conta suspensa</h1>
      {encerrado ? (
        <p>O prazo para desistir terminou em {prazo}. A conta está sendo apagada.</p>
      ) : (
        <>
          <p>
            Você pediu a exclusão da conta. Ela será apagada em {prazo}. Até lá, pode desistir e
            voltar a usar seus dados.
          </p>
          {falha && <p role="alert">{falha}</p>}
          <Botao type="button" onClick={() => void desistir()} disabled={enviando}>
            {enviando ? "Aguarde…" : "Desistir da exclusão"}
          </Botao>
        </>
      )}
    </main>
  );
}
