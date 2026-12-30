import type { CanalDaPonte } from "@app/cliente/mac";
import { Botao, TelaEstado } from "@app/ui";
import { useCallback, useEffect, useState } from "react";
import { useDevolverFoco, useFocoNoTitulo } from "./foco.ts";

type Passo =
  | { nome: "contando" }
  | { nome: "falha" }
  | { nome: "escolha"; pendencias: number | null; aviso?: string }
  | { nome: "confirmar"; pendencias: number | null }
  | { nome: "enviando" }
  | { nome: "saindo" };

interface Resposta {
  contract?: string;
  ok?: boolean;
  data?: { pendencias: number | null; saiu: boolean };
}

async function pedir(canal: CanalDaPonte, campos: Record<string, unknown>) {
  const pedido = { contract: "ponte-mac/v1", type: "saida", ...campos };
  const resposta = (await canal.postMessage(pedido)) as Resposta;
  if (resposta?.contract !== "ponte-mac/v1" || !resposta.ok || !resposta.data)
    throw new Error("O app não respondeu.");
  return resposta.data;
}

const mudancas = (quantas: number) => (quantas === 1 ? "1 mudança" : `${quantas} mudanças`);

function titulo(passo: Passo) {
  if (passo.nome === "contando") return "Conferindo o que falta enviar";
  if (passo.nome === "falha") return "Não foi possível conferir";
  if (passo.nome === "enviando") return "Enviando";
  if (passo.nome === "saindo") return "Saindo da conta";
  const { pendencias } = passo;
  if (passo.nome === "confirmar") {
    if (pendencias === null) return "Descartar o que não foi enviado e sair?";
    return `Descartar ${mudancas(pendencias)} e sair?`;
  }
  if (pendencias === null) return "Há mudanças que não foi possível contar";
  if (pendencias === 0) return "Sair da conta neste Mac?";
  return pendencias === 1
    ? "1 mudança ainda não foi enviada"
    : `${pendencias} mudanças ainda não foram enviadas`;
}

/**
 * Sair da conta. Quem conta e quem apaga é o app; aqui a pessoa escolhe entre enviar, ficar e
 * descartar, e o número que ela viu vai junto do pedido.
 */
export function TelaDeSaida({
  canal,
  enviarAgora,
  continuar,
  aoSair,
}: {
  canal: CanalDaPonte;
  /** Ausente quando não há como enviar: sem rede, sem sessão ou sem fila. */
  enviarAgora: (() => Promise<void>) | undefined;
  continuar: () => void;
  /** Verdadeiro enquanto o app sai: nada fecha a tela nesse tempo. */
  aoSair: (emCurso: boolean) => void;
}) {
  const [passo, setPasso] = useState<Passo>({ nome: "contando" });
  const nome = titulo(passo);
  const tela = useFocoNoTitulo(nome);
  useDevolverFoco();

  const conferir = useCallback(
    async (aviso?: (pendencias: number | null) => string | undefined) => {
      try {
        const { pendencias } = await pedir(canal, { action: "situacao" });
        const dito = aviso?.(pendencias);
        setPasso({ nome: "escolha", pendencias, ...(dito && { aviso: dito }) });
      } catch {
        setPasso({ nome: "falha" });
      }
    },
    [canal],
  );
  useEffect(() => {
    void conferir();
  }, [conferir]);

  async function enviar() {
    setPasso({ nome: "enviando" });
    await enviarAgora?.().catch(() => {});
    await conferir((restam) =>
      restam === 0
        ? "Tudo foi enviado."
        : "Ainda há mudanças sem enviar. Confira as tarefas paradas ou descarte.",
    );
  }

  async function sair(vistas: number | null) {
    setPasso({ nome: "saindo" });
    aoSair(true);
    try {
      const { saiu, pendencias } = await pedir(canal, { action: "sair", pendencias: vistas });
      // Com a saída feita, o app troca a janela web e esta tela deixa de existir.
      if (!saiu)
        setPasso({ nome: "escolha", pendencias, aviso: "O número mudou. Confira antes de sair." });
    } catch {
      setPasso({ nome: "escolha", pendencias: vistas, aviso: "Não foi possível sair." });
    } finally {
      aoSair(false);
    }
  }

  const ficar = (
    <Botao variante="contorno" onClick={continuar}>
      Continuar na conta
    </Botao>
  );
  let descricao = "Um instante.";
  let acoes = null;
  if (passo.nome === "falha") {
    descricao = "Nada saiu deste Mac.";
    acoes = (
      <>
        <Botao onClick={() => void conferir()}>Tentar de novo</Botao>
        {ficar}
      </>
    );
  } else if (passo.nome === "confirmar") {
    descricao = "Descartar é definitivo: o que não foi enviado não volta.";
    acoes = (
      <>
        <Botao
          variante="contorno"
          onClick={() => setPasso({ nome: "escolha", pendencias: passo.pendencias })}
        >
          Voltar
        </Botao>
        <Botao onClick={() => void sair(passo.pendencias)}>Descartar e sair</Botao>
      </>
    );
  } else if (passo.nome === "escolha" && passo.pendencias === 0) {
    descricao = "A cópia desta conta, as chaves e os arquivos temporários saem deste Mac.";
    acoes = (
      <>
        {ficar}
        <Botao onClick={() => void sair(0)}>Sair</Botao>
      </>
    );
  } else if (passo.nome === "escolha") {
    descricao = enviarAgora
      ? "Envie antes de sair, continue na conta ou descarte."
      : "Agora não há como enviar. Continue na conta ou descarte.";
    acoes = (
      <>
        {enviarAgora && <Botao onClick={() => void enviar()}>Enviar agora</Botao>}
        {ficar}
        <Botao
          variante="texto"
          onClick={() => setPasso({ nome: "confirmar", pendencias: passo.pendencias })}
        >
          Descartar e sair
        </Botao>
      </>
    );
  }

  return (
    <section ref={tela}>
      <TelaEstado titulo={nome} descricao={descricao}>
        {acoes}
      </TelaEstado>
      {passo.nome === "escolha" && passo.aviso && <p role="status">{passo.aviso}</p>}
    </section>
  );
}
