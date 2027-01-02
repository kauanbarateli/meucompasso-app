import { type Comando, FalhaDeDados } from "@app/cliente/dados";
import { Botao } from "@app/ui";
import type { CoordenadasDoRecorte } from "@app/ui/recorte-de-imagem";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { useEnvioDeLeitura } from "./cliente.ts";

export interface LivroDaFoto {
  id: string;
  version: number;
  photo_id: string | null;
  pending_photo_id: string | null;
  cover_id?: number | null;
}

export interface PortaNativaDeCapaDeLivro {
  semInternet: boolean;
  escolher(
    owner?: string,
  ): Promise<{ id: string; width: number; height: number; thumbnail: string } | null>;
  descartar(id: string): Promise<void>;
  remover?(owner: string, previous: string): Promise<void>;
  enviar(
    id: string,
    recorte: CoordenadasDoRecorte,
    livro: LivroDaFoto,
    sinal: AbortSignal,
    avisar: (texto: string) => void,
  ): Promise<void>;
}
export type PortaDeCapaDeLivro = {
  local?: boolean;
  ler(id: string, sinal: AbortSignal): Promise<string>;
} & (
  | {
      enviar(arquivo: File, aposReservar: (id: string) => Promise<void>): Promise<string>;
      nativa?: never;
    }
  | { nativa: PortaNativaDeCapaDeLivro; enviar?: never }
);

const Contexto = createContext<PortaDeCapaDeLivro | null>(null);
export function ProvedorDeCapaDeLivro({
  porta,
  children,
}: {
  porta: PortaDeCapaDeLivro;
  children: ReactNode;
}) {
  return <Contexto.Provider value={porta}>{children}</Contexto.Provider>;
}
export const usePortaDaFoto = () => useContext(Contexto);

export function useImagemDoLivro(id: string | null | undefined) {
  const porta = usePortaDaFoto();
  const [imagem, mostrar] = useState<{ id: string; dados: string; porta: PortaDeCapaDeLivro }>();
  useEffect(() => {
    if (!id || !porta) return;
    const controle = new AbortController();
    void porta
      .ler(id, controle.signal)
      .then((dados) => {
        if (!controle.signal.aborted) mostrar({ id, dados, porta });
      })
      .catch(() => {
        if (!controle.signal.aborted) mostrar(undefined);
      });
    return () => controle.abort();
  }, [porta, id]);
  return imagem && imagem.id === id && imagem.porta === porta ? imagem.dados : null;
}

type Recortada = { previa: string } & (
  | { arquivo: File; nativa?: never }
  | {
      nativa: { id: string; recorte: CoordenadasDoRecorte; porta: PortaNativaDeCapaDeLivro };
      arquivo?: never;
    }
);
export type Escolha =
  { tipo: "internet"; numero: number } | { tipo: "ilustrada" } | { tipo: "foto"; foto: Recortada };

export function useEscolha() {
  const [escolha, mudar] = useState<Escolha>();
  const nativa = escolha?.tipo === "foto" ? escolha.foto.nativa : undefined;
  useEffect(
    () => () => {
      if (nativa) void nativa.porta.descartar(nativa.id).catch(() => {});
    },
    [nativa],
  );
  return { escolha, mudar };
}

type Tentativa = {
  repetir: () => void;
  fechar: () => void;
  aviso: string;
  falha?: boolean;
  conflito?: boolean;
};
export type EnvioDeFoto = ReturnType<typeof useEnvioDaFoto>;

