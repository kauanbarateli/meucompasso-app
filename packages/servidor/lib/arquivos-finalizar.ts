/** Posse curta no banco; leitura e escrita dos bytes não seguram conexão. */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { type Id, identificador } from "@app/base/identificadores";
import type { ArmazenamentoDeArquivos } from "@app/conectores/armazenamento";
import { sql } from "kysely";
import type { FontesDaApi } from "../api.ts";
import type { Sessao } from "../identidade.ts";
import type { FinalidadeDeArquivo, Transacao } from "../modulo.ts";
import { contaComAceite } from "./aceite.ts";
import { canonico } from "./canonico.ts";
import { exigirCotaDeArquivo } from "./cotas-conta-nova.ts";
import { LIMITES } from "./limites.ts";
import { Recusa } from "./recusa.ts";

/** Reconhece o contêiner ZIP pelos bytes; o desconhecido continua binário sem prévia. */
function tipoDeArquivoComum(inicio: Buffer, cauda: Buffer, tamanho: number): string {
  const zipLocal = inicio.length >= 4 && inicio.readUInt32LE(0) === 0x04034b50;
  if (zipLocal) {
    for (let posicao = cauda.length - 22; posicao >= 0; posicao--) {
      if (cauda.readUInt32LE(posicao) !== 0x06054b50) continue;
      const comentario = cauda.readUInt16LE(posicao + 20);
      const tamanhoDaLista = cauda.readUInt32LE(posicao + 12);
      const inicioDaLista = cauda.readUInt32LE(posicao + 16);
      const listaNaCauda = inicioDaLista - (tamanho - cauda.length);
      if (
        posicao + 22 + comentario === cauda.length &&
        cauda.readUInt16LE(posicao + 4) === 0 &&
        cauda.readUInt16LE(posicao + 6) === 0 &&
        cauda.readUInt16LE(posicao + 8) > 0 &&
        cauda.readUInt16LE(posicao + 8) === cauda.readUInt16LE(posicao + 10) &&
        tamanhoDaLista >= 46 &&
        listaNaCauda >= 0 &&
        listaNaCauda + 4 <= posicao &&
        cauda.readUInt32LE(listaNaCauda) === 0x02014b50 &&
        inicioDaLista + tamanhoDaLista === tamanho - (cauda.length - posicao)
      )
        return "application/zip";
    }
  }
  return "application/octet-stream";
}

class ArquivoInvalido extends Error {}
type ResultadoNoBanco = "applied" | "rejected" | "conflict";
type Resultado = ResultadoNoBanco | "imagem_grande";

