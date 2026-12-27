/**
 * A fila de envio (ADR 0063). O link e o código entram cifrados, presos à linha e ao titular, e a
 * linha some quando a mensagem sai, é recusada ou vence. `jobs` não serve: não guarda conteúdo, e
 * roda no papel da pessoa, que não alcança a identidade.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import type { Instante } from "@app/base/tempo";
import type { MensagemDeEmail, ProvedorDeEmail, RespostaDoProvedor } from "@app/conectores/email";
import type { Pool, PoolClient } from "pg";
import { modeloDeEmail, nomeDoRemetente, type TipoDeEmail } from "./lib/modelos-de-email.ts";

export { modeloDeEmail } from "./lib/modelos-de-email.ts";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

export const LIMITES_DE_EMAIL = {
  /** Ajustar à cota do provedor, quando houver um. */
  porHoraEEndereco: 5,
  tentativas: 6,
  esperasMs: [30_000, 2 * MINUTO, 10 * MINUTO, 30 * MINUTO],
  posseMs: MINUTO,
  /** O prazo do link, ou o tempo em que o aviso ainda serve. */
  validadeMs: { confirmacao: HORA, recuperacao: HORA, senha_trocada: DIA },
  supressaoMs: 180 * DIA,
  porPasso: 20,
} as const;

export interface FontesDoCorreio {
  conexoes: Pool;
  /** O segredo das sessões: dele saem, separadas, a chave da cifra e a do resumo. */
  segredo: string;
  provedor: ProvedorDeEmail;
  /** O endereço de quem envia, do ambiente. */
  remetente: string;
  agora: () => Instante;
  registrar: (registro: object) => void;
}

export type Retorno = "devolvido" | "reclamacao";

export interface Correio {
  /** Guarda a mensagem, se o endereço é de uma conta. Não diz se guardou. */
  enfileirar(mensagem: MensagemDeEmail): Promise<void>;
  /** Envia o que venceu. Só lança se o banco não responder. */
  despachar(): Promise<void>;
  /** A devolução e a reclamação que o provedor avisa: o endereço para de receber. */
  registrarRetorno(endereco: string, retorno: Retorno): Promise<void>;
  /** Para o alerta de cota: o que aconteceu no dia (`AAAA-MM-DD`, em UTC). */
  contagemDoDia(dia: string): Promise<Record<string, number>>;
}

/** Sem espaço nem quebra de linha: o que vira cabeçalho não ganha outro. */
const ENDERECO = /^[^\s@<>,;"]+@[^\s@<>,;"]+$/;

interface Linha {
  id: string;
  owner_id: string;
  kind: TipoDeEmail;
  address_hash: string;
  sealed: Buffer;
  attempts: number;
  expires_at: Date;
}

interface Conteudo {
  para: string;
  link?: string;
  codigo?: string;
}

async function emTransacao<T>(pool: Pool, executar: (conexao: PoolClient) => Promise<T>) {
  const conexao = await pool.connect();
  try {
    await conexao.query("BEGIN");
    const retorno = await executar(conexao);
    await conexao.query("COMMIT");
    return retorno;
  } catch (erro) {
    await conexao.query("ROLLBACK");
    throw erro;
  } finally {
    conexao.release();
  }
}

