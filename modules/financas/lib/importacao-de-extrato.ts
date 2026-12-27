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
  /** O vínculo com um lançamento sem conta bancária: ele recebe a do extrato. */
  atribuirConta?: boolean;
  categoria: Categoria | null;
}

type Ligacao = Partial<
  Record<"entry_id" | "bill_id" | "payment_id", string> &
    Record<"entry_version" | "bill_version" | "payment_version", number>
>;

/** Por que uma linha ficou depois da reversão. */
type MotivoDeFicar = "alterado" | "fatura" | "outro_extrato";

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

type ArquivoLido = { linhas: readonly LinhaDoExtrato[]; origem: IdentidadeDoOfx | null };

/** Só conta, sem banco: roda antes da transação, para o arquivo não segurar o contador. */
function lerArquivo(pedido: Pedido): ArquivoLido | Impedimento {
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
async function planejar(
  contexto: Contexto,
  pedido: Pedido,
  lido: ArquivoLido | Impedimento,
): Promise<Plano | Impedimento> {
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
    // Aqui só importa se há opção: a escolha é conferida contra todos os candidatos.
    { maximoDeVinculos: 1 },
  );
  const escolhas = new Map(pedido.choices.map((escolha) => [escolha.line, escolha]));
  const numeros = new Set(comparado.linhas.map((linha) => linha.linha));
  if (escolhas.size !== pedido.choices.length || [...escolhas.keys()].some((n) => !numeros.has(n)))
    return escolhaInvalida;

  // O que uma linha deste arquivo reconheceu não se vincula a outra.
  const reconhecidos = new Set(
    comparado.linhas.flatMap((linha) =>
      "registro" in linha && linha.registro ? [linha.registro] : [],
    ),
  );
  const alvos = new Map(
    comparado.vinculos
      .filter((vinculo) => !reconhecidos.has(vinculo.id))
      .map((vinculo) => [vinculo.id, vinculo]),
  );
  const escolhidos = new Set<string>();
  const hoje = diaCivilDe(contexto.agora, contexto.fuso);
  const chave = (dia: string, descricao: string, centavos: number) =>
    JSON.stringify([dia, descricao, centavos]);
  const ocupadas = new Map<string, Set<number>>();
  for (const linha of comparado.guardadas) {
    // Só a linha revertida perde o texto, e estas valem.
    const desta = chave(linha.occurred_on, linha.description ?? "", linha.amount_cents);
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
      ...(acao === "link" && alvo && comparado.semConta.has(alvo.id) && { atribuirConta: true }),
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

/** Só o lançamento que continua sem conta bancária a recebe. */
async function darContaBancaria(
  contexto: Contexto,
  ids: readonly string[],
  conta: Id,
  canal: Canal,
) {
  const efeitos: EfeitoDaGravacao[] = [];
  for (const parte of emPartes(ids)) {
    const mudados = await tabelas(contexto)
      .updateTable("ledger_entries")
      .set({
        account_id: conta,
        version: sql<number>`version + 1`,
        changed_at: contexto.agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "in", parte)
      .where("account_id", "is", null)
      .returning(["owner_id", "id", "version"])
      .execute();
    efeitos.push(...mudados.map((mudado) => efeito("lancamento", mudado, "alteracao")));
  }
  return efeitos;
}

/** A reversão tira a conta bancária que o vínculo deu. */
async function tirarContaBancaria(
  contexto: Contexto,
  ids: readonly string[],
  conta: string,
  canal: Canal,
) {
  const efeitos: EfeitoDaGravacao[] = [];
  for (const parte of emPartes(ids)) {
    const mudados = await tabelas(contexto)
      .updateTable("ledger_entries")
      .set({
        account_id: null,
        version: sql<number>`version + 1`,
        changed_at: contexto.agora,
        changed_channel: canal,
      })
      .where("owner_id", "=", contexto.titular)
      .where("id", "in", parte)
      .where("account_id", "=", conta)
      .returning(["owner_id", "id", "version"])
      .execute();
    efeitos.push(...mudados.map((mudado) => efeito("lancamento", mudado, "alteracao")));
  }
  return efeitos;
}

/** O lançamento de uma baixa que muda leva a versão da conta junto, como na edição à mão. */
async function contasDasBaixas(contexto: Contexto, lancamentos: readonly string[]) {
  const contas: string[] = [];
  for (const parte of emPartes(lancamentos)) {
    const baixas = await tabelas(contexto)
      .selectFrom("bill_payments")
      .select("bill_id")
      .where("owner_id", "=", contexto.titular)
      .where("id", "in", parte)
      .where("undone_at", "is", null)
      .execute();
    contas.push(...baixas.map(({ bill_id }) => bill_id));
  }
  return contas;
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
  // O que não dizia a conta bancária passa a ser desta, na versão seguinte.
  const semConta = plano.linhas.filter((linha) => linha.atribuirConta);
  const atribuidos = await darContaBancaria(
    contexto,
    semConta.map((linha) => linha.alvo?.id as string),
    plano.conta,
    canal,
  );
  efeitos.push(...atribuidos);
  const versaoAtribuida = new Map(atribuidos.map((feito) => [feito.id as string, feito.versao]));
  const contas = await tocarContas(
    contexto,
    [
      ...baixas.map((linha) => linha.alvo?.id as string),
      ...(await contasDasBaixas(contexto, [...versaoAtribuida.keys()])),
    ],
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
    if (linha.acao !== "link" || !linha.alvo) continue;
    ligados.set(linha.numero, {
      entry_id: linha.alvo.id,
      entry_version: versaoAtribuida.get(linha.alvo.id) ?? linha.alvo.versao,
    });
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
            assigned_account: linha.atribuirConta === true,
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

const COLUNAS_DA_REVERSAO = [
  "batch_id",
  "row_number",
  "action",
  "assigned_account",
  "kept_reason",
  "entry_id",
  "entry_version",
  "bill_id",
  "bill_version",
  "payment_id",
  "payment_version",
] as const;

/**
 * As linhas de extratos já revertidos que ficaram por `outro_extrato` e apontam para o que este
 * lote ligou. Revertido o último que segurava, elas saem pela mesma regra das do lote.
 */
async function linhasQueFicaram(contexto: Contexto, lote: Id, lancamentos: readonly string[]) {
  const banco = tabelas(contexto);
  const consulta = (parte: readonly string[]) =>
    banco
      .selectFrom("statement_import_rows")
      .select(COLUNAS_DA_REVERSAO)
      .where("owner_id", "=", contexto.titular)
      .where("batch_id", "!=", lote)
      .where("entry_id", "in", parte)
      .where("reverted_at", "is", null)
      .where("kept_reason", "=", "outro_extrato")
      .execute();
  const achadas: Awaited<ReturnType<typeof consulta>> = [];
  for (const parte of emPartes(lancamentos)) achadas.push(...(await consulta(parte)));
  return achadas;
}

/** Desfaz só o que o lote fez e a pessoa não mudou nem usou depois. */
async function reverter(
  contexto: Contexto,
  lote: Id,
  { versao, canal }: { versao: number; canal: Canal },
) {
  const banco = tabelas(contexto);
  const { titular, agora } = contexto;
  const { account_id: contaDoLote } = await banco
    .selectFrom("statement_import_batches")
    .select("account_id")
    .where("owner_id", "=", titular)
    .where("id", "=", lote)
    .executeTakeFirstOrThrow();
  const doLote = await banco
    .selectFrom("statement_import_rows")
    .select(COLUNAS_DA_REVERSAO)
    .where("owner_id", "=", titular)
    .where("batch_id", "=", lote)
    .where("reverted_at", "is", null)
    .orderBy("row_number")
    .execute();
  // Junto, o que um extrato já revertido deixou só porque outro, como este, ainda segurava.
  const ligadas = doLote.flatMap((linha) =>
    linha.action === "link" && linha.entry_id ? [linha.entry_id] : [],
  );
  const linhas = [...doLote, ...(await linhasQueFicaram(contexto, lote, ligadas))];
  // As linhas em que o lote mudou dinheiro: o resto só ligou.
  const proprias = linhas.filter((linha) => linha.action !== "link" || linha.assigned_account);
  const presentes = (ids: readonly (string | null)[]) => ids.filter((id): id is string => !!id);

  const lancamentos = new Map<string, number>();
  const deOutroExtrato = new Set<string>();
  const deFatura = new Set<string>();
  for (const parte of emPartes(presentes(proprias.map((linha) => linha.entry_id)))) {
    for (const lancamento of await banco
      .selectFrom("ledger_entries")
      .select(["id", "version"])
      .where("owner_id", "=", titular)
      .where("id", "in", parte)
      .where("deleted_at", "is", null)
      .execute())
      lancamentos.set(lancamento.id, lancamento.version);
    // Segura quem é de um extrato que continua valendo.
    for (const { entry_id } of await banco
      .selectFrom("statement_import_rows as linha")
      .innerJoin("statement_import_batches as outro", (junta) =>
        junta
          .onRef("outro.owner_id", "=", "linha.owner_id")
          .onRef("outro.id", "=", "linha.batch_id"),
      )
      .select("linha.entry_id")
      .where("linha.owner_id", "=", titular)
      .where("linha.batch_id", "!=", lote)
      .where("linha.entry_id", "in", parte)
      .where("linha.reverted_at", "is", null)
      .where("outro.reverted_at", "is", null)
      .execute())
      if (entry_id) deOutroExtrato.add(entry_id);
    for (const { ledger_id } of await banco
      .selectFrom("card_payments")
      .select("ledger_id")
      .where("owner_id", "=", titular)
      .where("ledger_id", "in", parte)
      .where("undone_at", "is", null)
      .execute())
      deFatura.add(ledger_id);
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

  // Os números se repetem entre extratos: quem identifica a linha é a posição nesta lista.
  const estado = linhas.map((linha, posicao): EfeitoDoExtrato => {
    const id = linha.entry_id ?? "";
    // O pagamento de fatura que o vínculo encontrou já usava o lançamento: isso não o prende.
    const preso = deOutroExtrato.has(id) || (linha.action !== "link" && deFatura.has(id));
    // Em uso conta como mudado: não sai.
    const atual = preso ? 0 : (lancamentos.get(id) ?? null);
    if (linha.action === "link")
      return linha.assigned_account
        ? {
            linha: posicao,
            tipo: "conta_atribuida",
            versaoCriada: linha.entry_version ?? 0,
            versaoAtual: atual,
          }
        : { linha: posicao, tipo: "vinculada" };
    if (linha.action === "create")
      return {
        linha: posicao,
        tipo: "criada",
        versaoCriada: linha.entry_version ?? 0,
        versaoAtual: atual,
      };
    return {
      linha: posicao,
      tipo: "baixada",
      versaoContaCriada: linha.bill_version ?? 0,
      versaoContaAtual: contas.get(linha.bill_id ?? "") ?? null,
      versaoLancamentoCriada: linha.entry_version ?? 0,
      versaoLancamentoAtual: atual,
      pagamentoAtivo: pagamentos.get(linha.payment_id ?? "") === linha.payment_version,
    };
  });
  const saem: string[] = [];
  const perdemConta: string[] = [];
  const baixasDesfeitas: { conta: string; pagamento: string; lancamento: string }[] = [];
  // Por extrato: as linhas que saem e, por motivo, as que ficam.
  const revertidas = new Map<string, number[]>();
  const mantidas = new Map<MotivoDeFicar, Map<string, number[]>>();
  const juntar = (grupos: Map<string, number[]>, linha: (typeof linhas)[number]) =>
    grupos.set(linha.batch_id, [...(grupos.get(linha.batch_id) ?? []), linha.row_number]);
  for (const { linha: posicao, acao } of planejarReversaoDoExtrato(estado)) {
    const linha = linhas[posicao];
    if (!linha) continue;
    if (acao === "excluir_criado" && linha.entry_id) saem.push(linha.entry_id);
    if (acao === "retirar_conta" && linha.entry_id) perdemConta.push(linha.entry_id);
    if (acao === "desfazer_baixa" && linha.bill_id && linha.payment_id && linha.entry_id)
      baixasDesfeitas.push({
        conta: linha.bill_id,
        pagamento: linha.payment_id,
        lancamento: linha.entry_id,
      });
    // O que a pessoa já tirou ou desfez por conta própria não fica como mantido.
    const id = linha.entry_id ?? "";
    const jaSaiu =
      !lancamentos.has(id) || (linha.action === "pay" && !pagamentos.has(linha.payment_id ?? ""));
    if (acao !== "preservar" || jaSaiu) {
      juntar(revertidas, linha);
      continue;
    }
    const motivo: MotivoDeFicar = deOutroExtrato.has(id)
      ? "outro_extrato"
      : linha.action !== "link" && deFatura.has(id)
        ? "fatura"
        : "alterado";
    // A que já dizia este motivo não muda.
    if (linha.kept_reason !== motivo)
      mantidas.set(motivo, juntar(mantidas.get(motivo) ?? new Map(), linha));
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
  const semConta = await tirarContaBancaria(contexto, perdemConta, contaDoLote, canal);
  efeitos.push(...semConta);
  efeitos.push(
    ...(await tocarContas(
      contexto,
      [
        ...baixasDesfeitas.map((baixa) => baixa.conta),
        ...(await contasDasBaixas(
          contexto,
          semConta.map((feito) => feito.id),
        )),
      ],
      canal,
    )),
  );
  // Sai também o texto e a identidade do banco: nada mais compara com linha revertida.
  for (const [deQual, numeros] of revertidas) {
    for (const parte of emPartes(numeros)) {
      await banco
        .updateTable("statement_import_rows")
        .set({
          reverted_at: agora,
          version: sql<number>`version + 1`,
          kept_reason: null,
          description: null,
          ofx_bank_id: null,
          ofx_branch_id: null,
          ofx_account_id: null,
          ofx_fitid: null,
        })
        .where("owner_id", "=", titular)
        .where("batch_id", "=", deQual)
        .where("row_number", "in", parte)
        .execute();
    }
  }
  for (const [motivo, grupos] of mantidas) {
    for (const [deQual, numeros] of grupos) {
      for (const parte of emPartes(numeros)) {
        await banco
          .updateTable("statement_import_rows")
          .set({ kept_reason: motivo, version: sql<number>`version + 1` })
          .where("owner_id", "=", titular)
          .where("batch_id", "=", deQual)
          .where("row_number", "in", parte)
          .execute();
      }
    }
  }
  await banco
    .updateTable("statement_import_batches")
    .set({ reverted_at: agora, version: versao, changed_at: agora, changed_channel: canal })
    .where("owner_id", "=", titular)
    .where("id", "=", lote)
    .execute();
  await esquecerIdentidade(contexto, contaDoLote);
  return efeitos;
}

/**
 * Importação na conta errada: sem outro extrato valendo com aquela identidade do banco, a conta
 * volta a não ter identidade, e o arquivo certo não fica marcado como divergente.
 */
async function esquecerIdentidade(contexto: Contexto, conta: string) {
  const banco = tabelas(contexto);
  const { titular } = contexto;
  const mapa = await banco
    .selectFrom("statement_import_maps")
    .select(["ofx_bank_id", "ofx_account_id"])
    .where("owner_id", "=", titular)
    .where("account_id", "=", conta)
    .executeTakeFirst();
  if (!mapa?.ofx_bank_id || !mapa.ofx_account_id) return;
  const valendo = await banco
    .selectFrom("statement_import_rows as linha")
    .innerJoin("statement_import_batches as lote", (junta) =>
      junta.onRef("lote.owner_id", "=", "linha.owner_id").onRef("lote.id", "=", "linha.batch_id"),
    )
    .select("linha.row_number")
    .where("linha.owner_id", "=", titular)
    .where("linha.account_id", "=", conta)
    .where("linha.ofx_bank_id", "=", mapa.ofx_bank_id)
    .where("linha.ofx_account_id", "=", mapa.ofx_account_id)
    .where("lote.reverted_at", "is", null)
    .limit(1)
    .executeTakeFirst();
  if (valendo) return;
  await banco
    .updateTable("statement_import_maps")
    .set({
      ofx_bank_id: null,
      ofx_branch_id: null,
      ofx_account_id: null,
      version: sql<number>`version + 1`,
      changed_at: contexto.agora,
    })
    .where("owner_id", "=", titular)
    .where("account_id", "=", conta)
    .execute();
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
    async conferirAntes(_ler: unknown, _gravar: unknown, _id: Id, campos: Campos) {
      return lerArquivo(campos as unknown as Pedido);
    },
    async impedimento(
      contexto: Contexto,
      _id: Id,
      campos: Campos,
      conferido?: unknown,
    ): Promise<Impedimento | null> {
      // Fora do pedido HTTP ninguém leu o arquivo, e o comando é recusado.
      const lido = (conferido ?? recusaDoArquivo) as ArquivoLido | Impedimento;
      const plano = await planejar(contexto, campos as unknown as Pedido, lido);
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
            "kept_reason",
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
              descricao: linha.description ?? "",
              motivo: linha.kept_reason ?? "alterado",
              // Oculto, o número não sai do serviço.
              centavos: preferencia.oculto ? null : linha.amount_cents,
            })),
        };
      }),
    };
  },
  montar: (linhas) => linhas,
};
