import type { DiaCivil } from "@app/base/tempo";
import { FalhaDeDados } from "@app/cliente/dados";
import { useCliente } from "@app/cliente/interface";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { respostaMesDaAgenda } from "../contrato.ts";
import { passaNaMascara, useMascaraDoFiltro } from "./mascara-filtro.ts";
import { normalizarHorarios, type Semana } from "./semana.ts";

type MesLido = z.infer<typeof respostaMesDaAgenda>;
type Periodo = Pick<Semana, "starts_on" | "ends_before" | "time_zone" | "occurrences" | "limited">;

/** A conta, o mês (`AAAA-MM`) e a versão do filtro em que uma leitura vale. */
export interface PedidoDoMes {
  conta: string;
  mes: string | undefined;
  versao: number | undefined;
}
export type MesGuardado = PedidoDoMes & { dados: MesLido };

/** O que da leitura guardada ainda serve. O que não serve fica ausente, nunca vira lista vazia. */
export function periodosDaTela(
  guardado: MesGuardado | undefined,
  pedido: PedidoDoMes,
  mascara: Parameters<typeof passaNaMascara>[0] | null,
): { mes?: Periodo; hoje?: Periodo } {
  if (guardado?.conta !== pedido.conta || guardado.versao !== pedido.versao) return {};
  const naTela = ({ occurrences, ...periodo }: MesLido["hoje"]): Periodo => {
    const horarios = normalizarHorarios(occurrences, periodo.time_zone);
    return {
      ...periodo,
      occurrences: mascara ? horarios.filter((item) => passaNaMascara(mascara, item)) : horarios,
    };
  };
  const { mes, hoje } = guardado.dados;
  // Hoje não depende do mês na tela: continua servindo enquanto o outro mês chega.
  return { ...(mes && guardado.mes === pedido.mes && { mes: naTela(mes) }), hoje: naTela(hoje) };
}

/** O complemento de `resumoDaAgenda`: o mês inteiro do dia escolhido e o dia de hoje. */
export function usePeriodosDaAgenda(semana: Semana | undefined, dia: DiaCivil | null | undefined) {
  const { dados: porta } = useCliente();
  const mascara = useMascaraDoFiltro(porta.conta);
  const mes = dia?.slice(0, 7);
  const [guardado, setGuardado] = useState<MesGuardado>();

  // A semana é um objeto novo a cada releitura (salvar, retomar, filtrar): o mês a acompanha.
  useEffect(() => {
    if (!semana || !mes) return;
    const pedido = { conta: porta.conta, mes, versao: semana.google?.version };
    let vigente = true;
    void porta
      .consultar("mesDaAgenda", { date: `${mes}-01` })
      .then((resposta) => {
        const lido = respostaMesDaAgenda.safeParse(resposta);
        if (vigente) setGuardado(lido.success ? { ...pedido, dados: lido.data } : undefined);
      })
      .catch((erro: unknown) => {
        // Sem resposta, fica o que já foi lido; sem permissão, não.
        if (vigente && erro instanceof FalhaDeDados && erro.codigo === "sem_permissao")
          setGuardado(undefined);
      });
    return () => {
      vigente = false;
    };
  }, [porta, semana, mes]);

  return periodosDaTela(
    guardado,
    { conta: porta.conta, mes, versao: semana?.google?.version },
    mascara,
  );
}
