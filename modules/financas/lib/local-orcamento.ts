/**
 * Orçamento do mês, metas, aportes e os gastos por período no app sem conta, com as regras de
 * `entidades-de-orcamento.ts`, `consultas-de-orcamento.ts` e `consultas-de-gastos.ts`. Com os
 * valores ocultos, nenhum número é somado nem sai.
 */
import { somar } from "@app/base/dinheiro";
import type { Id } from "@app/base/identificadores";
import type { DiaCivil } from "@app/base/tempo";
import type {
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  Impedimento,
  LeituraDaArea,
} from "@app/sync/area";
import {
  aporteNovo,
  diaPedido,
  mesPedido,
  metaEditada,
  metaNova,
  orcamentoEditado,
  orcamentoNovo,
  periodoPedido,
  restauracao,
  semEntrada,
} from "../contrato.ts";
import {
  calcularOrcamento,
  gastosDoPeriodo,
  gastosPorCategoria,
  janelasDeGasto,
  limitesDoMes,
  type Periodo,
  progressoDaMeta,
  type Soma,
  somarMeses,
} from "../dominio.ts";
import {
  type CamposDaMeta,
  type CamposDoAporte,
  type CamposDoOrcamento,
  gravado,
  gravar,
  hojeDe,
  marcas,
  momentoDe,
  mudar,
  nascimento,
  preferenciaDeValores,
  TIPOS,
  todos,
} from "./local-base.ts";
import { gastosDosCartoes, lancamentosDeFatura } from "./local-cartao.ts";
import { lancamentos, sigilosos } from "./local-razao.ts";

/** As saídas que valem, com o dia do pagamento entre `de` e `ate`. */
function saidas(leitura: LeituraDaArea, de: DiaCivil, ate: DiaCivil) {
  // O pagamento de fatura entra pelas partes dele, com as categorias das compras.
  const deFatura = lancamentosDeFatura(leitura);
  return lancamentos(leitura, { de, ate }).filter((l) => l.tipo === "saida" && !deFatura.has(l.id));
}

/** Uma linha por dia e categoria, por mais lançamentos que haja. */
export function somasPorDia(
  leitura: LeituraDaArea,
  de: DiaCivil,
  ate: DiaCivil,
  hoje: DiaCivil,
): Soma[] {
  const diretas = new Map<string, Soma>();
  for (const { dia, categoria, valor } of saidas(leitura, de, ate)) {
    const chave = `${dia} ${categoria}`;
    const somado = diretas.get(chave)?.valor ?? 0;
    diretas.set(chave, { dia, categoria, valor: somar([somado, valor]) } as Soma);
  }
  // Uma soma só: o que vem dos cartões entra na mesma lista.
  return [...diretas.values(), ...gastosDosCartoes(leitura, de, ate, hoje)];
}

/** O que se pagou no mês até hoje, por categoria, pela mesma soma dos gastos. */
export function gastosDoMes(leitura: LeituraDaArea, mes: string, hoje: DiaCivil) {
  const { de, ate } = limitesDoMes(mes);
  const fim = ate < hoje ? ate : hoje;
  return gastosPorCategoria(de > fim ? [] : somasPorDia(leitura, de, fim, hoje), de, fim);
}

const gastos: ConsultaLocal<{ periodo: Periodo }, unknown> = {
  entrada: periodoPedido,
  carregar(leitura, { periodo }, momento) {
    const hoje = hojeDe(momento);
    const preferencia = preferenciaDeValores(leitura);
    // Oculto, nada é somado: a forma das barras também revelaria.
    if (preferencia.oculto) return { ...preferencia, hoje, periodo, gastos: null };
    const somas = somasPorDia(leitura, janelasDeGasto(periodo, hoje).anteriorDe, hoje, hoje);
    return { ...preferencia, hoje, periodo, gastos: gastosDoPeriodo(periodo, hoje, somas) };
  },
  montar: (lidos) => lidos,
};

const gastosDeUmDia: ConsultaLocal<{ dia: string }, unknown> = {
  entrada: diaPedido,
  carregar(leitura, { dia }, momento) {
    const hoje = hojeDe(momento);
    const preferencia = preferenciaDeValores(leitura);
    const pedido = dia as DiaCivil;
    // Previsto não é gasto: dia que não chegou vem vazio.
    const vale = !preferencia.oculto && pedido <= hoje;
    const diretos = vale
      ? saidas(leitura, pedido, pedido)
          .sort((a, b) => b.valor - a.valor || a.id.localeCompare(b.id))
          .map(({ id, descricao, categoria, valor }) => ({ id, descricao, categoria, valor }))
      : [];
    const dosCartoes = vale ? gastosDosCartoes(leitura, pedido, pedido, hoje) : [];
    return {
      ...preferencia,
      dia,
      lancamentos: [
        ...diretos,
        ...dosCartoes.map(({ id, descricao, categoria, valor }) => ({
          id,
          descricao,
          categoria,
          valor,
        })),
      ].sort((a, b) => b.valor - a.valor),
    };
  },
  montar: (lidos) => lidos,
};

