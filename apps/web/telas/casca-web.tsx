"use client";

/** O adaptador do navegador: dados pela API, navegação por endereço, relógio e acaso. */
import { criarGeradorDeIds } from "@app/base/gerador-de-ids";
import { instante } from "@app/base/tempo";
import { FalhaDeDados, type PortaDeDados } from "@app/cliente/dados";
import { criarDadosHttp } from "@app/cliente/http";
import { type Cliente, ProvedorDoCliente } from "@app/cliente/interface";
import { esquecerEnvios } from "@app/tarefas/interface";
import { Botao, TelaEstado } from "@app/ui";
import { type ReactNode, useEffect, useState } from "react";
import { CadastroRecusado, CriarConta, type DadosDoCadastro } from "./criar-conta.tsx";
import { Entrada } from "./entrada.tsx";
import { EstruturaDaCasca } from "./estrutura.tsx";
import { PrimeiroAcesso } from "./primeiro-acesso.tsx";
import { observarRetomada } from "./retomada-da-pagina.ts";
import { pausandoSemSessao, VigiaDaSessao } from "./saida.tsx";

/** Carrega a página inteira: nada de uma conta fica em memória para a seguinte. */
const irPara: Cliente["navegacao"]["irPara"] = (destino) => {
  if (destino === "entrada" || destino === "inicio") {
    window.location.assign(destino === "entrada" ? "/entrar" : "/");
  } else {
    window.history.pushState(null, "", destino);
  }
};

const observarEndereco: NonNullable<Cliente["navegacao"]["observar"]> = (aoMudar) => {
  const atualizar = () => aoMudar(window.location.pathname);
  window.addEventListener("popstate", atualizar);
  return () => window.removeEventListener("popstate", atualizar);
};

const preencherComAleatorios = (bytes: Uint8Array) => {
  crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>);
};

/**
 * A hora de cada resposta vem sem milissegundos e chega depois de viajar: sempre um pouco
 * atrás. Menos que isto de recuo é esse erro, e não o relógio do computador que mudou.
 */
const RECUO_TOLERADO_MS = 5_000;

/**
 * Leitura recusada por texto novo leva à tela do aceite. A gravação não: a mensagem aparece
 * junto do que a pessoa escreveu, que continua na tela para enviar depois de aceitar.
 */
function levandoAoAceite(dados: PortaDeDados): PortaDeDados {
  return {
    ...dados,
    async consultar(nome, parametros) {
      try {
        return await dados.consultar(nome, parametros);
      } catch (erro) {
        if (erro instanceof FalhaDeDados && erro.codigo === "aceite_pendente") {
          window.location.assign("/aceite");
        }
        throw erro;
      }
    },
  };
}

/**
 * O cliente de uma conta. O relógio é o do serviço, estimado pelo deste computador mais a
 * diferença vista na última resposta: um relógio errado aqui não troca o dia de ninguém.
 */
function criarCliente(conta: string, agoraDoServico: string, endereco: string): Cliente {
  let desvio = Date.parse(agoraDoServico) - Date.now();
  const relogio = { agora: () => instante(new Date(Date.now() + desvio).toISOString()) };
  const dadosHttp = criarDadosHttp(conta, {
    aoSaberAHora: (doServico) => {
      const medido = Date.parse(doServico) - Date.now();
      // O identificador da tarefa nasce deste relógio e dá a ordem: ele não recua à toa.
      if (medido > desvio || desvio - medido > RECUO_TOLERADO_MS) desvio = medido;
    },
  });
  return {
    dados: pausandoSemSessao(levandoAoAceite(dadosHttp)),
    navegacao: { endereco, irPara, observar: observarEndereco, observarRetomada },
    relogio,
    ids: criarGeradorDeIds({ relogio, preencherComAleatorios }),
  };
}

interface DaPintura {
  conta: string;
  agora: string;
  tarefasDeHoje: unknown;
  minhaConta?: unknown;
  enderecoInicial?: string;
}

/** As telas de quem entrou, com o que a primeira pintura já leu. */
function ComConta({
  conta,
  agora,
  tarefasDeHoje,
  minhaConta,
  enderecoInicial = "/",
  children,
}: DaPintura & { children: ReactNode }) {
  // Fica a conta com que a tela nasceu, mesmo que outra entre depois.
  const [cliente] = useState(() => criarCliente(conta, agora, enderecoInicial));
  return (
    <ProvedorDoCliente {...cliente} iniciais={{ tarefasDeHoje, minhaConta }}>
      {children}
      <VigiaDaSessao conta={conta} dados={cliente.dados} />
    </ProvedorDoCliente>
  );
}

export function PainelWeb(pintura: DaPintura) {
  return (
    <ComConta {...pintura}>
      <EstruturaDaCasca />
    </ComConta>
  );
}

export function PrimeiroAcessoWeb(pintura: DaPintura) {
  return (
    <ComConta {...pintura} enderecoInicial="/primeiro-acesso">
      <EstruturaDaCasca primeiroAcesso={<PrimeiroAcesso />} />
    </ComConta>
  );
}

/** A primeira pintura não conseguiu ler a sessão: sem a conta, não há o que pedir. */
export function PainelIndisponivel() {
  return (
    <main>
      <TelaEstado titulo="Painel" descricao="Não foi possível carregar o painel." icone="erro">
        <Botao variante="contorno" onClick={() => window.location.reload()}>
          Tentar de novo
        </Botao>
      </TelaEstado>
    </main>
  );
}

async function entrar(dados: { email: string; senha: string }) {
  const resposta = await fetch("/api/entrar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(dados),
  }).catch(() => {
    throw new Error("Sem resposta. Confira a conexão e tente de novo.");
  });
  if (!resposta.ok) {
    const corpo = await resposta.json().catch(() => null);
    throw new Error(corpo?.error?.message ?? "Não foi possível entrar. Tente de novo.");
  }
  irPara("inicio");
}

/** Quem chega a entrar ou a se cadastrar não herda envio nenhum desta aba. */
function useAbaSemEnvios() {
  useEffect(() => esquecerEnvios(), []);
}

export function EntradaWeb(props: { nome: string; frase: string | null; criarConta: boolean }) {
  useAbaSemEnvios();
  return <Entrada {...props} entrar={entrar} />;
}

async function criarConta(dados: DadosDoCadastro) {
  const resposta = await fetch("/api/conta", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(dados),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    // Pode ter chegado: repetir com os mesmos dados entra na conta já criada.
    throw new CadastroRecusado("Sem resposta. Confira a conexão e tente de novo.");
  });
  if (!resposta.ok) {
    const { error } = (await resposta.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string; field?: string };
    };
    throw new CadastroRecusado(
      error?.message ?? "Não foi possível criar a conta. Tente de novo.",
      error?.field,
      error?.code === "email_em_uso",
    );
  }
  // Carga inteira: a tela nasce já com a conta nova.
  window.location.assign("/primeiro-acesso");
}

export function CriarContaWeb(props: {
  nome: string;
  frase: string | null;
  textos: Record<string, number>;
}) {
  useAbaSemEnvios();
  return <CriarConta {...props} criar={criarConta} />;
}
