"use client";

import { type ConsultaDoDrive, idDoDrive } from "@app/arquivos/contrato";
import { type LugarDoDrive, type PortaDeArquivos, TelaDoDrive } from "@app/arquivos/interface";
import { FalhaDeDados } from "@app/cliente/dados";
import {
  substituirEndereco,
  useCliente,
  useConsulta,
  useJanelaAberta,
} from "@app/cliente/interface";
import { DriveGoogle } from "@app/conexoes/interface";
import { useMinhaConta } from "@app/conta/interface";
import { useAreas } from "@app/painel/interface";
import { JanelaDoRegistro, ProjetosDoRegistro } from "@app/projetos/interface";
import { TelaDeTranscricao } from "@app/reunioes/interface";
import { Bloco } from "@app/ui";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ENDERECOS } from "./enderecos.ts";

const MUDANCA = "drive:navegacao";
const SEM_RESPOSTA = "Não foi possível concluir. Confira a conexão e tente de novo.";

function observar(aoMudar: () => void) {
  window.addEventListener("popstate", aoMudar);
  window.addEventListener(MUDANCA, aoMudar);
  return () => {
    window.removeEventListener("popstate", aoMudar);
    window.removeEventListener(MUDANCA, aoMudar);
  };
}

function lugar(): LugarDoDrive {
  const busca = new URLSearchParams(window.location.search);
  if (busca.has("lixeira")) return "lixeira";
  return idDoDrive.safeParse(busca.get("pasta")).data ?? null;
}

function endereco(destino: LugarDoDrive) {
  if (destino === null) return ENDERECOS.drive;
  if (destino === "lixeira") return `${ENDERECOS.drive}?lixeira`;
  return `${ENDERECOS.drive}?${new URLSearchParams({ pasta: destino })}`;
}

function irPara(destino: LugarDoDrive) {
  if (destino === lugar()) return;
  window.history.pushState(null, "", endereco(destino));
  window.dispatchEvent(new Event(MUDANCA));
}

export function origemDosBytes(endereco: string): URL {
  const url = new URL(endereco);
  const locais = ["localhost", "127.0.0.1", "[::1]"];
  const simulado =
    url.protocol === "http:" &&
    locais.includes(url.hostname) &&
    locais.includes(window.location.hostname);
  if (
    (url.protocol !== "https:" && !simulado) ||
    url.origin === window.location.origin ||
    url.username ||
    url.password
  ) {
    throw new Error("O endereço de armazenamento não está disponível.");
  }
  return url;
}

