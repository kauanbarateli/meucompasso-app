/** Projeta cotas e lê os totais do banco local apenas quando alguém pede o relatório. */
import { readFileSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import pg from "pg";
import { instante } from "../../packages/base/tempo.ts";
import { type EnviarAlerta, enviarComRepeticao } from "../../packages/servidor/diagnostico.ts";
import { exigirBancoLocal } from "../../packages/testes/banco-local.ts";
import { conteiner } from "../banco/conteiner.ts";
import type { criarMedidorDeAtividade } from "./atividade.ts";

export interface Cota {
  id: string;
  recurso: string;
  unidade: string;
  limite: number;
  periodo: "ciclo" | "continuo";
  fonte: string;
  consultado_em: string;
}

export interface ConfiguracaoDeCotas {
  cotas: readonly Cota[];
  alertas_percentuais: readonly number[];
}

export interface MedidaPorPessoa {
  referencia: string;
  quantidade: number;
}

export interface MedidaDeCota {
  recurso: string;
  /** Total do fornecedor no ciclo; nulo quando ainda não foi medido. */
  atual: number | null;
  /** Uso sem titular na mesma janela, separado do total do fornecedor. */
  compartilhado: number | null;
  por_pessoa: readonly MedidaPorPessoa[];
  natureza: "medido" | "estimado";
}

export interface AmostraDeConsumo {
  data: string;
  fim_do_ciclo: string;
  dias_observados: number;
  pessoas_projetadas: number;
  medidas: readonly MedidaDeCota[];
  atividade?: ReturnType<ReturnType<typeof criarMedidorDeAtividade>["resumo"]>;
}

const DIA_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function dia(texto: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) throw new Error("Dia inválido na amostra.");
  const valor = Date.parse(`${texto}T00:00:00.000Z`);
  if (!Number.isFinite(valor) || new Date(valor).toISOString().slice(0, 10) !== texto)
    throw new Error("Dia inválido na amostra.");
  return valor;
}

const quantidadeValida = (valor: number) => Number.isFinite(valor) && valor >= 0;
const diaEscrito = (valor: number) => new Date(valor).toISOString().slice(0, 10);

