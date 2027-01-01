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
import { lerSegredoDoEmail, segredoDoEmail } from "./lib/segredo-do-email.ts";

export { criarCancelamentoDeEmail } from "./lib/cancelamento-de-email.ts";
export { modeloDeEmail } from "./lib/modelos-de-email.ts";
export { lerSegredoDoEmail, segredoDoEmail } from "./lib/segredo-do-email.ts";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** Avisos de segurança: não contam em limite nenhum, e um pedido novo não os tira da fila. */
const AVISOS: readonly TipoDeEmail[] = ["senha_trocada", "email_trocado", "exclusao", "seguranca"];

export const LIMITES_DE_EMAIL = {
  /** Na recuperação, contam só os envios cujo link ainda vale. Ajustar à cota do provedor. */
  porHoraEEndereco: 5,
  /**
   * Por tipo de mensagem, fora o aviso de segurança. Passado o teto, a recuperação não para: sai
   * uma por hora, para quem a gastou por outra pessoa não a deixar sem recuperar a conta.
   */
  porDiaEEndereco: 10,
  /** O aviso de segurança não tem este teto: só o prazo dele encerra. */
  tentativas: 6,
  esperasMs: [30_000, 2 * MINUTO, 10 * MINUTO, 30 * MINUTO],
  posseMs: MINUTO,
  /** Menor que a posse: ninguém é dado por perdido enquanto ainda está enviando. */
  prazoDoEnvioMs: MINUTO / 2,
  /** O prazo do link, ou o tempo em que o aviso ainda serve. */
  validadeMs: {
    confirmacao: HORA,
    troca: HORA,
    recuperacao: HORA,
    disputa: HORA,
    senha_trocada: DIA,
    seguranca: DIA,
    email_trocado: DIA,
    exclusao: DIA,
    aviso: DIA,
  },
  supressaoMs: 180 * DIA,
  porPasso: 20,
} as const;

export interface FontesDoCorreio {
  conexoes: Pool;
  /** `EMAIL_SEGREDO`, versionado: dele saem, separadas, a chave da cifra e a do resumo. */
  segredo: string;
  provedor: ProvedorDeEmail;
  /** O endereço de quem envia, do ambiente. */
  remetente: string;
  agora: () => Instante;
  registrar: (registro: object) => void;
  /** Só para os testes encurtarem o prazo do envio. */
  prazoDoEnvioMs?: number;
  /** A casca relê a ocorrência e a conta na transação que reserva a mensagem. */
  conferirAviso?: (
    conexao: PoolClient,
    titular: string,
    ocorrencia: string,
    endereco: string,
    resumos: readonly string[],
    agora: Instante,
  ) => Promise<boolean | "adiar">;
}

export type Retorno = "devolvido" | "reclamacao";

export interface Correio {
  /**
   * Guarda a mensagem, se o endereço é de uma conta ou se quem chama declara a conta. Não diz se
   * guardou: o que fica de fora vai ao diagnóstico.
   */
  enfileirar(
    mensagem: MensagemDeEmail,
    aoGravar?: (conexao: PoolClient) => Promise<boolean>,
  ): Promise<void>;
  /** Envia o que venceu. Só lança se o banco não responder. */
  despachar(): Promise<void>;
  /** A devolução e a reclamação que o provedor avisa: o endereço para de receber. */
  registrarRetorno(endereco: string, retorno: Retorno, tipo: TipoDeEmail): Promise<void>;
  /** Para o alerta de cota: o que aconteceu no dia (`AAAA-MM-DD`, em UTC). */
  contagemDoDia(dia: string): Promise<Record<string, number>>;
}

/** Sem espaço nem quebra de linha: o que vira cabeçalho não ganha outro. */
const ENDERECO = /^[^\s@<>,;"]+@[^\s@<>,;"]+$/;

/**
 * O que o ambiente diz do envio, conferido antes de montar: com erro, só o e-mail fica desligado,
 * e o motivo vai para o diagnóstico. O resto do serviço abre.
 */
export function conferirEnvio(
  remetente: string,
  segredo: string | undefined,
  opcoes: { deVerdade: boolean },
): { segredo: string } | { desligado: "remetente_invalido" | "segredo_invalido" } {
  if (!ENDERECO.test(remetente)) return { desligado: "remetente_invalido" };
  try {
    const valor = segredoDoEmail(segredo, opcoes);
    lerSegredoDoEmail(valor);
    return { segredo: valor };
  } catch {
    return { desligado: "segredo_invalido" };
  }
}

/** O que entra na contagem do dia quando a mensagem não sai. O que não abre é desistido. */
const DESFECHOS: Record<string, string> = {
  vencido: "desistencia",
  ilegivel: "desistencia",
  suprimido: "suprimido",
};

