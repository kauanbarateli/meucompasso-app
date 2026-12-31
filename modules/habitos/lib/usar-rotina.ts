/** A leitura e a marca que o Painel e a tela Hábitos dividem. */

import type { DiaCivil } from "@app/base/tempo";
import { criarOperacao, FalhaDeDados, type Operacao } from "@app/cliente/dados";
import { useCliente, useConsulta, useDiaDeHoje, useMemoriaDaConta } from "@app/cliente/interface";
import { avisoSemConcluir } from "@app/ui";
import { useEffect, useRef } from "react";
import { campoDoDia, respostaRotina } from "../contrato.ts";
import {
  type DiaConfirmado,
  type LinhasDaRotina,
  montarRotina,
  mudadosEmOutroLugar,
} from "../dominio.ts";
import { useHabitosNoMac } from "./escrita-no-mac.tsx";
import { nomeDoDia } from "./textos.ts";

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

/**
 * O que ainda não se resolveu. Vive fora da tela: trocar de tela não perde a marca pendente.
 * Só em memória, e de uma conta.
 */
function semPendencias() {
  return {
    /**
     * A última vontade de cada dia. Ela só sai daqui quando o serviço confirma o mesmo ou recusa:
     * há pendência quando o querido difere do confirmado, com envio no ar ou não.
     */
    queridos: new Map<string, Querido>(),
    emAndamento: new Set<string>(),
    /** Operações sem resposta. Pedido o mesmo, ela sai de novo, e o serviço devolve o recibo. */
    semRecibo: new Map<string, Operacao>(),
    telas: 0,
    recusa: null as string | null,
    /** O que este aparelho gravou em cada dia, para notar quando outro mudar. */
    confirmados: new Map<string, DiaConfirmado>(),
    /** Os dias que mudaram em outro lugar, até a pessoa dizer que viu. */
    mudancas: new Map<string, string>(),
  };
}

const comMarca = (marcas: readonly DiaCivil[], dia: DiaCivil, marcado: boolean) => [
  ...marcas.filter((outro) => outro !== dia),
  ...(marcado ? [dia] : []),
];

/** Na chave da pendência, o que está parado na fila do Mac. */
const NA_FILA = "fila:";

/** Uma marca sem confirmação cujo dia a tela não mostra como botão. */
export interface Pendencia {
  chave: string;
  nome: string;
  dia: DiaCivil;
  marcado: boolean;
  arquivado: boolean;
  /** Falso quando o serviço recusaria de novo: o dia está parado. */
  podeTentar: boolean;
  /** Por que parou, quando o serviço já respondeu. */
  motivo?: string;
}

