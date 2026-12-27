"use client";

import { Botao } from "@app/ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { RascunhoProtegido, TelaDeRascunho } from "./rascunho.ts";

export interface PortaDeRascunhos {
  estado(): "desligado" | "ligado" | "indisponivel";
  motivo(): string | null;
  versao(): number;
  observar(ouvinte: () => void): () => void;
  ligar(): Promise<boolean>;
  desligar(): Promise<boolean>;
  ler(tela: TelaDeRascunho, registro: string | null): Promise<RascunhoProtegido | null>;
  gravar(rascunho: RascunhoProtegido): Promise<boolean>;
  remover(tela: TelaDeRascunho, registro: string | null): Promise<boolean>;
  prepararTrocaDeSenha(): Promise<boolean>;
  atualizarDepoisDaSenha(): Promise<boolean>;
}

const Contexto = createContext<PortaDeRascunhos | null>(null);
export function ProvedorDeRascunhos({
  porta,
  children,
}: {
  porta: PortaDeRascunhos;
  children: ReactNode;
}) {
  return <Contexto.Provider value={porta}>{children}</Contexto.Provider>;
}
export const usePortaDeRascunhos = () => useContext(Contexto);
const naoObservar = () => () => {};
const zero = () => 0;

/** A tela fornece só seus campos permitidos e decide como aplicar a retomada. */
export function useRascunhoProtegido({
  tela,
  registro,
  atual,
  aoContinuar,
  ativo = true,
}: {
  ativo?: boolean;
  tela: TelaDeRascunho;
  registro: string | null;
  atual: RascunhoProtegido | null;
  aoContinuar: (rascunho: RascunhoProtegido) => boolean | undefined;
}) {
  const porta = usePortaDeRascunhos();
  const versao = useSyncExternalStore(porta?.observar ?? naoObservar, porta?.versao ?? zero, zero);
  const [oferta, setOferta] = useState<RascunhoProtegido | null>(null);
  const [pronto, setPronto] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const [falha, setFalha] = useState(false);
  const [semRede, setSemRede] = useState(false);
  const aberta = useRef<string | null>(null);
  const encerrado = useRef(false);
  const callback = useRef(aoContinuar);
  callback.current = aoContinuar;
  const texto = atual ? JSON.stringify(atual) : "";
  useEffect(() => {
    const caiu = () => setSemRede(true);
    window.addEventListener("offline", caiu);
    if (!navigator.onLine) caiu();
    return () => window.removeEventListener("offline", caiu);
  }, []);
  useEffect(() => {
    void versao; // Mudança de chave ou de escolha pode liberar a leitura inicial.
    let ativa = true;
    setPronto(false);
    if (!ativo || porta?.estado() !== "ligado") {
      setOferta(null);
      setPronto(true);
      setGuardado(false);
      return () => {
        ativa = false;
      };
    }
    const identidade = JSON.stringify([tela, registro]);
    if (aberta.current === identidade) {
      setPronto(true);
      return () => {
        ativa = false;
      };
    }
    void porta
      .ler(tela, registro)
      .then((salvo) => {
        if (!ativa) return;
        aberta.current = identidade;
        setOferta(salvo);
        setPronto(true);
      })
      .catch(() => {
        if (ativa) {
          setFalha(true);
          setPronto(true);
        }
      });
    return () => {
      ativa = false;
    };
  }, [porta, tela, registro, versao, ativo]);
  useEffect(() => {
    void versao; // Regrava o texto em memória depois de receber outra chave.
    setGuardado(false);
    if (
      !ativo ||
      !porta ||
      !pronto ||
      oferta ||
      !texto ||
      encerrado.current ||
      porta.estado() !== "ligado"
    ) {
      setGuardado(false);
      return;
    }
    let ativa = true;
    const temporizador = window.setTimeout(() => {
      if (encerrado.current) return;
      void porta
        .gravar(JSON.parse(texto) as RascunhoProtegido)
        .then((ok) => {
          if (ativa) {
            setGuardado(ok);
            setFalha(!ok);
          }
        })
        .catch(() => {
          if (ativa) {
            setGuardado(false);
            setFalha(true);
          }
        });
    }, 150);
    return () => {
      ativa = false;
      window.clearTimeout(temporizador);
    };
  }, [porta, pronto, oferta, texto, versao, ativo]);
  const continuar = () => {
    if (!oferta) return;
    if (callback.current(oferta) === false) return;
    setOferta(null);
    setFalha(false);
  };
  const descartar = async () => {
    if (!porta) return false;
    try {
      const ok = await porta.remover(tela, registro);
      if (ok) {
        setOferta(null);
        setGuardado(false);
        setFalha(false);
      } else setFalha(true);
      return ok;
    } catch {
      setFalha(true);
      return false;
    }
  };
  const finalizar = async () => {
    encerrado.current = true;
    if (porta?.estado() !== "ligado") return true;
    return descartar();
  };
  return { porta, oferta, continuar, descartar, finalizar, guardado, falha, semRede };
}

export function AvisoDeRascunho({ estado }: { estado: ReturnType<typeof useRascunhoProtegido> }) {
  const { porta, oferta, continuar, descartar, guardado, falha, semRede } = estado;
  if (oferta)
    return (
      <div role="status">
        <p>Há um rascunho para retomar.</p>
        <Botao type="button" onClick={continuar}>
          Continuar
        </Botao>
        <Botao type="button" onClick={() => void descartar()}>
          Descartar
        </Botao>
        {falha && <p>Não foi possível descartar. Tente de novo.</p>}
      </div>
    );
  if (porta?.estado() !== "ligado" || falha)
    return (
      <div role="status">
        <p>O texto depende desta aba aberta.</p>
        {semRede && porta && (
          <Botao type="button" onClick={() => void porta.ligar()}>
            Este navegador é meu
          </Botao>
        )}
      </div>
    );
  return guardado ? (
    <p role="status">Rascunho protegido neste navegador.</p>
  ) : (
    <p role="status">O texto depende desta aba aberta até ser guardado.</p>
  );
}
