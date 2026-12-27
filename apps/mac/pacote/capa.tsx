import { type CanalDaPonte, driveDoMac } from "@app/cliente/mac";
import { ProvedorDeCapaDoPainel, ProvedorDeFotoDoPerfil } from "@app/conta/interface";
import { type PortaNativaDeCapaDeProjeto, ProvedorDeCapaDeProjeto } from "@app/projetos/interface";
import { type ReactNode, useMemo } from "react";
import { guardarCapaNativa, lerCapaDaCopia } from "./dados-do-painel.ts";
import { criarRecorteDoMac } from "./imagem-no-mac.ts";

/** Cada montagem pertence a uma conta; desmontá-la descarta seleção e envios da tela anterior. */
export function CapaDoMac({
  canal,
  conta,
  semInternet,
  children,
}: {
  canal: CanalDaPonte;
  conta: string;
  semInternet: boolean;
  children: ReactNode;
}) {
  const portas = useMemo(() => {
    const drive = driveDoMac(canal);
    const capa = criarRecorteDoMac(canal, "capa_painel");
    const foto = criarRecorteDoMac(canal, "foto_perfil");
    const projeto = criarRecorteDoMac(canal, "capa_projeto");
    return { drive, capa, foto, projeto };
  }, [canal]);
  const capa = useMemo(
    () => ({
      recorteNativo: { ...portas.capa, semInternet },
      async guardarMiniatura(
        id: string,
        transferencia: string,
        versao: number,
        foco: { x: number; y: number },
      ) {
        await guardarCapaNativa(canal, id, transferencia, versao, foco.x, foco.y);
      },
      async ler(id: string, sinal: AbortSignal) {
        try {
          const copia = await lerCapaDaCopia(canal, conta);
          if (copia.resposta.cover.image_id === id && !sinal.aborted) return copia.imagem;
        } catch {
          /* A primeira leitura pode preceder a cópia local. */
        }
        if (sinal.aborted) throw new DOMException("Cancelado", "AbortError");
        const imagem = await portas.drive.lerImagem(id);
        if (sinal.aborted) throw new DOMException("Cancelado", "AbortError");
        return imagem;
      },
    }),
    [canal, conta, portas, semInternet],
  );
  const foto = useMemo(
    () => ({
      recorteNativo: { ...portas.foto, semInternet },
      async ler(id: string, sinal: AbortSignal) {
        const imagem = await portas.drive.lerImagem(id);
        if (sinal.aborted) throw new DOMException("Cancelado", "AbortError");
        return imagem;
      },
    }),
    [portas, semInternet],
  );
  const projeto = useMemo(() => {
    const nativa: PortaNativaDeCapaDeProjeto = {
      semInternet,
      escolher: portas.projeto.escolher,
      descartar: portas.projeto.descartar,
      async enviar(id, recorte, visto, sinal, avisar) {
        await portas.projeto.enviar(id, recorte, sinal, avisar, visto);
      },
    };
    // Sem internet, o app devolve a miniatura já vista; sem ela, a tela fica no espaço padrão.
    return {
      nativa,
      async ler(id: string, sinal: AbortSignal) {
        const imagem = await portas.drive.lerImagem(id);
        if (sinal.aborted) throw new DOMException("Cancelado", "AbortError");
        return imagem;
      },
    };
  }, [portas, semInternet]);
  return (
    <ProvedorDeCapaDoPainel porta={capa}>
      <ProvedorDeFotoDoPerfil porta={foto}>
        <ProvedorDeCapaDeProjeto porta={projeto}>{children}</ProvedorDeCapaDeProjeto>
      </ProvedorDeFotoDoPerfil>
    </ProvedorDeCapaDoPainel>
  );
}
