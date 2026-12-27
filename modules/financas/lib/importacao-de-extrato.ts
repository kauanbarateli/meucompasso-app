/**
 * Confirmar e reverter o lote do extrato (MC20). O lote é o registro do comando; os lançamentos e
 * as contas que ele toca vão ao diário pelos efeitos depois da gravação (ADR 0138), sempre com o
 * que o banco devolveu.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { type Id, identificador } from "@app/base/identificadores";
import { type DiaCivil, diaCivilDe } from "@app/base/tempo";
import type {
  Campos,
  Canal,
  Consulta,
  Contexto,
  EfeitoDaGravacao,
  Entidade,
  Impedimento,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { contaPedida, type EscolhaDoExtrato, mapaDoExtrato } from "../contrato.ts";
import { type Categoria, recusaDoPagamento } from "../dominio.ts";
import { compararExtrato } from "./conferencia-de-extrato.ts";
import { registrarBaixa } from "./entidades.ts";
import {
  combinaComVinculo,
  type EfeitoDoExtrato,
  type IdentidadeDoOfx,
  LIMITE_DO_EXTRATO,
  type LinhaDoExtrato,
  lerExtratoCsv,
  type MapaDoExtrato,
  planejarReversaoDoExtrato,
} from "./extrato.ts";
import { momento } from "./leitura.ts";
import { lerExtratoOfx, MoedaDoOfxInvalida } from "./ofx.ts";
import { preferenciaDeValores } from "./privacidade.ts";
import { contaBancariaInexistente, contasBancariasDoTitular } from "./razao.ts";
import { tabelas } from "./tabelas.ts";

export const TIPO_DO_LOTE = "lote_extrato";
/** O arquivo em base64 e as escolhas de cada linha. */
export const CORPO_DO_EXTRATO = 4_000_000;
/** Linhas por instrução: longe do limite de parâmetros do banco. */
const POR_INSTRUCAO = 500;
/** Lotes que a consulta devolve, do mais novo ao mais velho. */
const LOTES_NA_CONSULTA = 50;

const emPartes = <T>(lista: readonly T[]) =>
  Array.from({ length: Math.ceil(lista.length / POR_INSTRUCAO) }, (_, parte) =>
    lista.slice(parte * POR_INSTRUCAO, (parte + 1) * POR_INSTRUCAO),
  );

interface Pedido {
  account_id: string;
  format: "csv" | "ofx";
  content: string;
  mapping?: {
    colunas: MapaDoExtrato["colunas"];
    data: MapaDoExtrato["data"];
    decimal: MapaDoExtrato["decimal"];
    sinalPositivo: MapaDoExtrato["sinalPositivo"];
    primeiraLinha: MapaDoExtrato["primeiraLinha"];
    separador?: "," | ";" | "\t" | undefined;
  };
  choices: readonly EscolhaDoExtrato[];
}

interface LinhaAGravar {
  numero: number;
  dia: string;
  descricao: string;
  centavos: number;
  ocorrencia: number;
  fitid: string | null;
  acao: "create" | "link" | "pay";
  alvo?: { id: string; versao: number };
  categoria: Categoria | null;
}

type Ligacao = Partial<
  Record<"entry_id" | "bill_id" | "payment_id", string> &
    Record<"entry_version" | "bill_version" | "payment_version", number>
>;

interface Plano {
  conta: Id;
  mapeamento: Pedido["mapping"] | null;
  /** A identidade do arquivo OFX, em cada linha que tem FITID. */
  origem: IdentidadeDoOfx | null;
  temMapa: boolean;
  /** Primeira importação em OFX nesta conta: a identidade passa a ser a dela. */
  guardarIdentidade: boolean;
  linhas: readonly LinhaAGravar[];
  conhecidas: number;
  erros: number;
  ignoradas: number;
}

const recusaDoArquivo: Impedimento = {
  code: "extrato_invalido",
  message: "Confira o formato e o tamanho do extrato.",
};
const escolhaInvalida: Impedimento = {
  code: "escolha_invalida",
  message: "As escolhas não combinam com o arquivo. Confira a prévia de novo.",
};

