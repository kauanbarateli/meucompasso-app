import { FalhaDeDados } from "@app/cliente/dados";
import type { PortaDeFotoDoPerfil } from "@app/conta/interface";
import { criarPorta, origemDosBytes } from "./drive-web.tsx";

interface Tentativa {
  pedido: string;
  finalizacao: string;
  reserva?: {
    id: string;
    version_id: string;
    upload_url?: string;
    upload_headers?: Record<string, string>;
  };
  enviada: boolean;
  pronta: boolean;
}

/** Os identificadores de uma tentativa só vivem na memória da conta que abriu a página. */
export function criarFotosDoPerfil(
  conta: string,
  novoId: () => string,
  finalidade: "foto_perfil" | "capa_painel" | "capa_projeto" | "capa_livro" = "foto_perfil",
): PortaDeFotoDoPerfil & {
  enviar(arquivo: File, aposReservar?: (id: string) => Promise<void>): Promise<string>;
} {
  const porta = criarPorta(conta);
  const tentativas = new Map<string, Tentativa>();
  // Dois livros podem usar o mesmo recorte sem compartilhar a reserva de um envio interrompido.
  const capas = new WeakMap<File, Tentativa>();
  return {
    async enviar(arquivo: File, aposReservar?: (id: string) => Promise<void>) {
      const resumo = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", await arquivo.arrayBuffer())),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
      const livro = finalidade === "capa_livro";
      let tentativa = livro ? capas.get(arquivo) : tentativas.get(resumo);
      if (!tentativa) {
        tentativa = { pedido: novoId(), finalizacao: novoId(), enviada: false, pronta: false };
        if (livro) capas.set(arquivo, tentativa);
        else tentativas.set(resumo, tentativa);
      }
      if (tentativa.pronta && tentativa.reserva) return tentativa.reserva.id;
      const sinal = new AbortController().signal;
      try {
        const reserva =
          tentativa.reserva ??
          (await porta.pedir(
            {
              operation_id: tentativa.pedido,
              purpose: finalidade,
              name: arquivo.name,
              size: arquivo.size,
              sha256: resumo,
            },
            sinal,
          ));
        tentativa.reserva = reserva;
        if (aposReservar) await aposReservar(reserva.id);
        if (reserva.upload_url && !tentativa.enviada) {
          await porta.enviar(
            reserva.upload_url,
            reserva.upload_headers ?? {},
            arquivo,
            sinal,
            () => {},
          );
          tentativa.enviada = true;
        }
        await porta.finalizar(
          { id: reserva.id, version_id: reserva.version_id, operation_id: tentativa.finalizacao },
          sinal,
        );
        tentativa.pronta = true;
        if (finalidade === "capa_projeto") tentativas.delete(resumo);
        return reserva.id;
      } catch (erro) {
        if (livro && !(erro instanceof FalhaDeDados && erro.codigo === "sem_resposta"))
          capas.delete(arquivo);
        if (
          erro instanceof FalhaDeDados &&
          ["envio_vencido", "versao_preterida"].includes(erro.codigo)
        ) {
          tentativas.delete(resumo);
        }
        throw erro;
      }
    },
    async ler(id, sinal) {
      const resposta = await fetch(`/api/v1/arquivos/${encodeURIComponent(id)}`, {
        headers: { "x-app-account": conta },
        signal: AbortSignal.any([sinal, AbortSignal.timeout(15_000)]),
      });
      if (!resposta.ok) throw new Error("Não foi possível carregar a foto.");
      const { data } = await resposta.json();
      if (
        data.id !== id ||
        !["image/jpeg", "image/png"].includes(data.type) ||
        !Number.isSafeInteger(data.size) ||
        data.size < 1 ||
        data.size > 50_000_000 ||
        typeof data.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(data.sha256)
      ) {
        throw new Error("Não foi possível conferir a foto.");
      }
      const arquivo = await fetch(origemDosBytes(data.url), {
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([sinal, AbortSignal.timeout(60_000)]),
      });
      if (!arquivo.ok || !arquivo.body) throw new Error("Não foi possível carregar a foto.");
      const leitor = arquivo.body.getReader();
      const blocos: Uint8Array[] = [];
      let tamanho = 0;
      try {
        while (true) {
          const parte = await leitor.read();
          if (parte.done) break;
          tamanho += parte.value.length;
          if (tamanho > data.size) throw new Error("Não foi possível conferir a foto.");
          blocos.push(parte.value);
        }
      } finally {
        await leitor.cancel().catch(() => {});
      }
      if (tamanho !== data.size) throw new Error("Não foi possível conferir a foto.");
      const bytes = new Uint8Array(tamanho);
      let deslocamento = 0;
      for (const bloco of blocos) {
        bytes.set(bloco, deslocamento);
        deslocamento += bloco.length;
      }
      const resumo = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
      if (resumo !== data.sha256) throw new Error("Não foi possível conferir a foto.");
      return new Promise<string>((resolver, rejeitar) => {
        const leitor = new FileReader();
        leitor.onload = () =>
          typeof leitor.result === "string"
            ? resolver(leitor.result)
            : rejeitar(new Error("Foto indisponível."));
        leitor.onerror = () => rejeitar(new Error("Foto indisponível."));
        leitor.readAsDataURL(new Blob([bytes], { type: data.type }));
      });
    },
  };
}