interface Linha {
  id: string;
  owner_id: string;
  kind: TipoDeEmail;
  address_hash: string;
  sealed: Buffer;
  attempts: number;
  lease_number: number;
  expires_at: Date;
}

interface Conteudo {
  para: string;
  /** A conta veio de quem chamou: o endereço não é o dela, e isso não cancela o envio. */
  declarada?: boolean;
  link?: string;
  codigo?: string;
  ocorrencia?: string;
  cancelamento?: string;
  /** Até quando dá para desistir da exclusão, já escrito. */
  prazo?: string;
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

class ContaOcupada extends Error {}

/** Limita só a espera pela conta e devolve a configuração anterior à transação. */
async function travarContaComPrazo(conexao: PoolClient, titular: string): Promise<boolean> {
  const { rows: configuracao } = await conexao.query<{ prazo: string }>(
    "SELECT current_setting('lock_timeout') AS prazo",
  );
  const anterior = configuracao[0]?.prazo;
  if (anterior === undefined) throw new Error("Prazo de trava indisponível.");
  await conexao.query("SET LOCAL lock_timeout = '1500ms'");
  let ativa: boolean;
  try {
    const { rows } = await conexao.query<{ ativa: boolean }>(
      "SELECT public.conta_ativa_para_limpeza($1::uuid) AS ativa",
      [titular],
    );
    ativa = rows[0]?.ativa === true;
  } catch (erro) {
    if ((erro as { code?: string }).code === "55P03") throw new ContaOcupada();
    throw erro;
  }
  await conexao.query("SELECT set_config('lock_timeout', $1, true)", [anterior]);
  return ativa;
}

/**
 * A troca de senha e a de e-mail seguram a credencial e o acesso, nessa ordem, e só depois apagam
 * os links. Quem vai segurar um link toma os dois antes, logo depois da conta; senão as duas
 * operações se esperam.
 */
async function travarAcesso(conexao: PoolClient, titular: string) {
  await conexao.query('SELECT 1 FROM identity.account WHERE "userId" = $1 ORDER BY id FOR SHARE', [
    titular,
  ]);
  await conexao.query('SELECT 1 FROM identity."user" WHERE id = $1 FOR KEY SHARE', [titular]);
}

export function criarCorreio(fontes: FontesDoCorreio): Correio {
  const { conexoes, provedor, remetente, agora, registrar } = fontes;
  if (!ENDERECO.test(remetente)) throw new Error("O endereço de remetente é inválido.");
  const { atual, porNumero } = lerSegredoDoEmail(fontes.segredo);
  const derivar = (segredo: string, uso: string) =>
    Buffer.from(hkdfSync("sha256", segredo, "", uso, 32));
  const chaves = new Map(
    [...porNumero].map(([numero, segredo]) => [
      numero,
      {
        cifra: derivar(segredo, "fila-de-email/cifra/1"),
        resumo: derivar(segredo, "fila-de-email/resumo/1"),
      },
    ]),
  );
  const daVersao = (numero: number) => chaves.get(numero) as { cifra: Buffer; resumo: Buffer };

  const digerir = (chave: Buffer, endereco: string) =>
    createHmac("sha256", chave).update(endereco).digest("base64url");
  const resumo = (endereco: string) => digerir(daVersao(atual).resumo, endereco);
  /** Um por versão: durante a troca, o que foi gravado com a anterior continua valendo. */
  const resumos = (endereco: string) =>
    [...chaves.values()].map((chave) => digerir(chave.resumo, endereco));
  const normalizar = (endereco: string) => endereco.trim().toLowerCase();
  /** A linha e o titular a que a cifra pertence: copiada para outra, não abre. */
  const vinculo = (l: Pick<Linha, "id" | "owner_id" | "kind">) =>
    Buffer.from(`email/1|${l.owner_id}|${l.id}|${l.kind}`);

  function selar(linha: Pick<Linha, "id" | "owner_id" | "kind">, conteudo: Conteudo) {
    const nonce = randomBytes(12);
    const cifra = createCipheriv("aes-256-gcm", daVersao(atual).cifra, nonce);
    cifra.setAAD(vinculo(linha));
    const texto = Buffer.concat([cifra.update(JSON.stringify(conteudo), "utf8"), cifra.final()]);
    return Buffer.concat([Buffer.of(atual), nonce, cifra.getAuthTag(), texto]);
  }

  /** Nulo quando não abre. O erro de dentro não sai: pode trazer pedaço do que foi aberto. */
  function abrir(linha: Linha): Conteudo | null {
    try {
      // Um byte de versão, 12 de nonce, 16 de etiqueta e o texto.
      const { sealed } = linha;
      const chave = daVersao(sealed[0] ?? 0).cifra;
      const cifra = createDecipheriv("aes-256-gcm", chave, sealed.subarray(1, 13), {
        authTagLength: 16,
      });
      cifra.setAAD(vinculo(linha));
      cifra.setAuthTag(sealed.subarray(13, 29));
      const texto = Buffer.concat([cifra.update(sealed.subarray(29)), cifra.final()]);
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

  const suprimido = async (conexao: Pool | PoolClient, endereco: string, tipo: TipoDeEmail) =>
    Boolean(
      (
        await conexao.query(
          "SELECT 1 FROM identity.email_suppression" +
            " WHERE address_hash = ANY($1) AND expires_at > $2 AND ($3 = 'aviso'" +
            " OR (NOT notice_only AND coalesce(general_until, expires_at) > $2))",
          [resumos(endereco), agora(), tipo],
        )
      ).rowCount,
    );

  /** Só a tomada desta vez: outro pode ter assumido a linha depois que a posse venceu. */
  const daPosse = "id = $1 AND lease_number = $2";

  async function descartar(linha: Linha, codigo: string, desfecho?: string) {
    await emTransacao(conexoes, async (conexao) => {
      const { rowCount } = await conexao.query(
        `DELETE FROM identity.email_outbox WHERE ${daPosse}`,
        [linha.id, linha.lease_number],
      );
      if (rowCount && desfecho) await contar(conexao, desfecho);
    });
    anotar(linha.kind, codigo);
  }

  /** Volta à fila. O que só venceria antes da próxima vez é desistido agora. */
  async function adiar(
    linha: Linha,
    pretendido: Date,
    codigo: string,
    { contaTentativa = true, aguardarMesmoSeVencer = false } = {},
  ) {
    const aviso = AVISOS.includes(linha.kind);
    const numero = linha.attempts + (contaTentativa ? 1 : 0);
    const tentativas =
      linha.kind === "recuperacao" ? Math.min(numero, LIMITES_DE_EMAIL.tentativas) : numero;
    const esgotado =
      linha.kind !== "recuperacao" &&
      !aviso &&
      contaTentativa &&
      tentativas >= LIMITES_DE_EMAIL.tentativas;
    // O aviso ainda tenta uma última vez perto do fim do prazo.
    const ultima = new Date(linha.expires_at.getTime() - MINUTO);
    const antecipar = aviso && pretendido > ultima && new Date(agora()) < ultima;
    const quando = antecipar ? ultima : pretendido;
    if (
      esgotado ||
      (!aguardarMesmoSeVencer && linha.kind !== "recuperacao" && quando >= linha.expires_at)
    ) {
      // O descarte pelo teto do dia guarda o motivo, no registro e na contagem.
      const motivo = codigo === "limite_do_dia" ? codigo : "desistencia";
      return descartar(linha, motivo, motivo);
    }
    await conexoes.query(
      "UPDATE identity.email_outbox SET lease_until = NULL, next_attempt_at = $3, attempts = $4" +
        ` WHERE ${daPosse}`,
      [linha.id, linha.lease_number, quando, tentativas],
    );
    anotar(linha.kind, codigo);
  }

  /** O mesmo resumo que a identidade guarda do token da recuperação. */
  const resumoDoLink = (link: string) =>
    createHash("sha256").update(new URL(link).hash.slice(1)).digest("base64url");

  /** Quando abre a próxima vaga do dia, por tipo de mensagem; nulo se há vaga agora. */
  async function vagaNoDia(kind: TipoDeEmail, para: string) {
    const { rows } = await conexoes.query<{
      total: number;
      primeiro: Date | null;
      ultimo: Date | null;
    }>(
      "SELECT count(*)::int AS total, min(sent_at) AS primeiro, max(sent_at) AS ultimo" +
        " FROM identity.email_sent WHERE address_hash = ANY($1) AND kind = $2 AND sent_at > $3",
      [resumos(para), kind, depois(-DIA)],
    );
    const { total, primeiro, ultimo } = rows[0] ?? { total: 0, primeiro: null, ultimo: null };
    if (total < LIMITES_DE_EMAIL.porDiaEEndereco || !primeiro || !ultimo) return null;
    const vaga =
      kind === "recuperacao" || kind === "disputa"
        ? new Date(ultimo.getTime() + HORA)
        : new Date(primeiro.getTime() + DIA);
    return vaga > new Date(agora()) ? vaga : null;
  }

  /** Quando abre a próxima vaga da hora; nulo se há vaga agora. */
  async function vagaNaHora(kind: TipoDeEmail, para: string) {
    const { rows } = await conexoes.query<{ total: number; primeiro: Date | null }>(
      "SELECT count(*)::int AS total, min(s.sent_at) AS primeiro FROM identity.email_sent s" +
        " WHERE s.address_hash = ANY($1) AND s.kind = $2 AND s.sent_at > $3" +
        // Trocar a senha mata os links, e libera a pessoa.
        " AND (s.kind <> 'recuperacao' OR EXISTS (SELECT 1 FROM identity.password_recovery r" +
        " WHERE r.token_hash = s.link_hash AND r.expires_at > $4))",
      [resumos(para), kind, depois(-HORA), agora()],
    );
    const { total, primeiro } = rows[0] ?? { total: 0, primeiro: null };
    const cheio = total >= LIMITES_DE_EMAIL.porHoraEEndereco;
    return cheio && primeiro ? new Date(primeiro.getTime() + HORA) : null;
  }

  /** O link de recuperação que a troca de senha, o uso ou o prazo já derrubaram não sai. */
  async function linkVale(linha: Linha, link: string) {
    const consulta =
      linha.kind === "disputa"
        ? 'SELECT 1 FROM identity.unconfirmed_recovery r JOIN identity."user" u ON u.id = r.owner_id WHERE r.token_hash = $1 AND r.owner_id = $2 AND r.expires_at > $3 AND NOT u."emailVerified"'
        : "SELECT 1 FROM identity.password_recovery WHERE token_hash = $1 AND owner_id = $2 AND expires_at > $3";
    const { rowCount } = await conexoes.query(consulta, [
      resumoDoLink(link),
      linha.owner_id,
      agora(),
    ]);
    return Boolean(rowCount);
  }

  /** O token só nasce para uso no envio; uma troca de senha apaga a reserva e impede renovação. */
  async function prepararLink(linha: Linha, conteudo: Conteudo): Promise<Conteudo | null> {
    if (linha.kind !== "recuperacao" || !conteudo.link) return conteudo;
    const anterior = resumoDoLink(conteudo.link);
    return emTransacao(conexoes, async (conexao) => {
      // A exclusão segura a conta antes dos links e da fila.
      await travarContaComPrazo(conexao, linha.owner_id);
      await travarAcesso(conexao, linha.owner_id);
      const posse = await conexao.query(
        `SELECT 1 FROM identity.email_outbox WHERE ${daPosse} FOR UPDATE`,
        [linha.id, linha.lease_number],
      );
      if (!posse.rowCount) return null;
      const { rows } = await conexao.query<{
        address_hash: string | null;
        valido: boolean;
        queued: boolean;
        email_queue_id: string | null;
      }>(
        "SELECT address_hash, queued, email_queue_id, expires_at > greatest($3::timestamptz, clock_timestamp()) + interval '30 seconds' AS valido" +
          " FROM identity.password_recovery WHERE token_hash = $1 AND owner_id = $2 FOR UPDATE",
        [anterior, linha.owner_id, agora()],
      );
      const registro = rows[0];
      if (!registro || (registro.email_queue_id && registro.email_queue_id !== linha.id))
        return null;
      if (registro.queued) {
        await conexao.query(
          "UPDATE identity.password_recovery SET queued = false, email_queue_id = $3, expires_at = greatest($4::timestamptz, clock_timestamp()) + interval '1 hour' WHERE token_hash = $1 AND owner_id = $2",
          [anterior, linha.owner_id, linha.id, agora()],
        );
        return conteudo;
      }
      if (registro.valido) {
        if (!registro.email_queue_id)
          await conexao.query(
            "UPDATE identity.password_recovery SET email_queue_id = $3 WHERE token_hash = $1 AND owner_id = $2",
            [anterior, linha.owner_id, linha.id],
          );
        return conteudo;
      }
      const token = randomBytes(32).toString("base64url");
      const link = new URL(conteudo.link as string);
      link.hash = token;
      const renovado = { ...conteudo, link: link.href };
      await conexao.query(
        "DELETE FROM identity.password_recovery WHERE token_hash = $1 AND owner_id = $2",
        [anterior, linha.owner_id],
      );
      await conexao.query(`UPDATE identity.email_outbox SET sealed = $3 WHERE ${daPosse}`, [
        linha.id,
        linha.lease_number,
        selar(linha, renovado),
      ]);
      await conexao.query(
        "INSERT INTO identity.password_recovery (token_hash, owner_id, expires_at, address_hash, email_queue_id)" +
          " VALUES ($1, $2, greatest($3::timestamptz, clock_timestamp()) + interval '1 hour', $4, $5)",
        [resumoDoLink(link.href), linha.owner_id, agora(), registro.address_hash, linha.id],
      );
      return renovado;
    });
  }

  /** O que ainda pode sair, conferido na hora de enviar; ou o motivo para não sair. */
  async function conferir(linha: Linha): Promise<Conteudo | string> {
    if (linha.kind !== "recuperacao" && linha.expires_at <= new Date(agora())) return "vencido";
    const conteudo = abrir(linha);
    if (!conteudo) return "ilegivel";
    const { rows } = await conexoes.query("SELECT identity.email_owner($1) AS dono", [
      conteudo.para,
    ]);
    // O aviso vai ao endereço que era da conta quando aconteceu; só a exclusão da conta, que
    // apaga a linha, o cancela. O link só sai para quem ainda é o dono do endereço.
    const semDono = !AVISOS.includes(linha.kind) && !conteudo.declarada;
    if (semDono && rows[0]?.dono !== linha.owner_id) return "cancelado";
    if (await suprimido(conexoes, conteudo.para, linha.kind)) return "suprimido";
    if (linha.kind === "disputa" && !(await linkVale(linha, conteudo.link ?? ""))) {
      return "cancelado";
    }
    return conteudo;
  }

  async function entregar(linha: Linha) {
    let conteudo = await conferir(linha);
    if (typeof conteudo === "string") {
      return descartar(linha, conteudo, DESFECHOS[conteudo]);
    }

    if (!AVISOS.includes(linha.kind)) {
      const noDia = await vagaNoDia(linha.kind, conteudo.para);
      if (noDia) return adiar(linha, noDia, "limite_do_dia", { contaTentativa: false });
      const vaga = await vagaNaHora(linha.kind, conteudo.para);
      if (vaga) return adiar(linha, vaga, "limite_por_endereco", { contaTentativa: false });
    }

    const adiarContaOcupada = async () => {
      await adiar(linha, depois(MINUTO), "conta_ocupada", {
        contaTentativa: false,
        aguardarMesmoSeVencer: true,
      });
      return "conta_ocupada" as const;
    };
    let preparado: Conteudo | null;
    try {
      preparado = await prepararLink(linha, conteudo);
    } catch (erro) {
      if (erro instanceof ContaOcupada) return adiarContaOcupada();
      throw erro;
    }
    if (!preparado) return descartar(linha, "cancelado", DESFECHOS.cancelado);
    conteudo = preparado;
    // Ao esperar a conta, a leitura seguinte vê o estado já confirmado pela outra transação.
    if (linha.kind === "aviso") {
      const enderecoDoAviso = conteudo.para;
      let pode: boolean;
      try {
        pode = await emTransacao(conexoes, async (conexao) => {
          if (!(await travarContaComPrazo(conexao, linha.owner_id))) return false;
          const { rows } = await conexao.query<{ dono: string | null }>(
            "SELECT identity.email_owner($1) AS dono",
            [enderecoDoAviso],
          );
          return rows[0]?.dono === linha.owner_id;
        });
      } catch (erro) {
        if (erro instanceof ContaOcupada) return adiarContaOcupada();
        throw erro;
      }
      if (!pode) return descartar(linha, "cancelado", DESFECHOS.cancelado);
    }
    const inicio = performance.now();
    const espera = LIMITES_DE_EMAIL.esperasMs[linha.attempts] ?? 30 * MINUTO;
    const { para, link, codigo, cancelamento } = conteudo;
    const mensagem = {
      tipo: linha.kind,
      para,
      ...modeloDeEmail(linha.kind, conteudo),
      ...(link && { link }),
      ...(codigo && { codigo }),
      ...(cancelamento && { cancelamento }),
    } as MensagemDeEmail;
    let resposta: RespostaDoProvedor | undefined;
    try {
      resposta = await comPrazo((sinal) =>
        provedor.enviar(mensagem, {
          de: { nome: nomeDoRemetente(), endereco: remetente },
          // O mesmo link repete a mesma chave; um token renovado é outra mensagem.
          chave:
            linha.kind === "recuperacao" && link ? `${linha.id}:${resumoDoLink(link)}` : linha.id,
          ...(linha.kind === "aviso" &&
            cancelamento && {
              cabecalhos: {
                "List-Unsubscribe": `<${cancelamento}>`,
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              },
            }),
          sinal,
        }),
      );
    } catch {
      return adiar(linha, depois(espera), "envio_indisponivel");
    }

    if (resposta?.situacao === "endereco_recusado") {
      await conexoes.query("DELETE FROM identity.email_outbox WHERE id = $1", [linha.id]);
      await suprimir(conteudo.para, "devolvido");
      return anotar(linha.kind, "endereco_recusado", inicio);
    }
    if (resposta?.situacao === "limite") {
      // O limite do provedor não gasta tentativa: quem encerra é o prazo da mensagem.
      const pedido = Math.max(resposta.esperarSegundos * 1000, espera);
      return adiar(linha, depois(pedido), "limite_do_provedor", { contaTentativa: false });
    }
    // Ter saído é fato, com a posse ou sem ela: a linha some, e a mensagem conta uma vez.
    await emTransacao(conexoes, async (conexao) => {
      await conexao.query("DELETE FROM identity.email_outbox WHERE id = $1", [linha.id]);
      const { rowCount } = await conexao.query(
        "INSERT INTO identity.email_sent (id, address_hash, kind, link_hash, sent_at)" +
          " VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING",
        [
          linha.id,
          resumo(para),
          linha.kind,
          linha.kind === "recuperacao" ? resumoDoLink(link ?? "") : null,
          agora(),
        ],
      );
      if (rowCount) await contar(conexao, "enviado");
    });
    anotar(linha.kind, "enviado", inicio);
  }

  /** Desiste de esperar o provedor antes que a posse vença. */
  async function comPrazo(enviar: (sinal: AbortSignal) => ReturnType<ProvedorDeEmail["enviar"]>) {
    const sinal = AbortSignal.timeout(fontes.prazoDoEnvioMs ?? LIMITES_DE_EMAIL.prazoDoEnvioMs);
    const esgotado = new Promise<never>((_, recusar) => {
      sinal.addEventListener("abort", () => recusar(new Error("O envio passou do prazo.")));
    });
    return (await Promise.race([enviar(sinal), esgotado])) as RespostaDoProvedor | undefined;
  }

  /** Uma de cada vez, com posse: dois executores não enviam a mesma. */
  async function tomar(ocupadas: string[], titularesOcupados: string[]) {
    for (;;) {
      const resultado = await emTransacao(conexoes, async (conexao) => {
        const instante = agora();
        const { rows: candidatas } = await conexao.query<Pick<Linha, "id" | "owner_id" | "kind">>(
          "SELECT id, owner_id, kind FROM identity.email_outbox WHERE next_attempt_at <= $1" +
            " AND (lease_until IS NULL OR lease_until <= $1) AND id <> ALL($3::uuid[])" +
            " AND owner_id <> ALL($4::uuid[])" +
            " ORDER BY (kind = 'aviso') ASC, kind = ANY($2) DESC, next_attempt_at, id LIMIT 1",
          [instante, AVISOS, ocupadas, titularesOcupados],
        );
        const candidata = candidatas[0];
        if (!candidata) return { linha: undefined, cancelada: false, adiada: false, ocupada: null };
        // A exclusão final segura a conta antes da fila. Não deixe uma conta presa parar as outras.
        if (candidata.kind === "aviso") {
          await conexao.query("SAVEPOINT trava_da_conta");
          try {
            await travarContaComPrazo(conexao, candidata.owner_id);
            await conexao.query("RELEASE SAVEPOINT trava_da_conta");
          } catch (erro) {
            await conexao.query("ROLLBACK TO SAVEPOINT trava_da_conta");
            await conexao.query("RELEASE SAVEPOINT trava_da_conta");
            if (erro instanceof ContaOcupada)
              return {
                linha: undefined,
                cancelada: false,
                adiada: false,
                ocupada: null,
                titularOcupado: candidata.owner_id,
              };
            throw erro;
          }
        }
        const { rows } = await conexao.query<Linha>(
          "UPDATE identity.email_outbox SET lease_until = $2, lease_number = lease_number + 1" +
            " WHERE id = (SELECT id FROM identity.email_outbox WHERE id = $3::uuid" +
            " AND owner_id = $4::uuid AND kind = $5 AND next_attempt_at <= $1" +
            " AND (lease_until IS NULL OR lease_until <= $1) FOR UPDATE SKIP LOCKED) RETURNING *",
          [
            instante,
            depois(LIMITES_DE_EMAIL.posseMs),
            candidata.id,
            candidata.owner_id,
            candidata.kind,
          ],
        );
        const linha = rows[0];
        if (!linha) return { linha, cancelada: false, adiada: false, ocupada: candidata.id };
        if (linha.kind !== "aviso")
          return { linha, cancelada: false, adiada: false, ocupada: null };
        const conteudo = abrir(linha);
        let permitida: boolean | "adiar" = false;
        await conexao.query("SAVEPOINT conferir_aviso");
        try {
          if (conteudo?.ocorrencia && fontes.conferirAviso) {
            permitida = await fontes.conferirAviso(
              conexao,
              linha.owner_id,
              conteudo.ocorrencia,
              conteudo.para,
              resumos(conteudo.para),
              agora(),
            );
          }
        } catch {
          await conexao.query("ROLLBACK TO SAVEPOINT conferir_aviso");
          permitida = "adiar";
        }
        await conexao.query("RELEASE SAVEPOINT conferir_aviso");
        if (permitida === "adiar") {
          await conexao.query(
            "UPDATE identity.email_outbox SET lease_until = NULL, next_attempt_at = $2 WHERE id = $1",
            [linha.id, depois(MINUTO)],
          );
          return { linha, cancelada: true, adiada: true, ocupada: null };
        }
        if (permitida) return { linha, cancelada: false, adiada: false, ocupada: null };
        await conexao.query("DELETE FROM identity.email_outbox WHERE id = $1", [linha.id]);
        return { linha, cancelada: true, adiada: false, ocupada: null };
      });
      if ("titularOcupado" in resultado && resultado.titularOcupado) {
        titularesOcupados.push(resultado.titularOcupado);
        continue;
      }
      if (resultado.ocupada) {
        ocupadas.push(resultado.ocupada);
        continue;
      }
      if (!resultado.cancelada) return resultado.linha;
      anotar("aviso", resultado.adiada ? "adiado" : "cancelado");
    }
  }

  async function suprimir(para: string, motivo: Retorno, soAviso = false) {
    const retiradas = await emTransacao(conexoes, async (conexao) => {
      await conexao.query(
        // `expires_at` é o que acaba por último; a reclamação de um aviso não renova a geral,
        // cujo fim fica em `general_until`.
        "INSERT INTO identity.email_suppression AS antes (address_hash, reason, expires_at, notice_only)" +
          " VALUES ($1, $2, $3, $4) ON CONFLICT (address_hash) DO UPDATE SET" +
          " reason = CASE WHEN excluded.notice_only AND NOT antes.notice_only THEN antes.reason ELSE excluded.reason END," +
          " expires_at = greatest(antes.expires_at, excluded.expires_at)," +
          " general_until = CASE WHEN NOT excluded.notice_only THEN excluded.expires_at" +
          " WHEN NOT antes.notice_only THEN coalesce(antes.general_until, antes.expires_at) END," +
          " notice_only = antes.notice_only AND excluded.notice_only",
        [resumo(para), motivo, depois(LIMITES_DE_EMAIL.supressaoMs), soAviso],
      );
      const { rows } = await conexao.query<{ kind: TipoDeEmail }>(
        "DELETE FROM identity.email_outbox WHERE address_hash = ANY($1) AND (NOT $2::boolean OR kind = 'aviso') RETURNING kind",
        [resumos(para), soAviso],
      );
      await contar(conexao, motivo);
      for (const _ of rows) await contar(conexao, "suprimido");
      return rows;
    });
    for (const { kind } of retiradas) anotar(kind, "suprimido");
  }

  /** O que um pedido mais novo do mesmo tipo tornou dispensável, fora os avisos. */
  async function substituir() {
    const { rows } = await conexoes.query<{ kind: TipoDeEmail }>(
      "DELETE FROM identity.email_outbox o WHERE o.kind <> ALL($2)" +
        " AND (o.lease_until IS NULL OR o.lease_until <= $1)" +
        " AND EXISTS (SELECT 1 FROM identity.email_outbox n WHERE n.owner_id = o.owner_id" +
        " AND n.kind = o.kind AND n.queued_order > o.queued_order) RETURNING o.kind",
      [agora(), [...AVISOS, "aviso"]],
    );
    for (const { kind } of rows) anotar(kind, "substituido");
  }

  async function passar() {
    await substituir();
    // Uma conta ocupada não atrasa cada mensagem seguinte do mesmo passe.
    const ocupadas: string[] = [];
    const titularesOcupados: string[] = [];
    for (let n = 0; n < LIMITES_DE_EMAIL.porPasso; n++) {
      const linha = await tomar(ocupadas, titularesOcupados);
      if (!linha) return;
      if ((await entregar(linha)) === "conta_ocupada") titularesOcupados.push(linha.owner_id);
    }
  }

  // Um passe de cada vez: uma rajada de pedidos não vira uma rajada de entregas. O que chegar
  // com um passe em curso sai no seguinte.
  let emCurso: Promise<void> | null = null;
  let deNovo = false;

  return {
    async enfileirar(mensagem, aoGravar) {
      const para = normalizar(mensagem.para);
      if (!ENDERECO.test(para)) return anotar(mensagem.tipo, "endereco_invalido");
      const { link, codigo, conta, ocorrencia, cancelamento, prazo } = mensagem as {
        prazo?: string;
        link?: string;
        codigo?: string;
        conta?: string;
        ocorrencia?: string;
        cancelamento?: string;
      };
      const conteudo: Conteudo = {
        para,
        ...(link && { link }),
        ...(codigo && { codigo }),
        ...(conta && mensagem.tipo !== "aviso" && { declarada: true }),
        ...(ocorrencia && { ocorrencia }),
        ...(cancelamento && { cancelamento }),
        ...(prazo && { prazo }),
      };
      const address_hash = resumo(para);
      const retiradas: unknown[] = [];
      try {
        await emTransacao(conexoes, async (conexao) => {
          const dono = async () =>
            (await conexao.query("SELECT identity.email_owner($1) AS dono", [para])).rows[0]?.dono;
          const owner_id: string | null = conta ?? (await dono()) ?? null;
          if (!owner_id) return anotar(mensagem.tipo, "sem_conta");
          if (mensagem.tipo === "aviso" && (!conta || !ocorrencia || !cancelamento)) return;
          // Primeiro a conta, antes do callback, do link e de qualquer linha da fila.
          await conexao.query("SELECT public.conta_ativa_para_limpeza($1::uuid)", [owner_id]);
          if (mensagem.tipo === "recuperacao") await travarAcesso(conexao, owner_id);
          if (aoGravar && !(await aoGravar(conexao))) return;
          if (await suprimido(conexao, para, mensagem.tipo)) {
            await contar(conexao, "suprimido");
            return anotar(mensagem.tipo, "suprimido");
          }
          if (mensagem.tipo === "recuperacao") {
            if (!link) return;
            const valida = await conexao.query(
              "SELECT 1 FROM identity.password_recovery WHERE token_hash = $1 AND owner_id = $2" +
                " AND email_queue_id IS NULL AND expires_at > greatest($3::timestamptz, clock_timestamp()) FOR UPDATE",
              [resumoDoLink(link), owner_id, agora()],
            );
            // Um pedido revogado não pode remover o pedido anterior ainda válido.
            if (!valida.rowCount) return;
          }
          const dadosDoAviso = createHash("sha256")
            .update(`aviso|${owner_id}|${ocorrencia}`)
            .digest();
          dadosDoAviso[6] = ((dadosDoAviso[6] ?? 0) & 0x0f) | 0x50;
          dadosDoAviso[8] = ((dadosDoAviso[8] ?? 0) & 0x3f) | 0x80;
          const hex = dadosDoAviso.subarray(0, 16).toString("hex");
          const idDoAviso = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
          const linha = {
            id: mensagem.tipo === "aviso" ? idDoAviso : randomUUID(),
            owner_id,
            kind: mensagem.tipo,
          };
          // Sem esperar: numa rajada, quem não pega a trava só guarda, e o próximo passe tira o
          // que sobrou.
          const { rows: trava } = await conexao.query(
            "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS livre",
            [`email|${owner_id}|${linha.kind}`],
          );
          // O pedido novo tira o link antigo que ainda não saiu. O que está saindo, não, e aviso
          // nunca: cada um conta uma coisa que aconteceu, num endereço que pode ter mudado.
          if (trava[0]?.livre && !AVISOS.includes(linha.kind) && linha.kind !== "aviso") {
            const { rows } = await conexao.query(
              "DELETE FROM identity.email_outbox WHERE owner_id = $1 AND kind = $2" +
                " AND (lease_until IS NULL OR lease_until <= $3) RETURNING id",
              [owner_id, linha.kind, agora()],
            );
            retiradas.push(...rows);
          }
          await conexao.query(
            "INSERT INTO identity.email_outbox" +
              " (id, owner_id, kind, address_hash, sealed, next_attempt_at, expires_at)" +
              " SELECT $1, $2, $3, $4, $5, $6, $7 WHERE NOT EXISTS (SELECT 1 FROM identity.email_sent WHERE id = $1) ON CONFLICT (id) DO NOTHING",
            [
              linha.id,
              owner_id,
              linha.kind,
              address_hash,
              selar(linha, conteudo),
              agora(),
              linha.kind === "recuperacao"
                ? new Date("9999-12-31T23:59:59Z")
                : depois(LIMITES_DE_EMAIL.validadeMs[linha.kind]),
            ],
          );
          if (linha.kind === "recuperacao" && link) {
            const vinculada = await conexao.query(
              "UPDATE identity.password_recovery SET queued = true, email_queue_id = $3" +
                " WHERE token_hash = $1 AND owner_id = $2 AND email_queue_id IS NULL",
              [resumoDoLink(link), owner_id, linha.id],
            );
            if (!vinculada.rowCount)
              await conexao.query("DELETE FROM identity.email_outbox WHERE id = $1", [linha.id]);
          }
        });
      } catch (erro) {
        // A conta declarada não existe.
        if ((erro as { code?: string }).code !== "23503") throw erro;
        return anotar(mensagem.tipo, "sem_conta");
      }
      for (const _ of retiradas) anotar(mensagem.tipo, "substituido");
    },

    despachar() {
      if (emCurso) {
        deNovo = true;
        return emCurso;
      }
      emCurso = (async () => {
        try {
          do {
            deNovo = false;
            await passar();
          } while (deNovo);
        } finally {
          emCurso = null;
        }
      })();
      return emCurso;
    },

    registrarRetorno: (endereco, retorno, tipo) =>
      suprimir(normalizar(endereco), retorno, retorno === "reclamacao" && tipo === "aviso"),

    async contagemDoDia(dia) {
      const { rows } = await conexoes.query<{ outcome: string; total: string }>(
        "SELECT outcome, total FROM identity.email_count WHERE day = $1",
        [dia],
      );
      return Object.fromEntries(rows.map((linha) => [linha.outcome, Number(linha.total)]));
    },
  };
}
