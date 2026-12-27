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
  const linhas = await ambiente.comoAdmin<{ id: string; final_key: string }>(
    `SELECT o.id, v.final_key FROM stored_objects o JOIN stored_versions v
       ON v.owner_id = o.owner_id AND v.object_id = o.id WHERE o.owner_id = $1 ORDER BY o.id`,
    [pessoa.titular],
  );
  expect(linhas).toHaveLength(quantidade);
  const originais = new Set(linhas.map(({ final_key }) => final_key));
  const memoria = criarArmazenamentoEmMemoria({ agora: () => new Date(ambiente.relogio.agora()) });
  const armazenamento = {
    ...memoria,
    async ler(chave: string) {
      if (!originais.has(chave)) return memoria.ler(chave);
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
  const amostragem = setInterval(() => {
    pico = Math.max(pico, process.memoryUsage.rss());
  }, 50);
  const inicio = performance.now();
  try {
    expect((await api(requisicao("POST"))).status).toBe(200);
    await executor.executar();
  } finally {
    clearInterval(amostragem);
    pico = Math.max(pico, process.memoryUsage.rss());
  }
  const tempo_ms = performance.now() - inicio;
  const resposta = await api(requisicao("GET"));
  expect(resposta.status).toBe(200);
  const { data } = (await resposta.json()) as {
    data: { status: string; parts: { url: string }[] };
  };
  // O relógio está parado: um passo que falha fica remarcado e a cópia não sai de "preparing".
  const paradas = await ambiente.comoAdmin(
    `SELECT entity_type, attempts, error_type, error_code, duration_ms FROM jobs
       WHERE owner_id = $1 AND error_type IS NOT NULL ORDER BY seq`,
    [pessoa.titular],
  );
  expect({ quantidade, status: data.status, paradas }).toEqual({
    quantidade,
    status: "ready",
    paradas: [],
  });
  expect(data.parts.length).toBeGreaterThan(0);
  const plano = await ambiente.comoAdmin<{ file_total: number }>(
    "SELECT file_total FROM account_exports WHERE owner_id = $1 AND status = 'ready'",
    [pessoa.titular],
  );
  expect(plano[0]?.file_total).toBe(quantidade);
  const primeiraParte = data.parts[0];
  const primeiroArquivo = linhas[0];
  if (!primeiraParte || !primeiroArquivo) throw new Error("Cópia sintética incompleta.");
  const download = await api(
    new Request(`${ORIGEM}${primeiraParte.url}`, { headers: pessoa.cabecalhos }),
  );
  expect(download.status).toBe(200);
  const conteudo = Buffer.from(await download.arrayBuffer()).toString("utf8");
  expect(conteudo).toContain(`arquivo-${primeiroArquivo.id}.html`);
  process.stdout.write(
    `${JSON.stringify({ arquivos: quantidade, tempo_ms, memoria_rss_pico_bytes: pico })}\n`,
  );
  return { tempo_ms, memoria_rss_pico_bytes: pico };
}

it("prepara cópias com vínculos em crescimento próximo ao volume", async () => {
  const menor = await medir(4000);
  const maior = await medir(8000);
  expect(maior.tempo_ms / menor.tempo_ms).toBeLessThanOrEqual(2.6);
  expect(maior.memoria_rss_pico_bytes / menor.memoria_rss_pico_bytes).toBeLessThanOrEqual(2.6);
}, 900_000);
