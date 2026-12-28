import type { Id } from "@app/base/identificadores";
import { type Instante, instante } from "@app/base/tempo";
import type { Banco } from "@app/servidor/banco";
import {
  type Contexto,
  type LeitorDeConta,
  type Ler,
  POSSE_DO_TRABALHO_MS,
} from "@app/servidor/modulo";
import { sql } from "kysely";
import { z } from "zod";
import { LIMITES } from "../contrato.ts";
import { em, planejar, temTrabalhoVivo } from "./fila.ts";
import type { FontesDoModulo } from "./fontes.ts";
import { ESPERAS_MINUTOS, MINUTO_MS, PRAZO_DE_REVOGACAO_NA_EXCLUSAO_DIAS } from "./limites.ts";
import { type NaConta, travarContas } from "./linhas.ts";
import { type Credencial, chamar, lerCredencial, type Provedor } from "./provedor.ts";

export const REVOGAR_CONCESSAO = "revogarConcessaoDeConexao";

interface IdentidadeDaConcessao {
  servico: string;
  identidade: string;
}

interface LinhaDaRevogacao {
  id: Id;
  service: string;
  external_id: string;
  retry_count: number;
}

export async function exclusaoDesde({ banco, titular }: Pick<NaConta, "banco" | "titular">) {
  const linha = await banco
    .selectFrom("connection_account_deletions")
    .select("started_at")
    .where("owner_id", "=", titular)
    .executeTakeFirst();
  return linha ? instante((linha.started_at as Date).toISOString()) : null;
}

export async function marcarExclusao({ banco, titular, agora }: NaConta) {
  await banco
    .insertInto("connection_account_deletions")
    .values({ owner_id: titular, started_at: agora })
    .onConflict((conflito) => conflito.column("owner_id").doNothing())
    .execute();
}

function prazoDaExclusao(desde: Instante | null) {
  return desde ? em(desde, PRAZO_DE_REVOGACAO_NA_EXCLUSAO_DIAS * 24 * 60 * MINUTO_MS) : null;
}

/** Ordena pedidos e descartes antes de consultar todas as concessões Google. */
export async function travarConcessoesGoogle({ banco }: NaConta) {
  await sql`SELECT pg_advisory_xact_lock(1940641001, 1)`.execute(banco);
}

/** O que impede a revogação: uma conexão, que dura, ou um pedido em aberto, que passa. */
export type Protecao = "conexao" | "pedido" | null;

async function googleProtegido(
  { prazoMs }: FontesDoModulo,
  contexto: NaConta,
  identidade: string | null,
  pedido: Id | null = null,
): Promise<Protecao> {
  await travarConcessoesGoogle(contexto);
  const { agora, banco } = contexto;
  const resultado = await sql<{
    protecao: Protecao;
  }>`SELECT public.google_concessao_protegida(${identidade}, ${pedido}::uuid, ${agora},
      ${em(agora, -2 * prazoMs)}) AS protecao`.execute(banco);
  const [linha] = resultado.rows;
  return linha ? linha.protecao : "conexao";
}

function anotarDescarte(
  fontes: FontesDoModulo,
  servico: string,
  codigo:
    | "concessao_protegida_descartada"
    | "concessao_sem_identidade_descartada" = "concessao_protegida_descartada",
) {
  fontes.registrar({
    evento: "conexao",
    nome: servico,
    codigo,
    duracao_ms: 0,
    contagem: 1,
  });
}

export async function protecaoDaConcessao(
  fontes: FontesDoModulo,
  contexto: NaConta,
  { servico, identidade }: IdentidadeDaConcessao,
): Promise<Protecao> {
  if (servico === "google") return googleProtegido(fontes, contexto, identidade);
  const ligada = await contexto.banco
    .selectFrom("connections")
    .select("id")
    .where("owner_id", "=", contexto.titular)
    .where("service", "=", servico)
    .where("external_id", "=", identidade)
    .where("status", "!=", "disconnected")
    .executeTakeFirst();
  return ligada ? "conexao" : null;
}

const paraIdentidade = (
  revogacoes: ReturnType<typeof doTitular>,
  { servico, identidade }: IdentidadeDaConcessao,
) => revogacoes.where("service", "=", servico).where("external_id", "=", identidade);

const doTitular = ({ banco, titular }: NaConta) =>
  banco.selectFrom("connection_revocations").where("owner_id", "=", titular);

