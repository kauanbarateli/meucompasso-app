/** Escritas técnicas do controle de acesso: a função privada nunca recebe esta transação. */
import { createHash, randomBytes } from "node:crypto";
import { type Id, identificador } from "@app/base/identificadores";
import { sql } from "kysely";
import type { Banco } from "../banco.ts";
import type { Transacao } from "../modulo.ts";
import { Recusa } from "./recusa.ts";

/** Separa nomes de módulos e grupos sem colisão por concatenação ambígua. */
export function escopoDeModulo(modulo: string, grupo: string): string {
  if (!/^[a-z][a-zA-Z0-9_-]{0,63}$/.test(modulo) || !/^[a-z][a-zA-Z0-9_-]{0,63}$/.test(grupo)) {
    throw new Error("Nome de controle de acesso inválido.");
  }
  return `s${createHash("sha256")
    .update(JSON.stringify([modulo, grupo]))
    .digest("hex")
    .slice(0, 63)}`;
}

export interface LimiteDeTentativas {
  grupo: string;
  via: string;
  recurso: Id;
  limite: number;
  esperaInicialSegundos: number;
  esperaMaximaSegundos: number;
}

/** Uma transação termina antes da conferência. Cair depois dela continua contando. */
export async function reservarTentativa(banco: Banco, titular: Id, limite: LimiteDeTentativas) {
  const { grupo, via, recurso, esperaInicialSegundos, esperaMaximaSegundos } = limite;
  if (
    !/^[a-z][a-zA-Z0-9_-]{0,63}$/.test(grupo) ||
    !/^[a-z][a-zA-Z0-9_-]{0,63}$/.test(via) ||
    !Number.isSafeInteger(limite.limite) ||
    limite.limite < 1 ||
    limite.limite > 100 ||
    !Number.isSafeInteger(esperaInicialSegundos) ||
    esperaInicialSegundos < 1 ||
    !Number.isSafeInteger(esperaMaximaSegundos) ||
    esperaMaximaSegundos < esperaInicialSegundos ||
    esperaMaximaSegundos > 86_400
  )
    throw new Error("Configuração de controle de acesso inválida.");
  return banco.comoPessoa(titular, async (transacao) => {
    await sql`INSERT INTO private_access_attempts (owner_id, scope, resource_id, channel)
      VALUES (${titular}, ${grupo}, ${recurso}, ${via}) ON CONFLICT DO NOTHING`.execute(transacao);
    const { rows } = await sql<{ failures: number; blocked_until: Date | null; agora: Date }>`
      SELECT failures, blocked_until, clock_timestamp() AS agora FROM private_access_attempts
      WHERE owner_id = ${titular} AND scope = ${grupo} AND resource_id = ${recurso} AND channel = ${via}
      FOR UPDATE`.execute(transacao);
    const linha = rows[0];
    if (!linha) throw new Error("Controle de acesso ausente.");
    if (linha.blocked_until && linha.blocked_until > linha.agora) return false;
    if (linha.failures >= limite.limite && !linha.blocked_until) {
      const expoente = Math.min(linha.failures - limite.limite, 30);
      const espera = Math.min(esperaMaximaSegundos, esperaInicialSegundos * 2 ** expoente);
      await sql`UPDATE private_access_attempts SET blocked_until = clock_timestamp() + ${espera} * interval '1 second',
        updated_at = clock_timestamp()
        WHERE owner_id = ${titular} AND scope = ${grupo} AND resource_id = ${recurso} AND channel = ${via}`.execute(
        transacao,
      );
      return false;
    }
    await sql`UPDATE private_access_attempts SET failures = LEAST(failures + 1, 10000),
      blocked_until = NULL, updated_at = clock_timestamp()
      WHERE owner_id = ${titular} AND scope = ${grupo} AND resource_id = ${recurso} AND channel = ${via}`.execute(
      transacao,
    );
    return true;
  });
}

