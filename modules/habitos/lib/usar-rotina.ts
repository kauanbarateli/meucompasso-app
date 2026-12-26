/** A leitura e a marca que o Painel e a tela Hábitos dividem. */

import type { DiaCivil } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useDiaDeHoje } from "@app/cliente/interface";
import { useRef, useState } from "react";
import { campoDoDia, respostaRotina } from "../contrato.ts";
import { type LinhasDaRotina, montarRotina } from "../dominio.ts";

export const CONSULTA = "rotinaDeHabitos";

function validar(valor: unknown): LinhasDaRotina {
  const resultado = respostaRotina.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler os hábitos.");
  return resultado.data;
}

const comMarca = (marcas: readonly DiaCivil[], dia: DiaCivil, marcado: boolean) => [
  ...marcas.filter((outro) => outro !== dia),
  ...(marcado ? [dia] : []),
];

export function useRotina() {
  const { dados: porta, ids, relogio } = useCliente();
  const { dados, erro, demorado, atualizadoEm, tentarDeNovo, ler, alterar, revalidar } =
    useConsulta<LinhasDaRotina>(CONSULTA, { validar });
  const diaDoRelogio = useDiaDeHoje(dados?.fuso ?? null);

  /** A última vontade de cada dia enquanto o serviço não responde, como nas tarefas. */
  const vontades = useRef(new Map<string, { id: string; dia: DiaCivil; marcado: boolean }>());
  const [queridas, setQueridas] = useState<typeof vontades.current>(new Map());
  const emAndamento = useRef(new Set<string>());
  /** Operações sem resposta, para o próximo clique reenviar a mesma. */
  const semRecibo = useRef(new Map<string, Operacao>());
  const [falha, setFalha] = useState<string | null>(null);
  const publicar = () => setQueridas(new Map(vontades.current));

  /** Um comando por dia de cada vez, até o gravado alcançar a última vontade. */
  async function enviarVontade(chave: string) {
    emAndamento.current.add(chave);
    /** O que se quis num envio que ficou sem resposta. */
    let semResposta: { id: string; dia: DiaCivil; marcado: boolean } | null = null;
    try {
      for (;;) {
        const querida = vontades.current.get(chave);
        const habito = ler()?.habitos.find((outro) => outro.id === querida?.id);
        if (!querida || !habito) return;
        const gravada = habito.marcas.includes(querida.dia);
        if (gravada === querida.marcado) return;
        const command = querida.marcado ? "marcarDia" : "desmarcarDia";
        const anterior = semRecibo.current.get(chave);
        const operacao =
          anterior?.command === command
            ? anterior
            : criarOperacao(
                {
                  command,
                  entity_id: habito.id,
                  observed_version: habito.version,
                  changes: { [campoDoDia(querida.dia)]: { seen: gravada, next: querida.marcado } },
                },
                { ids, relogio },
              );
        try {
          const recibo = await porta.enviar(operacao);
          semRecibo.current.delete(chave);
          if (recibo.result !== "applied" || recibo.version === null) {
            setFalha(recibo.message ?? "Este hábito mudou em outro lugar.");
            return;
          }
          const versao = recibo.version;
          alterar((atual) => ({
            ...atual,
            habitos: atual.habitos.map((outro) =>
              outro.id === habito.id
                ? {
                    ...outro,
                    version: versao,
                    marcas: comMarca(outro.marcas, querida.dia, querida.marcado),
                  }
                : outro,
            ),
          }));
        } catch (causa) {
          semRecibo.current.set(chave, operacao);
          semResposta = querida;
          setFalha(
            causa instanceof FalhaDeDados && causa.codigo === "sem_sessao"
              ? causa.message
              : `Não foi possível ${querida.marcado ? "marcar" : "desmarcar"}. Confira a conexão e tente de novo.`,
          );
          return;
        }
      }
    } finally {
      emAndamento.current.delete(chave);
      vontades.current.delete(chave);
      publicar();
      await revalidar();
      // A releitura mostra que o envio tinha chegado: o aviso de falha seria falso.
      if (semResposta) {
        const { id, dia, marcado } = semResposta;
        const habito = ler()?.habitos.find((outro) => outro.id === id);
        if (habito && habito.marcas.includes(dia) === marcado) {
          semRecibo.current.delete(chave);
          setFalha(null);
        }
      }
    }
  }

  function marcar(id: string, dia: DiaCivil, marcado: boolean) {
    const chave = `${id}:${dia}`;
    setFalha(null);
    vontades.current.set(chave, { id, dia, marcado });
    publicar();
    if (!emAndamento.current.has(chave)) void enviarVontade(chave);
  }

  // A tela mostra a vontade por cima do que está gravado; a memória só recebe o confirmado.
  const rotina =
    dados &&
    montarRotina({
      // Passada a meia-noite, a tela vira o dia com o que tem, mesmo sem a releitura.
      hoje: diaDoRelogio && diaDoRelogio > dados.hoje ? diaDoRelogio : dados.hoje,
      fuso: dados.fuso,
      habitos: dados.habitos.map((habito) => ({
        ...habito,
        marcas: [...queridas.values()].reduce(
          (marcas, { id, dia, marcado }) =>
            id === habito.id ? comMarca(marcas, dia, marcado) : marcas,
          habito.marcas,
        ),
      })),
    });

  return {
    rotina,
    erro,
    semPermissao: erro instanceof FalhaDeDados && erro.codigo === "sem_permissao",
    demorado,
    atualizadoEm,
    tentarDeNovo,
    revalidar,
    falha,
    marcar,
  };
}