/**
 * Sob a trava das concessões: há uma revogação do Google no ar, de qualquer conta? O trabalho
 * só conta por dois prazos da chamada depois de tomado.
 */
export async function temRevogacaoGoogleNoAr(
  { prazoMs }: FontesDoModulo,
  { banco, agora }: NaConta,
) {
  const posseMinima = em(agora, POSSE_DO_TRABALHO_MS - 2 * prazoMs);
  const resultado = await sql<{
    noAr: boolean;
  }>`SELECT public.google_revogacao_em_curso(${agora}, ${posseMinima}) AS "noAr"`.execute(banco);
  return resultado.rows[0]?.noAr !== false;
}

/** Consultada sob a mesma trava do titular que antecede a chamada de revogação. */
export async function temRevogacaoEmCurso(contexto: NaConta, conta: IdentidadeDaConcessao) {
  const { banco, titular, agora } = contexto;
  // Uma troca sem identidade sendo revogada pode ser desta conta externa.
  const semIdentidade = await banco
    .selectFrom("connection_requests")
    .select("id")
    .where("owner_id", "=", titular)
    .where("service", "=", conta.servico)
    .where("revoking_until", ">", agora)
    .limit(1)
    .executeTakeFirst();
  if (semIdentidade) return true;
  return Boolean(
    await banco
      .selectFrom("jobs")
      .select("id")
      .where("owner_id", "=", titular)
      .where("kind", "=", "conexoes")
      .where("entity_type", "=", REVOGAR_CONCESSAO)
      .where("status", "=", "running")
      .where("connection_id", "in", paraIdentidade(doTitular(contexto), conta).select("id"))
      .limit(1)
      .executeTakeFirst(),
  );
}

async function guardarParaRevogar(
  fontes: FontesDoModulo,
  contexto: Contexto,
  { servico, identidade }: IdentidadeDaConcessao,
  credencial: Credencial,
) {
  const { banco, titular } = contexto;
  const id = fontes.ids.novo();
  await banco
    .insertInto("connection_revocations")
    .values({ owner_id: titular, id, service: servico, external_id: identidade })
    .execute();
  await fontes.segredos.guardar(banco, titular, id, credencial);
  await planejar(fontes, contexto, REVOGAR_CONCESSAO, id);
}

type Destino =
  | { tipo: "usar"; conexao: Id; anterior?: Credencial | null }
  | { tipo: "revogar_na_conexao"; conexao: Id }
  | {
      tipo: "revogar";
      motivo: "troca_descartada" | "renovacao_preterida" | "gravar_falhou";
    };

/** Toda credencial recebida tem um destino na transação que decidiu sobre ela. */
export async function destinarCredencial(
  fontes: FontesDoModulo,
  contexto: Contexto,
  conta: IdentidadeDaConcessao,
  credencial: Credencial,
  destino: Destino,
) {
  if (destino.tipo === "revogar") {
    // Um pedido em aberto passa: a credencial espera na fila. A conexão dura: a credencial
    // sai, e fica registrado que a revogação não foi feita.
    if (
      conta.servico === "google" &&
      (await protecaoDaConcessao(fontes, contexto, conta)) === "conexao"
    ) {
      anotarDescarte(fontes, conta.servico);
      anotarRevogacaoIncerta(fontes, conta.servico);
      return;
    }
    await guardarParaRevogar(fontes, contexto, conta, credencial);
    return;
  }
  const anterior = destino.tipo === "usar" ? destino.anterior : null;
  if (
    anterior &&
    anterior.acesso !== credencial.acesso &&
    (!anterior.renovacao || anterior.renovacao !== credencial.renovacao)
  ) {
    // Outra concessão da mesma identidade ainda pode ser válida. Ela sai na desconexão.
    await guardarParaRevogar(fontes, contexto, conta, anterior);
  }
  await fontes.segredos.guardar(contexto.banco, contexto.titular, destino.conexao, credencial);
}

export interface ContextoDaCompensacao {
  banco: Pick<Banco, "comoPessoa">;
  conta: LeitorDeConta;
  titular: Id;
  agora: Instante;
}

/**
 * A transação que receberia o segredo falhou depois de a origem conceder acesso. Anota a
 * revogação e não chama ninguém: a fila chama o provedor fora de transação.
 */
