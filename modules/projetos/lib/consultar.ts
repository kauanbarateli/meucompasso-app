/** As leituras de Projetos na tela. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { useCallback, useEffect, useState } from "react";
import type { z } from "zod";
import {
  respostaDoProjeto,
  respostaDosProjetos,
  respostaDosVinculos,
  respostaDoVinculo,
} from "../contrato.ts";

export type ProjetosLidos = z.infer<typeof respostaDosProjetos>;
export type ProjetoNaLista = ProjetosLidos["projetos"][number];
export type ProjetoLido = NonNullable<z.infer<typeof respostaDoProjeto>>;
export type TarefaNaTela = ProjetoLido["tarefas"][number];

function conferido<Lida>(formato: z.ZodType<Lida>, valor: unknown): Lida {
  const lido = formato.safeParse(valor);
  if (!lido.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler os projetos.");
  return lido.data;
}

/** A lista, a tela e o bloco do Painel dividem a mesma leitura. */
export const useProjetos = () =>
  useConsulta<ProjetosLidos>("projetos", {
    validar: (valor) => conferido(respostaDosProjetos, valor),
  });

/** Uma leitura só para todas as linhas da Lista de tarefas. */
export const useVinculos = () =>
  useConsulta<z.infer<typeof respostaDosVinculos>>("projetosDasTarefas", {
    validar: (valor) => conferido(respostaDosVinculos, valor),
  });

/** Leitura de um registro só. `ausente`: o serviço não o conhece para esta conta. */
function useRegistro<Lida>(nome: string, id: string, formato: z.ZodType<Lida>) {
  const { dados: porta } = useCliente();
  const [estado, setEstado] = useState<{
    de?: string;
    lido?: Lida;
    erro?: "ausente" | "falha";
  }>({});
  const [volta, setVolta] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o formato é fixo; a volta pede de novo.
  useEffect(() => {
    let vale = true;
    porta
      .consultar(nome, { id })
      .then((resposta) => {
        if (vale) setEstado({ de: id, lido: conferido(formato, resposta) });
      })
      .catch((erro) => {
        if (!vale) return;
        const ausente = erro instanceof FalhaDeDados && erro.codigo === "nao_encontrado";
        setEstado({ de: id, erro: ausente ? "ausente" : "falha" });
      });
    return () => {
      vale = false;
    };
  }, [porta, nome, id, volta]);
  const reler = useCallback(() => setVolta((atual) => atual + 1), []);
  const vale = estado.de === id;
  return { lido: vale ? estado.lido : undefined, erro: vale ? estado.erro : undefined, reler };
}

export const useProjeto = (id: string) => useRegistro("detalheDoProjeto", id, respostaDoProjeto);
export const useVinculoDaTarefa = (id: string) =>
  useRegistro("projetoDaTarefa", id, respostaDoVinculo);
