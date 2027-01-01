/** O que as telas da Agenda precisam saber quando o Mac trabalha com a cópia. */
import type { Fuso } from "@app/base/tempo";
import { avisoSemServico, Botao } from "@app/ui";
import { createContext, type ReactNode, useContext, useState, useSyncExternalStore } from "react";

export interface MudancaPresa {
  operacao: string;
  /** "Alteração de Revisão semanal". */
  descricao: string;
  motivo: string;
  podeTentar: boolean;
}

export interface EstadoDaAgendaNoMac {
  revisao: number;
  /** Quando a cópia foi lida do serviço pela última vez. */
  copiadoEm: string | null;
  presas: readonly MudancaPresa[];
}

export interface EscritaDaAgendaNoMac {
  estado(): EstadoDaAgendaNoMac;
  observar(ouvir: () => void): () => void;
  tentar(operacao: string): Promise<void>;
  descartar(operacao: string): Promise<void>;
}

const VAZIO: EstadoDaAgendaNoMac = { revisao: 0, copiadoEm: null, presas: [] };
const semOuvir = () => () => {};
const vazio = () => VAZIO;

const Contexto = createContext<{
  semInternet: boolean;
  escrita?: EscritaDaAgendaNoMac | undefined;
  autorizarNoNavegador?: (() => Promise<unknown>) | undefined;
}>({ semInternet: false });

export function ProvedorDaAgendaNoMac({
  semInternet,
  escrita,
  autorizarNoNavegador,
  children,
}: {
  semInternet: boolean;
  escrita?: EscritaDaAgendaNoMac | undefined;
  autorizarNoNavegador?: (() => Promise<unknown>) | undefined;
  children: ReactNode;
}) {
  return <Contexto value={{ semInternet, escrita, autorizarNoNavegador }}>{children}</Contexto>;
}

export function useAgendaNoMac() {
  const { semInternet, escrita, autorizarNoNavegador } = useContext(Contexto);
  const estado = useSyncExternalStore(
    escrita?.observar ?? semOuvir,
    escrita?.estado ?? vazio,
    escrita?.estado ?? vazio,
  );
  return { semInternet, escrita, autorizarNoNavegador, ...estado };
}

/** A frase de quem não pode mudar um compromisso do Google agora. */
export const GOOGLE_SEM_INTERNET = avisoSemServico(
  "Sem internet, os compromissos do Google são só para leitura. Volte a conectar para mudar.",
);

export function AvisoDaAgendaNoMac({ fuso }: { fuso: Fuso }) {
  const { semInternet, copiadoEm, presas, escrita } = useAgendaNoMac();
  const [ocupada, setOcupada] = useState<string | null>(null);
  const [falhou, setFalhou] = useState(false);
  if (!semInternet && !presas.length) return null;
  const quando = new Intl.DateTimeFormat("pt-BR", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: fuso,
  });

  async function escolher(operacao: string, escolha: "tentar" | "descartar") {
    if (!escrita || ocupada) return;
    setOcupada(operacao);
    setFalhou(false);
    try {
      await escrita[escolha](operacao);
    } catch {
      setFalhou(true);
    } finally {
      setOcupada(null);
    }
  }

  return (
    <div className="agenda-aviso">
      {semInternet && (
        <p role="status">
          {avisoSemServico("Sem internet.")}{" "}
          {copiadoEm
            ? `Os compromissos do Google são os da cópia de ${quando.format(new Date(copiadoEm))}.`
            : "Os compromissos do Google são os da última cópia."}
        </p>
      )}
      {presas.length > 0 && (
        <ul aria-label="Mudanças da Agenda que esperam você">
          {presas.map((presa) => (
            <li key={presa.operacao}>
              <p>
                <strong>{presa.descricao}.</strong> {presa.motivo}
              </p>
              {presa.podeTentar && (
                <Botao
                  variante="texto"
                  disabled={Boolean(ocupada)}
                  onClick={() => void escolher(presa.operacao, "tentar")}
                >
                  Tentar de novo
                </Botao>
              )}
              <Botao
                variante="texto"
                disabled={Boolean(ocupada)}
                onClick={() => void escolher(presa.operacao, "descartar")}
              >
                Descartar mudança
              </Botao>
            </li>
          ))}
        </ul>
      )}
      {falhou && <p role="alert">Não foi possível concluir. Tente de novo.</p>}
    </div>
  );
}