export async function compensarCredencial(
  fontes: FontesDoModulo,
  { banco, conta, titular, agora }: ContextoDaCompensacao,
  contaExterna: IdentidadeDaConcessao,
  credencial: Credencial,
) {
  let tratada = false;
  try {
    tratada = await banco.comoPessoa(titular, async (transacao) => {
      const contexto = { banco: transacao, titular, agora };
      await travarContas(contexto);
      const dados = await conta.ler(transacao, titular);
      if (!dados) return false;
      await destinarCredencial(
        fontes,
        { ...contexto, fuso: dados.fuso },
        contaExterna,
        credencial,
        { tipo: "revogar", motivo: "gravar_falhou" },
      );
      return true;
    });
  } catch {
    // Sem acesso ao banco, não se pode afirmar que a revogação pouparia uma conexão válida.
  }
  if (!tratada) anotarRevogacaoIncerta(fontes, contaExterna.servico);
}

export async function despertarRevogacoes(contexto: Contexto, conta: IdentidadeDaConcessao) {
  const { banco, titular, agora } = contexto;
  await banco
    .updateTable("jobs")
    .set({ run_at: agora })
    .where("owner_id", "=", titular)
    .where("kind", "=", "conexoes")
    .where("entity_type", "=", REVOGAR_CONCESSAO)
    .where("status", "=", "pending")
    .where("connection_id", "in", paraIdentidade(doTitular(contexto), conta).select("id"))
    .execute();
}

export function anotarRevogacaoIncerta(fontes: FontesDoModulo, servico: string) {
  fontes.registrar({
    evento: "conexao",
    nome: servico,
    codigo: "revogacao_nao_confirmada",
    duracao_ms: 0,
    contagem: 1,
  });
}

export async function confirmarRevogacao(
  fontes: FontesDoModulo,
  provedor: Provedor,
  credencial: Credencial,
) {
  return Boolean(
    await chamar(
      provedor,
      "revogar",
      fontes,
      async (sinal) => (await provedor.autorizador.revogar(credencial, sinal)) === undefined,
      z.literal(true),
    ),
  );
}

/**
 * A origem pode revogar a concessão boa junto desta, inclusive durante uma reconexão. Decide
 * sob as travas e, se for o caso, anota no pedido que a revogação vai começar. Quem chama o
 * provedor é o chamador, depois de fechar a transação.
 */
export async function anotarRevogacaoSemIdentidade(
  fontes: FontesDoModulo,
  contexto: Contexto,
  servico: string,
  pedido: Id,
): Promise<"revogar" | "descartar"> {
  await travarContas(contexto);
  const protegida =
    servico === "google"
      ? await googleProtegido(fontes, contexto, null, pedido)
      : await contexto.banco
          .selectFrom("connections")
          .select("id")
          .where("owner_id", "=", contexto.titular)
          .where("service", "=", servico)
          .where("status", "=", "active")
          .executeTakeFirst();
  if (protegida) {
    // Sem identidade a credencial não se guarda, então não há o que esperar.
    anotarDescarte(fontes, servico, "concessao_sem_identidade_descartada");
    anotarRevogacaoIncerta(fontes, servico);
    return "descartar";
  }
  await contexto.banco
    .updateTable("connection_requests")
    .set((e) => ({
      revoking_until: em(contexto.agora, 2 * fontes.prazoMs),
      version: e("version", "+", 1),
    }))
    .where("owner_id", "=", contexto.titular)
    .where("id", "=", pedido)
    .execute();
  return "revogar";
}

async function apagar(
  fontes: FontesDoModulo,
  { banco, titular }: NaConta,
  linha: LinhaDaRevogacao,
  confirmada: boolean,
) {
  await fontes.segredos.apagar(banco, titular, linha.id);
  await banco
    .deleteFrom("connection_revocations")
    .where("owner_id", "=", titular)
    .where("id", "=", linha.id)
    .execute();
  if (!confirmada) anotarRevogacaoIncerta(fontes, linha.service);
}

export async function prepararRevogacoesDaExclusao(fontes: FontesDoModulo, contexto: Contexto) {
  const linhas = (await doTitular(contexto).selectAll().execute()) as LinhaDaRevogacao[];
  const prazo = prazoDaExclusao(await exclusaoDesde(contexto));
  for (const linha of linhas) {
    if (prazo && prazo <= contexto.agora) {
      await apagar(fontes, contexto, linha, false);
    } else if (!(await temTrabalhoVivo(contexto, linha.id, REVOGAR_CONCESSAO))) {
      await planejar(fontes, contexto, REVOGAR_CONCESSAO, linha.id);
    }
  }
  return linhas.length === 0 || Boolean(prazo && prazo <= contexto.agora);
}

