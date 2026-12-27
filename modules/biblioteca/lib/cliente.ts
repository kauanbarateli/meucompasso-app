import { type Comando, criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { avisoSemServico } from "@app/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  LIMITES,
  type RegistroLido,
  respostaBiblioteca,
  respostaEstante,
  respostaHistorico,
  respostaLeituraAtual,
  respostaNotasDasObras,
} from "../contrato.ts";

const CONSULTA_ATUAL = "leituraAtual";
export const consultaDoBloco = CONSULTA_ATUAL;
export const useLeituraAtual = () =>
  useConsulta(CONSULTA_ATUAL, { mudaComDia: false, validar: respostaLeituraAtual.parse });
export const useBiblioteca = () =>
  useConsulta("resumoDaBiblioteca", { validar: respostaBiblioteca.parse });

export const useEstante = () =>
  useConsulta("estanteDaBiblioteca", { validar: respostaEstante.parse });

export const useNotasDasObras = () =>
  useConsulta("notasDasObras", { validar: respostaNotasDasObras.parse });

export function erroDeLeitura(erro: unknown) {
  if (erro instanceof FalhaDeDados) {
    if (erro.codigo === "sem_permissao") return "Você não tem permissão para acessar a Biblioteca.";
    if (erro.codigo === "sem_sessao") return "Entre de novo para acessar a Biblioteca.";
    if (erro.codigo === "sem_resposta")
      return avisoSemServico("A Biblioteca precisa de internet. Confira a conexão.");
  }
  return "Não foi possível carregar a Biblioteca.";
}

export function useHistorico(livro: string | null) {
  const { dados } = useCliente();
  const [leitura, setLeitura] = useState<{
    livro: string;
    registros: RegistroLido[];
    mais: boolean;
  }>();
  const [erro, setErro] = useState<unknown>();
  const [carregando, setCarregando] = useState(false);
  const geracao = useRef(0);
  const ler = useCallback(
    async (id: string, anteriores: RegistroLido[] = []) => {
      const pedido = ++geracao.current;
      setErro(undefined);
      setCarregando(true);
      try {
        const resultado = respostaHistorico.parse(
          await dados.consultar("historicoDeLeitura", {
            id,
            offset: String(anteriores.length),
          }),
        );
        if (pedido === geracao.current) {
          const registros = [
            ...new Map([...anteriores, ...resultado.registros].map((r) => [r.id, r])).values(),
          ];
          setLeitura({ livro: id, registros, mais: resultado.mais });
        }
        return resultado.registros;
      } catch (falha) {
        if (pedido === geracao.current) setErro(falha);
        return [];
      } finally {
        if (pedido === geracao.current) setCarregando(false);
      }
    },
    [dados],
  );
  useEffect(() => {
    if (!livro) return;
    const reler = () => void ler(livro);
    reler();
    window.addEventListener("focus", reler);
    return () => {
      geracao.current++;
      window.removeEventListener("focus", reler);
    };
  }, [ler, livro]);
  const lista = leitura?.livro === livro ? leitura : undefined;
  return {
    disponivel: lista !== undefined,
    registros: lista?.registros ?? [],
    mais: lista?.mais ?? false,
    carregando: carregando || Boolean(livro && !lista && !erro),
    erro,
    lerRegistro: async (id: string) => {
      if (!livro) return undefined;
      try {
        const resultado = respostaHistorico.parse(
          await dados.consultar("historicoDeLeitura", { id: livro, registro: id }),
        );
        return resultado.registros[0];
      } catch {
        return undefined;
      }
    },
    reler: () => (livro ? ler(livro) : Promise.resolve([])),
    verMais: () => (livro && lista && !carregando ? ler(livro, lista.registros) : undefined),
  };
}

/** Se a resposta se perdeu, repetir o mesmo envio reaproveita o envelope. */
export function useEnvioDeLeitura() {
  const cliente = useCliente();
  const ultimo = useRef<{ chave: string; operacao: Operacao } | undefined>(undefined);
  const pendente = useRef(false);
  const [enviando, setEnviando] = useState(false);
  async function enviar(comando: Comando) {
    if (pendente.current) return undefined;
    const chave = JSON.stringify(comando);
    if (!ultimo.current || ultimo.current.chave !== chave) {
      ultimo.current = { chave, operacao: criarOperacao(comando, cliente) };
    }
    pendente.current = true;
    setEnviando(true);
    try {
      const recibo = await cliente.dados.enviar(ultimo.current.operacao);
      ultimo.current = undefined;
      return recibo;
    } finally {
      pendente.current = false;
      setEnviando(false);
    }
  }
  return { enviar, enviando, pendente };
}

export function medidas(pagina: string, minutos: string) {
  function ler(valor: string, minimo: number) {
    if (valor.trim() === "") return null;
    const numero = Number(valor);
    return /^\d+$/.test(valor.trim()) && numero >= minimo && numero <= LIMITES.medida
      ? numero
      : Number.NaN;
  }
  return { pagina: ler(pagina, 0), minutos: ler(minutos, 1) };
}