/** Só a mesma época pode zerar: a troca e a confirmação ficam na mesma transação. */
export async function concluirTentativaNaTransacao(
  transacao: Transacao,
  titular: Id,
  limite: LimiteDeTentativas,
  epoca: string,
) {
  const { rows } = await sql<{ epoch: string }>`SELECT epoch FROM private_access_epochs
    WHERE owner_id = ${titular} AND scope = ${limite.grupo} AND resource_id = ${limite.recurso}
    FOR UPDATE`.execute(transacao);
  if (rows[0]?.epoch !== epoca) return false;
  await sql`UPDATE private_access_attempts SET failures = 0, blocked_until = NULL,
    updated_at = clock_timestamp() WHERE owner_id = ${titular} AND scope = ${limite.grupo}
    AND resource_id = ${limite.recurso} AND channel = ${limite.via}`.execute(transacao);
  return true;
}

/** Só uma conferência correta zera; a recusa e a falha do processo preservam a reserva. */
export async function concluirTentativa(
  banco: Banco,
  titular: Id,
  limite: LimiteDeTentativas,
  epoca: string,
) {
  return banco.comoPessoa(titular, (transacao) =>
    concluirTentativaNaTransacao(transacao, titular, limite, epoca),
  );
}

export interface VinculoDoPasse {
  grupo: string;
  recurso: Id;
  geracao: number;
  sessao: string;
  validadeSegundos: number;
  epoca?: string;
}

/** Época observada antes de conferir a prova. Excluir e recriar sorteia outra época. */
export async function observarEpoca(banco: Banco, titular: Id, grupo: string, recurso: Id) {
  return banco.comoPessoa(titular, async (transacao) => {
    await sql`INSERT INTO private_access_epochs (owner_id, scope, resource_id)
      VALUES (${titular}, ${grupo}, ${recurso}) ON CONFLICT DO NOTHING`.execute(transacao);
    const { rows } = await sql<{ epoch: string }>`SELECT epoch FROM private_access_epochs
      WHERE owner_id = ${titular} AND scope = ${grupo} AND resource_id = ${recurso}`.execute(
      transacao,
    );
    if (!rows[0]) throw new Error("Época de acesso ausente.");
    return rows[0].epoch;
  });
}

/** Trocas e bloqueio invalidam passes sob a mesma trava usada por emissão e comandos. */
export async function invalidarPasses(
  transacao: Transacao,
  titular: Id,
  grupo: string,
  recurso: Id,
) {
  await sql`INSERT INTO private_access_epochs (owner_id, scope, resource_id)
    VALUES (${titular}, ${grupo}, ${recurso}) ON CONFLICT (owner_id, scope, resource_id)
    DO UPDATE SET epoch = gen_random_uuid(), updated_at = clock_timestamp()`.execute(transacao);
  await sql`DELETE FROM private_access_passes WHERE owner_id = ${titular}
    AND scope = ${grupo} AND resource_id = ${recurso}`.execute(transacao);
}

/** O valor claro só sai na resposta; o banco recebe exclusivamente seu resumo. */
export async function emitirPasse(banco: Banco, titular: Id, vinculo: VinculoDoPasse) {
  if (
    !vinculo.epoca ||
    !Number.isSafeInteger(vinculo.geracao) ||
    vinculo.geracao < 1 ||
    !Number.isSafeInteger(vinculo.validadeSegundos) ||
    vinculo.validadeSegundos < 1 ||
    vinculo.validadeSegundos > 3600 ||
    !/^[A-Za-z0-9_-]{43}$/.test(vinculo.sessao)
  ) {
    throw new Error("Vínculo do passe inválido.");
  }
  const passe = randomBytes(32).toString("base64url");
  const resumo = createHash("sha256").update(passe).digest();
  await banco.comoPessoa(titular, async (transacao) => {
    const { rows } = await sql<{ epoch: string }>`SELECT epoch FROM private_access_epochs
      WHERE owner_id = ${titular} AND scope = ${vinculo.grupo} AND resource_id = ${vinculo.recurso}
      FOR UPDATE`.execute(transacao);
    if (rows[0]?.epoch !== vinculo.epoca) throw new Recusa("sem_permissao");
    await sql`UPDATE private_access_epochs SET updated_at = clock_timestamp()
      WHERE owner_id = ${titular} AND scope = ${vinculo.grupo} AND resource_id = ${vinculo.recurso}`.execute(
      transacao,
    );
    await sql`INSERT INTO private_access_passes (owner_id, scope, resource_id, generation, epoch, session_hash, pass_hash, expires_at)
      VALUES (${titular}, ${vinculo.grupo}, ${vinculo.recurso}, ${vinculo.geracao}, ${vinculo.epoca}, ${vinculo.sessao},
        ${resumo}, clock_timestamp() + ${vinculo.validadeSegundos} * interval '1 second')`.execute(
      transacao,
    );
  });
  return passe;
}