const orcamentoDoMesGravado = (leitura: LeituraDaArea, mes: string) =>
  todos<CamposDoOrcamento>(leitura, TIPOS.orcamento).find(({ month }) => month === mes);

const orcamentoDoMes: ConsultaLocal<{ mes?: string | undefined }, unknown> = {
  entrada: mesPedido,
  carregar(leitura, entrada, momento) {
    const hoje = hojeDe(momento);
    const mes = entrada.mes ?? hoje.slice(0, 7);
    const preferencia = preferenciaDeValores(leitura);
    const { fuso } = momento;
    if (preferencia.oculto) return { ...preferencia, hoje, fuso, mes, orcamento: null };
    const deste = orcamentoDoMesGravado(leitura, mes);
    const limites = deste?.limits ?? {};
    return {
      ...preferencia,
      hoje,
      fuso,
      mes,
      orcamento: {
        registro: deste ? { id: deste.id, version: deste.version } : null,
        limites,
        anterior: orcamentoDoMesGravado(leitura, somarMeses(mes, -1))?.limits ?? {},
        ...calcularOrcamento(limites, gastosDoMes(leitura, mes, hoje)),
      },
    };
  },
  montar: (lidos) => lidos,
};

const metasDaConta: ConsultaLocal<object, unknown> = {
  entrada: semEntrada,
  carregar(leitura, _entrada, momento) {
    const hoje = hojeDe(momento);
    const preferencia = preferenciaDeValores(leitura);
    if (preferencia.oculto) return { ...preferencia, hoje, metas: [] };
    const metas = todos<CamposDaMeta>(leitura, TIPOS.meta)
      .filter((meta) => meta.deleted_at === null)
      .sort((a, b) => a.due_on.localeCompare(b.due_on) || a.id.localeCompare(b.id));
    const aportes = todos<CamposDoAporte>(leitura, TIPOS.aporte)
      .filter((aporte) => aporte.deleted_at === null)
      .sort((a, b) => b.contributed_on.localeCompare(a.contributed_on) || a.id.localeCompare(b.id));
    return {
      ...preferencia,
      hoje,
      metas: metas.map((meta) => {
        const dela = aportes.filter(({ goal_id }) => goal_id === meta.id);
        return {
          id: meta.id,
          version: meta.version,
          nome: meta.name,
          alvo: meta.target_cents,
          prazo: meta.due_on,
          ...progressoDaMeta(
            meta.target_cents,
            dela.map(({ amount_cents }) => amount_cents),
          ),
          aportes: dela.map((aporte) => ({
            id: aporte.id,
            version: aporte.version,
            valor: aporte.amount_cents,
            dia: aporte.contributed_on,
          })),
        };
      }),
    };
  },
  montar: (lidos) => lidos,
};

const orcamento: EntidadeLocal = {
  tipo: TIPOS.orcamento,
  ler(leitura, id) {
    const lido = gravado<CamposDoOrcamento>(leitura, TIPOS.orcamento, id);
    if (!lido) return null;
    return {
      versao: lido.version,
      campos: { month: lido.month, limits: lido.limits },
      alteradoEm: momentoDe(lido.changed_at),
      canal: lido.changed_channel,
    };
  },
  inserir(escrita, id, alteracao) {
    gravar(escrita, TIPOS.orcamento, id, alteracao.versao, {
      ...alteracao.campos,
      ...nascimento(alteracao),
    });
  },
  atualizar(escrita, id, alteracao) {
    mudar(
      escrita,
      TIPOS.orcamento,
      id,
      { ...alteracao.campos, ...marcas(alteracao) },
      alteracao.versao,
    );
  },
  remover() {
    throw new Error("O orçamento não se exclui: ficam os limites vazios.");
  },
};

/** Um orçamento por mês. */
function impedimentoDoOrcamentoNovo(
  leitura: LeituraDaArea,
  _id: Id,
  campos: Readonly<Record<string, unknown>>,
): Impedimento | null {
  return orcamentoDoMesGravado(leitura, campos.month as string)
    ? {
        code: "orcamento_do_mes_ja_existe",
        message: "Este mês já ganhou limites. Feche, confira e salve de novo.",
      }
    : null;
}

