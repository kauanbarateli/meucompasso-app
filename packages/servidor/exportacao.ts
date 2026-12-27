import { open } from "node:fs/promises";
import { join } from "node:path";
import { type Id, identificador } from "@app/base/identificadores";
import { type Fuso, type Instante, instante } from "@app/base/tempo";
import { type ArmazenamentoDeArquivos, LIMITES_DE_ARQUIVOS } from "@app/conectores/armazenamento";
import { sql } from "kysely";
import type { FontesDaApi } from "./api.ts";
import { fontesDaExportacao, rotulosDosModulos } from "./exportacao-dados.ts";
import type { TrabalhoComDesistencia } from "./lib/desistencia.ts";
import {
  leituraDosArquivos,
  montarArquivos,
  montarRegistros,
  type VersaoDaCopia,
} from "./lib/exportacao-conteudo.ts";
import { arquivoDeEnvio, FragmentosDeTar } from "./lib/exportacao-fragmentos.ts";
import { fontesDaIdentidade } from "./lib/exportacao-identidade.ts";
import { indiceDaCopia, leituras } from "./lib/exportacao-leitura.ts";
import { escreverEntrada, FIM_DO_TAR, tamanhoDaEntrada } from "./lib/exportacao-tar.ts";
import { comPastaDaExportacao } from "./lib/exportacao-temporarios.ts";
import { abrirVinculosDoPlano } from "./lib/exportacao-vinculos.ts";
import { finalidadesDosModulos } from "./lib/finalidades-de-arquivo.ts";
import { LIMITES } from "./lib/limites.ts";
import type { PosseDoTrabalho } from "./lib/posse.ts";
import {
  type Alvo,
  agendar,
  type Contexto,
  definirServidor,
  type Ler,
  type Transacao,
} from "./modulo.ts";

const MODULO = "exportacao";
const DIA = 24 * 60 * 60 * 1000;
const VINTE_MINUTOS = 20 * 60 * 1000;

interface Pedido {
  id: Id;
  version: number;
  status: "preparing" | "ready" | "expired" | "failed";
  requested_at: Date;
  expires_at: Date | null;
  source_plan: string[];
  next_source: number;
  last_source: number;
  last_fragment: number;
  last_part: number;
  file_total: number | null;
  file_snapshot_at: Date | null;
  file_timezone: Fuso | null;
  file_cursor: number;
  file_skipped: number;
  file_fragment: number;
  file_page: number;
}

interface Fragmento {
  id: Id;
  source: number;
  position: number;
  size: number;
}

type Preparado =
  | { tipo: "retrato"; versao: number; tentativa: Id; contagem: number; arquivos: number }
  | {
      tipo: "lote_de_arquivos";
      versao: number;
      tentativa: Id;
      arquivos: number;
      cursor: number;
      proximaPagina: number;
      excluidas: number;
      terminou: boolean;
    }
  | { tipo: "parte"; versao: number; tentativa: Id; ultimo?: Fragmento; terminou: boolean }
  | { tipo: "limpeza"; removidos: Id[]; restantes: boolean }
  | null;