/** A linha permanece travada na transação que gravará o comando. */
export async function conferirPasse(
  banco: Transacao,
  titular: Id,
  passe: string | undefined,
  vinculo: VinculoDoPasse,
) {
  if (!passe || !/^[A-Za-z0-9_-]{43}$/.test(passe)) return false;
  if (
    !Number.isSafeInteger(vinculo.validadeSegundos) ||
    vinculo.validadeSegundos < 1 ||
    vinculo.validadeSegundos > 3600 ||
    !/^[A-Za-z0-9_-]{43}$/.test(vinculo.sessao)
  )
    return false;
  const resumo = createHash("sha256").update(passe).digest();
  const { rows } = await sql<{ epoch: string }>`SELECT epoch FROM private_access_epochs
    WHERE owner_id = ${titular} AND scope = ${vinculo.grupo} AND resource_id = ${vinculo.recurso}
    FOR UPDATE`.execute(banco);
  if (!rows[0]) return false;
  const resultado = await sql`UPDATE private_access_passes
    SET expires_at = clock_timestamp() + ${vinculo.validadeSegundos} * interval '1 second'
    WHERE owner_id = ${titular} AND scope = ${vinculo.grupo} AND resource_id = ${vinculo.recurso}
      AND generation = ${vinculo.geracao} AND epoch = ${rows[0].epoch} AND session_hash = ${vinculo.sessao}
      AND pass_hash = ${resumo} AND expires_at > clock_timestamp() RETURNING pass_hash`.execute(
    banco,
  );
  if (resultado.rows.length !== 1) return false;
  await sql`UPDATE private_access_epochs SET updated_at = clock_timestamp()
    WHERE owner_id = ${titular} AND scope = ${vinculo.grupo} AND resource_id = ${vinculo.recurso}`.execute(
    banco,
  );
  return true;
}

/** Aceita apenas identificadores validados; nenhuma entrada arbitrária vai às tabelas técnicas. */
export function recursoDeclarado(entrada: unknown, campo: string): Id | null {
  if (!entrada || typeof entrada !== "object" || !Object.hasOwn(entrada, campo)) return null;
  const valor = (entrada as Record<string, unknown>)[campo];
  if (typeof valor !== "string") return null;
  try {
    return identificador(valor);
  } catch {
    return null;
  }
}

export function geracaoDeclarada(entrada: unknown, campo: string): number | null {
  if (!entrada || typeof entrada !== "object" || !Object.hasOwn(entrada, campo)) return null;
  const valor = (entrada as Record<string, unknown>)[campo];
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor > 0 ? valor : null;
}

/** Bloqueio só revoga depois de conferir o passe da sessão na mesma transação. */
export async function bloquearComPasse(
  banco: Banco,
  titular: Id,
  passe: string | undefined,
  vinculo: VinculoDoPasse,
) {
  return banco.comoPessoa(titular, async (transacao) => {
    if (!(await conferirPasse(transacao, titular, passe, vinculo))) return false;
    await invalidarPasses(transacao, titular, vinculo.grupo, vinculo.recurso);
    return true;
  });
}