/** A projeção usa somente o período informado e nunca trata ausência de medição como zero. */
export function relatorioDeConsumo(configuracao: ConfiguracaoDeCotas, amostra: AmostraDeConsumo) {
  const hoje = dia(amostra.data);
  const fim = dia(amostra.fim_do_ciclo);
  if (
    fim <= hoje ||
    !Number.isSafeInteger(amostra.dias_observados) ||
    amostra.dias_observados <= 0 ||
    !Number.isSafeInteger(amostra.pessoas_projetadas) ||
    amostra.pessoas_projetadas < 0
  )
    throw new Error("Período ou quantidade de pessoas inválida.");
  const cotas = new Map(configuracao.cotas.map((cota) => [cota.id, cota]));
  if (
    cotas.size !== configuracao.cotas.length ||
    configuracao.cotas.some(
      (cota) =>
        !/^[a-z0-9_]+$/.test(cota.id) || !quantidadeValida(cota.limite) || cota.limite === 0,
    ) ||
    configuracao.alertas_percentuais.some((limiar) => !quantidadeValida(limiar) || limiar > 100)
  )
    throw new Error("Configuração de cotas inválida.");
  const medidas = new Map<string, MedidaDeCota>();
  for (const medida of amostra.medidas) {
    if (
      !cotas.has(medida.recurso) ||
      medidas.has(medida.recurso) ||
      (medida.atual !== null && !quantidadeValida(medida.atual)) ||
      (medida.compartilhado !== null && !quantidadeValida(medida.compartilhado)) ||
      !["medido", "estimado"].includes(medida.natureza) ||
      medida.por_pessoa.some(
        ({ referencia, quantidade }) => !UUID.test(referencia) || !quantidadeValida(quantidade),
      ) ||
      new Set(medida.por_pessoa.map(({ referencia }) => referencia)).size !==
        medida.por_pessoa.length
    )
      throw new Error("Medida de consumo inválida.");
    medidas.set(medida.recurso, medida);
  }

  const recursos = configuracao.cotas.map((cota) => {
    const medida = medidas.get(cota.id);
    const atual = medida?.atual ?? null;
    const porPessoa = medida?.por_pessoa ?? [];
    const mediaPorPessoaDia = porPessoa.length
      ? porPessoa.reduce((soma, pessoa) => soma + pessoa.quantidade, 0) /
        porPessoa.length /
        amostra.dias_observados
      : null;
    const compartilhadoDia =
      medida?.compartilhado === null || medida?.compartilhado === undefined
        ? null
        : medida.compartilhado / amostra.dias_observados;
    const projecaoDiaria =
      mediaPorPessoaDia === null || compartilhadoDia === null
        ? null
        : compartilhadoDia + mediaPorPessoaDia * amostra.pessoas_projetadas;
    const diasAteLimite =
      atual !== null && atual >= cota.limite
        ? 0
        : atual === null || projecaoDiaria === null || projecaoDiaria <= 0
          ? null
          : Math.ceil((cota.limite - atual) / projecaoDiaria);
    const dataPrevista = diasAteLimite === null ? null : hoje + diasAteLimite * DIA_MS;
    const esgotaEm =
      dataPrevista === null || (cota.periodo === "ciclo" && dataPrevista >= fim)
        ? null
        : diaEscrito(dataPrevista);
    const percentual = atual === null ? null : (atual / cota.limite) * 100;
    const diasRestantes = (fim - hoje) / DIA_MS;
    const pessoasQueCabem =
      atual === null ||
      compartilhadoDia === null ||
      mediaPorPessoaDia === null ||
      mediaPorPessoaDia <= 0
        ? null
        : Math.max(
            0,
            Math.floor(
              (cota.limite - atual - compartilhadoDia * diasRestantes) /
                (mediaPorPessoaDia * diasRestantes),
            ),
          );
    return {
      id: cota.id,
      recurso: cota.recurso,
      unidade: cota.unidade,
      limite: cota.limite,
      atual,
      natureza: medida?.natureza ?? "nao_medido",
      percentual,
      alertas:
        percentual === null ? [] : configuracao.alertas_percentuais.filter((p) => percentual >= p),
      por_pessoa: porPessoa,
      media_por_pessoa_dia: mediaPorPessoaDia,
      projecao_diaria: projecaoDiaria,
      projecao_natureza: projecaoDiaria === null ? null : "estimado",
      pessoas_que_cabem_no_periodo: pessoasQueCabem,
      esgota_em: esgotaEm,
      fonte: cota.fonte,
      consultado_em: cota.consultado_em,
    };
  });
  const atividade = amostra.atividade;
  if (
    atividade &&
    (atividade.natureza !== "estimado" ||
      !quantidadeValida(atividade.acordado_ms) ||
      !Number.isSafeInteger(atividade.despertares_compartilhados) ||
      atividade.despertares_compartilhados < 0 ||
      atividade.por_pessoa.some(
        (p) =>
          !UUID.test(p.referencia) ||
          ![p.visitas, p.consultas, p.despertares].every((n) => Number.isSafeInteger(n) && n >= 0),
      ) ||
      new Set(atividade.por_pessoa.map((p) => p.referencia)).size !== atividade.por_pessoa.length)
  )
    throw new Error("Atividade inválida.");
  const semPrevisao = recursos
    .filter(
      (recurso) =>
        recurso.atual === null ||
        (recurso.atual < recurso.limite && recurso.projecao_diaria === null),
    )
    .map(({ id }) => id);
  const primeira = recursos
    .filter((recurso) => recurso.esgota_em !== null)
    .sort(
      (a, b) => (a.esgota_em ?? "").localeCompare(b.esgota_em ?? "") || a.id.localeCompare(b.id),
    )[0];
  return {
    data: amostra.data,
    fim_do_ciclo: amostra.fim_do_ciclo,
    dias_observados: amostra.dias_observados,
    pessoas_projetadas: amostra.pessoas_projetadas,
    primeira_cota: primeira?.id ?? null,
    comparacao_completa: semPrevisao.length === 0,
    cotas_sem_previsao: semPrevisao,
    banco_acordado: atividade
      ? {
          natureza: "estimado" as const,
          horas: atividade.acordado_ms / 3_600_000,
          despertares_compartilhados: atividade.despertares_compartilhados,
          por_pessoa: atividade.por_pessoa
            .map(({ referencia, visitas, consultas, despertares }) => ({
              referencia,
              visitas,
              consultas,
              despertares,
            }))
            .sort(
              (a, b) => b.despertares - a.despertares || a.referencia.localeCompare(b.referencia),
            ),
        }
      : null,
    recursos,
  };
}

export interface TotalDaVisita {
  referencia: string;
  consultas: number;
  comandos: number;
}