function lerArquivo(
  pedido: Pedido,
): { linhas: readonly LinhaDoExtrato[]; origem: IdentidadeDoOfx | null } | Impedimento {
  const bytes = Buffer.from(pedido.content, "base64");
  if (bytes.byteLength > LIMITE_DO_EXTRATO || bytes.toString("base64") !== pedido.content)
    return recusaDoArquivo;
  try {
    if (pedido.format === "ofx") {
      const { linhas, instituicao, agencia, conta } = lerExtratoOfx(bytes);
      return { linhas, origem: { instituicao, agencia, conta } };
    }
    if (!pedido.mapping) return recusaDoArquivo;
    const { separador, ...mapa } = pedido.mapping;
    const lido = lerExtratoCsv(bytes, {
      ...mapa,
      ...(separador === undefined ? {} : { separador }),
    });
    return { linhas: lido.linhas, origem: null };
  } catch (erro) {
    if (erro instanceof MoedaDoOfxInvalida)
      return {
        code: "moeda_ofx_invalida",
        message: "O extrato precisa estar em real brasileiro (BRL).",
      };
    return recusaDoArquivo;
  }
}

/** A prévia é refeita aqui, sob a trava: outro aparelho pode ter importado nesse meio. */
async function planejar(contexto: Contexto, pedido: Pedido): Promise<Plano | Impedimento> {
  const lido = lerArquivo(pedido);
  if (!("linhas" in lido)) return lido;
  const conta = identificador(pedido.account_id);
  const semConta = await contaBancariaInexistente(contexto, [conta]);
  if (semConta) return semConta;
  if ((await preferenciaDeValores(contexto)).oculto)
    return {
      code: "valores_ocultos",
      message: "Mostre os valores para conferir e importar o extrato.",
    };
  const comparado = await compararExtrato(
    contexto,
    conta,
    lido.linhas,
    lido.origem ?? undefined,
    1,
  );
  const escolhas = new Map(pedido.choices.map((escolha) => [escolha.line, escolha]));
  const numeros = new Set(comparado.linhas.map((linha) => linha.linha));
  if (escolhas.size !== pedido.choices.length || [...escolhas.keys()].some((n) => !numeros.has(n)))
    return escolhaInvalida;

  const alvos = new Map(comparado.vinculos.map((vinculo) => [vinculo.id, vinculo]));
  const escolhidos = new Set<string>();
  const hoje = diaCivilDe(contexto.agora, contexto.fuso);
  const chave = (dia: string, descricao: string, centavos: number) =>
    JSON.stringify([dia, descricao, centavos]);
  const ocupadas = new Map<string, Set<number>>();
  for (const linha of comparado.guardadas) {
    const desta = chave(linha.occurred_on, linha.description, linha.amount_cents);
    ocupadas.set(desta, (ocupadas.get(desta) ?? new Set()).add(linha.occurrence));
  }
  const linhas: LinhaAGravar[] = [];
  let conhecidas = 0;
  let erros = 0;
  let ignoradas = 0;
  const fitids = new Map(
    lido.linhas.flatMap((linha) =>
      "fitid" in linha && linha.fitid ? [[linha.linha, linha.fitid] as const] : [],
    ),
  );
  for (const linha of comparado.linhas) {
    const escolha = escolhas.get(linha.linha);
    if ("erro" in linha) {
      if (escolha && escolha.action !== "ignorar") return escolhaInvalida;
      erros++;
      continue;
    }
    // Já importada, inclusive por outro aparelho agora há pouco: a escolha não vale mais.
    if (linha.situacao === "conhecida") {
      conhecidas++;
      continue;
    }
    if (!escolha && linha.situacao === "possivel_vinculo")
      return {
        code: "vinculo_sem_decisao",
        message: "Decida o que fazer com cada provável vínculo antes de importar.",
      };
    if (escolha?.action === "ignorar") {
      ignoradas++;
      continue;
    }
    let acao: LinhaAGravar["acao"] = "create";
    let alvo: LinhaAGravar["alvo"];
    if (escolha?.action === "vincular") {
      const vinculo = alvos.get(escolha.target_id as Id);
      if (
        !vinculo ||
        vinculo.version !== escolha.target_version ||
        !combinaComVinculo(linha, vinculo)
      )
        return {
          code: "vinculo_mudou",
          message: "O que você ia vincular mudou. Confira a prévia de novo.",
        };
      // Cada registro recebe uma linha só.
      if (escolhidos.has(vinculo.id)) return escolhaInvalida;
      escolhidos.add(vinculo.id);
      acao = vinculo.tipo === "lancamento" ? "link" : "pay";
      if (acao === "pay") {
        const recusa = recusaDoPagamento(linha.dia as DiaCivil, hoje);
        if (recusa) return { code: "pagamento_no_futuro", message: recusa };
      }
      alvo = { id: vinculo.id, versao: vinculo.version };
    }
    const desta = chave(linha.dia, linha.descricao, linha.centavos);
    const usadas = ocupadas.get(desta) ?? new Set<number>();
    let ocorrencia = 1;
    while (usadas.has(ocorrencia)) ocorrencia++;
    ocupadas.set(desta, usadas.add(ocorrencia));
    linhas.push({
      numero: linha.linha,
      dia: linha.dia,
      descricao: linha.descricao,
      centavos: linha.centavos,
      ocorrencia,
      fitid: fitids.get(linha.linha) ?? null,
      acao,
      ...(alvo && { alvo }),
      categoria: escolha?.category ?? null,
    });
  }
  if (!linhas.length)
    return conhecidas
      ? {
          code: "extrato_ja_importado",
          message: "Este extrato já foi importado. Nada foi gravado de novo.",
        }
      : { code: "extrato_sem_linhas", message: "Não há linha para importar." };
  return {
    conta,
    mapeamento: pedido.format === "csv" ? pedido.mapping : null,
    origem: lido.origem,
    temMapa: comparado.mapa !== undefined,
    guardarIdentidade: lido.origem !== null && !comparado.mapa?.ofx_bank_id,
    linhas,
    conhecidas,
    erros,
    ignoradas,
  };
}

