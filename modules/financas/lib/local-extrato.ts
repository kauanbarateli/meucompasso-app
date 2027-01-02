/**
 * Importação de extrato no app sem conta, com as regras de `conferencia-de-extrato.ts` e
 * `importacao-de-extrato.ts`: a prévia confere sem gravar, confirmar grava o lote inteiro numa
 * gravação só e reverter desfaz só o que ele criou e ninguém mudou depois.
 */
import type { GeradorDeIds } from "@app/base/gerador-de-ids";
import { diaCivil } from "@app/base/tempo";
import type {
  AlteracaoDaArea,
  ComandoLocal,
  ConsultaLocal,
  EntidadeLocal,
  EscritaDaArea,
  Impedimento,
  LeituraDaArea,
  Momento,
} from "@app/sync/area";
import type { RegistroLocal } from "@app/sync/motor";
import { z } from "zod";
import {
  contaPedida,
  type EscolhaDoExtrato,
  extratoImportado,
  extratoRevertido,
  mapaDoExtrato,
  type OrigemDoVinculo,
} from "../contrato.ts";
import { type Categoria, recusaDoPagamento } from "../dominio.ts";
import {
  combinaComVinculo,
  type EfeitoDoExtrato,
  type IdentidadeDoOfx,
  LIMITE_DO_EXTRATO,
  type LinhaDoExtrato,
  lerExtratoCsv,
  type MapaDoExtrato,
  type PossivelVinculo,
  planejarReversaoDoExtrato,
  preverExtrato,
} from "./extrato.ts";
import {
  type CamposDaContaAPagar,
  type CamposDoLancamento,
  type CamposDoLote,
  type CamposDoMapa,
  type CamposDoPagamento,
  gravado,
  gravar,
  hojeDe,
  type Linha,
  type LinhaDoLote,
  marcas,
  momentoDe,
  mudar,
  nascimento,
  preferenciaDeValores,
  TIPOS,
  todos,
} from "./local-base.ts";
import { lancamentosDeFatura } from "./local-cartao.ts";
import { contasAPagar, registrarBaixa } from "./local-contas.ts";
import { contaBancariaInexistente, type LancamentoLocal, lancamentos } from "./local-razao.ts";
import { lerExtratoOfx, MoedaDoOfxInvalida } from "./ofx.ts";

/** Quantas opções a prévia mostra para cada provável vínculo, como no serviço. */
const OPCOES_DA_PREVIA = { maximoNoDia: 20, maximoDeVinculos: 5 };
const LOTES_NA_CONSULTA = 50;
/**
 * A ponte do app leva no máximo 1 MiB por gravação. A importação vale inteira numa gravação só:
 * a que não cabe é recusada antes, com folga para o recibo e para reverter.
 */
export const LIMITE_DA_GRAVACAO = 900_000;

const FORMATO_INVALIDO = "Confira o formato e o tamanho do extrato.";
const recusaDoArquivo: Impedimento = { code: "extrato_invalido", message: FORMATO_INVALIDO };
const moedaInvalida = {
  code: "moeda_ofx_invalida",
  message: "O extrato precisa estar em real brasileiro (BRL).",
};
const escolhaInvalida: Impedimento = {
  code: "escolha_invalida",
  message: "As escolhas não combinam com o arquivo. Confira a prévia de novo.",
};
const grandeDemais: Impedimento = {
  code: "extrato_grande_demais",
  message:
    "Este extrato é grande demais para importar de uma vez neste Mac. Exporte um período menor.",
};

/** Só o texto canônico em base64, dentro do limite do arquivo. */
function bytesDe(conteudo: string): Uint8Array | null {
  if (conteudo.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(conteudo)) return null;
  const binario = atob(conteudo);
  if (binario.length > LIMITE_DO_EXTRATO || btoa(binario) !== conteudo) return null;
  return Uint8Array.from(binario, (letra) => letra.charCodeAt(0));
}

interface Arquivo {
  content: string;
  format?: "csv" | "ofx" | undefined;
  mapping?: z.infer<typeof mapaDoExtrato> | undefined;
}

interface ArquivoLido {
  linhas: readonly LinhaDoExtrato[];
  origem: IdentidadeDoOfx | null;
  codificacao: string;
  separador: string | null;
}

