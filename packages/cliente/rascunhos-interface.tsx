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
  registrar(evento: "criado" | "retomado" | "descartado"): void;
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
  oferecer,
  ativo = true,
  queda = false,
}: {
  ativo?: boolean;
  queda?: boolean;
  tela: TelaDeRascunho;
  registro: string | null;
  atual: RascunhoProtegido | null;
  aoContinuar: (rascunho: RascunhoProtegido) => boolean | undefined;
  /** Falso quando a tela já tem o que foi guardado: não há o que perguntar. */
  oferecer?: (rascunho: RascunhoProtegido) => boolean;
}) {
  const porta = usePortaDeRascunhos();
  const versao = useSyncExternalStore(porta?.observar ?? naoObservar, porta?.versao ?? zero, zero);
  const [oferta, setOferta] = useState<RascunhoProtegido | null>(null);
  const [confirmarSubstituicao, setConfirmarSubstituicao] = useState(false);
  const [pronto, setPronto] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const [falha, setFalha] = useState(false);
  const [semRede, setSemRede] = useState(false);
  const aberta = useRef<string | null>(null);
  const encerrado = useRef(false);
  const persistiu = useRef(false);
  const callback = useRef(aoContinuar);
  callback.current = aoContinuar;
  const perguntar = useRef(oferecer);
  perguntar.current = oferecer;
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
        if (salvo) persistiu.current = true;
        setOferta(salvo && (perguntar.current?.(salvo) ?? true) ? salvo : null);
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
          if (ok) persistiu.current = true;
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
  const aplicar = () => {
    if (!oferta) return;
    if (callback.current(oferta) === false) return;
    porta?.registrar("retomado");
    setOferta(null);
    setConfirmarSubstituicao(false);
    setFalha(false);
  };
  const continuar = () => {
    if (texto) setConfirmarSubstituicao(true);
    else aplicar();
  };
  const remover = async (contar: boolean) => {
    if (!ativo || !porta) return false;
    try {
      const ok = await porta.remover(tela, registro);
      if (ok) {
        if (contar) porta.registrar("descartado");
        persistiu.current = false;
        setOferta(null);
        setConfirmarSubstituicao(false);
        setGuardado(false);
        setFalha(false);
      } else setFalha(true);
      return ok;
    } catch {
      setFalha(true);
      return false;
    }
  };
  const descartar = () => remover(true);
  const finalizar = async () => {
    encerrado.current = true;
    if (!ativo || !porta) return true;
    if (porta.estado() !== "ligado") return !persistiu.current && porta.estado() === "desligado";
    return remover(false);
  };
  return {
    porta,
    oferta,
    continuar,
    aplicar,
    confirmarSubstituicao,
    descartar,
    finalizar,
    guardado,
    falha,
    semRede: semRede || queda,
  };
}

export function AvisoDeRascunho({ estado }: { estado: ReturnType<typeof useRascunhoProtegido> }) {
  const {
    porta,
    oferta,
    continuar,
    aplicar,
    confirmarSubstituicao,
    descartar,
    guardado,
    falha,
    semRede,
  } = estado;
  const [tentando, setTentando] = useState(false);
  const [motivo, setMotivo] = useState<string | null>(null);
  if (oferta)
    return (
      <div role="status">
        {confirmarSubstituicao ? (
          <>
            <p>Você já escreveu nesta aba. Qual texto quer manter?</p>
            <Botao type="button" onClick={aplicar}>
              Usar o rascunho guardado
            </Botao>
            <Botao type="button" onClick={() => void descartar()}>
              Manter o texto atual
            </Botao>
          </>
        ) : (
          <>
            <p>Há um rascunho para retomar.</p>
            <Botao type="button" onClick={continuar}>
              Continuar
            </Botao>
            <Botao type="button" onClick={() => void descartar()}>
              Descartar
            </Botao>
          </>
        )}
        {falha && <p>Não foi possível descartar. Tente de novo.</p>}
      </div>
    );
  if (porta?.estado() !== "ligado" || falha)
    return (
      <div role="status">
        <p>O texto depende desta aba aberta.</p>
        {semRede && porta && (
          <Botao
            type="button"
            disabled={tentando}
            onClick={() => {
              setTentando(true);
              setMotivo(null);
              void porta
                .ligar()
                .then((ok) => {
                  if (!ok)
                    setMotivo(
                      porta.motivo() ?? "Não foi possível confirmar a escolha. Tente de novo.",
                    );
                })
                .finally(() => setTentando(false));
            }}
          >
            Este navegador é meu
          </Botao>
        )}
        {motivo && <p role="alert">{motivo}</p>}
      </div>
    );
  return guardado ? (
    <p role="status">Rascunho protegido neste navegador.</p>
  ) : (
    <p role="status">O texto depende desta aba aberta até ser guardado.</p>
  );
}
