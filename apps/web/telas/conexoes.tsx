"use client";

import { fuso } from "@app/base/tempo";
import {
  AjudaDaChaveDoClickUp,
  CONECTAR_E_TRAZER_DO_CLICKUP,
  ConteudoClickUp,
} from "@app/clickup/interface";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { RESULTADOS, type Resultado } from "@app/conexoes/contrato";
import { ContasEConexoes } from "@app/conexoes/interface";
import { useMinhaConta } from "@app/conta/interface";
import { SeAtiva } from "@app/painel/interface";
import { type ComponentProps, useCallback, useEffect, useState } from "react";
import { AvisoDeEnsaioDasConexoes } from "./ambiente-de-uso.tsx";

const FALHA_AO_ABRIR = "Não foi possível abrir o serviço. Tente de novo.";
/** Recusas que a pessoa resolve sozinha: a frase do servidor já diz como. */
const RECUSAS_EXPLICADAS = new Set(["muitas_tentativas", "modulo_desligado", "modulo_desativado"]);

export function ConexoesWeb() {
  const { dados } = useCliente();
  const { dados: conta } = useMinhaConta();
  const detalheClickUp = useCallback(
    (props: ComponentProps<typeof ConteudoClickUp>) => (
      // Desativado, o ClickUp não escolhe nem atualiza nada; o que veio segue em Tarefas.
      <SeAtiva modulo="clickup">
        <ConteudoClickUp {...props} fuso={conta?.fuso ?? fuso("UTC")} />
      </SeAtiva>
    ),
    [conta?.fuso],
  );
  const [volta, voltar] = useState<{ conexao: string | null; resultado: Resultado }>();

  const [pelaChave, comecarPelaChave] = useState<"chave" | "clickup">();
  useEffect(() => {
    const url = new URL(window.location.href);
    const resultado = RESULTADOS.find((codigo) => codigo === url.searchParams.get("resultado"));
    // O app do Mac manda para cá quem vai conectar, sem dizer o quê; o site diz o ClickUp.
    const conectar = url.searchParams.get("conectar");
    const colar = conectar === "chave" || conectar === "clickup" ? conectar : undefined;
    if (!resultado && !colar) return;
    if (colar) comecarPelaChave(colar);
    if (resultado) voltar({ conexao: url.searchParams.get("conexao"), resultado });
    url.searchParams.delete("resultado");
    url.searchParams.delete("conexao");
    url.searchParams.delete("conectar");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  async function autorizar(
    servico: string,
    reconectar?: string,
    finalidade?: "fotos" | "drive" | "drive_amplo" | "gmail" | "gmail_envio",
  ) {
    let resposta: Response;
    try {
      resposta = await fetch(`/api/conexoes/${encodeURIComponent(servico)}/autorizar`, {
        method: "POST",
        headers: { "x-app-account": dados.conta, "content-type": "application/json" },
        body: JSON.stringify({ reconectar, finalidade }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new FalhaDeDados("sem_resposta", "Sem resposta. Confira a conexão com a internet.");
    }
    if (resposta.status === 401)
      throw new FalhaDeDados("sem_sessao", "Entre de novo para continuar.");
    const corpo = await resposta.json().catch(() => null);
    if (resposta.status === 409 && corpo?.error?.code === "limite_de_contas") {
      throw new FalhaDeDados(
        "limite_de_contas",
        "Você já tem três contas Google conectadas ou em autorização. Desconecte uma para adicionar outra.",
      );
    }
    const recusa = corpo?.error;
    if (RECUSAS_EXPLICADAS.has(recusa?.code) && typeof recusa.message === "string") {
      throw new FalhaDeDados(recusa.code, recusa.message);
    }
    const endereco: unknown = corpo?.data?.endereco;
    if (!resposta.ok || typeof endereco !== "string" || !URL.canParse(endereco)) {
      throw new FalhaDeDados("indisponivel", FALHA_AO_ABRIR);
    }
    const url = new URL(endereco);
    if (url.protocol !== "https:" && url.origin !== window.location.origin) {
      throw new FalhaDeDados("indisponivel", FALHA_AO_ABRIR);
    }
    window.location.assign(url);
  }

  async function conectarPorChave({
    servico,
    ...pedido
  }: {
    servico: string;
    chave: string;
    permissoes: string[];
    reconectar?: string | undefined;
    trazer?: true | undefined;
  }) {
    let resposta: Response;
    try {
      resposta = await fetch(`/api/conexoes/${encodeURIComponent(servico)}/chave`, {
        method: "POST",
        headers: { "x-app-account": dados.conta, "content-type": "application/json" },
        body: JSON.stringify(pedido),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new FalhaDeDados("sem_resposta", "Sem resposta. Confira a conexão com a internet.");
    }
    if (resposta.status === 401)
      throw new FalhaDeDados("sem_sessao", "Entre de novo para continuar.");
    const corpo = await resposta.json().catch(() => null);
    if (!resposta.ok)
      throw new FalhaDeDados(corpo?.error?.code ?? "indisponivel", "Não foi possível conectar.");
    const conexao: unknown = (corpo?.data ?? corpo)?.conexao;
    return { conexao: typeof conexao === "string" ? conexao : null };
  }

  return (
    <ContasEConexoes
      aviso={<AvisoDeEnsaioDasConexoes />}
      conteudoDoServico={{ clickup: detalheClickUp }}
      autorizar={autorizar}
      conectarPorChave={conectarPorChave}
      conectarTrazendo={{ clickup: CONECTAR_E_TRAZER_DO_CLICKUP }}
      ajudaDaChave={{ clickup: <AjudaDaChaveDoClickUp /> }}
      comecarPelaChave={pelaChave !== undefined}
      chaveJaEscolhida={pelaChave === "clickup"}
      {...(volta && { voltar: volta })}
      fuso={conta?.fuso ?? fuso("UTC")}
    />
  );
}