function lerArquivo(pedido: Arquivo): ArquivoLido | "formato" | "moeda" {
  const bytes = bytesDe(pedido.content);
  if (!bytes) return "formato";
  try {
    if (pedido.format === "ofx") {
      const { linhas, instituicao, agencia, conta, codificacao } = lerExtratoOfx(bytes);
      return { linhas, origem: { instituicao, agencia, conta }, codificacao, separador: null };
    }
    if (!pedido.mapping) return "formato";
    const { separador, ...mapa } = pedido.mapping;
    const lido = lerExtratoCsv(bytes, {
      ...(mapa as Omit<MapaDoExtrato, "separador">),
      ...(separador === undefined ? {} : { separador }),
    });
    return {
      linhas: lido.linhas,
      origem: null,
      codificacao: lido.codificacao,
      separador: lido.separador,
    };
  } catch (erro) {
    return erro instanceof MoedaDoOfxInvalida ? "moeda" : "formato";
  }
}

/** As linhas que valem desta conta bancária, de qualquer lote. */
const linhasDaConta = (leitura: LeituraDaArea, conta: string) =>
  todos<CamposDoLote>(leitura, TIPOS.lote)
    .filter((lote) => lote.account_id === conta)
    .flatMap((lote) => lote.rows.filter((linha) => !linha.r).map((linha) => ({ lote, linha })))
    .sort((a, b) => a.linha.o - b.linha.o);

type OpcaoDeVinculo = PossivelVinculo & {
  description: string | null;
  account_id: string | null;
  origin: OrigemDoVinculo;
};

/** A comparação com o que já existe: serve à prévia e à confirmação. */
function comparar(
  leitura: LeituraDaArea,
  conta: string,
  linhas: readonly LinhaDoExtrato[],
  identidadeOfx: IdentidadeDoOfx | null,
  limites: { maximoDeVinculos: number; maximoNoDia?: number },
) {
  const mapa = gravado<CamposDoMapa>(leitura, TIPOS.mapa, conta);
  const identidadeConta = !identidadeOfx
    ? undefined
    : !mapa?.ofx_bank_id
      ? ("nao_confirmada" as const)
      : mapa.ofx_bank_id === identidadeOfx.instituicao &&
          mapa.ofx_branch_id === identidadeOfx.agencia &&
          mapa.ofx_account_id === identidadeOfx.conta
        ? ("correspondente" as const)
        : ("divergente" as const);
  const guardadas = linhasDaConta(leitura, conta);
  const vivos = lancamentos(leitura);
  const deFatura = lancamentosDeFatura(leitura);
  // O que foi pago ou lançado sem dizer de qual conta bancária: o extrato é que vai dizer.
  const semConta = new Set<string>(
    vivos.filter((l) => l.conta === null && l.tipo !== "transferencia").map((l) => l.id),
  );
  const importados = new Set(guardadas.flatMap(({ linha }) => (linha.e ? [linha.e] : [])));
  const origemDe = (l: LancamentoLocal): OrigemDoVinculo => {
    if (importados.has(l.id)) return "importado";
    if (l.tipo === "transferencia") return "transferencia";
    return l.daBaixa || deFatura.has(l.id) ? "conta_paga" : "lancamento";
  };
  const vinculos: OpcaoDeVinculo[] = [
    ...vivos
      .filter(
        (l) =>
          l.conta === conta ||
          (l.tipo === "transferencia" && l.destino === conta) ||
          semConta.has(l.id),
      )
      .map((l) => ({
        id: l.id,
        tipo: "lancamento" as const,
        dia: l.dia,
        // A transferência sai de uma conta e entra na outra: o sinal é o de quem importa.
        centavos:
          l.tipo === "transferencia"
            ? l.destino === conta
              ? l.valor
              : -l.valor
            : l.tipo === "saida"
              ? -l.valor
              : l.valor,
        version: l.version,
        description: l.descricao,
        account_id: l.conta,
        origin: origemDe(l),
      })),
    ...contasAPagar(leitura)
      .filter((c) => c.pagaEm === null)
      .map((c) => ({
        id: c.id,
        tipo: "conta_a_pagar" as const,
        dia: c.vencimento,
        centavos: c.sentido === "pagar" ? -c.valorCadastrado : c.valorCadastrado,
        version: c.version,
        description: c.nome,
        account_id: null,
        origin: "conta_em_aberto" as const,
      })),
  ].sort((a, b) => a.dia.localeCompare(b.dia) || a.id.localeCompare(b.id));
  // Revertida uma parte, sobram buracos na numeração: o que conta é a posição entre as que valem.
  const posicoes = new Map<string, number>();
  const importadas = guardadas.map(({ lote, linha }) => {
    const descricao = linha.t ?? "";
    const chave = JSON.stringify([linha.d, descricao, linha.v]);
    const repeticao = (posicoes.get(chave) ?? 0) + 1;
    posicoes.set(chave, repeticao);
    return {
      conta,
      dia: linha.d,
      descricao,
      centavos: linha.v,
      repeticao,
      ...(linha.e && { registro: linha.e }),
      ...(lote.ofx && linha.f && { ofx: { ...lote.ofx, fitid: linha.f } }),
    };
  });
  return {
    mapa,
    identidadeConta,
    vinculos,
    semConta,
    guardadas,
    linhas: preverExtrato(conta, linhas, {
      ...limites,
      ...(identidadeConta === "correspondente" && identidadeOfx && { identidadeOfx }),
      importadas,
      vinculos,
    }),
  };
}