/** Mantém o recibo do livro separado da reserva e do envio. Repetir nunca cria um segundo livro. */
export function useEnvioDaFoto() {
  const porta = usePortaDaFoto();
  const { enviar } = useEnvioDeLeitura();
  const [tentativa, mostrar] = useState<Tentativa>();
  const enviando = useRef(false);
  const abortar = useRef<AbortController | null>(null);
  useEffect(() => () => abortar.current?.abort(), []);
  function iniciar(foto: Recortada, visto: LivroDaFoto, novo: boolean, fechar: () => void) {
    const livro = { ...visto };
    let pronto: string | undefined;
    let applied = false;
    async function comando(changes: Comando["changes"]) {
      const recibo = await enviar({
        command: "alterarCapaDoLivro",
        entity_id: livro.id,
        observed_version: livro.version,
        changes,
      });
      if (recibo?.result === "conflict") throw new Error("conflito");
      if (recibo?.result !== "applied" || !recibo.version) throw new Error("recusa");
      livro.version = recibo.version;
    }
    async function repetir() {
      if (enviando.current) return;
      enviando.current = true;
      const controle = new AbortController();
      abortar.current = controle;
      const avisar = (aviso: string) => mostrar({ repetir, fechar, aviso });
      avisar(porta?.local ? "Guardando a foto no Mac…" : "Enviando a foto da capa…");
      try {
        if (foto.nativa) {
          const { id, recorte, porta: nativa } = foto.nativa;
          // Uma falha de recorte não deve tirar a capa anterior. Ao repetir a
          // confirmação, o Mac já aplicou a foto e descartou o original.
          if (!applied) await nativa.enviar(id, recorte, livro, controle.signal, avisar);
          applied = true;
          if (porta?.local && livro.cover_id) {
            const receipt = await enviar({
              command: "alterarObra",
              entity_id: livro.id,
              observed_version: livro.version,
              changes: { cover_id: { seen: livro.cover_id, next: null } },
            });
            if (receipt?.result === "conflict") throw new Error("conflito");
            if (receipt?.result !== "applied") throw new Error("recusa");
          }
        } else {
          if (!porta?.enviar) throw new Error("indisponivel");
          pronto ??= await porta.enviar(foto.arquivo, async (objeto) => {
            if (livro.pending_photo_id === objeto) return;
            await comando({ pending_photo_id: { seen: livro.pending_photo_id, next: objeto } });
            livro.pending_photo_id = objeto;
          });
          await comando({
            photo_id: { seen: livro.photo_id, next: pronto },
            pending_photo_id: { seen: pronto, next: null },
          });
        }
        enviando.current = false;
        if (!controle.signal.aborted) fechar();
      } catch (falha) {
        if (controle.signal.aborted) return;
        const conflito = falha instanceof Error && falha.message === "conflito";
        if (applied && porta?.local) {
          const aviso = "Foto salva. Não foi possível desvincular a capa anterior.";
          mostrar({ aviso, fechar, repetir, falha: true, conflito });
          return;
        }
        const aviso = conflito
          ? "A capa mudou em outro aparelho. Feche e confira a versão atual."
          : falha instanceof FalhaDeDados && falha.codigo === "sem_permissao"
            ? "Você não tem permissão para trocar a capa."
            : novo
              ? "Livro adicionado com a capa ilustrada. Não foi possível enviar a foto."
              : "Não foi possível trocar a foto. Sua capa anterior foi mantida.";
        mostrar({ aviso, fechar, repetir, falha: true, conflito });
      } finally {
        enviando.current = false;
      }
    }
    void repetir();
  }
  return { iniciar, enviando, tentativa };
}

export function EstadoDaFoto({ tentativa }: { tentativa: Tentativa }) {
  const foco = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (tentativa.falha) foco.current?.focus();
  }, [tentativa.falha]);
  return (
    <div className="biblioteca-escolha-capa">
      <p role={tentativa.falha ? "alert" : "status"}>{tentativa.aviso}</p>
      {tentativa.falha && (
        <div className="biblioteca-acoes-capa">
          {!tentativa.conflito && (
            <Botao ref={foco} onClick={tentativa.repetir}>
              Tentar de novo
            </Botao>
          )}
          <Botao
            ref={tentativa.conflito ? foco : undefined}
            variante="contorno"
            onClick={tentativa.fechar}
          >
            Fechar
          </Botao>
        </div>
      )}
    </div>
  );
}
