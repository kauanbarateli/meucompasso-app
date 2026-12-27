/** A leitura e a marca que o Painel e a tela Hábitos dividem. */

import type { DiaCivil } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useDiaDeHoje, useProtegerRascunho } from "@app/cliente/interface";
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

/** O que a pessoa quer de um dia e o serviço ainda não confirmou. */
interface Querido {
  id: string;
  dia: DiaCivil;
  marcado: boolean;
  /** O envio se perdeu: a tela volta ao gravado e só um novo clique manda de novo. */
  parado: boolean;
  /** O que a tela diz desde a primeira perda, até a confirmação. */
  aviso: string | null;
}

const comMarca = (marcas: readonly DiaCivil[], dia: DiaCivil, marcado: boolean) => [
  ...marcas.filter((outro) => outro !== dia),
  ...(marcado ? [dia] : []),
];

/** Uma marca sem confirmação cujo dia a tela não mostra como botão. */
export interface Pendencia {
  chave: string;
  nome: string;
  dia: DiaCivil;
  marcado: boolean;
  arquivado: boolean;
  /** Falso quando o serviço recusaria de novo: o dia está parado. */
  podeTentar: boolean;
}

/** `soHoje`: a tela em que só o dia de hoje tem botão, como o Painel. */
export function useRotina({ soHoje = false } = {}) {
  const { dados: porta, ids, relogio } = useCliente();
  const { dados, erro, demorado, atualizadoEm, tentarDeNovo, ler, alterar, revalidar } =
    useConsulta<LinhasDaRotina>(CONSULTA, { validar });
  const diaDoRelogio = useDiaDeHoje(dados?.fuso ?? null);

  /**
   * A última vontade de cada dia. Ela só sai daqui quando o serviço confirma o mesmo ou recusa:
   * há pendência quando o querido difere do confirmado, com envio no ar ou não.
   */
  const queridos = useRef(new Map<string, Querido>());
  const [pendentes, setPendentes] = useState<typeof queridos.current>(new Map());
  const emAndamento = useRef(new Set<string>());
  /** Operações sem resposta. Pedido o mesmo, ela sai de novo, e o serviço devolve o recibo. */
  const semRecibo = useRef(new Map<string, Operacao>());
  const [recusa, setRecusa] = useState<string | null>(null);
  const publicar = () => setPendentes(new Map(queridos.current));
  const arquivado = (id: string) =>
    Boolean(
      dados?.habitos
        .find((outro) => outro.id === id)
        ?.paradas.some(({ motivo, ate }) => motivo === "arquivo" && ate === null),
    );
  // O de um hábito arquivado não pede para tentar de novo: a lista de pendências diz o que dá.
  const aviso =
    [...pendentes.values()].filter((outro) => outro.aviso && !arquivado(outro.id)).at(-1)?.aviso ??
    null;
  // Havendo pendência, sair ou recarregar avisa.
  useProtegerRascunho(pendentes.size > 0);

  /** Depois de um envio sem resposta, só o serviço diz o que está guardado. */
  async function reler() {
    const lido = validar(await porta.consultar(CONSULTA));
    alterar(() => lido);
  }

  function avisar(chave: string, causa: unknown, parado: boolean) {
    const querido = queridos.current.get(chave);
    if (!querido) return;
    const frase =
      causa instanceof FalhaDeDados && causa.codigo === "sem_sessao"
        ? causa.message
        : `Não foi possível ${querido.marcado ? "marcar" : "desmarcar"}. Confira a conexão e tente de novo.`;
    queridos.current.set(chave, { ...querido, parado, aviso: frase });
  }

  /** O que o serviço já mostra como querido deixa de ser pendência. */
  const conferir = useRef((_lidas: LinhasDaRotina | undefined) => {});
  conferir.current = (lidas) => {
    let mudou = false;
    for (const [chave, { id, dia, marcado, parado }] of queridos.current) {
      // Com o envio no ar ou por sair, só o recibo resolve.
      if (!parado) continue;
      const habito = lidas?.habitos.find((outro) => outro.id === id);
      if (habito?.marcas.includes(dia) !== marcado) continue;
      queridos.current.delete(chave);
      semRecibo.current.delete(chave);
      mudou = true;
    }
    if (mudou) publicar();
  };

  /**
   * Um comando por dia de cada vez, até o gravado alcançar a última vontade. O envio sem resposta
   * só sai de novo quando pede o que a pessoa ainda quer. Se ela mudou o pedido, o app lê o
   * serviço e manda só o último: marca desfeita não é reenviada.
   */
  async function enviarVontade(chave: string) {
    emAndamento.current.add(chave);
    try {
      for (;;) {
        const querido = queridos.current.get(chave);
        if (!querido) return;
        const antiga = semRecibo.current.get(chave);
        const repetir = (antiga?.command === "marcarDia") === querido.marcado ? antiga : undefined;
        if (antiga && !repetir) {
          try {
            await reler();
          } catch (causa) {
            // Sem leitura, o pedido fica na tela e sai quando a conexão voltar.
            avisar(chave, causa, false);
            return;
          }
          semRecibo.current.delete(chave);
          continue;
        }
        const habito = ler()?.habitos.find((outro) => outro.id === querido.id);
        const gravada = habito?.marcas.includes(querido.dia) ?? false;
        if (!habito || (!repetir && gravada === querido.marcado)) {
          queridos.current.delete(chave);
          return;
        }
        const operacao =
          repetir ??
          criarOperacao(
            {
              command: querido.marcado ? "marcarDia" : "desmarcarDia",
              entity_id: habito.id,
              observed_version: habito.version,
              changes: { [campoDoDia(querido.dia)]: { seen: gravada, next: querido.marcado } },
            },
            { ids, relogio },
          );
        const pedido = operacao.command === "marcarDia";
        try {
          const recibo = await porta.enviar(operacao);
          semRecibo.current.delete(chave);
          // Só a confirmação do último pedido encerra a pendência do dia.
          const oUltimo = queridos.current.get(chave)?.marcado === pedido;
          if (recibo.result !== "applied" || recibo.version === null) {
            // O pedido mudou com este no ar: a recusa era do anterior.
            if (!oUltimo) continue;
            queridos.current.delete(chave);
            setRecusa(recibo.message ?? "Este hábito mudou em outro lugar.");
            return;
          }
          if (oUltimo) queridos.current.delete(chave);
          const versao = recibo.version;
          alterar((atual) => ({
            ...atual,
            habitos: atual.habitos.map((outro) =>
              outro.id === habito.id
                ? { ...outro, version: versao, marcas: comMarca(outro.marcas, querido.dia, pedido) }
                : outro,
            ),
          }));
        } catch (causa) {
          semRecibo.current.set(chave, operacao);
          // O pedido mudou com este no ar: resolve-se já, porque vale o último.
          if (queridos.current.get(chave)?.marcado !== pedido) continue;
          avisar(chave, causa, true);
          return;
        }
      }
    } finally {
      emAndamento.current.delete(chave);
      publicar();
      const querido = queridos.current.get(chave);
      if (!querido || querido.parado) {
        await revalidar();
        conferir.current(ler());
      }
    }
  }

  function marcar(id: string, dia: DiaCivil, marcado: boolean) {
    const chave = `${id}:${dia}`;
    setRecusa(null);
    const aviso = queridos.current.get(chave)?.aviso ?? null;
    queridos.current.set(chave, { id, dia, marcado, parado: false, aviso });
    publicar();
    if (!emAndamento.current.has(chave)) void enviarVontade(chave);
  }

  const retomar = useRef(() => {});
  retomar.current = () => {
    for (const [chave, { parado }] of queridos.current) {
      if (!parado && !emAndamento.current.has(chave)) void enviarVontade(chave);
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

  useEffect(() => {
    conferir.current(dados);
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
        marcas: [...pendentes.values()].reduce(
          (marcas, { id, dia, marcado, parado }) =>
            !parado && id === habito.id ? comMarca(marcas, dia, marcado) : marcas,
          habito.marcas,
        ),
      })),
    });

  // Toda pendência tem na tela um jeito de resolver: a sem botão no dia entra nesta lista.
  const semBotao = [...pendentes].flatMap(([chave, { id, dia, marcado, aviso }]): Pendencia[] => {
    const habito = dados?.habitos.find((outro) => outro.id === id);
    if (!aviso || !habito) return [];
    const visto = rotina?.habitos
      .find((outro) => outro.id === id)
      ?.dias.find((outro) => outro.dia === dia);
    const temBotao = visto?.situacao === "livre" || visto?.situacao === "marcado";
    if (temBotao && (!soHoje || dia === rotina?.hoje)) return [];
    const parado = habito.paradas.some(({ de, ate }) => dia >= de && (ate === null || dia < ate));
    return [
      {
        chave,
        nome: habito.nome,
        dia,
        marcado,
        arquivado: arquivado(id),
        podeTentar: !marcado || !parado,
      },
    ];
  });

  function tentar(chave: string) {
    const querido = queridos.current.get(chave);
    if (querido) marcar(querido.id, querido.dia, querido.marcado);
  }

  /** A pessoa desiste: a pendência some e a tela fica com o que o serviço tem. */
  function descartar(chave: string) {
    queridos.current.delete(chave);
    semRecibo.current.delete(chave);
    publicar();
    void revalidar();
  }

  return {
    pendencias: { itens: semBotao, tentar, descartar },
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