const pedidoDaPrevia = z
  .strictObject({
    account_id: z.uuid(),
    content: z.string().max(Math.ceil(LIMITE_DO_EXTRATO / 3) * 4),
    format: z.enum(["csv", "ofx"]).optional(),
    mapping: mapaDoExtrato.optional(),
  })
  .refine((dados) => dados.format === "ofx" || dados.mapping !== undefined);

/**
 * A prévia, que não grava nada. A recusa do arquivo vem na resposta, com o código do serviço:
 * quem liga a tela a transforma em falha.
 */
const previaDeExtrato: ConsultaLocal<unknown, unknown> = {
  entrada: z.unknown(),
  carregar(leitura, entrada) {
    const pedido = pedidoDaPrevia.safeParse(entrada);
    const lido = pedido.success ? lerArquivo(pedido.data) : "formato";
    if (lido === "moeda") return { recusa: moedaInvalida };
    if (!pedido.success || lido === "formato")
      return { recusa: { code: "invalido", message: FORMATO_INVALIDO } };
    const conta = pedido.data.account_id.toLowerCase();
    if (!leitura.registro(TIPOS.contaBancaria, conta)) return null;
    const preferencia = preferenciaDeValores(leitura);
    const doArquivo = { codificacao: lido.codificacao, separador: lido.separador };
    // Oculto, nada do arquivo volta.
    if (preferencia.oculto) return { ...preferencia, linhas: [], ...doArquivo };
    const comparado = comparar(leitura, conta, lido.linhas, lido.origem, OPCOES_DA_PREVIA);
    return {
      ...preferencia,
      ...(comparado.identidadeConta && { identidadeConta: comparado.identidadeConta }),
      linhas: comparado.linhas.map((linha) =>
        "erro" in linha
          ? { linha: linha.linha, situacao: linha.situacao, erro: linha.erro }
          : {
              linha: linha.linha,
              situacao: linha.situacao,
              dia: linha.dia,
              descricao: linha.descricao,
              centavos: linha.centavos,
              repeticao: linha.repeticao,
              possiveis: linha.possiveis,
            },
      ),
      ...doArquivo,
    };
  },
  montar: (lidos) => lidos,
};

interface Pedido extends Arquivo {
  account_id: string;
  format: "csv" | "ofx";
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
  atribuirConta?: boolean;
  categoria: Categoria | null;
}

interface Plano {
  conta: string;
  mapeamento: Record<string, unknown> | null;
  origem: IdentidadeDoOfx | null;
  temMapa: boolean;
  guardarIdentidade: boolean;
  linhas: readonly LinhaAGravar[];
  conhecidas: number;
  erros: number;
  ignoradas: number;
}