export async function finalizarArquivo(
  fontes: FontesDaApi,
  sessao: Sessao,
  corpo: Record<string, unknown>,
  armazenamento: ArmazenamentoDeArquivos,
  finalidades: Readonly<Record<string, FinalidadeDeArquivo>>,
) {
  if (
    typeof corpo.id !== "string" ||
    typeof corpo.version_id !== "string" ||
    typeof corpo.operation_id !== "string"
  )
    throw new Recusa("invalido");
  let objeto: Id;
  let versao: Id;
  let operacao: Id;
  try {
    objeto = identificador(corpo.id);
    versao = identificador(corpo.version_id);
    operacao = identificador(corpo.operation_id);
  } catch {
    throw new Recusa("invalido");
  }
  const resumo = createHmac("sha256", fontes.chave)
    .update(canonico({ command: "finalizarArquivo", id: objeto, version_id: versao }))
    .digest();
  const resultado = { data: { id: objeto, version_id: versao } };
  function responder(estado: Resultado) {
    if (estado === "rejected") throw new Recusa("invalido");
    if (estado === "imagem_grande") throw new Recusa("imagem_grande");
    if (estado === "conflict") throw new Recusa("versao_preterida");
    return resultado;
  }
  async function travarContador(banco: Transacao) {
    await sql`INSERT INTO change_counters (owner_id) VALUES (${sessao.titular})
      ON CONFLICT (owner_id) DO UPDATE SET last_change = change_counters.last_change`.execute(
      banco,
    );
  }
  async function recibo(banco: Transacao): Promise<Resultado | null> {
    const linha = (
      await sql<{
        digest: Buffer;
        result: ResultadoNoBanco;
        receipt: { reason?: string };
      }>`SELECT digest, result, receipt FROM operation_receipts
      WHERE owner_id = ${sessao.titular} AND operation_id = ${operacao}`.execute(banco)
    ).rows[0];
    if (!linha) return null;
    if (linha.digest.length !== resumo.length || !timingSafeEqual(linha.digest, resumo))
      throw new Recusa("conflito_de_recibo");
    return linha.result === "rejected" && linha.receipt.reason === "imagem_grande"
      ? "imagem_grande"
      : linha.result;
  }
  async function registrar(banco: Transacao, estado: Resultado) {
    const resultadoNoBanco: ResultadoNoBanco = estado === "imagem_grande" ? "rejected" : estado;
    const motivo = estado === "imagem_grande" ? { reason: "imagem_grande" } : {};
    await sql`INSERT INTO operation_receipts (owner_id, operation_id, digest, command, entity_type, entity_id,
      result, channel, client_id, receipt, recorded_at)
      VALUES (${sessao.titular}, ${operacao}, ${resumo}, 'finalizarArquivo', 'arquivo', ${objeto},
        ${resultadoNoBanco}, ${sessao.canal}, ${sessao.cliente}, ${JSON.stringify({ result: resultadoNoBanco, ...motivo, ...resultado })}::jsonb, statement_timestamp())`.execute(
      banco,
    );
  }
  interface Linha {
    purpose: string;
    original_name: string;
    arrival_key: string;
    declared_size: string;
    declared_sha256: Buffer;
    status: "pending" | "checking" | "ready" | "invalid" | "superseded";
    checking_token: string | null;
    checking_until: Date | null;
    db_now: Date;
    created_at: Date;
    sequence: string;
    last_sequence: string;
  }
  async function lerLinha(banco: Transacao): Promise<Linha> {
    const linhas =
      await sql<Linha>`SELECT o.purpose, o.last_sequence, v.original_name, v.arrival_key,
      v.declared_size, v.declared_sha256, v.status, v.checking_token, v.checking_until,
      statement_timestamp() AS db_now, v.created_at, v.sequence
      FROM stored_objects o JOIN stored_versions v ON v.owner_id = o.owner_id AND v.object_id = o.id
      WHERE o.owner_id = ${sessao.titular} AND o.id = ${objeto} AND v.id = ${versao}
      FOR UPDATE OF o, v`.execute(banco);
    if (!linhas.rows[0]) throw new Recusa("nao_encontrado");
    return linhas.rows[0];
  }
  async function conferirEntrada(banco: Transacao, finalidade: FinalidadeDeArquivo) {
    if (!finalidade.lerEntrada) return;
    const entrada = await finalidade.lerEntrada(banco, sessao.titular, objeto);
    if (!entrada) throw new Recusa("nao_encontrado");
    if (entrada.cancelada) throw new Recusa("envio_cancelado");
  }

  const preparo = await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
    await contaComAceite(fontes, banco, sessao.titular);
    await travarContador(banco);
    const anterior = await recibo(banco);
    if (anterior) return { estado: anterior } as const;
    const linha = await lerLinha(banco);
    if (linha.status === "ready" || linha.status === "invalid" || linha.status === "superseded") {
      let estado: Resultado =
        linha.status === "ready" ? "applied" : linha.status === "invalid" ? "rejected" : "conflict";
      if (linha.status === "invalid") {
        const motivo = await sql<{
          reason: string | null;
        }>`SELECT receipt->>'reason' AS reason FROM operation_receipts
          WHERE owner_id = ${sessao.titular} AND command = 'finalizarArquivo' AND entity_id = ${objeto}
            AND result = 'rejected' AND receipt->'data'->>'version_id' = ${versao}
          ORDER BY recorded_at LIMIT 1`.execute(banco);
        if (motivo.rows[0]?.reason === "imagem_grande") estado = "imagem_grande";
      }
      await registrar(banco, estado);
      return { estado } as const;
    }
    const finalidade = finalidades[linha.purpose];
    if (!finalidade) throw new Recusa("invalido");
    await conferirEntrada(banco, finalidade);
    if (
      linha.created_at.getTime() + LIMITES.arquivos.orfaoHoras * 60 * 60 * 1000 <=
      linha.db_now.getTime()
    )
      throw new Recusa("envio_vencido");
    if (
      linha.status === "checking" &&
      linha.checking_until &&
      linha.checking_until.getTime() > linha.db_now.getTime()
    )
      throw new Recusa("em_andamento");
    const tomada = await sql<{ checking_token: string }>`UPDATE stored_versions
      SET status = 'checking', checking_token = gen_random_uuid(),
          checking_until = statement_timestamp() + ${LIMITES.arquivos.conferenciaSegundos} * interval '1 second', version = version + 1
      WHERE owner_id = ${sessao.titular} AND object_id = ${objeto} AND id = ${versao}
        AND (status = 'pending' OR (status = 'checking' AND checking_until <= statement_timestamp()))
      RETURNING checking_token`.execute(banco);
    const token = tomada.rows[0]?.checking_token;
    if (!token) throw new Recusa("em_andamento");
    if (Number(linha.sequence) <= Number(linha.last_sequence)) {
      await sql`UPDATE stored_versions SET status = 'superseded', checking_token = NULL, checking_until = NULL,
        finished_at = statement_timestamp(), version = version + 1 WHERE owner_id = ${sessao.titular} AND id = ${versao} AND checking_token = ${token}`.execute(
        banco,
      );
      await registrar(banco, "conflict");
      return { estado: "conflict" as const };
    }
    return { linha, finalidade, token } as const;
  });
  if ("estado" in preparo) return responder(preparo.estado);

  async function liberar(invalido: boolean, imagemGrande = false): Promise<boolean> {
    return fontes.banco.comoPessoa(sessao.titular, async (banco) => {
      await travarContador(banco);
      const atualizado = await sql<{ id: string }>`UPDATE stored_versions SET
        status = ${invalido ? "invalid" : "pending"}, checking_token = NULL, checking_until = NULL,
        finished_at = ${invalido ? sql`statement_timestamp()` : null}, version = version + 1
        WHERE owner_id = ${sessao.titular} AND id = ${versao} AND status = 'checking'
          AND checking_token = ${preparo.token} AND checking_until > statement_timestamp() RETURNING id`.execute(
        banco,
      );
      if (!atualizado.rows[0]) return false;
      if (invalido) await registrar(banco, imagemGrande ? "imagem_grande" : "rejected");
      return true;
    });
  }

  let chegada: ReadableStream<Uint8Array> | null;
  try {
    chegada = await armazenamento.ler(preparo.linha.arrival_key);
  } catch (erro) {
    if (!(await liberar(false))) throw new Recusa("em_andamento");
    throw erro;
  }
  if (!chegada) {
    if (!(await liberar(false))) throw new Recusa("em_andamento");
    throw new Recusa("invalido");
  }
  const tamanho = Number(preparo.linha.declared_size);
  if (preparo.finalidade.imagem && tamanho > LIMITES.arquivos.imagemBytes) {
    void chegada.cancel().catch(() => {});
    if (!(await liberar(true))) throw new Recusa("em_andamento");
    throw new Recusa("invalido");
  }
  // O processador entra só ao tratar imagem: nenhuma rota o carrega ao subir. É o único
  // carregamento sob demanda que a prova `rota-sem-sharp` aceita.
  const imagens = preparo.finalidade.imagem ? await import("./imagens.ts") : null;
  let reserva = imagens?.tentarReservarImagem() ?? null;
  if (imagens && !reserva) {
    void chegada.cancel().catch(() => {});
    if (!(await liberar(false))) throw new Recusa("em_andamento");
    throw new Recusa("indisponivel");
  }
  // Sem chegada não há candidato definitivo a registrar nem a limpar.
  const chave = await fontes.banco
    .comoPessoa(sessao.titular, async (banco) => {
      await travarContador(banco);
      const posse = await sql<{ id: string }>`SELECT id FROM stored_versions
      WHERE owner_id = ${sessao.titular} AND object_id = ${objeto} AND id = ${versao}
        AND status = 'checking' AND checking_token = ${preparo.token}
        AND checking_until > statement_timestamp() FOR UPDATE`.execute(banco);
      if (!posse.rows[0]) throw new Recusa("em_andamento");
      const chaves = await sql<{
        storage_key: string;
      }>`INSERT INTO stored_keys (owner_id, object_id, version_id, kind)
      VALUES (${sessao.titular}, ${objeto}, ${versao}, 'final') RETURNING storage_key`.execute(
        banco,
      );
      if (!chaves.rows[0]) throw new Recusa("indisponivel");
      return chaves.rows[0].storage_key;
    })
    .catch((erro: unknown) => {
      reserva?.();
      void chegada.cancel().catch(() => {});
      throw erro;
    });
  const hash = createHash("sha256");
  const inicio = Buffer.alloc(8);
  let vistos = 0;
  let prefixo = 0;
  let armazenado: Buffer | null = null;
  let tamanhoArmazenado = tamanho;
  const partesImagem: Buffer[] = [];
  const partesDoComum: Buffer[] = [];
  let tipo: string | null = null;
  let cauda = Buffer.alloc(0);
  const conferido = chegada.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(parte, controle) {
        vistos += parte.byteLength;
        if (
          vistos > tamanho ||
          (preparo.finalidade.imagem && vistos > LIMITES.arquivos.imagemBytes)
        )
          throw new ArquivoInvalido();
        if (prefixo < inicio.length) {
          const quantidade = Math.min(inicio.length - prefixo, parte.byteLength);
          inicio.set(parte.subarray(0, quantidade), prefixo);
          prefixo += quantidade;
        }
        hash.update(parte);
        const fim = parte.byteLength > 2048 ? parte.subarray(parte.byteLength - 2048) : parte;
        cauda = Buffer.from(Buffer.concat([cauda, fim]).subarray(-2048));
        if (preparo.finalidade.tipos.includes("application/octet-stream") && tamanho <= 10_000_000)
          partesDoComum.push(Buffer.from(parte));
        if (preparo.finalidade.imagem) partesImagem.push(Buffer.from(parte));
        else controle.enqueue(parte);
      },
      flush() {
        const digest = hash.digest();
        if (
          vistos !== tamanho ||
          digest.length !== preparo.linha.declared_sha256.length ||
          !timingSafeEqual(digest, preparo.linha.declared_sha256)
        )
          throw new ArquivoInvalido();
        if (preparo.finalidade.imagem) {
          armazenado = digest;
          return;
        }
        if (
          /^%PDF-[12]\.[0-9]/.test(inicio.toString("latin1")) &&
          /%%EOF\s*$/.test(cauda.toString("latin1")) &&
          preparo.finalidade.tipos.includes("application/pdf") &&
          !preparo.finalidade.imagem
        )
          tipo = "application/pdf";
        else if (preparo.finalidade.tipos.includes("application/octet-stream")) {
          const amostra = partesDoComum.length ? Buffer.concat(partesDoComum) : cauda;
          const detectado = tipoDeArquivoComum(inicio, amostra, vistos);
          tipo = preparo.finalidade.tipos.includes(detectado)
            ? detectado
            : "application/octet-stream";
        } else throw new ArquivoInvalido();
        armazenado = digest;
      },
    }),
  );
  try {
    if (imagens) {
      const leitor = conferido.getReader();
      const sinal = AbortSignal.timeout(110_000);
      const expirou = new Promise<never>((_, rejeitar) => {
        sinal.addEventListener("abort", () => rejeitar(new Recusa("indisponivel")), { once: true });
      });
      try {
        while (!(await Promise.race([leitor.read(), expirou])).done) {
          /* Máximo de 10 MB. */
        }
      } catch (erro) {
        void leitor.cancel().catch(() => {});
        throw erro;
      } finally {
        leitor.releaseLock();
      }
      const imagem = await imagens.reprocessarImagem(
        Buffer.concat(partesImagem),
        preparo.finalidade.tipos,
        preparo.finalidade.ladoMaximo,
        preparo.finalidade.larguraMinima,
      );
      reserva?.();
      reserva = null;
      tipo = imagem.tipo;
      tamanhoArmazenado = imagem.bytes.byteLength;
      if (tamanhoArmazenado > LIMITES.arquivos.arquivoBytes) throw new imagens.ImagemInvalida();
      const cotas = fontes.cotasDeContaNova?.() ?? null;
      if (cotas)
        await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
          await travarContador(banco);
          await exigirCotaDeArquivo(banco, sessao.titular, cotas, tamanhoArmazenado, versao);
          const atualizada = await sql<{ id: string }>`UPDATE stored_versions
          SET quota_reserved_size = greatest(declared_size, ${tamanhoArmazenado})
          WHERE owner_id = ${sessao.titular} AND id = ${versao} AND status = 'checking'
            AND checking_token = ${preparo.token} AND checking_until > statement_timestamp() RETURNING id`.execute(
            banco,
          );
          if (!atualizada.rows[0]) throw new Recusa("em_andamento");
        });
      armazenado = createHash("sha256").update(imagem.bytes).digest();
      const bytes = new ReadableStream<Uint8Array>({
        start(controle) {
          controle.enqueue(imagem.bytes);
          controle.close();
        },
      });
      await armazenamento.gravar({ chave: chave, tamanho: tamanhoArmazenado, bytes });
    } else {
      await armazenamento.gravar({ chave: chave, tamanho, bytes: conferido });
    }
  } catch (erro) {
    reserva?.();
    reserva = null;
    const grande = imagens !== null && erro instanceof imagens.ImagemGrande;
    const invalido =
      erro instanceof ArquivoInvalido ||
      (imagens !== null && erro instanceof imagens.ImagemInvalida);
    const aindaMinha = await liberar(invalido, grande);
    if (!aindaMinha) throw new Recusa("em_andamento");
    if (invalido) throw new Recusa(grande ? "imagem_grande" : "invalido");
    throw erro;
  } finally {
    reserva?.();
  }
  if (!armazenado || !tipo) {
    if (!(await liberar(true))) throw new Recusa("em_andamento");
    throw new Recusa("invalido");
  }
  const estado = await fontes.banco.comoPessoa(sessao.titular, async (banco) => {
    if (!(await fontes.conta.ler(banco, sessao.titular))) throw new Recusa("sem_sessao");
    await travarContador(banco);
    const anterior = await recibo(banco);
    if (anterior) return anterior;
    const linha = await lerLinha(banco);
    await conferirEntrada(banco, preparo.finalidade);
    if (
      linha.status !== "checking" ||
      linha.checking_token !== preparo.token ||
      !linha.checking_until ||
      linha.checking_until.getTime() <= linha.db_now.getTime()
    )
      throw new Recusa("em_andamento");
    if (Number(linha.sequence) <= Number(linha.last_sequence)) {
      await sql`UPDATE stored_versions SET status = 'superseded', checking_token = NULL, checking_until = NULL,
        finished_at = statement_timestamp(), version = version + 1 WHERE owner_id = ${sessao.titular} AND id = ${versao} AND checking_token = ${preparo.token}`.execute(
        banco,
      );
      await registrar(banco, "conflict");
      return "conflict" as const;
    }
    // A finalidade pode apenas vetar, depois de todas as verificações e antes de publicar.
    if (
      preparo.finalidade.conferirPublicacao &&
      !(await preparo.finalidade.conferirPublicacao({
        banco,
        titular: sessao.titular,
        objeto,
        versao,
      }))
    ) {
      await sql`UPDATE stored_versions SET status = 'invalid', checking_token = NULL,
        checking_until = NULL, finished_at = statement_timestamp(), version = version + 1
        WHERE owner_id = ${sessao.titular} AND id = ${versao} AND status = 'checking'
          AND checking_token = ${preparo.token}`.execute(banco);
      await registrar(banco, "rejected");
      return "rejected" as const;
    }
    const gravada = await sql<{
      id: string;
    }>`UPDATE stored_versions SET status = 'ready', final_key = ${chave}, stored_size = ${tamanhoArmazenado},
      stored_sha256 = ${armazenado}, media_type = ${tipo}, finished_at = statement_timestamp(), checking_token = NULL,
      checking_until = NULL, version = version + 1 WHERE owner_id = ${sessao.titular} AND id = ${versao}
      AND status = 'checking' AND checking_token = ${preparo.token} AND checking_until > statement_timestamp() RETURNING id`.execute(
      banco,
    );
    if (!gravada.rows[0]) throw new Recusa("em_andamento");
    await sql`UPDATE stored_objects SET current_version_id = ${versao}, current_key = ${chave},
      current_sequence = ${linha.sequence}, original_name = ${linha.original_name}, version = version + 1
      WHERE owner_id = ${sessao.titular} AND id = ${objeto}`.execute(banco);
    await registrar(banco, "applied");
    return "applied" as const;
  });
  return responder(estado);
}