export const moduloDosPacotes = definirServidor({
  id: MODULO,
  nuncaDesliga: true,
  desativacao: {
    desativavel: false,
    motivo: "Baixar os seus dados continua sempre.",
    foraDaLista: true,
  },
  comandos: {},
  consultas: {},
  dadosDaConta: { exportar: async () => ({}), excluirDoTitular: async () => {} },
  inventario: [
    {
      tabela: "public.account_exports",
      guarda: "Que você pediu uma cópia dos seus dados, o andamento e quando vence.",
      para: "Mostrar o andamento e habilitar o download no prazo.",
      prazo: "O histórico do pedido fica enquanto a conta existir.",
      recebe: ["hospedagem", "banco"],
      colunas: {
        owner_id: "identificacao",
        id: "tecnico",
        version: "tecnico",
        status: "tecnico",
        requested_at: "tecnico",
        source_plan: "tecnico",
        work_id: "tecnico",
        expires_at: "tecnico",
        next_source: "tecnico",
        last_source: "tecnico",
        last_fragment: "tecnico",
        last_part: "tecnico",
        cleanup_retry_at: "tecnico",
        cleanup_retries: "tecnico",
        file_total: "tecnico",
        file_snapshot_at: "tecnico",
        file_timezone: "tecnico",
        file_cursor: "tecnico",
        file_skipped: "tecnico",
        file_fragment: "tecnico",
        file_page: "tecnico",
      },
    },
    {
      tabela: "public.account_export_files",
      guarda: "Referências privadas às partes temporárias e às partes prontas da sua cópia.",
      para: "Retomar a montagem e apagar a cópia depois do prazo.",
      prazo:
        "Até a limpeza depois da montagem ou do vencimento, com nova tentativa se a guarda falhar.",
      recebe: ["hospedagem", "banco"],
      colunas: {
        owner_id: "identificacao",
        export_id: "tecnico",
        id: "tecnico",
        version: "tecnico",
        attempt_id: "tecnico",
        kind: "tecnico",
        source: "tecnico",
        position: "tecnico",
        size: "tecnico",
        confirmed: "tecnico",
        remove_not_before: "tecnico",
      },
    },
    {
      tabela: "public.account_export_file_plan",
      guarda:
        "Os nomes e metadados das versões de arquivos selecionadas para uma cópia dos seus dados.",
      para: "Preparar os arquivos da cópia em lotes sem repetir nem misturar versões.",
      prazo: "Até terminar de preparar os arquivos ou até a limpeza de um pedido que falhou.",
      recebe: ["hospedagem", "banco"],
      colunas: {
        owner_id: "identificacao",
        export_id: "tecnico",
        position: "tecnico",
        version: "tecnico",
        metadata: "texto",
      },
    },
  ],
});

function pos(agora: Instante, intervalo: number) {
  return instante(new Date(Date.parse(agora) + intervalo).toISOString());
}

const trabalhoVivo = (agora: Instante) => sql`
  (j.status = 'pending' OR
    (j.status = 'running' AND (j.attempts < ${LIMITES.tentativas} OR j.lease_until > ${agora})))`;

const montagemViva = (agora: Instante) => sql`EXISTS (
  SELECT 1 FROM jobs j WHERE j.owner_id = p.owner_id AND j.id = p.work_id
    AND j.kind = ${MODULO} AND j.entity_type = 'montar' AND j.entity_id = p.id
    AND ${trabalhoVivo(agora)}
)`;

async function pedidoDe(banco: Transacao, titular: Id, agora: Instante, id?: Id, travar = false) {
  const { rows } = await sql<Pedido>`
    SELECT id, version,
      CASE WHEN status = 'preparing' AND NOT ${montagemViva(agora)}
        THEN 'failed' ELSE status END AS status,
      requested_at, expires_at, source_plan, next_source, last_source, last_fragment, last_part,
      file_total, file_snapshot_at, file_timezone, file_cursor, file_skipped, file_fragment, file_page
    FROM account_exports p WHERE owner_id = ${titular}
      ${id ? sql`AND id = ${id}` : sql``}
    ORDER BY requested_at DESC, id DESC LIMIT 1
    ${travar ? sql`FOR UPDATE` : sql``}`.execute(banco);
  return rows[0];
}