export function criarCorreio(fontes: FontesDoCorreio): Correio {
  const { conexoes, provedor, remetente, agora, registrar } = fontes;
  if (!ENDERECO.test(remetente)) throw new Error("O endereço de remetente é inválido.");
  const derivar = (uso: string) => Buffer.from(hkdfSync("sha256", fontes.segredo, "", uso, 32));
  const chaveDaCifra = derivar("fila-de-email/cifra/1");
  const chaveDoResumo = derivar("fila-de-email/resumo/1");

  const resumo = (endereco: string) =>
    createHmac("sha256", chaveDoResumo).update(endereco).digest("base64url");
  const normalizar = (endereco: string) => endereco.trim().toLowerCase();
  /** A linha e o titular a que a cifra pertence: copiada para outra, não abre. */
  const vinculo = (l: Pick<Linha, "id" | "owner_id" | "kind">) =>
    Buffer.from(`email/1|${l.owner_id}|${l.id}|${l.kind}`);

  function selar(linha: Pick<Linha, "id" | "owner_id" | "kind">, conteudo: Conteudo) {
    const nonce = randomBytes(12);
    const cifra = createCipheriv("aes-256-gcm", chaveDaCifra, nonce);
    cifra.setAAD(vinculo(linha));
    const texto = Buffer.concat([cifra.update(JSON.stringify(conteudo), "utf8"), cifra.final()]);
    return Buffer.concat([nonce, cifra.getAuthTag(), texto]);
  }

  /** Nulo quando não abre. O erro de dentro não sai: pode trazer pedaço do que foi aberto. */
  function abrir(linha: Linha): Conteudo | null {
    try {
      const { sealed } = linha;
      const cifra = createDecipheriv("aes-256-gcm", chaveDaCifra, sealed.subarray(0, 12), {
        authTagLength: 16,
      });
      cifra.setAAD(vinculo(linha));
      cifra.setAuthTag(sealed.subarray(12, 28));
      const texto = Buffer.concat([cifra.update(sealed.subarray(28)), cifra.final()]);
      return JSON.parse(texto.toString("utf8"));
    } catch {
      return null;
    }
  }

  const depois = (ms: number) => new Date(Date.parse(agora()) + ms);

  async function contar(conexao: Pool | PoolClient, desfecho: string) {
    await conexao.query(
      "INSERT INTO identity.email_count (day, outcome, total) VALUES ($1, $2, 1)" +
        " ON CONFLICT (day, outcome) DO UPDATE SET total = email_count.total + 1",
      [agora().slice(0, 10), desfecho],
    );
  }

  const anotar = (tipo: string | null, codigo: string, inicio = performance.now()) =>
    registrar({
      evento: "email",
      tipo,
      codigo,
      duracao_ms: Math.round(performance.now() - inicio),
      contagem: 1,
    });

  const suprimido = async (conexao: Pool | PoolClient, endereco: string) =>
    Boolean(
      (
        await conexao.query(
          "SELECT 1 FROM identity.email_suppression WHERE address_hash = $1 AND expires_at > $2",
          [endereco, agora()],
        )
      ).rowCount,
    );

  /** Só a tomada desta vez: outro pode ter assumido a linha depois que a posse venceu. */
  const daPosse = "id = $1 AND attempts = $2";

  async function descartar(linha: Linha, codigo: string, desfecho?: string) {
    await emTransacao(conexoes, async (conexao) => {
      const { rowCount } = await conexao.query(
        `DELETE FROM identity.email_outbox WHERE ${daPosse}`,
        [linha.id, linha.attempts],
      );
      if (rowCount && desfecho) await contar(conexao, desfecho);
    });
    anotar(linha.kind, codigo);
  }

  /** Volta à fila. O que só venceria antes da próxima vez é desistido agora. */
  async function adiar(linha: Linha, quando: Date, codigo: string, { contaTentativa = true } = {}) {
    const esgotado = contaTentativa && linha.attempts >= LIMITES_DE_EMAIL.tentativas;
    if (esgotado || quando >= linha.expires_at) {
      return descartar(linha, "desistencia", "desistencia");
    }
    await conexoes.query(
      "UPDATE identity.email_outbox SET lease_until = NULL, next_attempt_at = $3, attempts = $4" +
        ` WHERE ${daPosse}`,
      [linha.id, linha.attempts, quando, linha.attempts - (contaTentativa ? 0 : 1)],
    );
    anotar(linha.kind, codigo);
  }

  /** O link de recuperação que a troca de senha, o uso ou o prazo já derrubaram não sai. */
  async function linkVale(linha: Linha, link: string) {
    const token = new URL(link).hash.slice(1);
    const { rowCount } = await conexoes.query(
      "SELECT 1 FROM identity.password_recovery" +
        " WHERE token_hash = $1 AND owner_id = $2 AND expires_at > $3",
      [createHash("sha256").update(token).digest("base64url"), linha.owner_id, agora()],
    );
    return Boolean(rowCount);
  }

  /** O que ainda pode sair, conferido na hora de enviar; ou o motivo para não sair. */
  async function conferir(linha: Linha): Promise<Conteudo | string> {
    if (linha.expires_at <= new Date(agora())) return "vencido";
    const conteudo = abrir(linha);
    if (!conteudo) return "ilegivel";
    const { rows } = await conexoes.query("SELECT identity.email_owner($1) AS dono", [
      conteudo.para,
    ]);
    // Conta excluída ou endereço trocado depois do pedido.
    if (rows[0]?.dono !== linha.owner_id) return "cancelado";
    if (await suprimido(conexoes, linha.address_hash)) return "suprimido";
    if (linha.kind === "recuperacao" && !(await linkVale(linha, conteudo.link ?? ""))) {
      return "cancelado";
    }
    return conteudo;
  }

  async function entregar(linha: Linha) {
    const conteudo = await conferir(linha);
    if (typeof conteudo === "string") return descartar(linha, conteudo);

    const { rows } = await conexoes.query<{ total: number; primeiro: Date }>(
      "SELECT count(*)::int AS total, min(sent_at) AS primeiro FROM identity.email_sent" +
        " WHERE address_hash = $1 AND sent_at > $2",
      [linha.address_hash, depois(-HORA)],
    );
    const { total, primeiro } = rows[0] ?? { total: 0, primeiro: null };
    if (total >= LIMITES_DE_EMAIL.porHoraEEndereco && primeiro) {
      const vaga = new Date(primeiro.getTime() + HORA);
      return adiar(linha, vaga, "limite_por_endereco", { contaTentativa: false });
    }

    const inicio = performance.now();
    const espera = LIMITES_DE_EMAIL.esperasMs[linha.attempts - 1] ?? 30 * MINUTO;
    const { para, link, codigo } = conteudo;
    const mensagem = {
      tipo: linha.kind,
      para,
      ...modeloDeEmail(linha.kind),
      ...(link && { link }),
      ...(codigo && { codigo }),
    } as MensagemDeEmail;
    let resposta: RespostaDoProvedor | undefined;
    try {
      resposta =
        (await provedor.enviar(mensagem, {
          de: { nome: nomeDoRemetente(), endereco: remetente },
          chave: linha.id,
        })) ?? undefined;
    } catch {
      return adiar(linha, depois(espera), "envio_indisponivel");
    }

    if (resposta?.situacao === "endereco_recusado") {
      await suprimir(linha.address_hash, "devolvido");
      return anotar(linha.kind, "endereco_recusado", inicio);
    }
    if (resposta?.situacao === "limite") {
      // O limite do provedor não gasta tentativa: quem encerra é o prazo da mensagem.
      const pedido = Math.max(resposta.esperarSegundos * 1000, espera);
      return adiar(linha, depois(pedido), "limite_do_provedor", { contaTentativa: false });
    }
    await emTransacao(conexoes, async (conexao) => {
      await conexao.query("DELETE FROM identity.email_outbox WHERE id = $1", [linha.id]);
      await conexao.query(
        "INSERT INTO identity.email_sent (id, address_hash, sent_at) VALUES ($1, $2, $3)",
        [randomUUID(), linha.address_hash, agora()],
      );
      await contar(conexao, "enviado");
    });
    anotar(linha.kind, "enviado", inicio);
  }

  /** Uma de cada vez, com posse: dois executores não enviam a mesma. */
  async function tomar() {
    const { rows } = await conexoes.query<Linha>(
      "UPDATE identity.email_outbox SET lease_until = $2, attempts = attempts + 1" +
        " WHERE id = (SELECT id FROM identity.email_outbox WHERE next_attempt_at <= $1" +
        " AND (lease_until IS NULL OR lease_until <= $1)" +
        " ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *",
      [agora(), depois(LIMITES_DE_EMAIL.posseMs)],
    );
    return rows[0];
  }

  async function suprimir(endereco: string, motivo: Retorno) {
    await emTransacao(conexoes, async (conexao) => {
      await conexao.query(
        "INSERT INTO identity.email_suppression (address_hash, reason, expires_at)" +
          " VALUES ($1, $2, $3) ON CONFLICT (address_hash)" +
          " DO UPDATE SET reason = excluded.reason, expires_at = excluded.expires_at",
        [endereco, motivo, depois(LIMITES_DE_EMAIL.supressaoMs)],
      );
      await conexao.query("DELETE FROM identity.email_outbox WHERE address_hash = $1", [endereco]);
      await contar(conexao, motivo);
    });
  }

  return {
    async enfileirar(mensagem) {
      const para = normalizar(mensagem.para);
      if (!ENDERECO.test(para)) return anotar(mensagem.tipo, "endereco_invalido");
      const { link, codigo } = mensagem as { link?: string; codigo?: string };
      const address_hash = resumo(para);
      await emTransacao(conexoes, async (conexao) => {
        const { rows } = await conexao.query("SELECT identity.email_owner($1) AS dono", [para]);
        const owner_id: string | null = rows[0]?.dono ?? null;
        if (!owner_id || (await suprimido(conexao, address_hash))) return;
        const linha = { id: randomUUID(), owner_id, kind: mensagem.tipo };
        await conexao.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
          `email|${owner_id}|${linha.kind}`,
        ]);
        // O pedido novo tira o link antigo que ainda não saiu. O que está saindo, não.
        await conexao.query(
          "DELETE FROM identity.email_outbox WHERE owner_id = $1 AND kind = $2" +
            " AND (lease_until IS NULL OR lease_until <= $3)",
          [owner_id, linha.kind, agora()],
        );
        await conexao.query(
          "INSERT INTO identity.email_outbox" +
            " (id, owner_id, kind, address_hash, sealed, next_attempt_at, expires_at)" +
            " VALUES ($1, $2, $3, $4, $5, $6, $7)",
          [
            linha.id,
            owner_id,
            linha.kind,
            address_hash,
            selar(linha, { para, ...(link && { link }), ...(codigo && { codigo }) }),
            agora(),
            depois(LIMITES_DE_EMAIL.validadeMs[linha.kind]),
          ],
        );
      });
    },

    async despachar() {
      for (let n = 0; n < LIMITES_DE_EMAIL.porPasso; n++) {
        const linha = await tomar();
        if (!linha) return;
        await entregar(linha);
      }
    },

    registrarRetorno: (endereco, retorno) => suprimir(resumo(normalizar(endereco)), retorno),

    async contagemDoDia(dia) {
      const { rows } = await conexoes.query<{ outcome: string; total: string }>(
        "SELECT outcome, total FROM identity.email_count WHERE day = $1",
        [dia],
      );
      return Object.fromEntries(rows.map((linha) => [linha.outcome, Number(linha.total)]));
    },
  };
}