const efeito = (
  tipo: "lancamento" | "contaapagar",
  linha: { owner_id: string; id: string; version: number },
  mudanca: EfeitoDaGravacao["mudanca"],
): EfeitoDaGravacao => ({
  tipo,
  id: linha.id as Id,
  versao: linha.version,
  titular: linha.owner_id,
  mudanca,
});

/** Sobe a versão das contas cuja baixa o lote registrou ou desfez, para quem as acompanha. */
async function tocarContas(contexto: Contexto, ids: readonly string[], canal: Canal) {
  const efeitos: EfeitoDaGravacao[] = [];
  for (const parte of emPartes(ids)) {
    const contas = await tabelas(contexto)
      .updateTable("bills")
      .set({
        version: sql<number>`version + 1`,
        changed_at: contexto.agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "in", parte)
      .returning(["owner_id", "id", "version"])
      .execute();
    efeitos.push(...contas.map((conta) => efeito("contaapagar", conta, "alteracao")));
  }
  return efeitos;
}

/** Os lançamentos saem como na exclusão pela pessoa: marcados, com a versão adiante. */
async function retirarLancamentos(contexto: Contexto, ids: readonly string[], canal: Canal) {
  const efeitos: EfeitoDaGravacao[] = [];
  for (const parte of emPartes(ids)) {
    const saidos = await tabelas(contexto)
      .updateTable("ledger_entries")
      .set({
        deleted_at: contexto.agora,
        version: sql<number>`version + 1`,
        changed_at: contexto.agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "in", parte)
      .returning(["owner_id", "id", "version"])
      .execute();
    efeitos.push(...saidos.map((saido) => efeito("lancamento", saido, "exclusao")));
  }
  return efeitos;
}

async function gravar(
  contexto: Contexto,
  ids: GeradorDeIds,
  lote: Id,
  plano: Plano,
  { versao, canal }: { versao: number; canal: Canal },
) {
  const banco = tabelas(contexto);
  const { titular, agora } = contexto;
  const efeitos: EfeitoDaGravacao[] = [];
  await banco
    .insertInto("statement_import_batches")
    .values({
      owner_id: titular,
      id: lote,
      account_id: plano.conta,
      version: versao,
      created_at: agora,
      changed_at: agora,
      changed_channel: canal,
      known_rows: plano.conhecidas,
      error_rows: plano.erros,
      ignored_rows: plano.ignoradas,
    })
    .execute();

  /** O que cada linha grava de si: o lançamento, e a conta e o pagamento quando há baixa. */
  const ligados = new Map<number, Ligacao>();

  // Identificador novo a cada confirmação, inclusive depois de reverter e importar de novo.
  const novos = plano.linhas
    .filter((linha) => linha.acao === "create")
    .map((linha) => ({ linha, id: ids.novo() }));
  for (const parte of emPartes(novos)) {
    const criados = await banco
      .insertInto("ledger_entries")
      .values(
        parte.map(({ linha, id }) => ({
          owner_id: titular,
          id,
          version: 1,
          kind: linha.centavos < 0 ? ("saida" as const) : ("entrada" as const),
          amount_cents: Math.abs(linha.centavos),
          occurred_on: linha.dia,
          description: linha.descricao,
          category: linha.categoria,
          account_id: plano.conta,
          destination_id: null,
          origin: "manual" as const,
          created_at: agora,
          changed_at: agora,
          changed_channel: canal,
        })),
      )
      .returning(["owner_id", "id", "version"])
      .execute();
    efeitos.push(...criados.map((criado) => efeito("lancamento", criado, "criacao")));
  }
  for (const { linha, id } of novos) ligados.set(linha.numero, { entry_id: id, entry_version: 1 });

  const baixas = plano.linhas.filter((linha) => linha.acao === "pay");
  for (const linha of baixas) {
    const conta = linha.alvo?.id as Id;
    const baixa = await registrarBaixa(contexto, ids, conta, {
      paid_on: linha.dia,
      account_id: plano.conta,
      category: linha.categoria,
      canal,
    });
    // Só conta em aberto é oferecida, e a trava do titular segura o que se leu.
    if (!baixa) throw new Error("A conta já tinha uma baixa.");
    efeitos.push(efeito("lancamento", baixa.lancamento, "criacao"));
    ligados.set(linha.numero, {
      bill_id: conta,
      payment_id: baixa.pagamento.id,
      payment_version: baixa.pagamento.version,
      entry_id: baixa.lancamento.id,
      entry_version: baixa.lancamento.version,
    });
  }
  const contas = await tocarContas(
    contexto,
    baixas.map((linha) => linha.alvo?.id as string),
    canal,
  );
  efeitos.push(...contas);
  const versaoDaConta = new Map(contas.map((conta) => [conta.id as string, conta.versao]));
  for (const linha of baixas) {
    const ligado = ligados.get(linha.numero);
    const versaoNova = versaoDaConta.get(linha.alvo?.id as string);
    if (ligado && versaoNova) ligado.bill_version = versaoNova;
  }
  for (const linha of plano.linhas) {
    if (linha.acao === "link" && linha.alvo)
      ligados.set(linha.numero, { entry_id: linha.alvo.id, entry_version: linha.alvo.versao });
  }

  for (const parte of emPartes(plano.linhas)) {
    await banco
      .insertInto("statement_import_rows")
      .values(
        parte.map((linha) => {
          const ligado: Ligacao = ligados.get(linha.numero) ?? {};
          const origem = linha.fitid ? plano.origem : null;
          return {
            owner_id: titular,
            batch_id: lote,
            account_id: plano.conta,
            row_number: linha.numero,
            occurred_on: linha.dia,
            description: linha.descricao,
            amount_cents: linha.centavos,
            occurrence: linha.ocorrencia,
            action: linha.acao,
            entry_id: ligado.entry_id ?? null,
            entry_version: ligado.entry_version ?? null,
            bill_id: ligado.bill_id ?? null,
            bill_version: ligado.bill_version ?? null,
            payment_id: ligado.payment_id ?? null,
            payment_version: ligado.payment_version ?? null,
            ofx_bank_id: origem?.instituicao ?? null,
            ofx_branch_id: origem?.agencia ?? null,
            ofx_account_id: origem?.conta ?? null,
            ofx_fitid: origem ? linha.fitid : null,
          };
        }),
      )
      .execute();
  }

  // As colunas do CSV e a identidade do banco ficam com a conta bancária.
  const identidade =
    plano.guardarIdentidade && plano.origem
      ? {
          ofx_bank_id: plano.origem.instituicao,
          ofx_branch_id: plano.origem.agencia,
          ofx_account_id: plano.origem.conta,
        }
      : {};
  if (!plano.temMapa) {
    await banco
      .insertInto("statement_import_maps")
      .values({
        owner_id: titular,
        account_id: plano.conta,
        mapping: plano.mapeamento ?? {},
        changed_at: agora,
        ...identidade,
      })
      .execute();
  } else if (plano.mapeamento || plano.guardarIdentidade) {
    await banco
      .updateTable("statement_import_maps")
      .set({
        ...(plano.mapeamento && { mapping: plano.mapeamento }),
        ...identidade,
        version: sql<number>`version + 1`,
        changed_at: agora,
      })
      .where("owner_id", "=", titular)
      .where("account_id", "=", plano.conta)
      .execute();
  }
  return efeitos;
}

/** Desfaz só o que o lote fez e a pessoa não mudou nem usou depois. */
async function reverter(
  contexto: Contexto,
  lote: Id,
  { versao, canal }: { versao: number; canal: Canal },
) {
  const banco = tabelas(contexto);
  const { titular, agora } = contexto;
  const linhas = await banco
    .selectFrom("statement_import_rows")
    .select([
      "row_number",
      "action",
      "entry_id",
      "entry_version",
      "bill_id",
      "bill_version",
      "payment_id",
      "payment_version",
    ])
    .where("owner_id", "=", titular)
    .where("batch_id", "=", lote)
    .where("reverted_at", "is", null)
    .orderBy("row_number")
    .execute();
  const proprias = linhas.filter((linha) => linha.action !== "link");
  const presentes = (ids: readonly (string | null)[]) => ids.filter((id): id is string => !!id);

  const lancamentos = new Map<string, number>();
  const usados = new Set<string>();
  for (const parte of emPartes(presentes(proprias.map((linha) => linha.entry_id)))) {
    for (const lancamento of await banco
      .selectFrom("ledger_entries")
      .select(["id", "version"])
      .where("owner_id", "=", titular)
      .where("id", "in", parte)
      .where("deleted_at", "is", null)
      .execute())
      lancamentos.set(lancamento.id, lancamento.version);
    // Outro lote vinculou uma linha a ele, ou um pagamento de fatura o usa.
    for (const { entry_id } of await banco
      .selectFrom("statement_import_rows")
      .select("entry_id")
      .where("owner_id", "=", titular)
      .where("batch_id", "!=", lote)
      .where("entry_id", "in", parte)
      .where("reverted_at", "is", null)
      .execute())
      if (entry_id) usados.add(entry_id);
    for (const { ledger_id } of await banco
      .selectFrom("card_payments")
      .select("ledger_id")
      .where("owner_id", "=", titular)
      .where("ledger_id", "in", parte)
      .where("undone_at", "is", null)
      .execute())
      usados.add(ledger_id);
  }
  const contas = new Map<string, number>();
  for (const parte of emPartes(presentes(linhas.map((linha) => linha.bill_id)))) {
    for (const conta of await banco
      .selectFrom("bills")
      .select(["id", "version"])
      .where("owner_id", "=", titular)
      .where("id", "in", parte)
      .where("deleted_at", "is", null)
      .execute())
      contas.set(conta.id, conta.version);
  }
  const pagamentos = new Map<string, number>();
  for (const parte of emPartes(presentes(linhas.map((linha) => linha.payment_id)))) {
    for (const pagamento of await banco
      .selectFrom("bill_payments")
      .select(["id", "version"])
      .where("owner_id", "=", titular)
      .where("id", "in", parte)
      .where("undone_at", "is", null)
      .execute())
      pagamentos.set(pagamento.id, pagamento.version);
  }

  const estado = linhas.map((linha): EfeitoDoExtrato => {
    if (linha.action === "link") return { linha: linha.row_number, tipo: "vinculada" };
    const id = linha.entry_id ?? "";
    // Em uso conta como mudado: não sai.
    const atual = usados.has(id) ? 0 : (lancamentos.get(id) ?? null);
    if (linha.action === "create")
      return {
        linha: linha.row_number,
        tipo: "criada",
        versaoCriada: linha.entry_version ?? 0,
        versaoAtual: atual,
      };
    return {
      linha: linha.row_number,
      tipo: "baixada",
      versaoContaCriada: linha.bill_version ?? 0,
      versaoContaAtual: contas.get(linha.bill_id ?? "") ?? null,
      versaoLancamentoCriada: linha.entry_version ?? 0,
      versaoLancamentoAtual: atual,
      pagamentoAtivo: pagamentos.get(linha.payment_id ?? "") === linha.payment_version,
    };
  });
  const porNumero = new Map(linhas.map((linha) => [linha.row_number, linha]));
  const saem: string[] = [];
  const baixasDesfeitas: { conta: string; pagamento: string; lancamento: string }[] = [];
  const revertidas: number[] = [];
  for (const { linha: numero, acao } of planejarReversaoDoExtrato(estado)) {
    const linha = porNumero.get(numero);
    if (!linha) continue;
    if (acao === "excluir_criado" && linha.entry_id) saem.push(linha.entry_id);
    if (acao === "desfazer_baixa" && linha.bill_id && linha.payment_id && linha.entry_id)
      baixasDesfeitas.push({
        conta: linha.bill_id,
        pagamento: linha.payment_id,
        lancamento: linha.entry_id,
      });
    // O que a pessoa já tirou ou desfez por conta própria não fica como mantido.
    const jaSaiu =
      !lancamentos.has(linha.entry_id ?? "") ||
      (linha.action === "pay" && !pagamentos.has(linha.payment_id ?? ""));
    if (acao !== "preservar" || jaSaiu) revertidas.push(numero);
  }

  const efeitos = await retirarLancamentos(
    contexto,
    [...saem, ...baixasDesfeitas.map((baixa) => baixa.lancamento)],
    canal,
  );
  for (const parte of emPartes(baixasDesfeitas.map((baixa) => baixa.pagamento))) {
    await banco
      .updateTable("bill_payments")
      .set({ undone_at: agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", titular)
      .where("id", "in", parte)
      .execute();
  }
  efeitos.push(
    ...(await tocarContas(
      contexto,
      baixasDesfeitas.map((baixa) => baixa.conta),
      canal,
    )),
  );
  for (const parte of emPartes(revertidas)) {
    await banco
      .updateTable("statement_import_rows")
      .set({ reverted_at: agora, version: sql<number>`version + 1` })
      .where("owner_id", "=", titular)
      .where("batch_id", "=", lote)
      .where("row_number", "in", parte)
      .execute();
  }
  await banco
    .updateTable("statement_import_batches")
    .set({ reverted_at: agora, version: versao, changed_at: agora, changed_channel: canal })
    .where("owner_id", "=", titular)
    .where("id", "=", lote)
    .execute();
  return efeitos;
}

/** O lote como registro do caminho de comandos: criar confirma, editar reverte. */
export function importacaoDeExtrato(ids: GeradorDeIds) {
  // Um comando por contexto: o que se planejou e o que a gravação fez vivem só na transação dele.
  const planos = new WeakMap<Contexto, Plano>();
  const feitos = new WeakMap<Contexto, readonly EfeitoDaGravacao[]>();

  const lote: Entidade = {
    tipo: TIPO_DO_LOTE,
    async ler(contexto, id) {
      const lido = await tabelas(contexto)
        .selectFrom("statement_import_batches")
        .select(["version", "reverted_at", "changed_at", "changed_channel"])
        .where("owner_id", "=", contexto.titular)
        .where("id", "=", id)
        .executeTakeFirst();
      if (!lido) return null;
      return {
        versao: lido.version,
        campos: { reverted: lido.reverted_at !== null },
        alteradoEm: momento(lido.changed_at),
        canal: lido.changed_channel,
      };
    },
    async inserir(contexto, id, alteracao) {
      const plano = planos.get(contexto);
      if (!plano) throw new Error("Importação sem plano.");
      feitos.set(contexto, await gravar(contexto, ids, id, plano, alteracao));
    },
    async atualizar(contexto, id, alteracao) {
      feitos.set(contexto, await reverter(contexto, id, alteracao));
    },
    async remover() {
      throw new Error("O lote do extrato não se exclui: reverte-se.");
    },
  };

  return {
    lote,
    async impedimento(contexto: Contexto, _id: Id, campos: Campos): Promise<Impedimento | null> {
      const plano = await planejar(contexto, campos as unknown as Pedido);
      if (!("linhas" in plano)) return plano;
      planos.set(contexto, plano);
      return null;
    },
    async efeitos(contexto: Contexto) {
      return feitos.get(contexto) ?? [];
    },
  };
}

/** Os lotes de uma conta bancária, com as contagens que o recibo não diz. */
export const importacoesDaConta: Consulta<{ id: string }, unknown> = {
  soNoAplicativo: true,
  capacidadeDoAplicativo: "financas.ler",
  entrada: contaPedida,
  async carregar(contexto, { id }) {
    const banco = tabelas(contexto);
    const { titular } = contexto;
    if (!(await contasBancariasDoTitular(contexto, id as Id)).length) return null;
    const preferencia = await preferenciaDeValores(contexto);
    const mapa = await banco
      .selectFrom("statement_import_maps")
      .select("mapping")
      .where("owner_id", "=", titular)
      .where("account_id", "=", id)
      .executeTakeFirst();
    const lotes = await banco
      .selectFrom("statement_import_batches")
      .select([
        "id",
        "version",
        "created_at",
        "reverted_at",
        "known_rows",
        "error_rows",
        "ignored_rows",
      ])
      .where("owner_id", "=", titular)
      .where("account_id", "=", id)
      .orderBy("created_at", "desc")
      .orderBy("id", "desc")
      .limit(LOTES_NA_CONSULTA)
      .execute();
    const doLote = lotes.map((lote) => lote.id);
    const totais = doLote.length
      ? await banco
          .selectFrom("statement_import_rows")
          .select([
            "batch_id",
            "action",
            sql<boolean>`reverted_at IS NOT NULL`.as("desfeita"),
            sql<number>`count(*)::int`.as("total"),
          ])
          .where("owner_id", "=", titular)
          .where("batch_id", "in", doLote)
          .groupBy(["batch_id", "action", sql`reverted_at IS NOT NULL`])
          .execute()
      : [];
    const revertidos = lotes.filter((lote) => lote.reverted_at !== null).map((lote) => lote.id);
    const mantidas = revertidos.length
      ? await banco
          .selectFrom("statement_import_rows")
          .select([
            "batch_id",
            "row_number",
            sql<string>`occurred_on::text`.as("occurred_on"),
            "description",
            "amount_cents",
          ])
          .where("owner_id", "=", titular)
          .where("batch_id", "in", revertidos)
          .where("reverted_at", "is", null)
          .orderBy("row_number")
          .execute()
      : [];
    return {
      ...preferencia,
      formato: mapaDoExtrato.safeParse(mapa?.mapping).data ?? null,
      lotes: lotes.map((lote) => {
        const somar = (quais: (total: (typeof totais)[number]) => boolean) =>
          totais
            .filter((total) => total.batch_id === lote.id && quais(total))
            .reduce((soma, { total }) => soma + total, 0);
        return {
          id: lote.id,
          version: lote.version,
          criadoEm: momento(lote.created_at),
          revertido: lote.reverted_at !== null,
          gravados: somar(({ action }) => action === "create"),
          vinculados: somar(({ action }) => action !== "create"),
          baixas: somar(({ action }) => action === "pay"),
          conhecidos: lote.known_rows,
          erros: lote.error_rows,
          ignorados: lote.ignored_rows,
          desfeitos: somar(({ desfeita }) => desfeita),
          mantidos: mantidas
            .filter((linha) => linha.batch_id === lote.id)
            .map((linha) => ({
              linha: linha.row_number,
              dia: linha.occurred_on,
              descricao: linha.description,
              // Oculto, o número não sai do serviço.
              centavos: preferencia.oculto ? null : linha.amount_cents,
            })),
        };
      }),
    };
  },
  montar: (linhas) => linhas,
};