export function criarExportacao(
  fontes: FontesDaApi,
  {
    armazenamento,
    exclusoes,
    limite = LIMITES_DE_ARQUIVOS.arquivoBytes,
    loteDeArquivos = 4,
  }: {
    armazenamento?: ArmazenamentoDeArquivos;
    exclusoes: readonly string[];
    limite?: number;
    loteDeArquivos?: number;
  },
) {
  const finalidades = finalidadesDosModulos(fontes.modulos);
  const origens = [
    ...fontesDaIdentidade(rotulosDosModulos(fontes.modulos)),
    ...fontesDaExportacao(fontes.modulos.filter((modulo) => modulo.id !== MODULO)),
  ];
  const porNome = new Map(
    origens.map((origem) => [
      origem.modo === "paginado" ? `${origem.modulo}:${origem.parte.tipo}` : origem.modulo,
      origem,
    ]),
  );
  const exclusoesDaConta = [
    ...exclusoes,
    ...fontes.modulos.flatMap(({ dadosDaConta }) =>
      dadosDaConta.soNoAplicativo ? [dadosDaConta.motivoDaExclusao] : [],
    ),
  ];
  const leiaMe = (excluidas: number) =>
    Buffer.from(
      [
        "Meus dados",
        "",
        "Abra inicio.html para ler seus dados sem internet. Na pasta dados ficam os registros em JSON.",
        "A pasta retratos informa o instante e a contagem por tipo de registro.",
        "Extraia todas as partes na mesma pasta antes de abrir inicio.html.",
        "Se um arquivo estiver dividido em trechos, abra Arquivos no índice. Os trechos aparecem ali na ordem em que devem ser reunidos.",
        `Versões de arquivos excluídas durante a montagem: ${excluidas}.`,
        "",
        "O que fica de fora",
        ...exclusoesDaConta.map((texto) => `- ${texto}`),
        "",
      ].join("\n"),
    );
  // A parte precisa ter espaço para o aviso mesmo com a maior contagem do banco.
  const reserva = tamanhoDaEntrada(leiaMe(2_147_483_647).length);
  const espaco = Math.floor((limite - FIM_DO_TAR.length - reserva) / 512) * 512;

  function avisarRotulo() {
    const avisados = new Set<string>();
    return (campo: string) => {
      if (avisados.has(campo)) return;
      avisados.add(campo);
      fontes.registrar({
        evento: "trabalho",
        nome: MODULO,
        canal: "trabalho",
        codigo: `valor_sem_rotulo.${campo}`,
        request_id: fontes.ids.novo(),
        duracao_ms: 0,
      });
    };
  }
  if (!Number.isSafeInteger(limite) || limite > LIMITES_DE_ARQUIVOS.arquivoBytes || espaco < 1024)
    throw new Error("Limite inválido para o pacote.");
  if (!Number.isSafeInteger(loteDeArquivos) || loteDeArquivos < 1 || loteDeArquivos > 10)
    throw new Error("Limite inválido para o lote de arquivos.");

  function guarda() {
    if (!armazenamento) throw new Error("Armazenamento da exportação indisponível.");
    return armazenamento;
  }

  async function agendarPasso(contexto: Contexto, id: Id, tipo: string, para?: Instante) {
    const trabalho = fontes.ids.novo();
    await agendar(contexto, {
      id: trabalho,
      modulo: MODULO,
      tipo,
      entidade: id,
      ...(para && { para }),
    });
    if (tipo === "montar") {
      await sql`UPDATE account_exports SET work_id = ${trabalho}
        WHERE owner_id = ${contexto.titular} AND id = ${id}`.execute(contexto.banco);
    }
  }

  async function marcarInativos({ banco, titular, agora }: Contexto) {
    await sql`UPDATE account_exports p SET
        status = CASE WHEN status = 'ready' THEN 'expired' ELSE 'failed' END,
        version = version + 1
      WHERE owner_id = ${titular} AND (
        (status = 'ready' AND expires_at <= ${agora}) OR
        (status = 'preparing' AND NOT ${montagemViva(agora)})
      )`.execute(banco);
  }

  async function recuperarLimpezas(contexto: Contexto) {
    if (!armazenamento) return;
    await marcarInativos(contexto);
    const { banco, titular, agora } = contexto;
    await sql`DELETE FROM account_export_file_plan f WHERE f.owner_id = ${titular}
      AND EXISTS (SELECT 1 FROM account_exports p
        WHERE p.owner_id = f.owner_id AND p.id = f.export_id AND p.status IN ('failed', 'expired'))
    `.execute(banco);
    // A própria cópia serializa a reserva. Uma falha definitiva da fila perde só esta tentativa.
    const { rows } = await sql<{ id: Id }>`
      UPDATE account_exports p SET
        cleanup_retry_at = ${agora}::timestamptz
          + make_interval(days => least(7, 1 << cleanup_retries)),
        cleanup_retries = least(3, cleanup_retries + 1)
      WHERE p.owner_id = ${titular} AND p.id IN (
        SELECT e.id FROM account_exports e
        WHERE e.owner_id = ${titular} AND e.status IN ('failed', 'expired')
          AND (e.cleanup_retry_at IS NULL OR e.cleanup_retry_at <= ${agora})
          AND EXISTS (SELECT 1 FROM account_export_files f
            WHERE f.owner_id = e.owner_id AND f.export_id = e.id)
          AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.owner_id = e.owner_id
            AND j.kind = ${MODULO} AND j.entity_id = e.id AND j.entity_type IN ('limpar_tudo', 'vencer')
            AND ${trabalhoVivo(agora)})
        ORDER BY e.cleanup_retry_at NULLS FIRST, e.id LIMIT 50 FOR UPDATE OF e SKIP LOCKED
      )
      RETURNING p.id`.execute(banco);
    for (const { id } of rows) await agendarPasso(contexto, id, "limpar_tudo");
  }

  async function prepararChave(
    pedido: Pedido,
    titular: Id,
    tentativa: Id,
    kind: "fragment" | "part",
    source: number,
    position: number,
    caminho: string,
  ) {
    const envio = await arquivoDeEnvio(caminho);
    const chave = await fontes.banco.comoPessoa(titular, async (banco) => {
      const { rows } = await sql<{ id: Id }>`
        INSERT INTO account_export_files (owner_id, export_id, attempt_id, kind, source, position, size)
        SELECT owner_id, id, ${tentativa}, ${kind}, ${source}, ${position}, ${envio.tamanho}
        FROM account_exports
        WHERE owner_id = ${titular} AND id = ${pedido.id} AND version = ${pedido.version}
          AND status = 'preparing'
        RETURNING id`.execute(banco);
      if (!rows[0]) throw new Error("O pedido de exportação mudou.");
      return rows[0].id;
    });
    try {
      await guarda().gravar({ ...envio, chave });
    } finally {
      if (!envio.bytes.locked) await envio.bytes.cancel().catch(() => {});
    }
  }

  async function retratar(pedido: Pedido, titular: Id, pasta: string): Promise<Preparado> {
    const tentativa = fontes.ids.novo();
    const nome = pedido.source_plan[pedido.next_source];
    const fonte = nome ? porNome.get(nome) : undefined;
    if (!fonte) throw new Error("O contrato de exportação do registro mudou.");
    const fragmentos = new FragmentosDeTar(pasta, espaco);
    const ambiente = {
      banco: fontes.banco,
      conta: fontes.conta,
      titular,
      agora: () => fontes.relogio.agora(),
    };
    let contagem: number;
    let arquivos: number;
    let vinculos: ReturnType<typeof abrirVinculosDoPlano> | undefined;
    try {
      if (pedido.next_source === 0) {
        const entradas = pedido.source_plan.flatMap((chave) => {
          const origem = porNome.get(chave);
          return origem ? Object.values(leituras(origem)) : [];
        });
        await fragmentos.texto("inicio.html", indiceDaCopia([...entradas, leituraDosArquivos]));
      }
      if (
        Object.values(leituras(fonte)).some(({ campos }) =>
          Object.values(campos).some(({ formato }) => formato === "arquivo-da-copia"),
        )
      )
        await fotografarArquivos(pedido, titular);
      contagem = await montarRegistros(
        fragmentos,
        fonte,
        ambiente,
        pedido.next_source,
        async ({ banco }, objetos) => {
          if (!vinculos) {
            vinculos = abrirVinculosDoPlano(pasta);
            await vinculos.carregar(banco, titular, pedido.id);
          }
          return vinculos.buscar(objetos);
        },
        avisarRotulo(),
      );
    } finally {
      try {
        vinculos?.fechar();
      } finally {
        arquivos = await fragmentos.fechar();
      }
    }
    for (let posicao = 1; posicao <= arquivos; posicao++) {
      await prepararChave(
        pedido,
        titular,
        tentativa,
        "fragment",
        pedido.next_source,
        posicao,
        fragmentos.caminho(posicao),
      );
    }
    return { tipo: "retrato", versao: pedido.version, tentativa, contagem, arquivos };
  }

  async function fotografarArquivos(pedido: Pedido, titular: Id) {
    const agora = fontes.relogio.agora();
    return fontes.banco.comoPessoa(
      titular,
      async (banco) => {
        // O plano fixa todas as versões no mesmo instante, antes de copiar em lotes.
        // É escrita: 30 s desde o começo ainda termina antes dos 55 min após a guarda de 54.
        await sql`SELECT set_config('transaction_timeout', '30s', true),
                       set_config('statement_timeout', '25s', true)`.execute(banco);
        const atual = await pedidoDe(banco, titular, agora, pedido.id, true);
        if (atual?.status !== "preparing" || atual.version !== pedido.version)
          throw new Error("O pedido de exportação mudou.");
        if (atual.file_total !== null && atual.file_snapshot_at && atual.file_timezone)
          return {
            total: atual.file_total,
            quando: atual.file_snapshot_at,
            fuso: atual.file_timezone,
          };
        const conta = await fontes.conta.ler(banco, titular);
        if (!conta) throw new Error("Conta da exportação ausente.");
        const { rows } = await sql<{ esperados: number; guardados: number }>`
        WITH versoes AS MATERIALIZED (
          SELECT row_number() OVER (ORDER BY v.created_at, o.id, v.sequence)::integer AS position,
                 jsonb_build_object(
                   'id', o.id, 'version_id', v.id, 'storage_key', v.final_key,
                   'name', v.original_name, 'media_type', v.media_type, 'size', v.stored_size::text,
                   'created_at', v.created_at,
                   'sha256', encode(v.stored_sha256, 'hex'),
                   'current', coalesce(o.current_version_id = v.id, false)
                 ) AS metadata
          FROM stored_objects o JOIN stored_versions v
            ON v.owner_id = o.owner_id AND v.object_id = o.id
          WHERE o.owner_id = ${titular} AND v.status = 'ready'
        ), guardadas AS (
          INSERT INTO account_export_file_plan (owner_id, export_id, position, metadata)
            SELECT ${titular}, ${pedido.id}, position, metadata FROM versoes RETURNING position
        )
        SELECT (SELECT count(*)::integer FROM stored_versions
                  WHERE owner_id = ${titular} AND status = 'ready') AS esperados,
               (SELECT count(*)::integer FROM guardadas) AS guardados`.execute(banco);
        const contagem = rows[0];
        if (!contagem || contagem.guardados !== contagem.esperados)
          throw new Error("Contagem divergente de arquivos.");
        await sql`UPDATE account_exports SET file_total = ${contagem.guardados},
        file_snapshot_at = ${agora}, file_timezone = ${conta.fuso}
        WHERE owner_id = ${titular} AND id = ${pedido.id}`.execute(banco);
        return { total: contagem.guardados, quando: new Date(agora), fuso: conta.fuso };
      },
      { prazoExportacao: true },
    );
  }

  async function copiarLoteDeArquivos(
    pedido: Pedido,
    titular: Id,
    pasta: string,
    ler: Ler,
  ): Promise<Preparado> {
    const plano = await fotografarArquivos(pedido, titular);
    const candidatos = await ler(async ({ banco }) => {
      const { rows } = await sql<{ position: number; metadata: VersaoDaCopia }>`
        SELECT position, metadata FROM account_export_file_plan
        WHERE owner_id = ${titular} AND export_id = ${pedido.id} AND position > ${pedido.file_cursor}
        ORDER BY position LIMIT ${loteDeArquivos}`.execute(banco);
      return rows;
    });
    const lote: VersaoDaCopia[] = [];
    let bytes = 0;
    for (const { position, metadata } of candidatos) {
      if (position !== pedido.file_cursor + lote.length + 1)
        throw new Error("Cursor divergente no retrato de arquivos.");
      const tamanho = Number(metadata.size);
      if (lote.length && bytes + tamanho > LIMITES_DE_ARQUIVOS.arquivoBytes) break;
      lote.push(metadata);
      bytes += tamanho;
    }
    const cursor = pedido.file_cursor + lote.length;
    if (cursor > plano.total || (!lote.length && cursor < plano.total))
      throw new Error("Contagem divergente de arquivos.");
    const terminou = cursor === plano.total;
    const fragmentos = new FragmentosDeTar(pasta, espaco);
    const tentativa = fontes.ids.novo();
    let arquivos: number;
    let proximaPagina: number;
    let excluidas: number;
    try {
      ({ proximaPagina, excluidas } = await montarArquivos(
        fragmentos,
        guarda(),
        (versao) =>
          ler(async ({ banco }) => {
            const { rows } = await sql<{ removida: boolean; purpose: string }>`
            SELECT (k.removed_at IS NOT NULL AND o.current_version_id IS DISTINCT FROM v.id) AS removida, o.purpose
            FROM stored_versions v
            JOIN stored_keys k ON k.owner_id = v.owner_id AND k.storage_key = v.final_key
            JOIN stored_objects o ON o.owner_id = v.owner_id AND o.id = v.object_id
            WHERE v.owner_id = ${titular} AND v.id = ${versao.version_id}
              AND v.object_id = ${versao.id} AND v.final_key = ${versao.storage_key}
          `.execute(banco);
            const linha = rows[0];
            if (!linha) return { estado: "excluida" };
            if (linha.removida) return { estado: "removida" };
            const entrada = versao.current
              ? await finalidades[linha.purpose]?.lerEntrada?.(
                  banco,
                  titular,
                  identificador(versao.id),
                )
              : null;
            return { estado: "guardada", ...(entrada && { nomeAtual: entrada.nome }) };
          }),
        avisarRotulo(),
        lote,
        plano.fuso,
        plano.quando,
        pedido.file_page,
        terminou,
      ));
      if (terminou)
        await fragmentos.texto(
          "retratos/arquivos.json",
          JSON.stringify({
            modulo: "arquivos",
            instante: plano.quando,
            tipos: [{ tipo: "versoes", contagem: cursor - pedido.file_skipped - excluidas }],
          }),
        );
    } finally {
      arquivos = await fragmentos.fechar();
    }
    for (let posicao = 1; posicao <= arquivos; posicao++) {
      await prepararChave(
        pedido,
        titular,
        tentativa,
        "fragment",
        pedido.next_source,
        pedido.file_fragment + posicao,
        fragmentos.caminho(posicao),
      );
    }
    return {
      tipo: "lote_de_arquivos",
      versao: pedido.version,
      tentativa,
      arquivos,
      cursor,
      proximaPagina,
      excluidas,
      terminou,
    };
  }

  async function empacotar(
    pedido: Pedido,
    titular: Id,
    pasta: string,
    ler: Ler,
  ): Promise<Preparado> {
    let tamanho = 0;
    let ultimo: Fragmento | undefined;
    let terminou = false;
    const caminho = join(pasta, "parte");
    const arquivo = await open(caminho, "wx", 0o600);
    try {
      const texto = leiaMe(pedido.file_skipped);
      await escreverEntrada(arquivo, "LEIA-ME.txt", texto.length, [texto]);
      busca: for (;;) {
        const { source, position } = ultimo ?? {
          source: pedido.last_source,
          position: pedido.last_fragment,
        };
        const fragmentos = await ler(
          async ({ banco }) =>
            (
              await sql<Fragmento>`
            SELECT id, source, position, size FROM account_export_files
            WHERE owner_id = ${titular} AND export_id = ${pedido.id} AND kind = 'fragment'
              AND confirmed AND (source, position) > (${source}, ${position})
            ORDER BY source, position LIMIT 100`.execute(banco)
            ).rows,
        );
        for (const fragmento of fragmentos) {
          if (tamanho + fragmento.size > espaco) break busca;
          const bytes = await guarda().ler(fragmento.id);
          if (!bytes) throw new Error("Fragmento da exportação ausente.");
          let escritos = 0;
          for await (const bloco of bytes) {
            escritos += bloco.byteLength;
            if (escritos > fragmento.size) throw new Error("Fragmento da exportação inválido.");
            await arquivo.writeFile(bloco);
          }
          if (escritos !== fragmento.size) throw new Error("Fragmento da exportação inválido.");
          tamanho += escritos;
          ultimo = fragmento;
        }
        if (fragmentos.length < 100) {
          terminou = true;
          break;
        }
      }
      if (!terminou && !ultimo) throw new Error("Fragmento excede o limite do pacote.");
      await arquivo.writeFile(FIM_DO_TAR);
    } finally {
      await arquivo.close();
    }
    const tentativa = fontes.ids.novo();
    await prepararChave(pedido, titular, tentativa, "part", -1, pedido.last_part + 1, caminho);
    return {
      tipo: "parte",
      versao: pedido.version,
      tentativa,
      terminou,
      ...(ultimo && { ultimo }),
    };
  }

  async function limpar(alvo: Alvo, ler: Ler): Promise<Preparado> {
    const soTemporarios = alvo.tipo === "limpar_fragmentos";
    const chaves = await ler(
      async ({ banco, titular }) =>
        (
          await sql<{ id: Id; livre: boolean }>`
        SELECT id, remove_not_before <= statement_timestamp() AS livre
        FROM account_export_files
        WHERE owner_id = ${titular} AND export_id = ${alvo.id}
          ${soTemporarios ? sql`AND (kind = 'fragment' OR NOT confirmed)` : sql``}
        ORDER BY remove_not_before, id LIMIT 51`.execute(banco)
        ).rows,
    );
    const removidos: Id[] = [];
    for (const chave of chaves.slice(0, 50)) {
      if (!chave.livre) break;
      await guarda().remover(chave.id);
      removidos.push(chave.id);
    }
    return { tipo: "limpeza", removidos, restantes: removidos.length !== chaves.length };
  }

  const trabalho: TrabalhoComDesistencia<Preparado> & {
    preparar(alvo: Alvo, ler: Ler, posse?: PosseDoTrabalho): Promise<Preparado>;
  } = {
    async permitido({ banco, titular, agora }, alvo) {
      const pedido = await pedidoDe(banco, titular, agora, alvo.id);
      if (!pedido || !armazenamento) return false;
      if (alvo.tipo === "limpar_fragmentos") return pedido.status === "ready";
      if (alvo.tipo === "limpar_tudo")
        return pedido.status === "failed" || pedido.status === "expired";
      if (alvo.tipo === "vencer")
        return (
          pedido.status === "expired" ||
          (pedido.status === "ready" && Number(pedido.expires_at) <= Date.parse(agora))
        );
      return pedido.status === "preparing";
    },
    async preparar(alvo, ler) {
      if (alvo.tipo !== "montar") return limpar(alvo, ler);
      const dados = await ler(async ({ banco, titular, agora }) => ({
        titular,
        pedido: await pedidoDe(banco, titular, agora, alvo.id),
      }));
      const { pedido } = dados;
      if (pedido?.status !== "preparing") return null;
      return comPastaDaExportacao(async (pasta) => {
        if (pedido.next_source < pedido.source_plan.length)
          return retratar(pedido, dados.titular, pasta);
        if (pedido.next_source === pedido.source_plan.length)
          return copiarLoteDeArquivos(pedido, dados.titular, pasta, ler);
        return empacotar(pedido, dados.titular, pasta, ler);
      });
    },
    async gravar(contexto, alvo, _acoes, preparado) {
      if (!preparado) return;
      const { banco, titular, agora } = contexto;
      const pedido = await pedidoDe(banco, titular, agora, alvo.id, true);
      if (!pedido) return;
      if (preparado.tipo === "limpeza") {
        await sql`DELETE FROM account_export_files WHERE owner_id = ${titular}
          AND export_id = ${alvo.id} AND id = ANY(${preparado.removidos}::uuid[])`.execute(banco);
        if (alvo.tipo === "vencer" && pedido.status === "ready") {
          await sql`UPDATE account_exports SET status = 'expired', version = version + 1
            WHERE owner_id = ${titular} AND id = ${alvo.id}`.execute(banco);
        }
        if (preparado.restantes)
          await agendarPasso(contexto, alvo.id, alvo.tipo, pos(agora, VINTE_MINUTOS));
        return;
      }
      if (pedido.status !== "preparing" || pedido.version !== preparado.versao) return;
      const confirmados =
        await sql`UPDATE account_export_files SET confirmed = true, version = version + 1
        WHERE owner_id = ${titular} AND export_id = ${alvo.id} AND attempt_id = ${preparado.tentativa}`.execute(
          banco,
        );
      if (
        Number(confirmados.numAffectedRows) !==
        (preparado.tipo === "parte" ? 1 : preparado.arquivos)
      )
        throw new Error("Fragmentos preparados não conferem.");

      if (preparado.tipo === "lote_de_arquivos") {
        if (preparado.terminou)
          await sql`DELETE FROM account_export_file_plan WHERE owner_id = ${titular} AND export_id = ${alvo.id}`.execute(
            banco,
          );
        await sql`UPDATE account_exports SET file_cursor = ${preparado.cursor},
          file_skipped = file_skipped + ${preparado.excluidas},
          file_fragment = file_fragment + ${preparado.arquivos}, file_page = ${preparado.proximaPagina},
          next_source = next_source + ${preparado.terminou ? 1 : 0}, version = version + 1
          WHERE owner_id = ${titular} AND id = ${alvo.id}`.execute(banco);
        await agendarPasso(contexto, alvo.id, "montar");
      } else if (preparado.tipo === "retrato") {
        await sql`UPDATE account_exports SET next_source = next_source + 1, version = version + 1
          WHERE owner_id = ${titular} AND id = ${alvo.id}`.execute(banco);
        await agendarPasso(contexto, alvo.id, "montar");
      } else {
        const expires = preparado.terminou ? pos(agora, 7 * DIA) : null;
        await sql`UPDATE account_exports SET
          last_part = last_part + 1, version = version + 1,
          last_source = ${preparado.ultimo?.source ?? pedido.last_source},
          last_fragment = ${preparado.ultimo?.position ?? pedido.last_fragment},
          status = ${expires ? "ready" : "preparing"}, expires_at = ${expires}
          WHERE owner_id = ${titular} AND id = ${alvo.id}`.execute(banco);
        if (expires) {
          await agendarPasso(contexto, alvo.id, "vencer", expires);
          await agendarPasso(contexto, alvo.id, "limpar_fragmentos", pos(agora, VINTE_MINUTOS));
        } else await agendarPasso(contexto, alvo.id, "montar");
      }
    },
    async desistir(contexto, alvo) {
      if (alvo.tipo !== "montar") return;
      await sql`UPDATE account_exports SET status = 'failed', version = version + 1
        WHERE owner_id = ${contexto.titular} AND id = ${alvo.id} AND status = 'preparing'`.execute(
        contexto.banco,
      );
      await agendarPasso(contexto, alvo.id, "limpar_tudo", pos(contexto.agora, VINTE_MINUTOS));
    },
  };

  return {
    modulo: definirServidor({
      ...moduloDosPacotes,
      trabalho,
      excluidos: { prazoEmDias: 0, apagarAnteriores: recuperarLimpezas },
    }),
    disponivel: Boolean(armazenamento),
    exclusoes: exclusoesDaConta,
    async pedir(contexto: Contexto) {
      guarda();
      const { banco, titular, agora } = contexto;
      const id = fontes.ids.novo();
      await recuperarLimpezas(contexto);
      const { rows } = await sql<{ id: Id }>`
        INSERT INTO account_exports (owner_id, id, requested_at, source_plan)
        VALUES (${titular}, ${id}, ${agora}, ${[...porNome.keys()]}::text[])
        ON CONFLICT DO NOTHING RETURNING id`.execute(banco);
      if (rows[0]) await agendarPasso(contexto, rows[0].id, "montar");
      return pedidoDe(banco, titular, agora);
    },
    ver: (contexto: Contexto) => pedidoDe(contexto.banco, contexto.titular, contexto.agora),
    async baixar(contexto: Contexto, id: Id, parte: number) {
      if (!armazenamento) return null;
      const { banco, titular, agora } = contexto;
      const { rows } = await sql<{ id: Id; size: number }>`
        SELECT f.id, f.size FROM account_exports p JOIN account_export_files f
          ON f.owner_id = p.owner_id AND f.export_id = p.id
        WHERE p.owner_id = ${titular} AND p.id = ${id} AND p.status = 'ready'
          AND p.expires_at > ${agora} AND f.kind = 'part' AND f.confirmed AND f.position = ${parte}`.execute(
        banco,
      );
      return rows[0] ?? null;
    },
    lerArquivo: (chave: Id) => guarda().ler(chave),
  };
}

export { criarApiDeExportacao } from "./lib/exportacao-http.ts";
