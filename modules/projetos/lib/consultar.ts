/** As leituras de Projetos na tela. */
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente, useConsulta } from "@app/cliente/interface";
import { type ComponentType, useCallback, useEffect, useState } from "react";
import type { z } from "zod";
import {
  respostaDoHistoricoDeDelegacoes,
  respostaDoProjeto,
  respostaDoRegistro,
  respostaDosItens,
  respostaDosMateriaisRecentes,
  respostaDosProjetos,
  respostaDosRegistros,
  respostaDosVinculos,
  respostaDoVinculo,
} from "../contrato.ts";

export type RetornoDeDelegacao = NonNullable<
  z.infer<typeof respostaDoHistoricoDeDelegacoes>["itens"][number]["retorno"]
>;
export type JanelaDeRetorno = ComponentType<{
  retorno: RetornoDeDelegacao;
  aoMudar: () => void;
  aoFechar: () => void;
}>;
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
  ativo = true,
  somenteServico = false,
  semPermissaoComoAusente = false,
) {
  const { dados: porta } = useCliente();
  const [estado, setEstado] = useState<{
    de?: string;
    lido?: Lida;
    erro?: "ausente" | "falha";
    causa?: unknown;
  }>({});
  const [volta, setVolta] = useState(0);
  const chave = JSON.stringify(parametros);
  // biome-ignore lint/correctness/useExhaustiveDependencies: o formato é fixo; a volta pede de novo.
  useEffect(() => {
    if (!ativo) return;
    let vale = true;
    porta
      .consultar(nome, JSON.parse(chave) as Record<string, string>, { somenteServico })
      .then((resposta) => {
        if (vale) setEstado({ de, lido: conferido(formato, resposta) });
      })
      .catch((erro) => {
        if (!vale) return;
        const ausente =
          erro instanceof FalhaDeDados &&
          (erro.codigo === "nao_encontrado" ||
            (semPermissaoComoAusente && erro.codigo === "sem_permissao"));
        setEstado({ de, erro: ausente ? "ausente" : "falha", causa: erro });
      });
    return () => {
      vale = false;
    };
  }, [porta, nome, chave, volta, ativo, somenteServico, semPermissaoComoAusente]);

  const reler = useCallback(() => setVolta((atual) => atual + 1), []);
  const vale = estado.de === de;
  return {
    lido: vale ? estado.lido : undefined,
    erro: vale ? estado.erro : undefined,
    causa: vale ? estado.causa : undefined,
    reler,
  };
}

export const useHistoricoDeDelegacoes = (id: string, antes: string | null) =>
  useRegistro(
    "historicoDeDelegacoesDoProjeto",
    { id, ...(antes && { antes }) },
    respostaDoHistoricoDeDelegacoes,
  );

export const useProjeto = (id: string) =>
  useRegistro("detalheDoProjeto", { id }, respostaDoProjeto);

export const useVinculoDaTarefa = (id: string, externa = false) =>
  useRegistro(
    "projetoDaTarefa",
    { id },
    respostaDoVinculo,
    JSON.stringify({ id }),
    true,
    externa,
    true,
  );
/**
 * `inteiro` é o tipo que a pessoa pediu para ver todo. O que mora num serviço de fora é pedido à
 * parte: o resto aparece sem esperar por ele, e os nomes entram quando chegam.
 */
export function useItens(id: string, inteiro: string | null) {
  const parametros = inteiro ? { id, tipo: inteiro } : { id };
  const gravado = useRegistro("itensDoProjeto", parametros, respostaDosItens, id);
  const temDeFora = gravado.lido?.grupos.some((grupo) => grupo.deFora) ?? false;
  const origem = useRegistro(
    "itensDoProjeto",
    { ...parametros, fora: "sim" },
    respostaDosItens,
    id,
    temDeFora,
  );
  const ditos = new Map(
    origem.lido?.grupos.flatMap((grupo) => grupo.itens.map((item) => [item.id, item] as const)),
  );
  const lido = gravado.lido && {
    grupos: gravado.lido.grupos.map((grupo) =>
      grupo.deFora
        ? { ...grupo, itens: grupo.itens.map((item) => ditos.get(item.id) ?? item) }
        : grupo,
    ),
  };
  const relerGravado = gravado.reler;
  const relerOrigem = origem.reler;
  const reler = useCallback(() => {
    relerGravado();
    relerOrigem();
  }, [relerGravado, relerOrigem]);
  return { lido, erro: gravado.erro, semOrigem: temDeFora && Boolean(origem.erro), reler };
}

export const useRegistros = (id: string, tipo: string | null) =>
  useRegistro("registrosVinculaveis", tipo ? { id, tipo } : { id }, respostaDosRegistros, id);
export const useProjetosDoRegistro = (tipo: string, alvo: string) =>
  useRegistro("projetosDoRegistro", { tipo, alvo }, respostaDoRegistro);

export const useMateriaisRecentes = () =>
  useConsulta("materiaisRecentes", {
    mudaComDia: false,
    validar: (valor) => conferido(respostaDosMateriaisRecentes, valor),
  });