/** A prévia é refeita na hora de gravar: nada do que a tela leu é levado em confiança. */
function planejar(leitura: LeituraDaArea, pedido: Pedido, momento: Momento): Plano | Impedimento {
  const lido = lerArquivo(pedido);
  if (lido === "moeda") return moedaInvalida;
  if (lido === "formato") return recusaDoArquivo;
  const conta = pedido.account_id.toLowerCase();
  const semBancaria = contaBancariaInexistente(leitura, [conta]);
  if (semBancaria) return semBancaria;
  if (preferenciaDeValores(leitura).oculto)
    return {
      code: "valores_ocultos",
      message: "Mostre os valores para conferir e importar o extrato.",
    };
  // Aqui só importa se há opção: a escolha é conferida contra todos os candidatos.
  const comparado = comparar(leitura, conta, lido.linhas, lido.origem, { maximoDeVinculos: 1 });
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
  const hoje = hojeDe(momento);
  const chave = (dia: string, descricao: string, centavos: number) =>
    JSON.stringify([dia, descricao, centavos]);
  const ocupadas = new Map<string, Set<number>>();
  for (const { linha } of comparado.guardadas) {
    const desta = chave(linha.d, linha.t ?? "", linha.v);
    ocupadas.set(desta, (ocupadas.get(desta) ?? new Set()).add(linha.o));
  }
  const fitids = new Map(
    lido.linhas.flatMap((linha) =>
      "fitid" in linha && linha.fitid ? [[linha.linha, linha.fitid] as const] : [],
    ),
  );
  const linhas: LinhaAGravar[] = [];
  let conhecidas = 0;
  let erros = 0;
  let ignoradas = 0;
  for (const linha of comparado.linhas) {
    const escolha = escolhas.get(linha.linha);
    if ("erro" in linha) {
      if (escolha && escolha.action !== "ignorar") return escolhaInvalida;
      erros++;
      continue;
    }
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
      const vinculo = alvos.get(escolha.target_id.toLowerCase());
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
        const recusa = recusaDoPagamento(diaCivil(linha.dia), hoje);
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
    mapeamento: pedido.format === "csv" ? { ...pedido.mapping } : null,
    origem: lido.origem,
    temMapa: comparado.mapa !== undefined,
    guardarIdentidade: lido.origem !== null && !comparado.mapa?.ofx_bank_id,
    linhas,
    conhecidas,
    erros,
    ignoradas,
  };
}

type Quando = Pick<AlteracaoDaArea, "versao" | "agora" | "canal">;

/** Sobe a versão das contas cuja baixa o lote registrou ou desfez, para quem as acompanha. */
function tocarContas(escrita: EscritaDaArea, ids: readonly string[], quando: Quando) {
  for (const id of new Set(ids))
    mudar<CamposDaContaAPagar>(escrita, TIPOS.conta, id, marcas(quando));
}

/** As contas cujas baixas valem por estes lançamentos. */
const contasDasBaixas = (leitura: LeituraDaArea, ids: readonly string[]) =>
  ids.flatMap((id) => {
    const pago = gravado<CamposDoPagamento>(leitura, TIPOS.pagamento, id);
    return pago && pago.undone_at === null ? [pago.bill_id] : [];
  });

const versaoDe = (leitura: LeituraDaArea, tipo: string, id: string) =>
  leitura.registro(tipo, id)?.version;

