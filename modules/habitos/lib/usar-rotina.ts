/** A leitura e a marca que o Painel e a tela Hábitos dividem. */

import type { DiaCivil } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useDiaDeHoje } from "@app/cliente/interface";
import { useEffect, useRef, useState } from "react";
import { campoDoDia, respostaRotina } from "../contrato.ts";
import { type LinhasDaRotina, montarRotina } from "../dominio.ts";

export const CONSULTA = "rotinaDeHabitos";

function validar(valor: unknown): LinhasDaRotina {
  const resultado = respostaRotina.safeParse(valor);
  if (!resultado.success)
    throw new FalhaDeDados("formato_invalido", "Não foi possível ler os hábitos.");
  return resultado.data;
}

/** Um pedido que ficou sem resposta, com o que a tela avisa sobre ele. */
interface Duvida {
  id: string;
  dia: DiaCivil;
  marcado: boolean;
  aviso: string;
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
  /** Operações sem resposta: a mesma sai de novo, e o serviço responde com o recibo de antes. */
  const semRecibo = useRef(new Map<string, Operacao>());
  const duvidas = useRef(new Map<string, Duvida>());
  const [aviso, setAviso] = useState<string | null>(null);
  const [recusa, setRecusa] = useState<string | null>(null);
  const publicar = () => {
    setQueridas(new Map(vontades.current));
    setAviso([...duvidas.current.values()].at(-1)?.aviso ?? null);
  };

  /**
   * Um comando por dia de cada vez, até o gravado alcançar a última vontade. Envio sem resposta
   * se resolve antes do próximo, pela mesma operação: a releitura sozinha não diz se ele chegou.
   */
  async function enviarVontade(chave: string) {
    emAndamento.current.add(chave);
    /** A vontade que ainda não saiu fica na tela até poder sair. */
    let guardar = false;
    try {
      for (;;) {
        const querida = vontades.current.get(chave);
        const habito = ler()?.habitos.find((outro) => outro.id === querida?.id);
        if (!querida || !habito) return;
        const antiga = semRecibo.current.get(chave);
        const gravada = habito.marcas.includes(querida.dia);
        if (!antiga && gravada === querida.marcado) return;
        const operacao =
          antiga ??
          criarOperacao(
            {
              command: querida.marcado ? "marcarDia" : "desmarcarDia",
              entity_id: habito.id,
              observed_version: habito.version,
              changes: { [campoDoDia(querida.dia)]: { seen: gravada, next: querida.marcado } },
            },
            { ids, relogio },
          );
        const pedido = operacao.command === "marcarDia";
        try {
          const recibo = await porta.enviar(operacao);
          semRecibo.current.delete(chave);
          duvidas.current.delete(chave);
          if (recibo.result !== "applied" || recibo.version === null) {
            // Recusado o que era de antes, o pedido de agora ainda não saiu.
            if (antiga && pedido !== vontades.current.get(chave)?.marcado) continue;
            setRecusa(recibo.message ?? "Este hábito mudou em outro lugar.");
            return;
          }
          const versao = recibo.version;
          alterar((atual) => ({
            ...atual,
            habitos: atual.habitos.map((outro) =>
              outro.id === habito.id
                ? { ...outro, version: versao, marcas: comMarca(outro.marcas, querida.dia, pedido) }
                : outro,
            ),
          }));
        } catch (causa) {
          semRecibo.current.set(chave, operacao);
          const { id, dia, marcado } = vontades.current.get(chave) ?? querida;
          // O pedido mudou com este no ar: resolve-se já, porque vale o último.
          if (!antiga && marcado !== pedido) continue;
          duvidas.current.set(chave, {
            id,
            dia,
            marcado,
            aviso:
              causa instanceof FalhaDeDados && causa.codigo === "sem_sessao"
                ? causa.message
                : `Não foi possível ${marcado ? "marcar" : "desmarcar"}. Confira a conexão e tente de novo.`,
          });
          guardar = marcado !== pedido;
          return;
        }
      }
    } finally {
      emAndamento.current.delete(chave);
      if (!guardar) vontades.current.delete(chave);
      publicar();
      if (!guardar) await revalidar();
    }
  }

  function marcar(id: string, dia: DiaCivil, marcado: boolean) {
    const chave = `${id}:${dia}`;
    setRecusa(null);
    duvidas.current.delete(chave);
    vontades.current.set(chave, { id, dia, marcado });
    publicar();
    if (!emAndamento.current.has(chave)) void enviarVontade(chave);
  }

  const retomar = useRef(() => {});
  retomar.current = () => {
    for (const chave of vontades.current.keys()) {
      if (!emAndamento.current.has(chave)) void enviarVontade(chave);
    }
  };
  // O que ficou por sair vai quando a conexão volta ou a pessoa volta à janela.
  useEffect(() => {
    const tentar = () => retomar.current();
    window.addEventListener("online", tentar);
    window.addEventListener("focus", tentar);
    return () => {
      window.removeEventListener("online", tentar);
      window.removeEventListener("focus", tentar);
    };
  }, []);

  // O aviso só some quando o que se lê do serviço é o que foi pedido.
  useEffect(() => {
    let mudou = false;
    for (const [chave, { id, dia, marcado }] of duvidas.current) {
      // Com a vontade ainda por sair, só o recibo a resolve.
      if (vontades.current.has(chave)) continue;
      const habito = dados?.habitos.find((outro) => outro.id === id);
      if (habito?.marcas.includes(dia) !== marcado) continue;
      duvidas.current.delete(chave);
      semRecibo.current.delete(chave);
      mudou = true;
    }
    if (mudou) setAviso([...duvidas.current.values()].at(-1)?.aviso ?? null);
    retomar.current();
  }, [dados]);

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
    falha: aviso ?? recusa,
    marcar,
  };
}