interface Apagavel {
  changed_at: string;
  changed_channel: string;
  deleted_at: string | null;
}

/** Meta e aporte saem para as Excluídas e voltam de lá. */
function apagavel<T extends Apagavel>(
  tipo: string,
  campos: (linha: T) => Record<string, unknown>,
  atualizar: EntidadeLocal["atualizar"],
) {
  const entidade: EntidadeLocal = {
    tipo,
    ler(leitura, id) {
      const lida = gravado<T>(leitura, tipo, id);
      if (!lida || lida.deleted_at !== null) return null;
      return {
        versao: lida.version,
        campos: campos(lida),
        alteradoEm: momentoDe(lida.changed_at),
        canal: lida.changed_channel,
      };
    },
    inserir(escrita, id, alteracao) {
      gravar(escrita, tipo, id, alteracao.versao, {
        ...alteracao.campos,
        deleted_at: null,
        ...nascimento(alteracao),
      });
    },
    atualizar,
    remover(escrita, id, alteracao) {
      mudar<Apagavel>(escrita, tipo, id, { deleted_at: alteracao.agora });
    },
  };
  const paraRestaurar: EntidadeLocal = {
    ...entidade,
    ler(leitura, id) {
      const lida = gravado<T>(leitura, tipo, id);
      if (!lida) return null;
      return {
        versao: lida.version,
        campos: { deleted: lida.deleted_at !== null },
        alteradoEm: momentoDe(lida.changed_at),
        canal: lida.changed_channel,
      };
    },
    atualizar(escrita, id, alteracao) {
      mudar<Apagavel>(
        escrita,
        tipo,
        id,
        { deleted_at: null, ...marcas(alteracao) },
        alteracao.versao,
      );
    },
  };
  return { entidade, paraRestaurar };
}

const meta = apagavel<CamposDaMeta>(
  TIPOS.meta,
  ({ name, target_cents, due_on }) => ({ name, target_cents, due_on }),
  (escrita, id, alteracao) => {
    mudar(escrita, TIPOS.meta, id, { ...alteracao.campos, ...marcas(alteracao) }, alteracao.versao);
  },
);

const aporte = apagavel<CamposDoAporte>(
  TIPOS.aporte,
  ({ goal_id, amount_cents, contributed_on }) => ({ goal_id, amount_cents, contributed_on }),
  () => {
    throw new Error("Aporte não se edita: exclui-se e registra-se de novo.");
  },
);

/** A meta citada tem de existir, o dia já ter chegado. */
const impedimentoDoAporte: NonNullable<ComandoLocal["impedimento"]> = (
  leitura,
  _id,
  campos,
  momento,
) => {
  const lida = gravado<CamposDaMeta>(leitura, TIPOS.meta, campos.goal_id as string);
  if (!lida || lida.deleted_at !== null) {
    return { code: "meta_indisponivel", message: "Esta meta não está disponível." };
  }
  if ((campos.contributed_on as DiaCivil) > hojeDe(momento)) {
    return { code: "aporte_no_futuro", message: "A data do aporte não pode ser no futuro." };
  }
  return null;
};

export const consultasDoOrcamento = {
  gastosDoPeriodo: gastos,
  gastosDoDia: gastosDeUmDia,
  orcamentoDoMes,
  metasDaConta,
};

export const comandosDoOrcamento: Record<string, ComandoLocal> = {
  criarOrcamento: {
    operacao: "criar",
    entidade: orcamento,
    campos: orcamentoNovo,
    sigilosos,
    impedimento: impedimentoDoOrcamentoNovo,
  },
  editarOrcamento: {
    operacao: "editar",
    entidade: orcamento,
    campos: orcamentoEditado,
    sigilosos,
  },
  criarMeta: { operacao: "criar", entidade: meta.entidade, campos: metaNova, sigilosos },
  editarMeta: { operacao: "editar", entidade: meta.entidade, campos: metaEditada, sigilosos },
  excluirMeta: { operacao: "excluir", entidade: meta.entidade },
  restaurarMeta: { operacao: "editar", entidade: meta.paraRestaurar, campos: restauracao },
  registrarAporte: {
    operacao: "criar",
    entidade: aporte.entidade,
    campos: aporteNovo,
    sigilosos,
    impedimento: impedimentoDoAporte,
  },
  excluirAporte: { operacao: "excluir", entidade: aporte.entidade },
  restaurarAporte: { operacao: "editar", entidade: aporte.paraRestaurar, campos: restauracao },
};
