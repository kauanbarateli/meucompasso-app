/**
 * O tempo da busca com 10 mil tarefas, mil notas e vinte notas grandes (MC23-01): até 300 ms no
 * percentil 95, em cada jeito de perguntar. Só roda quando pedido, por `pnpm medir:busca`; não
 * mede a rede nem a pintura da tela.
 */
import { documentoDoTexto } from "@app/notas/dominio";
import { criarExecutor } from "@app/servidor/trabalhos";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

const PALAVRAS = [
  "relatório",
  "campanha",
  "tipografia",
  "orçamento",
  "reunião",
  "contrato",
  "estudo",
  "viagem",
  "compra",
  "leitura",
];
/** Cada jeito de perguntar tem o seu percentil: a média esconderia o mais caro. */
const PERGUNTAS: Record<string, readonly Record<string, string>[]> = {
  // Comuns, raras, duas juntas, o começo de uma palavra e o que não existe.
  "várias letras": ["campanha", "orcam", "reuniao estudo", "item 9999", "tip", "inexistente"].map(
    (termo) => ({ termo }),
  ),
  "uma letra": ["a", "c", "r", "t"].map((termo) => ({ termo })),
  "falas de 200 reuniões": ["custo", "reuniao sintetica", "inexistente"].map((termo) => ({
    termo,
    grupo: "fala_reuniao",
  })),
  "Ver mais": ["tarefa", "nota"].flatMap((grupo) =>
    ["campanha", "a", "reuniao estudo"].map((termo) => ({ termo, grupo })),
  ),
};
const AMOSTRAS = 120;

describe.skipIf(!process.env.MEDIR_BUSCA)("com 10 mil tarefas, mil notas e 200 reuniões", () => {
  let ambiente: Ambiente;
  let a: Pessoa;

  beforeAll(async () => {
    ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
    a = await ambiente.pessoa();
    const agora = ambiente.relogio.agora();
    await ambiente.comoAdmin(
      `INSERT INTO tasks (owner_id, id, title, description, created_at, changed_at,
         changed_channel)
       SELECT $1, gen_random_uuid(), 'Item ' || i || ' ' || ($2::text[])[1 + i % 10],
              'Sobre ' || ($2::text[])[1 + (i / 10) % 10] || ' e ' || ($2::text[])[1 + i % 7],
              $3, $3, 'web'
         FROM generate_series(1, 10000) AS i`,
      [a.titular, PALAVRAS, agora],
    );
    await ambiente.comoAdmin(
      `INSERT INTO notes (owner_id, id, version, title, content, first_line, created_at,
         changed_at, changed_channel)
       SELECT $1, gen_random_uuid(), 1, 'Nota ' || i || ' ' || ($2::text[])[1 + i % 10],
              replace($4, 'CORPO', repeat(($2::text[])[1 + (i / 10) % 10] || ' anotada e ' ||
                ($2::text[])[1 + i % 7] || ' revista. ', 40)),
              '', $3, $3, 'web'
         FROM generate_series(1, 1000) AS i`,
      [a.titular, PALAVRAS, agora, documentoDoTexto("CORPO")],
    );
    // Perto do maior documento que se grava: quatrocentos mil caracteres cada.
    await ambiente.comoAdmin(
      `INSERT INTO notes (owner_id, id, version, title, content, first_line, created_at,
         changed_at, changed_channel)
       SELECT $1, gen_random_uuid(), 1, 'Nota grande ' || i,
              replace($3, 'CORPO', repeat('campanha anotada e revista com tipografia. ', 9300)),
              '', $2, $2, 'web'
         FROM generate_series(1, 20) AS i`,
      [a.titular, agora, documentoDoTexto("CORPO")],
    );
    // O índice nasce como na publicação: um trabalho por conta, que se divide em páginas.
    await ambiente.comoAdmin(
      `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
       VALUES ($1, gen_random_uuid(), 'busca', 'indice', $1, $2)`,
      [a.titular, agora],
    );
    const executor = criarExecutor({
      ...ambiente.fontes,
      modulos: MODULOS.filter(({ id }) => id === "busca"),
    });
    for (let volta = 0; volta < 200; volta++) {
      await executor.executar();
      const [fila] = await ambiente.comoAdmin<{ pendentes: string }>(
        "SELECT count(*) AS pendentes FROM jobs WHERE kind = 'busca' AND status <> 'done'",
      );
      if (fila?.pendentes === "0") break;
    }
    const [indice] = await ambiente.comoAdmin<{ total: string }>(
      "SELECT count(*) AS total FROM search_entries",
    );
    expect(indice?.total).toBe("11020");
    // Duzentas reuniões sintéticas com quarenta falas cada; não há chamada a provedor.
    await ambiente.comoAdmin(
      `WITH entradas AS (
      INSERT INTO drive_entries (owner_id,id,name,modified_at,channel)
      SELECT $1,gen_random_uuid(),'Reunião sintética ' || n,$2,'timbro' FROM generate_series(1,200) n
      RETURNING owner_id,id
    ), documentos AS (
      INSERT INTO drive_transcripts (owner_id,id,content,stored_size)
      SELECT e.owner_id,e.id,jsonb_build_object('revision',1,'speakers',jsonb_build_array(jsonb_build_object('id','s1','label','Pessoa sintética')),
        'utterances',(SELECT jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'speakerId','s1','startMs',n*1000,'text','custo reuniao sintetica')) FROM generate_series(1,40) n WHERE e.id IS NOT NULL)),100
      FROM entradas e RETURNING owner_id,id,content
    ) INSERT INTO meeting_search_entries (owner_id,transcript_id,id,source_revision,words)
      SELECT d.owner_id,d.id,(fala->>'id')::uuid,1,' custo reuniao sintetica'
      FROM documentos d CROSS JOIN LATERAL jsonb_array_elements(d.content->'utterances') fala`,
      [a.titular, agora],
    );
    const [falas] = await ambiente.comoAdmin<{ total: string }>(
      "SELECT count(*) AS total FROM meeting_search_entries WHERE owner_id=$1",
      [a.titular],
    );
    expect(falas?.total).toBe("8000");
    await ambiente.comoAdmin("ANALYZE");
  }, 600_000);
  afterAll(() => ambiente?.fechar());

  it.each(Object.keys(PERGUNTAS))(
    "%s: responde em até 300 ms no percentil 95",
    { timeout: 180_000 },
    async (jeito) => {
      const perguntas = PERGUNTAS[jeito] ?? [];
      const tempos: number[] = [];
      for (let i = 0; i < AMOSTRAS; i++) {
        const antes = performance.now();
        const resposta = await ambiente.api.tratar(
          new Request(`${ORIGEM}/api/v1/consultas/buscar`, {
            method: "POST",
            headers: { ...a.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
            body: JSON.stringify(perguntas[i % perguntas.length]),
          }),
        );
        await resposta.json();
        tempos.push(performance.now() - antes);
        expect(resposta.status).toBe(200);
      }
      const p95 = tempos.sort((x, y) => x - y)[Math.ceil(AMOSTRAS * 0.95) - 1] as number;
      console.log(`busca no serviço, ${jeito}: p95 ${p95.toFixed(0)} ms`);
      expect(p95).toBeLessThanOrEqual(300);
    },
  );
});