function gravarLote(
  escrita: EscritaDaArea,
  ids: GeradorDeIds,
  lote: string,
  plano: Plano,
  quando: Quando,
) {
  const ligados = new Map<number, Partial<LinhaDoLote>>();
  for (const linha of plano.linhas) {
    if (linha.acao !== "create") continue;
    // Identificador novo a cada confirmação, inclusive depois de reverter e importar de novo.
    const id = ids.novo();
    gravar<CamposDoLancamento>(escrita, TIPOS.lancamento, id, 1, {
      kind: linha.centavos < 0 ? "saida" : "entrada",
      amount_cents: Math.abs(linha.centavos),
      occurred_on: diaCivil(linha.dia),
      description: linha.descricao,
      category: linha.categoria,
      account_id: plano.conta,
      destination_id: null,
      origin: "manual",
      deleted_at: null,
      ...nascimento(quando),
    });
    ligados.set(linha.numero, { e: id, ev: 1 });
  }
  const baixas = plano.linhas.filter((linha) => linha.acao === "pay");
  for (const linha of baixas) {
    const conta = linha.alvo?.id as string;
    const baixa = registrarBaixa(
      escrita,
      ids,
      conta,
      { paid_on: diaCivil(linha.dia), account_id: plano.conta, category: linha.categoria },
      quando,
    );
    // Só conta em aberto é oferecida, e a gravação segura o que se leu.
    if (!baixa) throw new Error("A conta já tinha uma baixa.");
    ligados.set(linha.numero, {
      b: conta,
      p: baixa.pagamento.id,
      pv: baixa.pagamento.version,
      e: baixa.lancamento.id,
      ev: baixa.lancamento.version,
    });
  }
  // O que não dizia a conta bancária passa a ser desta, na versão seguinte.
  const atribuidos: string[] = [];
  for (const linha of plano.linhas) {
    if (!linha.atribuirConta || !linha.alvo) continue;
    const atual = gravado<CamposDoLancamento>(escrita, TIPOS.lancamento, linha.alvo.id);
    if (!atual || atual.account_id !== null) continue;
    mudar<CamposDoLancamento>(escrita, TIPOS.lancamento, atual.id, {
      account_id: plano.conta,
      ...marcas(quando),
    });
    atribuidos.push(atual.id);
  }
  tocarContas(
    escrita,
    [...baixas.map((linha) => linha.alvo?.id as string), ...contasDasBaixas(escrita, atribuidos)],
    quando,
  );
  for (const linha of plano.linhas) {
    if (linha.acao === "pay") {
      const ligado = ligados.get(linha.numero);
      const versao = versaoDe(escrita, TIPOS.conta, linha.alvo?.id as string);
      if (ligado && versao) ligado.bv = versao;
    }
    if (linha.acao === "link" && linha.alvo) {
      ligados.set(linha.numero, {
        e: linha.alvo.id,
        ev: atribuidos.includes(linha.alvo.id)
          ? (versaoDe(escrita, TIPOS.lancamento, linha.alvo.id) ?? linha.alvo.versao)
          : linha.alvo.versao,
      });
    }
  }
  gravar<CamposDoLote>(escrita, TIPOS.lote, lote, quando.versao, {
    account_id: plano.conta,
    reverted_at: null,
    known_rows: plano.conhecidas,
    error_rows: plano.erros,
    ignored_rows: plano.ignoradas,
    ofx: plano.origem,
    rows: plano.linhas.map(
      (linha): LinhaDoLote => ({
        n: linha.numero,
        d: diaCivil(linha.dia),
        t: linha.descricao,
        v: linha.centavos,
        o: linha.ocorrencia,
        a: linha.acao,
        ...(linha.atribuirConta && { c: true as const }),
        ...ligados.get(linha.numero),
        ...(plano.origem && linha.fitid && { f: linha.fitid }),
      }),
    ),
    ...nascimento(quando),
  });
  // As colunas do CSV e a identidade do banco ficam com a conta bancária.
  const identidade =
    plano.guardarIdentidade && plano.origem
      ? {
          ofx_bank_id: plano.origem.instituicao,
          ofx_branch_id: plano.origem.agencia,
          ofx_account_id: plano.origem.conta,
        }
      : null;
  if (!plano.temMapa) {
    gravar<CamposDoMapa>(escrita, TIPOS.mapa, plano.conta, 1, {
      mapping: plano.mapeamento ?? {},
      ofx_bank_id: null,
      ofx_branch_id: null,
      ofx_account_id: null,
      ...identidade,
      changed_at: quando.agora,
    });
  } else if (plano.mapeamento || identidade) {
    mudar<CamposDoMapa>(escrita, TIPOS.mapa, plano.conta, {
      ...(plano.mapeamento && { mapping: plano.mapeamento }),
      ...identidade,
      changed_at: quando.agora,
    });
  }
}

