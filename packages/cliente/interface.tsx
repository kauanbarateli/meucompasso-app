"use client";

/** O que a casca entrega às telas, e os ganchos com que elas leem e escrevem. */
import { type DiaCivil, diaCivilDe, type Fuso, intervaloDoDia } from "@app/base/tempo";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import type { FontesDaOperacao, PortaDeDados } from "./dados.ts";

export interface PortaDeNavegacao {
  endereco: string;
  irPara(destino: string): void;
  observar?(aoMudar: (endereco: string) => void): () => void;
  /** A casca informa recarga ou retorno de página preservada. */
  observarRetomada?(reler: () => void): () => void;
}

export interface Cliente extends FontesDaOperacao {
  dados: PortaDeDados;
  navegacao: PortaDeNavegacao;
}

const Contexto = createContext<Cliente | null>(null);

export function useCliente(): Cliente {
  const cliente = useContext(Contexto);
  if (!cliente) throw new Error("Falta o ProvedorDoCliente em volta da tela.");
  return cliente;
}

export function ProvedorDoCliente({
  children,
  iniciais = {},
  ...cliente
}: Cliente & {
  children: ReactNode;
  /** Consultas já respondidas, por nome: a primeira pintura chega pronta. */
  iniciais?: Record<string, unknown>;
}) {
  const [endereco, setEndereco] = useState(cliente.navegacao.endereco);
  useEffect(() => cliente.navegacao.observar?.(setEndereco), [cliente.navegacao]);
  const navegacao = {
    ...cliente.navegacao,
    endereco,
    irPara(destino: string) {
      cliente.navegacao.irPara(destino);
      if (destino.startsWith("/")) setEndereco(destino);
    },
  };
  const [consultas] = useState(() => {
    const novo = new QueryClient({
      defaultOptions: {
        // Sem rede, o pedido falha e a tela diz: não fica parado esperando a conexão voltar.
        queries: { networkMode: "always", retry: false },
      },
    });
    for (const [nome, dados] of Object.entries(iniciais)) {
      if (dados !== undefined) novo.setQueryData([nome], dados);
    }
    return novo;
  });
  // A biblioteca relê quando a aba volta a ser vista, não quando a janela volta à frente.
  useEffect(() => {
    const reler = () => void consultas.refetchQueries({ stale: true });
    window.addEventListener("focus", reler);
    return () => window.removeEventListener("focus", reler);
  }, [consultas]);
  return (
    <Contexto.Provider value={{ ...cliente, navegacao }}>
      <QueryClientProvider client={consultas}>
        <GerenteDoDia>{children}</GerenteDoDia>
      </QueryClientProvider>
    </Contexto.Provider>
  );
}

/**
 * O temporizador nunca marca mais longe que isto: ele não conta o tempo em que o computador
 * dorme, e um prazo até a meia-noite dispararia horas depois.
 */
const CONFERIR_EM_NO_MAXIMO_MS = 60_000;

const ContextoDoDia = createContext<{
  dia: DiaCivil | null;
  registrar: (fuso: Fuso) => void;
} | null>(null);

