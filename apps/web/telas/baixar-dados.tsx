"use client";

import { useCliente } from "@app/cliente/interface";
import {
  BaixarMeusDados,
  type EstadoDoPacote,
  type PortaDoPacote,
  useMinhaConta,
} from "@app/conta/interface";
import { useMemo } from "react";
import { FORA_DA_EXPORTACAO } from "../exportacao-configuracao.ts";

const ENDERECO = "/api/v1/exportacao";

function criarPorta(conta: string): PortaDoPacote {
  async function chamar(opcoes: RequestInit = {}): Promise<EstadoDoPacote> {
    const headers = new Headers(opcoes.headers);
    headers.set("x-app-account", conta);
    const resposta = await fetch(ENDERECO, { ...opcoes, cache: "no-store", headers }).catch(() => {
      throw new Error("Não foi possível conectar. Confira a internet e tente novamente.");
    });
    const corpo = (await resposta.json().catch(() => ({}))) as {
      data?: EstadoDoPacote;
      error?: { message?: string };
    };
    if (!resposta.ok || !corpo.data)
      throw new Error(corpo.error?.message ?? "Não foi possível carregar o pedido.");
    const dados = corpo.data;
    if (
      !["empty", "preparing", "ready", "expired", "failed"].includes(dados.status) ||
      (dados.requested_at != null &&
        (typeof dados.requested_at !== "string" ||
          !Number.isFinite(Date.parse(dados.requested_at)))) ||
      (dados.expires_at !== null && !Number.isFinite(Date.parse(dados.expires_at))) ||
      (dados.exclusions !== undefined &&
        (!Array.isArray(dados.exclusions) ||
          dados.exclusions.some((item) => typeof item !== "string"))) ||
      !Array.isArray(dados.parts) ||
      dados.parts.some(
        (parte) =>
          !Number.isSafeInteger(parte?.number) ||
          parte.number < 1 ||
          typeof parte.url !== "string" ||
          !/^\/api\/v1\/exportacao\/[a-z0-9-]+\/[1-9]\d*$/i.test(parte.url),
      )
    )
      throw new Error("Não foi possível carregar as partes da cópia.");
    return dados;
  }
  return {
    ler: (signal) => chamar({ signal }),
    pedir: (password) =>
      chamar({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      }),
  };
}

export function BaixarDadosDaConta({ conta, fuso }: { conta: string; fuso: string | null }) {
  const porta = useMemo(() => criarPorta(conta), [conta]);
  return <BaixarMeusDados key={conta} porta={porta} exclusoes={FORA_DA_EXPORTACAO} fuso={fuso} />;
}

export function SecaoBaixarDados() {
  const { dados } = useCliente();
  const conta = useMinhaConta();
  return <BaixarDadosDaConta conta={dados.conta} fuso={conta.dados?.fuso ?? null} />;
}