/** Quanto o lote vai ocupar na ponte, gravando-o num rascunho que não chega ao disco. */
function tamanhoDaGravacao(leitura: LeituraDaArea, gravacao: (escrita: EscritaDaArea) => void) {
  const escritos = new Map<string, RegistroLocal>();
  gravacao({
    registro: (tipo, id) => escritos.get(`${tipo}~${id}`) ?? leitura.registro(tipo, id),
    registros: (tipo) => [
      ...leitura.registros(tipo).filter((r) => !escritos.has(`${tipo}~${r.entity_id}`)),
      ...[...escritos.values()].filter((r) => r.type === tipo),
    ],
    gravar: (registro) => {
      escritos.set(`${registro.type}~${registro.entity_id}`, registro);
    },
    apagar: () => {
      throw new Error("A importação não apaga.");
    },
  });
  const codificador = new TextEncoder();
  let bytes = 0;
  for (const [chave, valor] of escritos)
    bytes += codificador.encode(
      JSON.stringify({ tipo: "gravar", id: `copia.${chave}`, valor }),
    ).length;
  return bytes;
}

/** Desfaz só o que o lote fez e a pessoa não mudou nem usou depois. */
function reverter(escrita: EscritaDaArea, lote: string, quando: Quando) {
  const lotes = todos<CamposDoLote>(escrita, TIPOS.lote);
  const este = lotes.find((l) => l.id === lote);
  if (!este) return;
  const doLote = este.rows.filter((linha) => !linha.r).map((linha) => ({ lote, linha }));
  // Junto, o que um extrato já revertido deixou só porque outro, como este, ainda segurava.
  const ligadas = new Set(
    doLote.flatMap(({ linha }) => (linha.a === "link" && linha.e ? [linha.e] : [])),
  );
  const linhas = [
    ...doLote,
    ...lotes
      .filter((outro) => outro.id !== lote)
      .flatMap((outro) =>
        outro.rows
          .filter((l) => !l.r && l.k === "outro_extrato" && l.e && ligadas.has(l.e))
          .map((linha) => ({ lote: outro.id as string, linha })),
      ),
  ];
  // Segura quem é de um extrato que continua valendo.
  const deOutroExtrato = new Set(
    lotes
      .filter((outro) => outro.id !== lote && outro.reverted_at === null)
      .flatMap((outro) => outro.rows.flatMap((l) => (!l.r && l.e ? [l.e] : []))),
  );
  const deFatura = lancamentosDeFatura(escrita);
  const versaoViva = (id: string | undefined) => {
    const lido = id ? gravado<CamposDoLancamento>(escrita, TIPOS.lancamento, id) : undefined;
    return lido && lido.deleted_at === null ? lido.version : null;
  };
  const contaViva = (id: string | undefined) => {
    const lida = id ? gravado<CamposDaContaAPagar>(escrita, TIPOS.conta, id) : undefined;
    return lida && lida.deleted_at === null ? lida.version : null;
  };
  const pagamentoAtivo = (id: string | undefined): Linha<CamposDoPagamento> | undefined => {
    const lido = id ? gravado<CamposDoPagamento>(escrita, TIPOS.pagamento, id) : undefined;
    return lido && lido.undone_at === null ? lido : undefined;
  };
  // Os números se repetem entre extratos: quem identifica a linha é a posição nesta lista.
  const estado = linhas.map(({ linha }, posicao): EfeitoDoExtrato => {
    const id = linha.e ?? "";
    // O pagamento de fatura que o vínculo encontrou já usava o lançamento: isso não o prende.
    const preso = deOutroExtrato.has(id) || (linha.a !== "link" && deFatura.has(id));
    // Em uso conta como mudado: não sai.
    const atual = preso ? 0 : versaoViva(id);
    if (linha.a === "link")
      return linha.c
        ? {
            linha: posicao,
            tipo: "conta_atribuida",
            versaoCriada: linha.ev ?? 0,
            versaoAtual: atual,
          }
        : { linha: posicao, tipo: "vinculada" };
    if (linha.a === "create")
      return { linha: posicao, tipo: "criada", versaoCriada: linha.ev ?? 0, versaoAtual: atual };
    return {
      linha: posicao,
      tipo: "baixada",
      versaoContaCriada: linha.bv ?? 0,
      versaoContaAtual: contaViva(linha.b),
      versaoLancamentoCriada: linha.ev ?? 0,
      versaoLancamentoAtual: atual,
      pagamentoAtivo: pagamentoAtivo(linha.p)?.version === linha.pv,
    };
  });
  const saem: string[] = [];
  const perdemConta: string[] = [];
  const baixasDesfeitas: { conta: string; pagamento: string; lancamento: string }[] = [];
  /** Por lote: o que muda em cada linha, pelo número dela. */
  const mudancas = new Map<string, Map<number, "sai" | NonNullable<LinhaDoLote["k"]>>>();
  for (const { linha: posicao, acao } of planejarReversaoDoExtrato(estado)) {
    const achada = linhas[posicao];
    if (!achada) continue;
    const { linha } = achada;
    if (acao === "excluir_criado" && linha.e) saem.push(linha.e);
    if (acao === "retirar_conta" && linha.e) perdemConta.push(linha.e);
    if (acao === "desfazer_baixa" && linha.b && linha.p && linha.e)
      baixasDesfeitas.push({ conta: linha.b, pagamento: linha.p, lancamento: linha.e });
    // O que a pessoa já tirou ou desfez por conta própria não fica como mantido.
    const id = linha.e ?? "";
    const jaSaiu = versaoViva(id) === null || (linha.a === "pay" && !pagamentoAtivo(linha.p));
    const destino =
      acao !== "preservar" || jaSaiu
        ? "sai"
        : deOutroExtrato.has(id)
          ? "outro_extrato"
          : linha.a !== "link" && deFatura.has(id)
            ? "fatura"
            : "alterado";
    mudancas.set(achada.lote, (mudancas.get(achada.lote) ?? new Map()).set(linha.n, destino));
  }

  for (const id of [...saem, ...baixasDesfeitas.map((baixa) => baixa.lancamento)])
    mudar<CamposDoLancamento>(escrita, TIPOS.lancamento, id, {
      deleted_at: quando.agora,
      removed_by_import: true,
      ...marcas(quando),
    });
  for (const { pagamento } of baixasDesfeitas)
    mudar<CamposDoPagamento>(escrita, TIPOS.pagamento, pagamento, { undone_at: quando.agora });
  const semConta: string[] = [];
  for (const id of perdemConta) {
    const lido = gravado<CamposDoLancamento>(escrita, TIPOS.lancamento, id);
    if (lido?.account_id !== este.account_id) continue;
    mudar<CamposDoLancamento>(escrita, TIPOS.lancamento, id, {
      account_id: null,
      ...marcas(quando),
    });
    semConta.push(id);
  }
  tocarContas(
    escrita,
    [...baixasDesfeitas.map((baixa) => baixa.conta), ...contasDasBaixas(escrita, semConta)],
    quando,
  );
  /** Da linha revertida saem também o texto e o identificador do banco. */
  const mudada = (linha: LinhaDoLote, destino: "sai" | NonNullable<LinhaDoLote["k"]>) => {
    const { t, f, k, ...resto } = linha;
    if (destino === "sai") return { ...resto, r: true as const };
    return { ...linha, k: destino };
  };
  for (const outro of lotes) {
    const destinos = mudancas.get(outro.id);
    if (!destinos && outro.id !== lote) continue;
    const rows = outro.rows.map((linha) => {
      const destino = destinos?.get(linha.n);
      return destino && !linha.r ? mudada(linha, destino) : linha;
    });
    mudar<CamposDoLote>(
      escrita,
      TIPOS.lote,
      outro.id,
      outro.id === lote ? { rows, reverted_at: quando.agora, ...marcas(quando) } : { rows },
      outro.id === lote ? quando.versao : outro.version,
    );
  }
  esquecerIdentidade(escrita, este.account_id, quando);
}

