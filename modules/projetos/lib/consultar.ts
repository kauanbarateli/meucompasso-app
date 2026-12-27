/** As leituras de Projetos na tela. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { useCallback, useEffect, useState } from "react";
import type { z } from "zod";
import {
  respostaDoProjeto,
  respostaDoRegistro,
  respostaDosItens,
  respostaDosProjetos,
  respostaDosRegistros,
  respostaDosVinculos,
  respostaDoVinculo,
} from "../contrato.ts";

export type ProjetosLidos = z.infer<typeof respostaDosProjetos>;
export type ProjetoNaLista = ProjetosLidos["projetos"][number];
export type ProjetoLido = NonNullable<z.infer<typeof respostaDoProjeto>>;
export type TarefaNaTela = ProjetoLido["tarefas"][number];
export type GrupoDeItens = NonNullable<z.infer<typeof respostaDosItens>>["grupos"][number];
export type ItemLigado = GrupoDeItens["itens"][number];

function conferido<Lida>(formato: z.ZodType<Lida>, valor: unknown): Lida {
  const lido = formato.safeParse(valor);
  if (!lido.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler os projetos.");
  return lido.data;
}

/**
 * A lista, a tela e o bloco do Painel dividem a mesma leitura. Na virada do dia só relê quem
 * mostra o que muda com ele: as entregas da tela, e nada do bloco.
 */
export const useProjetos = ({ mudaComDia = true } = {}) =>
  useConsulta<ProjetosLidos>("projetos", {
    mudaComDia,
    validar: (valor) => conferido(respostaDosProjetos, valor),
  });

/** Uma leitura só para todas as linhas da Lista de tarefas. */
export const useVinculos = () =>
  useConsulta<z.infer<typeof respostaDosVinculos>>("projetosDasTarefas", {
    validar: (valor) => conferido(respostaDosVinculos, valor),
  });

/**
 * Leitura com parâmetros. `ausente`: o serviço não a conhece para esta conta. Enquanto `de` não
 * muda, o que já foi lido fica à vista durante a releitura.
 */
function useRegistro<Lida>(
  nome: string,
  parametros: Readonly<Record<string, string>>,
  formato: z.ZodType<Lida>,
  de = JSON.stringify(parametros),
) {
  const { dados: porta } = useCliente();
  const [estado, setEstado] = useState<{
    de?: string;
    lido?: Lida;
    erro?: "ausente" | "falha";
  }>({});
  const [volta, setVolta] = useState(0);
  const chave = JSON.stringify(parametros);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o formato é fixo; a volta pede de novo.
  useEffect(() => {
    let vale = true;
    porta
      .consultar(nome, JSON.parse(chave) as Record<string, string>)
      .then((resposta) => {
        if (vale) setEstado({ de, lido: conferido(formato, resposta) });
      })
      .catch((erro) => {
        if (!vale) return;
        const ausente = erro instanceof FalhaDeDados && erro.codigo === "nao_encontrado";
        setEstado({ de, erro: ausente ? "ausente" : "falha" });
      });
    return () => {
      vale = false;
    };
  }, [porta, nome, chave, volta]);
  const reler = useCallback(() => setVolta((atual) => atual + 1), []);
  const vale = estado.de === de;
  return { lido: vale ? estado.lido : undefined, erro: vale ? estado.erro : undefined, reler };
}

export const useProjeto = (id: string) =>
  useRegistro("detalheDoProjeto", { id }, respostaDoProjeto);
export const useVinculoDaTarefa = (id: string) =>
  useRegistro("projetoDaTarefa", { id }, respostaDoVinculo);
/** `inteiro` é o tipo que a pessoa pediu para ver todo. */
export const useItens = (id: string, inteiro: string | null) =>
  useRegistro("itensDoProjeto", inteiro ? { id, tipo: inteiro } : { id }, respostaDosItens, id);
export const useRegistros = (id: string, tipo: string | null) =>
  useRegistro("registrosVinculaveis", tipo ? { id, tipo } : { id }, respostaDosRegistros, id);
export const useProjetosDoRegistro = (tipo: string, alvo: string) =>
  useRegistro("projetosDoRegistro", { tipo, alvo }, respostaDoRegistro);
