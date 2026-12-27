import { FalhaDeDados } from "@app/cliente/dados";
import { useEffect, useRef, useState } from "react";
import { LIMITE_ENVIO, LIMITE_IMAGEM } from "../contrato.ts";

export interface PortaDeArquivos {
  pedir(
    entrada: {
      operation_id: string;
      object_id?: string;
      purpose: string;
      name: string;
      size: number;
      sha256: string;
    },
    sinal: AbortSignal,
  ): Promise<{
    id: string;
    version_id: string;
    upload_url?: string;
    upload_headers?: Record<string, string>;
  }>;
  enviar(
    url: string,
    cabecalhos: Record<string, string>,
    arquivo: File,
    sinal: AbortSignal,
    progresso: (percentual: number) => void,
  ): Promise<void>;
  finalizar(
    entrada: { id: string; version_id: string; operation_id: string },
    sinal: AbortSignal,
  ): Promise<void>;
  abrir(id: string): Promise<void>;
}

export interface Envio {
  chave: string;
  nome: string;
  pasta: string | null;
  progresso: number;
  falha?: string;
  nomeRepetido?: boolean;
  item?: string;
}

interface Tentativa {
  chave: string;
  arquivo: File;
  nome: string;
  pasta: string | null;
  item?: string;
  objetoExistente?: string;
  pedido: string;
  finalizacao: string;
  enviado?: { id: string; version_id: string };
}

export class NomeDeEnvioRepetido extends Error {}

function finalidade(arquivo: File) {
  if (arquivo.size > LIMITE_ENVIO) throw new Error("O tamanho máximo por arquivo é 50 MB.");
  if (arquivo.size === 0) throw new Error("Este arquivo está vazio.");
  const nome = arquivo.name.toLowerCase();
  if (arquivo.type === "application/pdf" || nome.endsWith(".pdf")) return "drive_pdf";
  if (/^image\/(png|jpeg)$/.test(arquivo.type) || /\.(png|jpe?g)$/.test(nome)) {
    if (arquivo.size > LIMITE_IMAGEM) throw new Error("O tamanho máximo por imagem é 10 MB.");
    return "drive_imagem";
  }
  throw new Error("Escolha um PDF, JPEG ou PNG.");
}

export function useEnvios(
  porta: PortaDeArquivos,
  novoId: () => string,
  registrar: (id: string, nome: string, pasta: string | null) => Promise<void>,
  desistir: (id: string) => Promise<void>,
  reler: () => void,
) {
  const [envios, definir] = useState<Envio[]>([]);
  const tarefas = useRef(new Map<string, Tentativa>());
  const cancelados = useRef(new Set<string>());
  const emAndamento = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const controles = emAndamento.current;
    return () => {
      for (const controle of controles.values()) controle.abort();
      controles.clear();
    };
  }, []);

  const atualizar = (chave: string, mudanca: Partial<Envio>) =>
    definir((anteriores) =>
      anteriores.map((linha) => (linha.chave === chave ? { ...linha, ...mudanca } : linha)),
    );

  async function reservar(tentativa: Tentativa, signal: AbortSignal) {
    const { arquivo } = tentativa;
    const purpose = finalidade(arquivo);
    const bytes = await arquivo.arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const sha256 = [...new Uint8Array(hash)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    signal.throwIfAborted();
    return porta.pedir(
      {
        operation_id: tentativa.pedido,
        ...(tentativa.objetoExistente && { object_id: tentativa.objetoExistente }),
        purpose,
        name: arquivo.name,
        size: arquivo.size,
        sha256,
      },
      signal,
    );
  }

  async function iniciar(tentativa: Tentativa) {
    const { arquivo, pasta, chave } = tentativa;
    if (emAndamento.current.has(chave)) return;
    const controle = new AbortController();
    const { signal } = controle;
    emAndamento.current.set(chave, controle);
    definir((anteriores) => [
      {
        chave,
        nome: tentativa.nome,
        pasta,
        progresso: 0,
        ...(tentativa.item && { item: tentativa.item }),
      },
      ...anteriores.filter((linha) => linha.chave !== chave),
    ]);
    try {
      const reserva: Awaited<ReturnType<PortaDeArquivos["pedir"]>> =
        tentativa.enviado ?? (await reservar(tentativa, signal));
      signal.throwIfAborted();
      if (!tentativa.item) {
        await registrar(reserva.id, tentativa.nome, pasta);
        tentativa.item = reserva.id;
        atualizar(chave, { item: reserva.id });
      }
      signal.throwIfAborted();
      if (reserva.upload_url) {
        await porta.enviar(
          reserva.upload_url,
          reserva.upload_headers ?? {},
          arquivo,
          signal,
          (progresso) => atualizar(chave, { progresso }),
        );
      }
      tentativa.enviado = { id: reserva.id, version_id: reserva.version_id };
      atualizar(chave, { progresso: 100 });
      signal.throwIfAborted();
      await porta.finalizar(
        {
          id: reserva.id,
          version_id: reserva.version_id,
          operation_id: tentativa.finalizacao,
        },
        signal,
      );
      signal.throwIfAborted();
      tarefas.current.delete(chave);
      definir((anteriores) => anteriores.filter((linha) => linha.chave !== chave));
      reler();
    } catch (erro) {
      if (signal.aborted) {
        if (tentativa.item && cancelados.current.has(chave)) {
          await desistir(tentativa.item).catch(() => {});
          reler();
        }
      } else {
        if (
          erro instanceof FalhaDeDados &&
          ["envio_vencido", "versao_preterida"].includes(erro.codigo)
        ) {
          tentativa.pedido = novoId();
          tentativa.finalizacao = novoId();
          delete tentativa.enviado;
          if (tentativa.item) tentativa.objetoExistente = tentativa.item;
        }
        atualizar(chave, {
          falha: erro instanceof Error ? erro.message : "O envio falhou.",
          nomeRepetido: erro instanceof NomeDeEnvioRepetido,
        });
        if (tentativa.item) reler();
      }
    } finally {
      if (cancelados.current.delete(chave)) tarefas.current.delete(chave);
      emAndamento.current.delete(chave);
    }
  }

  function adicionar(arquivo: File, pasta: string | null, item?: string) {
    const chave = item ?? novoId();
    const tentativa = {
      chave,
      arquivo,
      nome: arquivo.name,
      pasta,
      pedido: novoId(),
      finalizacao: novoId(),
      ...(item && { item, objetoExistente: item }),
    };
    tarefas.current.set(chave, tentativa);
    void iniciar(tentativa);
  }

  function cancelar(chave: string) {
    const controle = emAndamento.current.get(chave);
    if (controle) {
      cancelados.current.add(chave);
      controle.abort();
    }
    const tentativa = tarefas.current.get(chave);
    if (!controle && tentativa?.item) void desistir(tentativa.item).then(reler).catch(reler);
    if (!controle) tarefas.current.delete(chave);
    definir((anteriores) => anteriores.filter((linha) => linha.chave !== chave));
  }

  return {
    envios,
    adicionar,
    cancelar,
    tentarDeNovo(chave: string, nome?: string) {
      const tentativa = tarefas.current.get(chave);
      if (!tentativa) return;
      if (nome !== undefined) tentativa.nome = nome;
      void iniciar(tentativa);
    },
  };
}