export type RevogacaoPreparada = {
  tipo: typeof REVOGAR_CONCESSAO;
  resultado: "confirmada" | "incerta" | "conexao_protegida" | "pedido_em_aberto" | "descartada";
};

export async function prepararRevogacao(
  fontes: FontesDoModulo,
  id: Id,
  ler: Ler,
): Promise<RevogacaoPreparada | null> {
  const alvo = await ler(async (contexto) => {
    await travarContas(contexto);
    const linha = (await doTitular(contexto).selectAll().where("id", "=", id).executeTakeFirst()) as
      | LinhaDaRevogacao
      | undefined;
    if (!linha) return null;
    const prazo = prazoDaExclusao(await exclusaoDesde(contexto));
    if (prazo && prazo <= contexto.agora) return { linha, credencial: null, protecao: null };
    const protecao = await protecaoDaConcessao(fontes, contexto, {
      servico: linha.service,
      identidade: linha.external_id,
    });
    // A posse já é running e é a intenção anotada: se a troca venceu a trava do titular,
    // esta leitura vê a conexão que ela ativou; se a fila venceu, a troca vê a posse. Para
    // o Google, nenhuma autorização começa enquanto a posse valer.
    const credencial = protecao ? null : await lerCredencial(fontes.segredos, contexto, id);
    return { linha, credencial, protecao };
  });
  if (!alvo) return null;
  const provedor = fontes.provedores.get(alvo.linha.service);
  const confirmada =
    provedor && alvo.credencial && (await confirmarRevogacao(fontes, provedor, alvo.credencial));
  return { tipo: REVOGAR_CONCESSAO, resultado: resultadoDa(alvo, Boolean(confirmada)) };
}

function resultadoDa(
  { linha, protecao }: { linha: LinhaDaRevogacao; protecao: Protecao },
  confirmada: boolean,
): RevogacaoPreparada["resultado"] {
  if (protecao === "pedido") return "pedido_em_aberto";
  if (protecao) return linha.service === "google" ? "descartada" : "conexao_protegida";
  return confirmada ? "confirmada" : "incerta";
}

export async function gravarRevogacao(
  fontes: FontesDoModulo,
  contexto: Contexto,
  id: Id,
  { resultado }: RevogacaoPreparada,
) {
  const { banco, titular, agora } = contexto;
  await travarContas(contexto);
  const linha = (await doTitular(contexto)
    .selectAll()
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst()) as LinhaDaRevogacao | undefined;
  if (!linha) return;
  const prazo = prazoDaExclusao(await exclusaoDesde(contexto));
  if (resultado === "descartada") anotarDescarte(fontes, linha.service);
  // Só a confirmada conta como feita: o descarte e o prazo ficam registrados como não feitos.
  if (resultado === "confirmada" || resultado === "descartada" || (prazo && prazo <= agora)) {
    await apagar(fontes, contexto, linha, resultado === "confirmada");
    return;
  }
  // O pedido em aberto vence sozinho: olhar de novo quando ele já não valer.
  let espera = resultado === "pedido_em_aberto" ? LIMITES.autorizacaoMinutos : 360;
  if (resultado === "conexao_protegida") {
    const protegida = await protecaoDaConcessao(fontes, contexto, {
      servico: linha.service,
      identidade: linha.external_id,
    });
    // Se a desconexão encontrou esta posse em curso, ainda não havia o sucessor para despertar.
    if (!protegida) espera = 0;
  }
  if (resultado === "incerta") {
    const tentativa = Math.min(linha.retry_count + 1, ESPERAS_MINUTOS.length);
    espera = ESPERAS_MINUTOS[tentativa - 1] ?? espera;
    await banco
      .updateTable("connection_revocations")
      .set({ retry_count: tentativa })
      .where("owner_id", "=", titular)
      .where("id", "=", id)
      .execute();
  }
  const para = em(agora, espera * MINUTO_MS);
  await planejar(fontes, contexto, REVOGAR_CONCESSAO, id, prazo && prazo < para ? prazo : para);
}