/** `soHoje`: a tela em que só o dia de hoje tem botão, como o Painel. */
export function useRotina({ soHoje = false } = {}) {
  const { dados: porta, ids, relogio } = useCliente();
  const { dados, erro, demorado, atualizadoEm, tentarDeNovo, ler, alterar, revalidar } =
    useConsulta<LinhasDaRotina>(CONSULTA, { validar });
  const diaDoRelogio = useDiaDeHoje(dados?.fuso ?? null);
  const { escrita, estado: noMac } = useHabitosNoMac();

  const [pendencias, publicar] = useMemoriaDaConta(
    "habitos",
    semPendencias,
    ({ queridos }) => queridos.size > 0,
  );
  const { queridos, emAndamento, semRecibo, recusa, confirmados, mudancas } = pendencias;
  // A memória da conta sobrevive à troca de tela. A mensagem fora da rotina
  // é genérica, sem o nome do hábito, e não desvia o foco da página de destino.
  useEffect(() => {
    pendencias.telas++;
    document.getElementById("aviso-marca-habito")?.remove();
    return () => {
      pendencias.telas--;
    };
  }, [pendencias]);
  function avisarForaDaTela() {
    if (pendencias.telas || document.getElementById("aviso-marca-habito")) return;
    const aviso = document.createElement("aside");
    aviso.id = "aviso-marca-habito";
    aviso.className = "habito-aviso-externo";
    aviso.setAttribute("role", "alert");
    const fechar = document.createElement("button");
    fechar.type = "button";
    fechar.textContent = "Dispensar";
    fechar.addEventListener("click", () => aviso.remove());
    document.body.append(aviso);
    aviso.append("Uma marca ficou sem confirmação. Confira em Hábitos.", fechar);
  }
  const pendentes = queridos;
  const recusar = (mensagem: string | null) => {
    pendencias.recusa = mensagem;
    if (mensagem) avisarForaDaTela();
    publicar();
  };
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

  /** Depois de um envio sem resposta, só o serviço diz o que está guardado. */
  async function reler() {
    const lido = validar(await porta.consultar(CONSULTA));
    alterar(() => lido);
  }

  function avisar(chave: string, causa: unknown, parado: boolean) {
    const querido = queridos.get(chave);
    if (!querido) return;
    const frase =
      causa instanceof FalhaDeDados && causa.codigo === "sem_sessao"
        ? causa.message
        : avisoSemConcluir(
            `Não foi possível ${querido.marcado ? "marcar" : "desmarcar"}. Confira a conexão e tente de novo.`,
            causa,
          );
    queridos.set(chave, { ...querido, parado, aviso: frase });
    avisarForaDaTela();
  }

  /** O que o serviço já mostra como querido deixa de ser pendência. */
  const conferir = useRef((_lidas: LinhasDaRotina | undefined) => {});
  conferir.current = (lidas) => {
    let mudou = false;
    for (const [chave, { id, dia, marcado, parado }] of queridos) {
      // Com o envio no ar ou por sair, só o recibo resolve.
      if (!parado) continue;
      const habito = lidas?.habitos.find((outro) => outro.id === id);
      if (habito?.marcas.includes(dia) !== marcado) continue;
      queridos.delete(chave);
      semRecibo.delete(chave);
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
    emAndamento.add(chave);
    try {
      for (;;) {
        const querido = queridos.get(chave);
        if (!querido) return;
        const antiga = semRecibo.get(chave);
        const repetir = (antiga?.command === "marcarDia") === querido.marcado ? antiga : undefined;
        if (antiga && !repetir) {
          try {
            await reler();
          } catch (causa) {
            // Sem leitura, o pedido fica na tela e sai quando a conexão voltar.
            avisar(chave, causa, false);
            return;
          }
          semRecibo.delete(chave);
          continue;
        }
        const lida = ler();
        // Sem leitura guardada, a pendência espera: não há com o que comparar.
        if (!lida) return;
        const habito = lida.habitos.find((outro) => outro.id === querido.id);
        const gravada = habito?.marcas.includes(querido.dia) ?? false;
        if (!habito || (!repetir && gravada === querido.marcado)) {
          queridos.delete(chave);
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
          semRecibo.delete(chave);
          // Só a confirmação do último pedido encerra a pendência do dia.
          const oUltimo = queridos.get(chave)?.marcado === pedido;
          if (recibo.result !== "applied" || recibo.version === null) {
            // O pedido mudou com este no ar: a recusa era do anterior.
            if (!oUltimo) continue;
            queridos.delete(chave);
            recusar(recibo.message ?? "Este hábito mudou em outro lugar.");
            if (recibo.result !== "conflict") return;
            // Tela de antes de uma troca de fuso: a leitura nova diz se o dia já chegou.
            await reler().catch(() => {});
            if (queridos.has(chave)) continue;
            const hoje = ler()?.hoje;
            if (hoje && querido.dia > hoje) recusar("Este dia ainda não chegou na sua conta.");
            return;
          }
          if (oUltimo) queridos.delete(chave);
          const versao = recibo.version;
          confirmados.set(chave, { id: habito.id, dia: querido.dia, marcado: pedido, versao });
          alterar((atual) => ({
            ...atual,
            habitos: atual.habitos.map((outro) =>
              outro.id === habito.id
                ? { ...outro, version: versao, marcas: comMarca(outro.marcas, querido.dia, pedido) }
                : outro,
            ),
          }));
        } catch (causa) {
          semRecibo.set(chave, operacao);
          // O pedido mudou com este no ar: resolve-se já, porque vale o último.
          if (queridos.get(chave)?.marcado !== pedido) continue;
          avisar(chave, causa, true);
          return;
        }
      }
    } finally {
      emAndamento.delete(chave);
      publicar();
      const querido = queridos.get(chave);
      if (!querido || querido.parado) {
        await revalidar();
        conferir.current(ler());
      }
    }
  }

  /** No Mac a marca entra na fila, que a guarda e a envia, com ou sem internet. */
  async function marcarNaFila(id: string, dia: DiaCivil, marcado: boolean) {
    try {
      if (!(await escrita?.marcar(id, dia, marcado))) return false;
      alterar((atual) => ({
        ...atual,
        habitos: atual.habitos.map((outro) =>
          outro.id === id ? { ...outro, marcas: comMarca(outro.marcas, dia, marcado) } : outro,
        ),
      }));
    } catch {
      recusar(`Não foi possível ${marcado ? "marcar" : "desmarcar"}. Tente de novo.`);
    }
    await revalidar();
    return true;
  }

  function marcar(id: string, dia: DiaCivil, marcado: boolean) {
    const chave = `${id}:${dia}`;
    pendencias.recusa = null;
    // A escolha nova substitui a confirmada: a diferença daqui em diante não veio de fora.
    confirmados.delete(chave);
    mudancas.delete(chave);
    if (!escrita) return enviarPeloServico(id, dia, marcado);
    publicar();
    void marcarNaFila(id, dia, marcado).then((naFila) => {
      if (!naFila) enviarPeloServico(id, dia, marcado);
    });
  }

  function enviarPeloServico(id: string, dia: DiaCivil, marcado: boolean) {
    const chave = `${id}:${dia}`;
    const aviso = queridos.get(chave)?.aviso ?? null;
    queridos.set(chave, { id, dia, marcado, parado: false, aviso });
    publicar();
    if (!emAndamento.has(chave)) void enviarVontade(chave);
  }

  const retomar = useRef(() => {});
  retomar.current = () => {
    for (const [chave, { parado }] of queridos) {
      if (!parado && !emAndamento.has(chave)) void enviarVontade(chave);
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

  // A fila andou ou a cópia mudou: a tela lê de novo.
  const revisao = noMac?.revisao;
  useEffect(() => {
    if (revisao !== undefined) void revalidar();
  }, [revisao, revalidar]);

  const notar = useRef((_lidas: LinhasDaRotina) => {});
  notar.current = (lidas) => {
    for (const confirmado of escrita?.recolherConfirmados() ?? []) {
      confirmados.set(`${confirmado.id}:${confirmado.dia}`, confirmado);
    }
    const mudados = mudadosEmOutroLugar(confirmados.values(), lidas.habitos).filter(
      ({ id, dia }) => !queridos.has(`${id}:${dia}`),
    );
    for (const { id, dia } of mudados) {
      const nome = lidas.habitos.find((outro) => outro.id === id)?.nome;
      confirmados.delete(`${id}:${dia}`);
      mudancas.set(`${id}:${dia}`, `Em ${nome}, ${nomeDoDia(dia)} mudou em outro lugar.`);
    }
    if (mudados.length > 0) publicar();
  };
  // A cada desenho: o recibo chega sem a leitura mudar, e sem achar nada isto não publica.
  useEffect(() => {
    if (dados) notar.current(dados);
  });

  // A tela mostra a vontade por cima do que está gravado; a memória só recebe o confirmado.
  const linhas = dados && {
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
  };
  const rotina = linhas && montarRotina(linhas);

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

  // O que parou na fila aparece sempre: a tela mostra o que o serviço tem, e isto diz o resto.
  const paradasNaFila = (noMac?.presas ?? []).map(
    ({ operacao, id, dia, marcado, motivo, podeTentar }): Pendencia => ({
      chave: `${NA_FILA}${operacao}`,
      nome: dados?.habitos.find((outro) => outro.id === id)?.nome ?? "um hábito",
      dia,
      marcado,
      arquivado: arquivado(id),
      podeTentar,
      motivo,
    }),
  );

  async function resolverNaFila(chave: string, escolha: "tentar" | "descartar") {
    try {
      await escrita?.[escolha](chave.slice(NA_FILA.length));
    } catch {
      recusar("A marca mudou. Confira de novo.");
    }
    await revalidar();
  }

  function tentar(chave: string) {
    if (chave.startsWith(NA_FILA)) return void resolverNaFila(chave, "tentar");
    const querido = queridos.get(chave);
    if (querido) marcar(querido.id, querido.dia, querido.marcado);
  }

  /** A pessoa desiste: a pendência some e a tela fica com o que o serviço tem. */
  function descartar(chave: string) {
    if (chave.startsWith(NA_FILA)) return void resolverNaFila(chave, "descartar");
    queridos.delete(chave);
    semRecibo.delete(chave);
    publicar();
    void revalidar();
  }

  function entendi() {
    mudancas.clear();
    publicar();
  }

  return {
    pendencias: { itens: [...paradasNaFila, ...semBotao], tentar, descartar },
    mudancas: { textos: [...mudancas.values()], entendi },
    linhas,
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
