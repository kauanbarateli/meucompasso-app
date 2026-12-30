import { createHash } from "node:crypto";
import { arquivosNoServidor } from "@app/arquivos/servidor";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { contaNoServidor } from "@app/conta/servidor";
import { criarApiDeExportacao, criarExportacao } from "@app/servidor/exportacao";
import { criarExecutor } from "@app/servidor/trabalhos";
import { abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it } from "vitest";

const bytes = new TextEncoder().encode("Arquivo sintético para a medida.\n");
const resumo = createHash("sha256").update(bytes).digest("hex");
let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;

class FalhaSintetica extends Error {}

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: contaNoServidor,
    modulos: [contaNoServidor, arquivosNoServidor],
  });
});
afterAll(() => ambiente?.fechar());

async function medir(quantidade: 4000 | 8000) {
  const pessoa = await ambiente.pessoa();
  // O titular vem do ambiente de teste; a interpolação é restrita ao formato UUID.
  if (!/^[0-9a-f-]{36}$/i.test(pessoa.titular)) throw new Error("Titular sintético inválido.");
  await ambiente.comoAdmin(`
    DO $medida$
    DECLARE
      titular uuid := '${pessoa.titular}';
      objeto uuid;
      versao uuid;
      chegada uuid;
      final uuid;
    BEGIN
      FOR numero IN 1..${quantidade} LOOP
        objeto := gen_random_uuid();
        versao := gen_random_uuid();
        chegada := gen_random_uuid();
        final := gen_random_uuid();
        INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at)
          VALUES (titular, objeto, 'drive_pdf', 'arquivo-sintetico.pdf', now());
        INSERT INTO stored_keys (owner_id, object_id, version_id, storage_key, kind)
          VALUES (titular, objeto, versao, chegada, 'arrival'),
                 (titular, objeto, versao, final, 'final');
        INSERT INTO stored_versions
          (owner_id, id, object_id, sequence, operation_id, original_name, arrival_key,
           final_key, declared_size, declared_sha256, stored_size, stored_sha256, media_type,
           status, created_at, expires_at, finished_at)
          VALUES (titular, versao, objeto, 1, gen_random_uuid(), 'arquivo-sintetico.pdf', chegada,
            final, ${bytes.length}, decode('${resumo}', 'hex'), ${bytes.length},
            decode('${resumo}', 'hex'), 'application/pdf', 'ready', now(),
            now() + interval '15 minutes', now());
        INSERT INTO drive_entries (owner_id, id, object_id, name, origin, modified_at, channel)
          VALUES (titular, objeto, objeto, 'arquivo-sintetico.pdf', 'upload', now(), 'web');
        UPDATE stored_objects SET current_version_id = versao, current_key = final,
          current_sequence = 1 WHERE owner_id = titular AND id = objeto;
      END LOOP;
    END $medida$;
  `);
  const linhas = await ambiente.comoAdmin<{ id: string; version_id: string; final_key: string }>(
    `SELECT o.id, v.id AS version_id, v.final_key FROM stored_objects o JOIN stored_versions v
       ON v.owner_id = o.owner_id AND v.object_id = o.id WHERE o.owner_id = $1 ORDER BY o.id`,
    [pessoa.titular],
  );
  expect(linhas).toHaveLength(quantidade);
  const originais = new Set(linhas.map(({ final_key }) => final_key));
  const memoria = criarArmazenamentoEmMemoria({ agora: () => new Date(ambiente.relogio.agora()) });
  let leituras = 0;
  let interrompida = false;
  const armazenamento = {
    ...memoria,
    async ler(chave: string) {
      if (!originais.has(chave)) return memoria.ler(chave);
      if (leituras >= 10 && !interrompida) {
        interrompida = true;
        throw new FalhaSintetica("Interrupção sintética depois do primeiro lote.");
      }
      leituras++;
      return new ReadableStream<Uint8Array>({
        start(controle) {
          controle.enqueue(Uint8Array.from(bytes));
          controle.close();
        },
      });
    },
  };
  const pacote = criarExportacao(ambiente.fontes, {
    armazenamento,
    exclusoes: [],
    loteDeArquivos: 10,
  });
  const api = criarApiDeExportacao(ambiente.fontes, { confirmarSenha: async () => true }, pacote);
  const executor = criarExecutor({ ...ambiente.fontes, modulos: [pacote.modulo] });
  const requisicao = (method: "GET" | "POST") =>
    new Request(`${ORIGEM}/api/v1/exportacao`, {
      method,
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      ...(method === "POST" && { body: JSON.stringify({ password: "senha sintética" }) }),
    });

  let pico = process.memoryUsage.rss();
  let ultimoPulso = performance.now();
  const amostragem = setInterval(() => {
    const agora = performance.now();
    ambiente.relogio.avancar(agora - ultimoPulso);
    ultimoPulso = agora;
    pico = Math.max(pico, process.memoryUsage.rss());
  }, 50);
  const inicio = performance.now();
  let data: { status: string; parts: { url: string }[] } | undefined;
  let viuInterrupcao = false;
  let diagnostico = "";
  try {
    expect((await api(requisicao("POST"))).status).toBe(200);
    for (let visita = 0; visita < 1000; visita++) {
      await executor.executar();
      const resposta = await api(requisicao("GET"));
      expect(resposta.status).toBe(200);
      ({ data } = (await resposta.json()) as {
        data: { status: string; parts: { url: string }[] };
      });
      const paradas = await ambiente.comoAdmin<{
        entity_type: string;
        attempts: number;
        error_type: string;
        error_code: string | null;
        duration_ms: number | null;
      }>(
        `SELECT entity_type, attempts, error_type, error_code, duration_ms FROM jobs
         WHERE owner_id = $1 AND error_type IS NOT NULL ORDER BY seq`,
        [pessoa.titular],
      );
      // Cada linha cabe inteira no relatório, inclusive antes da próxima tentativa limpar a falha.
      diagnostico = JSON.stringify({ quantidade, visita, status: data.status, paradas });
      process.stdout.write(`${diagnostico}\n`);
      if (paradas.some((parada) => parada.error_type === "FalhaSintetica")) {
        viuInterrupcao = true;
        const cursores = await ambiente.comoAdmin<{ file_cursor: number }>(
          "SELECT file_cursor FROM account_exports WHERE owner_id = $1 AND status = 'preparing'",
          [pessoa.titular],
        );
        expect(cursores[0]?.file_cursor).toBeGreaterThanOrEqual(10);
      }
      if (data.status !== "preparing") break;
      const proximos = await ambiente.comoAdmin<{ proxima: Date | null }>(
        `SELECT min(CASE WHEN status = 'running' THEN lease_until ELSE coalesce(run_at, created_at) END) AS proxima
         FROM jobs WHERE owner_id = $1 AND kind = 'exportacao' AND status IN ('pending', 'running')`,
        [pessoa.titular],
      );
      const proxima = proximos[0]?.proxima;
      expect(
        proxima,
        `cópia em preparo precisa de trabalho para retomar: ${diagnostico}`,
      ).toBeTruthy();
      if (!proxima) throw new Error("Cópia sem trabalho para retomar.");
      // O tempo entre visitas do agendador passa; cada execução também usa relógio que anda.
      ambiente.relogio.avancar(
        Math.max(1000, new Date(proxima).getTime() - Date.parse(ambiente.relogio.agora())),
      );
    }
  } finally {
    clearInterval(amostragem);
    pico = Math.max(pico, process.memoryUsage.rss());
  }
  const tempo_ms = performance.now() - inicio;
  expect(data?.status, `a cópia precisa terminar depois da retomada: ${diagnostico}`).toBe("ready");
  expect(
    viuInterrupcao,
    `a falha controlada deve ocorrer depois de um lote confirmado: ${diagnostico}`,
  ).toBe(true);
  if (data?.status !== "ready") throw new Error("Cópia sintética não ficou pronta.");
  expect(data.parts.length).toBeGreaterThan(0);
  const plano = await ambiente.comoAdmin<{ file_total: number }>(
    "SELECT file_total FROM account_exports WHERE owner_id = $1 AND status = 'ready'",
    [pessoa.titular],
  );
  expect(plano[0]?.file_total).toBe(quantidade);

  const esperados = new Map(linhas.map((linha) => [linha.version_id, linha.id]));
  const arquivos = new Set<string>();
  const registros = new Set<string>();
  const paginas = new Set<string>();
  for (const parte of data.parts) {
    const download = await api(
      new Request(`${ORIGEM}${parte.url}`, { headers: pessoa.cabecalhos }),
    );
    expect(download.status).toBe(200);
    const tar = Buffer.from(await download.arrayBuffer());
    for (let posicao = 0; posicao + 512 <= tar.length; ) {
      const cabecalho = tar.subarray(posicao, posicao + 512);
      if (cabecalho.every((byte) => byte === 0)) break;
      const nome = cabecalho.subarray(0, 100).toString("ascii").replace(/\0.*$/, "");
      const tamanho = Number.parseInt(
        cabecalho.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim(),
        8,
      );
      if (!Number.isSafeInteger(tamanho) || tamanho < 0 || posicao + 512 + tamanho > tar.length)
        throw new Error("Entrada TAR sintética inválida ou incompleta.");
      const conteudo = tar.subarray(posicao + 512, posicao + 512 + tamanho);
      const arquivo = /^arquivos\/arquivo-sintetico-([0-9a-f-]+)\.pdf$/.exec(nome);
      const registro = /^dados\/arquivo-([0-9a-f-]+)\.json$/.exec(nome);
      const pagina = /^leitura\/arquivo-([0-9a-f-]+)\.html$/.exec(nome);
      if (
        (nome.startsWith("arquivos/") && !arquivo) ||
        (nome.startsWith("dados/arquivo-") && !registro)
      )
        throw new Error("Entrada de arquivo inesperada na cópia.");
      if (arquivo?.[1]) {
        if (arquivos.has(arquivo[1]) || !esperados.has(arquivo[1]) || !conteudo.equals(bytes))
          throw new Error("Arquivo repetido, inesperado ou incompleto na cópia.");
        arquivos.add(arquivo[1]);
      }
      if (registro?.[1]) {
        const dados = JSON.parse(conteudo.toString("utf8")) as {
          id: string;
          versao: string;
          arquivos: string[];
        };
        if (
          registros.has(registro[1]) ||
          dados.versao !== registro[1] ||
          esperados.get(registro[1]) !== dados.id ||
          dados.arquivos?.length !== 1 ||
          dados.arquivos[0] !== `arquivos/arquivo-sintetico-${registro[1]}.pdf`
        )
          throw new Error("Registro repetido, inesperado ou incorreto na cópia.");
        registros.add(registro[1]);
      }
      if (pagina?.[1]) {
        if (paginas.has(pagina[1])) throw new Error("Página de arquivo repetida na cópia.");
        paginas.add(pagina[1]);
      }
      posicao += 512 + Math.ceil(tamanho / 512) * 512;
    }
  }
  expect(arquivos.size).toBe(quantidade);
  expect(registros.size).toBe(quantidade);
  expect(paginas).toEqual(new Set(linhas.map(({ id }) => id)));
  const passos = await ambiente.comoAdmin<{
    entity_type: string;
    quantidade: number;
    maior_ms: number | null;
    total_ms: string | null;
  }>(
    `SELECT entity_type, count(*)::integer AS quantidade, max(duration_ms) AS maior_ms,
      sum(duration_ms)::text AS total_ms FROM jobs WHERE owner_id = $1 AND kind = 'exportacao'
      GROUP BY entity_type ORDER BY entity_type`,
    [pessoa.titular],
  );
  process.stdout.write(
    `${JSON.stringify({ arquivos: quantidade, tempo_ms, memoria_rss_pico_bytes: pico, passos })}\n`,
  );
  return { tempo_ms, memoria_rss_pico_bytes: pico };
}

it("prepara cópias com vínculos em crescimento próximo ao volume", async () => {
  const menor = await medir(4000);
  const maior = await medir(8000);
  // Máquina ocupada atrasa uma medida, nunca adianta: vale o melhor tempo de cada tamanho. O
  // crescimento desproporcional passa do limite em todas as tentativas.
  const tempos = { menor: menor.tempo_ms, maior: maior.tempo_ms };
  for (let vez = 0; vez < 2 && tempos.maior / tempos.menor > 2.6; vez += 1) {
    tempos.menor = Math.min(tempos.menor, (await medir(4000)).tempo_ms);
    tempos.maior = Math.min(tempos.maior, (await medir(8000)).tempo_ms);
  }
  expect(tempos.maior / tempos.menor).toBeLessThanOrEqual(2.6);
  expect(maior.memoria_rss_pico_bytes / menor.memoria_rss_pico_bytes).toBeLessThanOrEqual(2.6);
}, 900_000);
