"use client";

import {
  type ComponentProps,
  type ComponentType,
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
  /**
   * Uma tela que usa rascunho está aberta: é quando a chave que falhou vale ser pedida de novo
   * sem a pessoa fazer nada. Devolve como sair.
   */
  usar(): () => void;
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
const LIMPEZA_FALHOU = "app-rascunho-limpeza-falhou";
const LIMPEZA_FEITA = "app-rascunho-limpeza-feita";
const contarLimpeza = (evento: string, local: string) =>
  window.dispatchEvent(new CustomEvent(evento, { detail: local }));
const finalizacoes = new WeakMap<PortaDeRascunhos, Map<string, Promise<void>>>();

/** Aviso fora da janela para que uma falha local nunca impeça fechá-la. */
export function AvisoDeLimpezaDeRascunhos() {
  const porta = usePortaDeRascunhos();
  const [pendentes, setPendentes] = useState<readonly string[]>([]);
  useEffect(() => {
    const local = (evento: Event) => (evento as CustomEvent<string>).detail;
    const sem = (lista: readonly string[], fora: string) => lista.filter((um) => um !== fora);
    const falhou = (evento: Event) =>
      setPendentes((antes) => [...sem(antes, local(evento)), local(evento)]);
    const feita = (evento: Event) => setPendentes((antes) => sem(antes, local(evento)));
    window.addEventListener(LIMPEZA_FALHOU, falhou);
    window.addEventListener(LIMPEZA_FEITA, feita);
    return () => {
      window.removeEventListener(LIMPEZA_FALHOU, falhou);
      window.removeEventListener(LIMPEZA_FEITA, feita);
    };
  }, []);
  // Desligada a escolha, tudo foi apagado.
  useEffect(
    () =>
      porta?.observar(() => {
        if (porta.estado() === "desligado") setPendentes([]);
      }),
    [porta],
  );
  return pendentes.length ? (
    <p role="status">Não foi possível apagar um rascunho deste navegador.</p>
  ) : null;
}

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
  const [versaoDaLimpeza, setVersaoDaLimpeza] = useState(0);
  const aberta = useRef<string | null>(null);
  const fechando = useRef(0);
  const textoDuranteLimpeza = useRef("");
  const textoAtual = useRef("");
  const montada = useRef(false);
  const epoca = useRef(0);
  const pendentes = useRef(new Set<Promise<boolean>>());
  const leituraPendente = useRef<Promise<void> | null>(null);
  const ofertaAtual = useRef<RascunhoProtegido | null>(null);
  const persistiu = useRef(false);
  const callback = useRef(aoContinuar);
  callback.current = aoContinuar;
  const perguntar = useRef(oferecer);
  perguntar.current = oferecer;
  const texto = atual ? JSON.stringify(atual) : "";
  textoAtual.current = texto;
  useEffect(() => {
    montada.current = true;
    return () => {
      montada.current = false;
    };
  }, []);
  useEffect(() => (ativo ? porta?.usar() : undefined), [porta, ativo]);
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
    // A oferta é da gaveta em que foi lida: mudou a tela ou o registro, ela sai.
    const anterior = ofertaAtual.current;
    if (anterior && (anterior.tela !== tela || anterior.registro !== registro)) {
      ofertaAtual.current = null;
      setOferta(null);
      setConfirmarSubstituicao(false);
    }
    if (!ativo || porta?.estado() !== "ligado") {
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
    const espera = finalizacoes.get(porta)?.get(identidade) ?? Promise.resolve();
    const leitura = espera
      .then(() => porta.ler(tela, registro))
      .then((salvo) => {
        if (!ativa) return;
        aberta.current = identidade;
        if (salvo) persistiu.current = true;
        const oferecido = salvo && (perguntar.current?.(salvo) ?? true) ? salvo : null;
        ofertaAtual.current = oferecido;
        setOferta(oferecido);
        setPronto(true);
      })
      .catch(() => {
        if (ativa) {
          setFalha(true);
          setPronto(true);
        }
      });
    leituraPendente.current = leitura;
    void leitura.then(() => {
      if (leituraPendente.current === leitura) leituraPendente.current = null;
    });
    return () => {
      ativa = false;
    };
  }, [porta, tela, registro, versao, ativo]);
  useEffect(() => {
    void versao; // Regrava o texto em memória depois de receber outra chave.
    void versaoDaLimpeza; // Regrava uma edição feita enquanto a limpeza estava pendente.
    setGuardado(false);
    if (
      !ativo ||
      !porta ||
      !pronto ||
      oferta ||
      !texto ||
      fechando.current > 0 ||
      porta.estado() !== "ligado"
    ) {
      setGuardado(false);
      return;
    }
    let ativa = true;
    const destaEpoca = epoca.current;
    const temporizador = window.setTimeout(() => {
      if (fechando.current > 0 || epoca.current !== destaEpoca) return;
      const pedido = porta.gravar(JSON.parse(texto) as RascunhoProtegido).catch(() => false);
      pendentes.current.add(pedido);
      void pedido.then((ok) => {
        pendentes.current.delete(pedido);
        if (ok) {
          persistiu.current = true;
          // O texto antigo que não saiu foi escrito por cima.
          contarLimpeza(LIMPEZA_FEITA, JSON.stringify([tela, registro]));
        }
        if (ativa) {
          setGuardado(ok);
          setFalha(!ok);
        }
      });
    }, 150);
    return () => {
      ativa = false;
      window.clearTimeout(temporizador);
    };
  }, [porta, pronto, oferta, texto, versao, versaoDaLimpeza, ativo, tela, registro]);
  const aplicar = () => {
    if (!oferta) return;
    if (callback.current(oferta) === false) return;
    porta?.registrar("retomado");
    ofertaAtual.current = null;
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
        contarLimpeza(LIMPEZA_FEITA, JSON.stringify([tela, registro]));
        if (contar) porta.registrar("descartado");
        persistiu.current = false;
        ofertaAtual.current = null;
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
  const finalizar = async (opcoes?: { reconhecer?: (rascunho: RascunhoProtegido) => boolean }) => {
    epoca.current++;
    if (fechando.current === 0) textoDuranteLimpeza.current = texto;
    fechando.current++;
    if (!ativo || !porta) {
      fechando.current--;
      return true;
    }
    const identidade = JSON.stringify([tela, registro]);
    let fila = finalizacoes.get(porta);
    if (!fila) {
      fila = new Map();
      finalizacoes.set(porta, fila);
    }
    const anterior = fila.get(identidade);
    let liberar = () => {};
    const barreira = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    fila.set(identidade, barreira);
    try {
      if (anterior) await anterior;
      await Promise.all([...pendentes.current]);
      if (leituraPendente.current) await leituraPendente.current;
      if (opcoes?.reconhecer) {
        if (!persistiu.current && porta.estado() === "desligado") return true;
        if (porta.estado() !== "ligado") {
          await new Promise<void>((resolve) => {
            let parar = () => {};
            const timer = window.setTimeout(() => {
              parar();
              resolve();
            }, 6000);
            parar = porta.observar(() => {
              if (porta.estado() === "ligado") {
                window.clearTimeout(timer);
                parar();
                resolve();
              }
            });
            if (porta.estado() === "ligado") {
              window.clearTimeout(timer);
              parar();
              resolve();
            }
          });
        }
        if (porta.estado() !== "ligado") {
          contarLimpeza(LIMPEZA_FALHOU, identidade);
          return false;
        }
        const salvo = await porta.ler(tela, registro);
        if (!salvo || !opcoes.reconhecer(salvo)) return true;
        persistiu.current = true;
        ofertaAtual.current = null;
      } else if (ofertaAtual.current || !persistiu.current) return true;
      if (porta.estado() !== "ligado" || !(await remover(false))) {
        contarLimpeza(LIMPEZA_FALHOU, identidade);
        return false;
      }
      return true;
    } catch {
      contarLimpeza(LIMPEZA_FALHOU, identidade);
      return false;
    } finally {
      fechando.current--;
      liberar();
      if (fila.get(identidade) === barreira) fila.delete(identidade);
      if (
        fechando.current === 0 &&
        montada.current &&
        textoAtual.current !== textoDuranteLimpeza.current
      )
        setVersaoDaLimpeza((atual) => atual + 1);
    }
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
    /** A gaveta desta tela já foi lida: o que houvesse nela já virou oferta ou não. */
    lida: aberta.current === JSON.stringify([tela, registro]),
    semRede: semRede || queda,
    comTexto: texto !== "",
  };
}

export function AvisoDeRascunho({
  estado,
  Botao,
}: {
  estado: ReturnType<typeof useRascunhoProtegido>;
  Botao: ComponentType<ComponentProps<"button">>;
}) {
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
    comTexto,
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
        {comTexto && <p>O que você escreve agora depende desta aba até você escolher.</p>}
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