/** Mantém um único temporizador, mesmo quando várias telas usam o dia. */
function GerenteDoDia({ children }: { children: ReactNode }) {
  const { relogio } = useCliente();
  const consultas = useQueryClient();
  const [regiao, setRegiao] = useState<Fuso | null>(null);
  const [dia, setDia] = useState<DiaCivil | null>(null);
  const registrar = useCallback(
    (fuso: Fuso) => setRegiao((atual) => (atual === fuso ? atual : fuso)),
    [],
  );
  useEffect(() => {
    if (!regiao) return;
    let visto = diaCivilDe(relogio.agora(), regiao);
    setDia(visto);
    let temporizador: ReturnType<typeof setTimeout>;
    const conferir = (reler: boolean) => {
      clearTimeout(temporizador);
      const agora = relogio.agora();
      const hoje = diaCivilDe(agora, regiao);
      if (hoje !== visto) {
        visto = hoje;
        setDia(hoje);
        if (reler)
          void consultas.invalidateQueries({
            predicate: (consulta) => consulta.meta?.mudaComDia !== false,
          });
      }
      const falta = Date.parse(intervaloDoDia(hoje, regiao).fim) - Date.parse(agora);
      temporizador = setTimeout(() => conferir(true), Math.min(falta, CONFERIR_EM_NO_MAXIMO_MS));
    };
    const aoFocar = () => conferir(false); // O provedor já relê ao receber foco.
    const aoVoltar = () => conferir(true);
    conferir(true);
    window.addEventListener("focus", aoFocar);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      clearTimeout(temporizador);
      window.removeEventListener("focus", aoFocar);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [regiao, relogio, consultas]);
  return <ContextoDoDia.Provider value={{ dia, registrar }}>{children}</ContextoDoDia.Provider>;
}

/** O dia civil usa o relógio da casca e compartilha a virada com as outras telas. */
export function useDiaDeHoje(fuso: Fuso | null): DiaCivil | null {
  const { relogio } = useCliente();
  const contexto = useContext(ContextoDoDia);
  if (!contexto) throw new Error("Falta o ProvedorDoCliente em volta da tela.");
  const { registrar, dia } = contexto;
  useEffect(() => {
    if (fuso) registrar(fuso);
  }, [fuso, registrar]);
  // Consumir o dia compartilhado faz a tela redesenhar na virada.
  void dia;
  return fuso ? diaCivilDe(relogio.agora(), fuso) : null;
}

const ConsultasDoBloco = createContext<Set<string> | null>(null);

/** Registra as consultas do bloco para reler somente elas depois de uma falha de desenho. */
export function ProvedorDeConsultasDoBloco({
  children,
}: {
  children: (reler: () => Promise<void>) => ReactNode;
}) {
  const [nomes] = useState(() => new Set<string>());
  const consultas = useQueryClient();
  const reler = async () => {
    await Promise.all(
      [...nomes].map((nome) => consultas.refetchQueries({ queryKey: [nome], type: "all" })),
    );
  };
  return <ConsultasDoBloco.Provider value={nomes}>{children(reler)}</ConsultasDoBloco.Provider>;
}

/** Liga uma leitura compartilhada à tentativa do bloco que a apresenta. */
export function useRegistrarConsultaDoBloco(nome: string) {
  useContext(ConsultasDoBloco)?.add(nome);
}

export function useConsulta<Dados>(
  nome: string,
  {
    validade = 0,
    mudaComDia = true,
    relerAoMontar = true,
    validar,
  }: {
    validade?: number;
    mudaComDia?: boolean;
    relerAoMontar?: boolean;
    validar?: (valor: unknown) => Dados;
  } = {},
) {
  const { dados: porta } = useCliente();
  // É preciso registrar durante o desenho: ele pode lançar antes de montar efeitos.
  useRegistrarConsultaDoBloco(nome);
  const consultas = useQueryClient();
  const consulta = useQuery({
    queryKey: [nome],
    staleTime: validade,
    refetchOnMount: relerAoMontar,
    meta: { mudaComDia },
    queryFn: async () => {
      const valor = await porta.consultar(nome);
      return validar ? validar(valor) : (valor as Dados);
    },
    ...(validar && { select: validar }),
  });
  const [demorado, setDemorado] = useState(false);
  useEffect(() => {
    if (!consulta.isFetching) {
      setDemorado(false);
      return;
    }
    const prazo = setTimeout(() => setDemorado(true), 3_000);
    return () => clearTimeout(prazo);
  }, [consulta.isFetching]);
  // Sessão recusada não é daqui: quem monta a porta decide o que fazer, e a tela não sai.
  const erro = consulta.error;

  const revalidar = useCallback(
    () => consultas.invalidateQueries({ queryKey: [nome] }),
    [consultas, nome],
  );
  return {
    dados: consulta.data,
    erro,
    demorado,
    atualizadoEm: consulta.dataUpdatedAt || null,
    tentarDeNovo: () => void consulta.refetch(),
    /** O que está guardado agora, para quem age depois de uma espera. */
    ler: () => {
      const valor = consultas.getQueryData<Dados>([nome]);
      if (valor === undefined || !validar) return valor;
      try {
        return validar(valor);
      } catch {
        return undefined;
      }
    },
    /** Muda o que está na tela antes de o serviço responder. */
    alterar(mudanca: (atual: Dados) => Dados) {
      // Uma leitura em andamento traria o estado anterior por cima.
      void consultas.cancelQueries({ queryKey: [nome] });
      consultas.setQueryData<Dados>([nome], (atual) => (atual ? mudanca(atual) : atual));
    },
    revalidar,
  };
}