/** Uma única leitura, sob demanda; o chamador decide quando acordar o banco. */
export async function lerTotaisDaVisita(
  banco: {
    query: (
      texto: string,
      valores: string[],
    ) => Promise<{ rows: { referencia: string; consultas: string; comandos: string }[] }>;
  },
  amostra: AmostraDeConsumo,
): Promise<TotalDaVisita[]> {
  const hoje = dia(amostra.data);
  if (!Number.isSafeInteger(amostra.dias_observados) || amostra.dias_observados <= 0)
    throw new Error("Período inválido.");
  const inicio = diaEscrito(hoje - (amostra.dias_observados - 1) * DIA_MS);
  const { rows } = await banco.query(
    `SELECT account_ref::text AS referencia,
       coalesce(sum(count) FILTER (WHERE event = 'consulta'), 0)::text AS consultas,
       coalesce(sum(count) FILTER (WHERE event = 'comando'), 0)::text AS comandos
     FROM operation_diagnostics.account_usage
     WHERE day >= $1::date AND day <= $2::date GROUP BY account_ref ORDER BY account_ref`,
    [inicio, amostra.data],
  );
  return rows.map((linha) => {
    const consultas = Number(linha.consultas);
    const comandos = Number(linha.comandos);
    if (
      !UUID.test(linha.referencia) ||
      !Number.isSafeInteger(consultas) ||
      consultas < 0 ||
      !Number.isSafeInteger(comandos) ||
      comandos < 0 ||
      !Number.isSafeInteger(consultas + comandos)
    )
      throw new Error("Total de consumo inválido.");
    return { referencia: linha.referencia, consultas, comandos };
  });
}

/** As visitas não cobrem toda a franquia do fornecedor: o valor por pessoa é estimado. */
export function acrescentarTotaisDaVisita(
  amostra: AmostraDeConsumo,
  totais: readonly TotalDaVisita[],
) {
  const recurso = "vercel_chamadas_funcoes";
  const existente = amostra.medidas.find((medida) => medida.recurso === recurso);
  const por_pessoa = totais.map(({ referencia, consultas, comandos }) => ({
    referencia,
    quantidade: consultas + comandos,
  }));
  const medida: MedidaDeCota = existente
    ? { ...existente, por_pessoa, natureza: "estimado" }
    : { recurso, atual: null, compartilhado: null, por_pessoa, natureza: "estimado" };
  return { ...amostra, medidas: [...amostra.medidas.filter((m) => m.recurso !== recurso), medida] };
}

/** A entrega usa o mesmo caminho da sonda, sem consultar nem acordar o banco. */
export async function alertarCotas(
  relatorio: ReturnType<typeof relatorioDeConsumo>,
  horario: string,
  enviar: EnviarAlerta,
) {
  let falhas = 0;
  for (const recurso of relatorio.recursos) {
    for (const limiar of recurso.alertas) {
      await enviarComRepeticao(
        enviar,
        {
          codigo: "cota_proxima",
          contagem: 1,
          horario: instante(horario),
          recurso: recurso.id,
          limiar,
          roteiro: "docs/operacao/incidentes.md#cota-esgotada",
        },
        () => {
          falhas++;
        },
      );
    }
  }
  return { falhas };
}

if (import.meta.main) {
  try {
    const arquivo = process.argv[2];
    if (!arquivo) throw new Error("Informe um arquivo local de amostras.");
    const caminho = realpathSync(arquivo);
    if (caminho.split(sep).some((parte) => parte.startsWith(".env")))
      throw new Error("Arquivo de amostras inválido.");
    const configuracao = JSON.parse(readFileSync(new URL("./cotas.json", import.meta.url), "utf8"));
    const amostra = JSON.parse(readFileSync(caminho, "utf8"));
    // Uma entrada inválida não deve sequer iniciar a conexão.
    relatorioDeConsumo(configuracao, amostra);
    const remoto = process.env.BANCO_OPERACAO_URL;
    const local = remoto ? exigirBancoLocal(remoto) : conteiner().endereco();
    if (!local) throw new Error("O banco local não está no ar.");
    const banco = new pg.Client({
      host: local.host,
      port: local.porta,
      user: local.usuario,
      password: local.senha,
      database: remoto ? local.banco : "app",
    });
    let totais: TotalDaVisita[];
    try {
      await banco.connect();
      await banco.query("SET ROLE app_operator");
      totais = await lerTotaisDaVisita(
        {
          query: (texto, valores) =>
            banco.query<{ referencia: string; consultas: string; comandos: string }>(
              texto,
              valores,
            ),
        },
        amostra,
      );
    } finally {
      await banco.end();
    }
    const relatorio = {
      ...relatorioDeConsumo(configuracao, acrescentarTotaisDaVisita(amostra, totais)),
      uso_por_pessoa: totais,
    };
    await alertarCotas(relatorio, new Date().toISOString(), (alerta) => {
      process.stderr.write(`${JSON.stringify(alerta)}\n`);
    });
    process.stdout.write(`${JSON.stringify(relatorio, null, 2)}\n`);
  } catch {
    process.stderr.write("Não foi possível ler as cotas ou a amostra local.\n");
    process.exitCode = 1;
  }
}