/**
 * Importação na conta errada: sem outro extrato valendo com aquela identidade do banco, a conta
 * volta a não ter identidade.
 */
function esquecerIdentidade(escrita: EscritaDaArea, conta: string, quando: Quando) {
  const mapa = gravado<CamposDoMapa>(escrita, TIPOS.mapa, conta);
  if (!mapa?.ofx_bank_id || !mapa.ofx_account_id) return;
  const valendo = todos<CamposDoLote>(escrita, TIPOS.lote).some(
    (lote) =>
      lote.account_id === conta &&
      lote.reverted_at === null &&
      lote.ofx?.instituicao === mapa.ofx_bank_id &&
      lote.ofx?.conta === mapa.ofx_account_id &&
      lote.rows.some((linha) => linha.f && !linha.r),
  );
  if (valendo) return;
  mudar<CamposDoMapa>(escrita, TIPOS.mapa, conta, {
    ofx_bank_id: null,
    ofx_branch_id: null,
    ofx_account_id: null,
    changed_at: quando.agora,
  });
}

/** Os lotes de uma conta bancária, com as contagens que o recibo não diz. */
const importacoesDeExtrato: ConsultaLocal<{ id: string }, unknown> = {
  entrada: contaPedida,
  carregar(leitura, entrada) {
    const conta = entrada.id.toLowerCase();
    if (!leitura.registro(TIPOS.contaBancaria, conta)) return null;
    const preferencia = preferenciaDeValores(leitura);
    const mapa = gravado<CamposDoMapa>(leitura, TIPOS.mapa, conta);
    const lotes = todos<CamposDoLote>(leitura, TIPOS.lote)
      .filter((lote) => lote.account_id === conta)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
      .slice(0, LOTES_NA_CONSULTA);
    return {
      ...preferencia,
      formato: mapaDoExtrato.safeParse(mapa?.mapping).data ?? null,
      lotes: lotes.map((lote) => {
        const contar = (quais: (linha: LinhaDoLote) => boolean) => lote.rows.filter(quais).length;
        const revertido = lote.reverted_at !== null;
        return {
          id: lote.id,
          version: lote.version,
          criadoEm: momentoDe(lote.created_at),
          revertido,
          gravados: contar((l) => l.a === "create"),
          vinculados: contar((l) => l.a !== "create"),
          baixas: contar((l) => l.a === "pay"),
          conhecidos: lote.known_rows,
          erros: lote.error_rows,
          ignorados: lote.ignored_rows,
          desfeitos: contar((l) => !!l.r),
          mantidos: (revertido ? lote.rows.filter((l) => !l.r) : [])
            .sort((a, b) => a.n - b.n)
            .map((l) => ({
              linha: l.n,
              dia: l.d,
              descricao: l.t ?? "",
              motivo: l.k ?? "alterado",
              // Oculto, o número não sai.
              centavos: preferencia.oculto ? null : l.v,
            })),
        };
      }),
    };
  },
  montar: (lidos) => lidos,
};