export function criarPorta(conta: string): PortaDeArquivos {
  async function pedir<T>(caminho: string, corpo?: unknown, sinal?: AbortSignal): Promise<T> {
    const prazo = AbortSignal.timeout(caminho === "finalizar" ? 120_000 : 15_000);
    const resposta = await fetch(`/api/v1/arquivos/${caminho}`, {
      method: corpo === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", "x-app-account": conta },
      ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
      signal: sinal ? AbortSignal.any([prazo, sinal]) : prazo,
    });
    const conteudo = await resposta.json();
    if (!resposta.ok)
      throw new FalhaDeDados(
        conteudo.error?.code ?? "indisponivel",
        conteudo.error?.message ?? SEM_RESPOSTA,
      );
    return conteudo.data;
  }
  return {
    pedir: (entrada, sinal) => pedir("pedir", entrada, sinal),
    finalizar: (entrada, sinal) => pedir("finalizar", entrada, sinal),
    enviar(url, cabecalhos, arquivo, sinal, progresso) {
      return new Promise((resolver, rejeitar) => {
        sinal.throwIfAborted();
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", origemDosBytes(url).href);
        xhr.timeout = 15 * 60 * 1_000;
        for (const [chave, valor] of Object.entries(cabecalhos)) {
          // O navegador preenche o tamanho do próprio File.
          if (chave.toLowerCase() !== "content-length") xhr.setRequestHeader(chave, valor);
        }
        const cancelar = () => xhr.abort();
        sinal.addEventListener("abort", cancelar, { once: true });
        xhr.upload.onprogress = (evento) => {
          if (evento.lengthComputable) progresso(Math.floor((evento.loaded * 100) / evento.total));
        };
        xhr.onload = () => {
          if ((xhr.status >= 200 && xhr.status < 300) || xhr.status === 412) resolver();
          else rejeitar(new Error(SEM_RESPOSTA));
        };
        xhr.onerror = xhr.ontimeout = () => rejeitar(new Error(SEM_RESPOSTA));
        xhr.onabort = () => rejeitar(new Error("Envio cancelado."));
        xhr.onloadend = () => sinal.removeEventListener("abort", cancelar);
        xhr.send(arquivo);
      });
    },
    async abrir(id) {
      const { url, name } = await pedir<{ url: string; name: string }>(encodeURIComponent(id));
      const resposta = await fetch(origemDosBytes(url), {
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
      if (!resposta.ok) throw new Error("Não foi possível abrir o arquivo.");
      const local = URL.createObjectURL(await resposta.blob());
      const link = document.createElement("a");
      link.href = local;
      link.download = name;
      try {
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(local), 1_000);
      }
    },
  };
}

export function DriveWeb() {
  const { dados, navegacao } = useCliente();
  const navegacaoAtual = useRef(navegacao);
  navegacaoAtual.current = navegacao;
  const { dados: conta } = useMinhaConta();
  const arquivos = useMemo(() => criarPorta(dados.conta), [dados.conta]);
  const atual = useSyncExternalStore(observar, lugar, () => null);
  const [transcricao, abrirTranscricao] = useState<string | null>(null);
  const [falaInicial, definirFalaInicial] = useState<string | null>(null);
  useEffect(() => {
    function lerDestino() {
      const url = new URL(window.location.href);
      const pedida = idDoDrive.safeParse(url.searchParams.get("transcricao")).data;
      if (!pedida) return;
      definirFalaInicial(idDoDrive.safeParse(url.searchParams.get("fala")).data ?? null);
      url.searchParams.delete("transcricao");
      url.searchParams.delete("fala");
      substituirEndereco(navegacaoAtual.current, url);
      abrirTranscricao(pedida);
    }
    lerDestino();
    window.addEventListener("popstate", lerDestino);
    return () => window.removeEventListener("popstate", lerDestino);
  }, []);
  const janela = useJanelaAberta<{
    tipo: string;
    id: string;
    nome: string;
    acionador: HTMLElement;
  }>();
  const projetos = !useAreas().desativadas.has("projetos");
  if (transcricao)
    return (
      <TelaDeTranscricao
        key={`${dados.conta}:${transcricao}`}
        id={transcricao}
        falaInicial={falaInicial}
        fuso={conta?.fuso ?? "UTC"}
        voltar={() => {
          definirFalaInicial(null);
          abrirTranscricao(null);
        }}
        noTopo={projetos ? <ProjetosDoRegistro tipo="reuniao" id={transcricao} /> : undefined}
      />
    );
  return (
    <>
      <TelaDoDrive
        autorizarEnvioGmail={async (conexao) => {
          const resposta = await fetch("/api/conexoes/google/autorizar", {
            method: "POST",
            headers: { "x-app-account": dados.conta, "content-type": "application/json" },
            body: JSON.stringify({ reconectar: conexao, finalidade: "gmail_envio" }),
            signal: AbortSignal.timeout(15_000),
          });
          const corpo = await resposta.json().catch(() => null);
          const endereco: unknown = corpo?.data?.endereco;
          if (!resposta.ok || typeof endereco !== "string" || !URL.canParse(endereco))
            throw new Error("Autorização indisponível.");
          const url = new URL(endereco);
          if (url.protocol !== "https:" && url.origin !== window.location.origin)
            throw new Error("Autorização indisponível.");
          window.location.assign(url);
        }}
        abrirTranscricao={abrirTranscricao}
        arquivos={arquivos}
        fuso={conta?.fuso ?? "UTC"}
        googleDrive={
          <DriveGoogle
            verPasta={irPara}
            vincular={
              projetos
                ? (id, nome, acionador) =>
                    janela.abrir({ tipo: "arquivo_google", id, nome, acionador })
                : undefined
            }
          />
        }
        navegacao={{ lugar: atual, endereco, irPara }}
        acaoNoArquivo={
          projetos
            ? {
                rotulo: "Projetos",
                abrir: (item, acionador) =>
                  janela.abrir({
                    tipo: item.origin === "timbro" ? "reuniao" : "arquivo",
                    id: item.id,
                    nome: item.name,
                    acionador,
                  }),
              }
            : undefined
        }
      />
      {janela.montar((registro, fechar) => (
        <JanelaDoRegistro {...registro} aoFechar={fechar} />
      ))}
    </>
  );
}

function useUsoDoDrive() {
  return useConsulta<ConsultaDoDrive>("drive", { mudaComDia: false });
}

function useAcompanhamentoDoDrive() {
  const { dados, demorado, atualizadoEm, tentarDeNovo } = useUsoDoDrive();
  const { dados: conta } = useMinhaConta();
  return {
    disponivel: Boolean(dados),
    fuso: conta?.fuso ?? null,
    demorado,
    atualizadoEm,
    tentarDeNovo,
  };
}

function DriveNoPainel() {
  const { dados, erro } = useUsoDoDrive();
  const inteiro = new Intl.NumberFormat("pt-BR");
  return (
    <Bloco titulo="Drive" icone="drive">
      {dados ? (
        <p>
          {inteiro.format(dados.total_bytes)} bytes usados, {inteiro.format(dados.trash_bytes)}{" "}
          bytes na lixeira
        </p>
      ) : (
        <p>{erro ? "O uso do Drive está indisponível." : "Carregando o uso do Drive…"}</p>
      )}
      <p>
        <a className="botao botao--contorno" href={ENDERECOS.drive}>
          Abrir Drive
        </a>
      </p>
    </Bloco>
  );
}

export const blocoDoDrive = {
  id: "drive",
  modulo: "arquivos",
  titulo: "Drive",
  Bloco: DriveNoPainel,
  lugar: { coluna: "estreita" as const, ordem: 4 },
  acompanhamento: { consulta: "drive", useLeitura: useAcompanhamentoDoDrive },
};
