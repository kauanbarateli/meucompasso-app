/** Estado do seletor: não aceita identidade informada pelo navegador. */

import { createHash, randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { CredencialDoDriveRejeitada } from "@app/conectores/google/drive";
import type { Contexto, Ler } from "@app/servidor/modulo";
import { sql } from "kysely";
import { apagarPedido } from "./autorizacao.ts";
import { comAcessoDoConector, geracaoDoConteudo } from "./conteudo.ts";
import { type AcessoRecusado, acessoEmDia, renovarRecusado } from "./drive-na-origem.ts";
import type { Fontes } from "./fontes.ts";
import { CONSULTAR_DRIVE, GOOGLE, SELETOR_DRIVE } from "./google-constantes.ts";
import { lerConexao, travarContas } from "./linhas.ts";

const resumo = (texto: string) => createHash("sha256").update(texto).digest();
const sortear = () => randomBytes(32).toString("base64url");
const fim = (inicio: string) => instante(new Date(Date.parse(inicio) + 600_000).toISOString());

type Dono = { titular: Id; sessao: string; conexao: Id };
export async function abrirSeletorDrive(fontes: Fontes, { titular, sessao, conexao }: Dono) {
  const seletor = fontes.provedores.get(GOOGLE)?.seletorDrive;
  if (!seletor) return null;
  const estado = sortear();
  const verificador = sortear();
  const aberta = await fontes.banco.comoPessoa(titular, async (banco) => {
    const conta = await fontes.conta.ler(banco, titular);
    if (!conta) return false;
    const contexto = { banco, titular, fuso: conta.fuso, agora: fontes.relogio.agora() };
    await travarContas(contexto);
    const origem = await lerConexao(contexto, conexao, "escrita");
    const geracao = await geracaoDoConteudo(contexto, { conexao, permissao: CONSULTAR_DRIVE });
    if (!origem || origem.servico !== GOOGLE || geracao === null) return false;
    const id = fontes.ids.novo();
    await banco
      .insertInto("connection_requests")
      .values({
        owner_id: titular,
        id,
        service: SELETOR_DRIVE,
        state_hash: resumo(estado),
        session_hash: resumo(sessao),
        connection_id: conexao,
        created_at: contexto.agora,
        expires_at: fim(contexto.agora),
      })
      .execute();
    await fontes.segredos.guardar(banco, titular, id, { verificador, geracao });
    return true;
  });
  if (!aberta) return null;
  return seletor.endereco({ estado, desafio: resumo(verificador).toString("base64url") });
}

export async function concluirSeletorDrive(
  fontes: Fontes,
  entrada: {
    titular: Id;
    sessao: string;
    estado: string;
    codigo: string;
    ids: readonly string[];
    sessaoAindaVale(): Promise<boolean>;
  },
) {
  const seletor = fontes.provedores.get(GOOGLE)?.seletorDrive;
  if (
    !seletor ||
    !/^[A-Za-z0-9_-]{43}$/.test(entrada.estado) ||
    !entrada.codigo ||
    entrada.codigo.length > 8000 ||
    entrada.ids.length > 100 ||
    entrada.ids.some((id) => !/^[A-Za-z0-9_-]{1,200}$/.test(id))
  )
    return null;
  const { titular, sessao, estado } = entrada;
  const ler: Ler = async (trabalho) =>
    fontes.banco.comoPessoa(titular, async (banco) => {
      const conta = await fontes.conta.ler(banco, titular);
      if (!conta) throw new Error("Conta indisponível.");
      return trabalho({ banco, titular, fuso: conta.fuso, agora: fontes.relogio.agora() });
    });
  const pedido = await ler(async (contexto) => {
    const linha = await contexto.banco
      .selectFrom("connection_requests")
      .select(["id", "connection_id"])
      .where("owner_id", "=", titular)
      .where("service", "=", SELETOR_DRIVE)
      .where("state_hash", "=", resumo(estado))
      .where("session_hash", "=", resumo(sessao))
      .where("consumed_at", "is", null)
      .where("expires_at", ">", contexto.agora)
      .executeTakeFirst();
    if (!linha?.connection_id) return null;
    const secreto = await fontes.segredos.ler(contexto.banco, titular, linha.id as Id);
    if (
      !secreto ||
      typeof secreto !== "object" ||
      !("verificador" in secreto) ||
      !("geracao" in secreto) ||
      typeof secreto.verificador !== "string" ||
      typeof secreto.geracao !== "number"
    )
      return null;
    return {
      id: linha.id as Id,
      conexao: linha.connection_id as Id,
      verificador: secreto.verificador,
      geracao: secreto.geracao,
    };
  });
  if (!pedido) return null;
  const conferirGeracao = async () => {
    const atual = await ler((contexto) =>
      geracaoDoConteudo(contexto, { conexao: pedido.conexao, permissao: CONSULTAR_DRIVE }),
    );
    if (atual !== pedido.geracao || !(await entrada.sessaoAindaVale()))
      throw new Error("Seleção indisponível.");
  };
  await conferirGeracao();
  let aceitos: readonly string[] | null = null;
  const recusados: AcessoRecusado[] = [];
  const escolher = async (acesso: string, geracao: number) => {
    if (geracao !== pedido.geracao) throw new Error("Seleção indisponível.");
    aceitos = await seletor.conferir(
      acesso,
      entrada.ids,
      conferirGeracao,
      AbortSignal.timeout(fontes.prazoMs),
    );
    // Só trocamos o código quando a escolha ainda não está acessível: a credencial
    // recebida é descartada, sem revogar a autorização da identidade verificada.
    if (aceitos.length < new Set(entrada.ids).size) {
      await fontes.exigirConector?.(GOOGLE);
      await seletor.trocarCodigo(
        entrada.codigo,
        pedido.verificador,
        AbortSignal.timeout(fontes.prazoMs),
      );
      await conferirGeracao();
      aceitos = await seletor.conferir(
        acesso,
        entrada.ids,
        conferirGeracao,
        AbortSignal.timeout(fontes.prazoMs),
      );
    }
  };
  let chamou: boolean;
  await acessoEmDia(fontes, ler, ler, pedido.conexao);
  try {
    chamou = await comAcessoDoConector(
      fontes.segredos,
      ler,
      { conexao: pedido.conexao, permissao: CONSULTAR_DRIVE },
      async (acesso, geracao) => {
        try {
          await escolher(acesso, geracao);
        } catch (erro) {
          if (erro instanceof CredencialDoDriveRejeitada) recusados.push({ geracao, acesso });
          throw erro;
        }
      },
      fontes.exigirConector,
    );
  } catch (erro) {
    for (const usado of recusados) await renovarRecusado(fontes, ler, pedido.conexao, usado);
    throw erro;
  }
  if (!chamou || !aceitos) return null;
  await conferirGeracao();
  const validados: readonly string[] = aceitos;
  if (validados.some((id) => !entrada.ids.includes(id))) throw new Error("Seleção inválida.");
  return ler(async (contexto: Contexto) => {
    await travarContas(contexto);
    const conexao = await lerConexao(contexto, pedido.conexao, "escrita");
    if (
      !conexao ||
      conexao.servico !== GOOGLE ||
      conexao.geracao !== pedido.geracao ||
      (await geracaoDoConteudo(contexto, {
        conexao: pedido.conexao,
        permissao: CONSULTAR_DRIVE,
      })) !== pedido.geracao
    )
      return null;
    const consumida = await contexto.banco
      .updateTable("connection_requests")
      .set({ consumed_at: contexto.agora })
      .where("owner_id", "=", titular)
      .where("id", "=", pedido.id)
      .where("service", "=", SELETOR_DRIVE)
      .where("state_hash", "=", resumo(estado))
      .where("session_hash", "=", resumo(sessao))
      .where("connection_id", "=", pedido.conexao)
      .where("consumed_at", "is", null)
      .where("expires_at", ">", contexto.agora)
      .returning("id")
      .executeTakeFirst();
    if (!consumida) return null;
    const locais: Id[] = [];
    for (const externo of new Set(validados)) {
      const id = fontes.ids.novo();
      const { rows } = await sql<{ id: Id }>`
        INSERT INTO google_drive_items (owner_id, id, connection_id, external_id, created_at, changed_at, changed_channel)
        VALUES (${titular}::uuid, ${id}::uuid, ${pedido.conexao}::uuid, ${externo}, ${contexto.agora}::timestamptz, ${contexto.agora}::timestamptz, 'web')
        ON CONFLICT (owner_id, connection_id, external_id) DO UPDATE SET status = 'active', version = google_drive_items.version + 1, changed_at = excluded.changed_at, changed_channel = 'web' 
        RETURNING id
      `.execute(contexto.banco);
      if (!rows[0]) throw new Error("Não foi possível guardar a seleção.");
      locais.push(rows[0].id);
    }
    await apagarPedido(fontes.segredos, contexto, pedido.id);
    return {
      conexao: pedido.conexao,
      itens: locais,
      recusados: new Set(entrada.ids).size - new Set(validados).size,
    };
  });
}