export const consultasDoExtrato = { previaDeExtrato, importacoesDeExtrato };

const sigilosos = ["content", "mapping", "choices"];

export function comandosDoExtrato({ ids }: { ids: GeradorDeIds }): Record<string, ComandoLocal> {
  // O plano conferido no impedimento é o que se grava: o executor passa os mesmos campos aos dois.
  const planos = new WeakMap<object, Plano>();
  const lote: EntidadeLocal = {
    tipo: TIPOS.lote,
    ler(leitura, id) {
      const lido = gravado<CamposDoLote>(leitura, TIPOS.lote, id);
      if (!lido) return null;
      return {
        versao: lido.version,
        campos: { reverted: lido.reverted_at !== null },
        alteradoEm: momentoDe(lido.changed_at),
        canal: lido.changed_channel,
      };
    },
    inserir(escrita, id, alteracao) {
      const plano = planos.get(alteracao.campos);
      if (!plano) throw new Error("Importação sem plano.");
      gravarLote(escrita, ids, id, plano, alteracao);
    },
    atualizar(escrita, id, alteracao) {
      reverter(escrita, id, alteracao);
    },
    remover() {
      throw new Error("O lote do extrato não se exclui: reverte-se.");
    },
  };
  return {
    importarExtrato: {
      operacao: "criar",
      entidade: lote,
      sigilosos,
      campos: extratoImportado,
      impedimento(leitura, id, campos, momento) {
        const plano = planejar(leitura, campos as unknown as Pedido, momento);
        if (!("linhas" in plano)) return plano;
        const quando = { versao: 1, agora: momento.agora, canal: "mac" };
        const tamanho = tamanhoDaGravacao(leitura, (escrita) =>
          gravarLote(escrita, ids, id, plano, quando),
        );
        if (tamanho > LIMITE_DA_GRAVACAO) return grandeDemais;
        planos.set(campos, plano);
        return null;
      },
    },
    reverterExtrato: {
      operacao: "editar",
      entidade: lote,
      campos: extratoRevertido,
      jaCumprido: (atual) => atual.campos.reverted === true,
    },
  };
}
