import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { arquivosNoServidor, criarArquivosNoServidor } from "@app/arquivos/servidor";
import { fuso } from "@app/base/tempo";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarApiDeArquivos } from "@app/servidor/arquivos";
import { criarExecutor } from "@app/servidor/trabalhos";
import {
  type Ambiente,
  abrirAmbiente,
  apagarLinhaDaConta,
  conexaoDaSuite,
  conexaoDeManutencao,
  ORIGEM,
  type Pessoa,
} from "@app/testes/ambiente";
import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, expect, inject, test } from "vitest";
import { exigidos, textosAtuais } from "../legal/textos.ts";

let ambiente: Ambiente;
let armazenamento: ReturnType<typeof criarArmazenamentoEmMemoria>;
let api: ReturnType<typeof criarApiDeArquivos>;

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: contaNoServidor,
    modulos: [contaNoServidor, arquivosNoServidor],
  });
  armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento, aceitesExigidos: exigidos() });
});

afterAll(() => ambiente?.fechar());

async function pessoaComAceite() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  return pessoa;
}

function criar(pessoa: Pessoa, name: string, parent_id: string | null) {
  return pessoa.comando("criarPasta", {
    changes: { name: { next: name }, parent_id: { next: parent_id } },
  });
}

function editar(pessoa: Pessoa, id: string, versao: number, changes: Record<string, unknown>) {
  return pessoa.comando("editarItemDoDrive", { entity_id: id, observed_version: versao, changes });
}

function pedido(pessoa: Pessoa, caminho: string, corpo?: unknown, tratador = api) {
  return tratador.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/${caminho}`, {
      method: corpo === undefined ? "GET" : "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      ...(corpo !== undefined && { body: JSON.stringify(corpo) }),
    }),
  );
}

test("duas mudanças concorrentes não fecham um ciclo e o recibo pode ser reconsultado", async () => {
  const pessoa = await pessoaComAceite();
  const esquerda = (await criar(pessoa, "Pasta A", null)).corpo.receipt.entity_id;
  const direita = (await criar(pessoa, "Pasta B", null)).corpo.receipt.entity_id;
  const envelopes = [
    pessoa.envelope("editarItemDoDrive", {
      entity_id: esquerda,
      observed_version: 1,
      changes: { parent_id: { seen: null, next: direita } },
    }),
    pessoa.envelope("editarItemDoDrive", {
      entity_id: direita,
      observed_version: 1,
      changes: { parent_id: { seen: null, next: esquerda } },
    }),
  ];
  const respostas = await Promise.all(envelopes.map(pessoa.enviar));
  expect(respostas.map(({ corpo }) => corpo.receipt.result).sort()).toEqual([
    "applied",
    "rejected",
  ]);
  const recusado = respostas.findIndex(({ corpo }) => corpo.receipt.result === "rejected");
  expect(respostas[recusado]?.corpo.receipt.code).toBe("ciclo");
  expect((await pessoa.enviar(envelopes[recusado])).corpo.receipt).toEqual(
    respostas[recusado]?.corpo.receipt,
  );
});

test("só a conta A vê seu arquivo pronto, com os bytes na lixeira e restauração da árvore", async () => {
  const a = await pessoaComAceite();
  const b = await pessoaComAceite();
  const pai = (await criar(a, "Pós em Design", null)).corpo.receipt.entity_id;
  const filha = (await criar(a, "Aulas", pai)).corpo.receipt.entity_id;
  const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");
  const reserva = await pedido(a, "pedir", {
    operation_id: ambiente.novoId(),
    purpose: "drive_pdf",
    name: "apostila.pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(reserva.status).toBe(200);
  const { data: envio } = await reserva.json();
  const registro = await a.comando("registrarEnvioDoDrive", {
    entity_id: envio.id,
    changes: { name: { next: "apostila.pdf" }, parent_id: { next: filha } },
  });
  expect(registro.corpo.receipt.result).toBe("applied");
  const antes = await a.consulta("drive");
  expect(antes.corpo.data.total_bytes).toBe(0);
  expect(antes.corpo.data.items).toContainEqual(
    expect.objectContaining({ id: envio.id, status: "pending" }),
  );
  expect((await pedido(a, envio.id)).status).toBe(404);

  expect(
    (await armazenamento.atender(new Request(envio.upload_url, { method: "PUT", body: bytes }))).ok,
  ).toBe(true);
  expect(
    (
      await pedido(a, "finalizar", {
        id: envio.id,
        version_id: envio.version_id,
        operation_id: ambiente.novoId(),
      })
    ).status,
  ).toBe(200);
  const leitura = await pedido(a, envio.id);
  expect(leitura.status).toBe(200);
  const { data: arquivo } = await leitura.json();
  expect((await pedido(b, envio.id)).status).toBe(404);
  expect((await b.consulta("drive")).corpo.data.items).toEqual([]);
  expect((await armazenamento.atender(new Request(arquivo.url))).ok).toBe(true);
  ambiente.relogio.avancar(61_000);
  expect((await armazenamento.atender(new Request(arquivo.url))).status).toBe(403);

  for (const id of [filha, pai]) {
    expect(
      (
        await a.comando("excluirItemDoDrive", {
          entity_id: id,
          observed_version: 1,
        })
      ).corpo.receipt.result,
    ).toBe("applied");
  }
  const naLixeira = (await a.consulta("drive")).corpo.data;
  expect(naLixeira).toMatchObject({ total_bytes: bytes.length, trash_bytes: bytes.length });
  expect(
    (await editar(a, filha, 2, { trashed: { seen: true, next: false } })).corpo.receipt.result,
  ).toBe("applied");
  const restaurado = (await a.consulta("drive")).corpo.data;
  expect(restaurado).toMatchObject({ total_bytes: bytes.length, trash_bytes: 0 });
  expect(restaurado.items).toContainEqual(
    expect.objectContaining({ id: envio.id, parent_id: filha, status: "ready" }),
  );
  expect(
    (
      await a.comando("excluirItemDoDrive", {
        entity_id: pai,
        observed_version: 3,
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect(
    (
      await b.comando("esvaziarLixeiraDoDrive", {
        entity_id: pai,
        observed_version: 4,
      })
    ).corpo.receipt.code,
  ).toBe("nao_encontrado");
  expect(
    (
      await a.comando("esvaziarLixeiraDoDrive", {
        entity_id: pai,
        observed_version: 4,
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect((await a.consulta("drive")).corpo.data).toMatchObject({
    items: [],
    total_bytes: 0,
    trash_bytes: 0,
  });
});

test("a fila revalida a publicação em andamento e o arquivo restaurado", async () => {
  const pessoa = await pessoaComAceite();
  const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");
  const reserva = await pedido(pessoa, "pedir", {
    operation_id: ambiente.novoId(),
    purpose: "drive_pdf",
    name: "prova.pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  const { data: envio } = await reserva.json();
  expect(reserva.ok).toBe(true);
  expect(
    (
      await pessoa.comando("registrarEnvioDoDrive", {
        entity_id: envio.id,
        changes: { name: { next: "prova.pdf" }, parent_id: { next: null } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect(
    (await armazenamento.atender(new Request(envio.upload_url, { method: "PUT", body: bytes }))).ok,
  ).toBe(true);

  let gravando = () => {};
  let continuar = () => {};
  const entrou = new Promise<void>((pronto) => {
    gravando = pronto;
  });
  const bloqueio = new Promise<void>((pronto) => {
    continuar = pronto;
  });
  const removidos: string[] = [];
  const provedor = {
    ...armazenamento,
    async gravar(entrada: Parameters<typeof armazenamento.gravar>[0]) {
      gravando();
      await bloqueio;
      return armazenamento.gravar(entrada);
    },
    async remover(id: string) {
      removidos.push(id);
      await armazenamento.remover(id);
    },
  };
  const apiPausada = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento: provedor,
    aceitesExigidos: exigidos(),
  });
  const executor = criarExecutor({
    ...ambiente.fontes,
    modulos: [criarArquivosNoServidor({ banco: ambiente.banco, armazenamento: provedor })],
  });
  const finalizar = pedido(
    pessoa,
    "finalizar",
    {
      id: envio.id,
      version_id: envio.version_id,
      operation_id: ambiente.novoId(),
    },
    apiPausada,
  );
  await Promise.race([
    entrou,
    finalizar.then(() => {
      throw new Error("A publicação não chegou ao armazenamento.");
    }),
  ]);
  let chave = "";
  try {
    const candidatas = await ambiente.comoAdmin<{ storage_key: string }>(
      `
      SELECT storage_key FROM stored_keys WHERE owner_id = $1 AND version_id = $2 AND kind = 'final'
    `,
      [pessoa.titular, envio.version_id],
    );
    chave = candidatas[0]?.storage_key ?? "";
    expect(chave).not.toBe("");
    await ambiente.comoAdmin(
      `UPDATE storage_private.removal_queue
      SET remove_after = now() - interval '1 second', not_before = now() - interval '1 second'
      WHERE storage_key = $1`,
      [chave],
    );
    await ambiente.comoAdmin("UPDATE jobs SET run_at = $1 WHERE owner_id = $2 AND entity_id = $3", [
      ambiente.relogio.agora(),
      pessoa.titular,
      chave,
    ]);
    await executor.executar();
    expect(removidos).not.toContain(chave);
  } finally {
    if (chave) {
      await ambiente.comoAdmin(
        `UPDATE storage_private.removal_queue
        SET remove_after = now() + interval '24 hours' WHERE storage_key = $1`,
        [chave],
      );
    }
    continuar();
  }
  expect((await finalizar).ok).toBe(true);

  expect(
    (
      await pessoa.comando("excluirItemDoDrive", {
        entity_id: envio.id,
        observed_version: 1,
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  await ambiente.comoAdmin(
    `INSERT INTO storage_private.removal_queue (storage_key, remove_after, not_before)
    VALUES ($1, now() - interval '1 second', now() - interval '1 second')`,
    [chave],
  );
  await ambiente.comoAdmin(
    "UPDATE storage_private.removal_queue SET owner_id = $2 WHERE storage_key = $1",
    [chave, pessoa.titular],
  );
  await ambiente.comoAdmin("UPDATE jobs SET run_at = $1 WHERE owner_id = $2 AND entity_id = $3", [
    ambiente.relogio.agora(),
    pessoa.titular,
    chave,
  ]);
  const [restaurado] = await Promise.all([
    editar(pessoa, envio.id, 2, { trashed: { seen: true, next: false } }),
    executor.executar(),
  ]);
  expect(restaurado.corpo.receipt.result).toBe("applied");
  expect(removidos).not.toContain(chave);
  expect(await armazenamento.ler(chave)).not.toBeNull();
});

test("a fila confirma a chave só depois da resposta e repete em caso de queda após remover", async () => {
  const pessoa = await pessoaComAceite();
  const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");
  const reserva = await pedido(pessoa, "pedir", {
    operation_id: ambiente.novoId(),
    purpose: "drive_pdf",
    name: "orfao.pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(reserva.ok).toBe(true);
  const { data: envio } = await reserva.json();
  expect(
    (await armazenamento.atender(new Request(envio.upload_url, { method: "PUT", body: bytes }))).ok,
  ).toBe(true);

  const chaves = await ambiente.comoAdmin<{ arrival_key: string }>(
    "SELECT arrival_key FROM stored_versions WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, envio.version_id],
  );
  const chave = chaves[0]?.arrival_key;
  if (!chave) throw new Error("O envio não reservou uma chave.");
  await ambiente.comoAdmin(
    `UPDATE stored_versions
    SET created_at = now() - interval '65 minutes', expires_at = now() - interval '60 minutes'
    WHERE owner_id = $1 AND id = $2`,
    [pessoa.titular, envio.version_id],
  );
  await ambiente.comoAdmin(
    `UPDATE storage_private.removal_queue
    SET remove_after = now() - interval '1 second', not_before = now() - interval '1 second'
    WHERE storage_key = $1`,
    [chave],
  );
  await ambiente.comoAdmin("UPDATE jobs SET run_at = $1 WHERE owner_id = $2 AND entity_id = $3", [
    ambiente.relogio.agora(),
    pessoa.titular,
    chave,
  ]);

  const executor = criarExecutor({
    ...ambiente.fontes,
    modulos: [criarArquivosNoServidor({ banco: ambiente.banco, armazenamento })],
  });
  expect(await armazenamento.ler(chave)).not.toBeNull();
  armazenamento.falharProximaRemocao("depois");
  await executor.executar();
  expect(await armazenamento.ler(chave)).toBeNull();
  expect(
    await ambiente.comoAdmin(
      "SELECT storage_key FROM storage_private.removal_queue WHERE storage_key = $1",
      [chave],
    ),
  ).toHaveLength(1);

  ambiente.relogio.avancar(3_600_000);
  await executor.executar();
  expect(
    await ambiente.comoAdmin(
      "SELECT storage_key FROM storage_private.removal_queue WHERE storage_key = $1",
      [chave],
    ),
  ).toHaveLength(0);
});

test("o plano da fila usa a expressão do prazo efetivo para buscar chaves vencidas", async () => {
  await ambiente.comoAdmin(`
    INSERT INTO storage_private.removal_queue (storage_key, remove_after, not_before)
    SELECT gen_random_uuid(),
      CASE WHEN numero <= 4 THEN now() - interval '1 day' ELSE now() + interval '1 day' END,
      CASE WHEN numero <= 4 THEN NULL ELSE now() + interval '2 days' END
    FROM generate_series(1, 4096) AS numero
  `);
  await ambiente.comoAdmin("ANALYZE storage_private.removal_queue");
  const plano = await ambiente.comoAdmin(`
    EXPLAIN (FORMAT JSON)
    SELECT q.storage_key, q.remove_after, coalesce(q.not_before, q.remove_after)
    FROM storage_private.removal_queue q
    WHERE greatest(q.remove_after, coalesce(q.not_before, q.remove_after))
      <= least(now(), statement_timestamp())
    ORDER BY greatest(q.remove_after, coalesce(q.not_before, q.remove_after)), q.storage_key
  `);
  expect(JSON.stringify(plano)).toContain('"Index Name":"removal_queue_prazo_idx"');
});

test("a exclusão da conta deixa as chaves elegíveis ao executor sem reter o titular", async () => {
  const pessoa = await pessoaComAceite();
  const outra = await pessoaComAceite();
  const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");

  async function reservar(titular: Pessoa, nome: string, finalizar: boolean) {
    const reserva = await pedido(titular, "pedir", {
      operation_id: ambiente.novoId(),
      purpose: "drive_pdf",
      name: nome,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(reserva.ok).toBe(true);
    const { data } = await reserva.json();
    expect(
      (
        await titular.comando("registrarEnvioDoDrive", {
          entity_id: data.id,
          changes: { name: { next: nome }, parent_id: { next: null } },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
    expect(
      (await armazenamento.atender(new Request(data.upload_url, { method: "PUT", body: bytes })))
        .ok,
    ).toBe(true);
    if (finalizar) {
      expect(
        (
          await pedido(titular, "finalizar", {
            id: data.id,
            version_id: data.version_id,
            operation_id: ambiente.novoId(),
          })
        ).ok,
      ).toBe(true);
    }
    return data.id as string;
  }

  await reservar(pessoa, "pronto.pdf", true);
  const lixeira = await reservar(pessoa, "lixeira.pdf", true);
  expect(
    (
      await pessoa.comando("excluirItemDoDrive", {
        entity_id: lixeira,
        observed_version: 1,
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  const emEnvio = await reservar(pessoa, "envio.pdf", false);
  await reservar(outra, "de-outra.pdf", true);

  const chaves = await ambiente.comoAdmin<{ storage_key: string; object_id: string }>(
    "SELECT storage_key, object_id FROM stored_keys WHERE owner_id = $1",
    [pessoa.titular],
  );
  const chaveDeOutraConta = ambiente.novoId();
  await ambiente.comoAdmin(
    "INSERT INTO storage_private.removal_queue (storage_key, remove_after) VALUES ($1, now() - interval '1 day')",
    [chaveDeOutraConta],
  );
  await ambiente.comoAdmin(
    "UPDATE storage_private.removal_queue SET owner_id = $2 WHERE storage_key = $1",
    [chaveDeOutraConta, outra.titular],
  );
  const outraAntes = await ambiente.comoAdmin(
    "SELECT * FROM storage_private.removal_queue WHERE owner_id = $1 ORDER BY storage_key",
    [outra.titular],
  );
  const ids = chaves.map(({ storage_key }) => storage_key);
  expect(ids).toHaveLength(5);

  // Limpa os dados comuns da conta antes do módulo. O módulo não deve recriar trabalhos depois.
  for (const tabela of ["jobs", "operation_receipts", "change_log", "used_identifiers"]) {
    await ambiente.comoAdmin(`DELETE FROM ${tabela} WHERE owner_id = $1`, [pessoa.titular]);
  }
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    arquivosNoServidor.dadosDaConta.excluirDoTitular({
      banco,
      titular: pessoa.titular,
      agora: ambiente.relogio.agora(),
      fuso: fuso("America/Sao_Paulo"),
    }),
  );
  await ambiente.comoAdmin("DELETE FROM change_counters WHERE owner_id = $1", [pessoa.titular]);
  await apagarLinhaDaConta(ambiente.banco, pessoa.titular);
  expect(
    await ambiente.comoAdmin("SELECT owner_id FROM accounts WHERE owner_id = $1", [pessoa.titular]),
  ).toEqual([]);
  const soltas = await ambiente.comoAdmin<{ owner_id: string | null }>(
    "SELECT owner_id FROM storage_private.removal_queue WHERE storage_key = ANY($1::uuid[])",
    [ids],
  );
  expect(soltas).toEqual(ids.map(() => ({ owner_id: null })));
  expect(
    await ambiente.comoAdmin(
      "SELECT owner_id FROM storage_private.removal_queue WHERE owner_id = $1",
      [pessoa.titular],
    ),
  ).toEqual([]);

  const protegida = chaves.find(({ object_id }) => object_id === emEnvio)?.storage_key;
  const liberadas = ids.filter((id) => id !== protegida);
  await ambiente.comoAdmin(
    `UPDATE storage_private.removal_queue
    SET remove_after = now() - interval '1 minute', not_before = now() - interval '1 minute'
    WHERE storage_key = ANY($1::uuid[])`,
    [liberadas],
  );

  const chaveComFalha = liberadas[0];
  let falhar = true;
  const executor = criarExecutor({
    ...ambiente.fontes,
    armazenamento: {
      async remover(chave) {
        await armazenamento.remover(chave);
        if (falhar && chave === chaveComFalha) {
          falhar = false;
          throw new Error("Resposta da remoção perdida.");
        }
      },
    },
  });
  await executor.limpar();
  expect(
    await ambiente.comoAdmin(
      "SELECT storage_key FROM storage_private.removal_queue WHERE storage_key = ANY($1::uuid[])",
      [liberadas],
    ),
  ).toEqual([{ storage_key: chaveComFalha }]);
  await ambiente.comoAdmin(
    `UPDATE storage_private.removal_queue SET retry_at = now() - interval '1 minute'
    WHERE storage_key = ANY($1::uuid[])`,
    [liberadas],
  );
  await executor.limpar();
  for (const id of liberadas) expect(await armazenamento.ler(id)).toBeNull();
  expect(await armazenamento.ler(protegida ?? "")).not.toBeNull();
  expect(
    await ambiente.comoAdmin(
      "SELECT storage_key FROM storage_private.removal_queue WHERE storage_key = ANY($1::uuid[])",
      [liberadas],
    ),
  ).toEqual([]);
  expect(
    await ambiente.comoAdmin(
      "SELECT * FROM storage_private.removal_queue WHERE owner_id = $1 ORDER BY storage_key",
      [outra.titular],
    ),
  ).toEqual(outraAntes);
});

test("a migração recupera o titular da fila antiga pela chave guardada", async () => {
  const modelo = inject("banco");
  const nome = `drive_anterior_${ambiente.novoId().replaceAll("-", "")}`;
  const admin = new pg.Client(conexaoDeManutencao(modelo));
  const migrador = new pg.Client(conexaoDaSuite(modelo, "app_migrator", nome));
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${nome} TEMPLATE template0 OWNER app_migrator`);
    await migrador.connect();
    const pasta = new URL("../../../infra/banco/migracoes/", import.meta.url);
    const arquivos = (await readdir(pasta)).filter((arquivo) => arquivo.endsWith(".sql")).sort();
    const depois = arquivos.find((arquivo) => arquivo.startsWith("202612261060_"));
    if (!depois) throw new Error("Migração do Drive ausente.");
    for (const arquivo of arquivos.filter((arquivo) => arquivo < depois)) {
      await migrador.query(await readFile(new URL(arquivo, pasta), "utf8"));
    }

    const titular = ambiente.novoId();
    const objeto = ambiente.novoId();
    const versao = ambiente.novoId();
    const solta = ambiente.novoId();
    await migrador.query("BEGIN");
    await migrador.query(
      "INSERT INTO accounts (owner_id, timezone, created_at) VALUES ($1, 'UTC', now())",
      [titular],
    );
    await migrador.query(
      "INSERT INTO stored_objects (owner_id, id, purpose, original_name, created_at) VALUES ($1, $2, 'exemplo', 'sintetico.pdf', now())",
      [titular, objeto],
    );
    const chaves = await migrador.query<{ storage_key: string }>(
      "INSERT INTO stored_keys (owner_id, object_id, version_id, kind) VALUES ($1, $2, $3, 'arrival') RETURNING storage_key",
      [titular, objeto, versao],
    );
    const chave = chaves.rows[0]?.storage_key;
    await migrador.query(
      `INSERT INTO stored_versions (owner_id,id,object_id,sequence,operation_id,original_name,arrival_key,declared_size,declared_sha256,created_at,expires_at)
      VALUES ($1,$2,$3,1,$4,'sintetico.pdf',$5,1,decode(repeat('00',32),'hex'),now(),now()+interval '15 minutes')`,
      [titular, versao, objeto, ambiente.novoId(), chave],
    );
    await migrador.query(
      "INSERT INTO storage_private.removal_queue (storage_key, remove_after) VALUES ($1, now())",
      [solta],
    );
    await migrador.query("COMMIT");
    await migrador.query(await readFile(new URL(depois, pasta), "utf8"));
    expect(
      (await migrador.query("SELECT storage_key, owner_id FROM storage_private.removal_queue"))
        .rows,
    ).toEqual(
      expect.arrayContaining([
        { storage_key: chave, owner_id: titular },
        { storage_key: solta, owner_id: null },
      ]),
    );
  } finally {
    await migrador.end();
    await admin.query(`DROP DATABASE IF EXISTS ${nome} WITH (FORCE)`);
    await admin.end();
  }
});

test("outra conta não reclama, confirma ou vê a chave alheia nem a chave sem titular", async () => {
  const a = await pessoaComAceite();
  const b = await pessoaComAceite();
  const solta = ambiente.novoId();
  const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");
  const pedidoDeA = await pedido(a, "pedir", {
    operation_id: ambiente.novoId(),
    purpose: "drive_pdf",
    name: "de-a.pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(pedidoDeA.ok).toBe(true);
  const { data: reserva } = await pedidoDeA.json();
  const chaves = await ambiente.comoAdmin<{ arrival_key: string }>(
    "SELECT arrival_key FROM stored_versions WHERE owner_id = $1 AND id = $2",
    [a.titular, reserva.version_id],
  );
  const chave = chaves[0]?.arrival_key;
  if (!chave) throw new Error("Chave do titular ausente.");
  await ambiente.comoAdmin(
    `INSERT INTO storage_private.removal_queue (storage_key, remove_after, claimed_at)
    VALUES ($1, now() - interval '1 day', now())`,
    [solta],
  );
  await ambiente.comoAdmin(
    "UPDATE storage_private.removal_queue SET claimed_at = now() WHERE storage_key = $1",
    [chave],
  );

  for (const id of [chave, solta]) {
    await ambiente.banco.comoPessoa(b.titular, async (banco) => {
      expect(
        (
          await sql<{ resultado: string }>`
        SELECT storage_private.reclamar_remocao(${id}::uuid) AS resultado
      `.execute(banco)
        ).rows,
      ).toEqual([{ resultado: "dispensada" }]);
      await sql`SELECT storage_private.confirmar_remocao(${id}::uuid)`.execute(banco);
    });
    await expect(
      ambiente.banco.comoPessoa(b.titular, (banco) =>
        sql`SELECT storage_key FROM storage_private.removal_queue WHERE storage_key = ${id}::uuid`.execute(
          banco,
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      ambiente.banco.comoPessoa(b.titular, (banco) =>
        sql`SELECT storage_private.confirmar_remocao_sem_titular(${id}::uuid, now())`.execute(
          banco,
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  }
  await expect(
    ambiente.banco.comoPessoa(b.titular, (banco) =>
      sql`SELECT * FROM storage_private.reclamar_remocao_sem_titular()`.execute(banco),
    ),
  ).rejects.toMatchObject({ code: "42501" });
  expect(
    await ambiente.comoAdmin(
      "SELECT storage_key, owner_id FROM storage_private.removal_queue WHERE storage_key = ANY($1::uuid[])",
      [[chave, solta]],
    ),
  ).toEqual(
    expect.arrayContaining([
      { storage_key: chave, owner_id: a.titular },
      { storage_key: solta, owner_id: null },
    ]),
  );
});

/** Um ZIP sintético de um arquivo de um byte, sem ler conteúdo ao classificá-lo. */
function zipSintetico(comentarioCentral = 0) {
  const nome = Buffer.from("a");
  const conteudo = Buffer.from("x");
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(0x8cdc1683, 14);
  local.writeUInt32LE(1, 18);
  local.writeUInt32LE(1, 22);
  local.writeUInt16LE(nome.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(0x8cdc1683, 16);
  central.writeUInt32LE(1, 20);
  central.writeUInt32LE(1, 24);
  central.writeUInt16LE(nome.length, 28);
  central.writeUInt16LE(comentarioCentral, 32);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(1, 8);
  fim.writeUInt16LE(1, 10);
  fim.writeUInt32LE(central.length + nome.length + comentarioCentral, 12);
  fim.writeUInt32LE(local.length + nome.length + conteudo.length, 16);
  return Buffer.concat([
    local,
    nome,
    conteudo,
    central,
    nome,
    Buffer.alloc(comentarioCentral),
    fim,
  ]);
}

test.each([
  { descricao: "contêiner ZIP", bytes: zipSintetico(), tipo: "application/zip" },
  { descricao: "ZIP com diretório longo", bytes: zipSintetico(3000), tipo: "application/zip" },
  {
    descricao: "bytes desconhecidos",
    bytes: Buffer.from("<html>Não é ZIP</html>"),
    tipo: "application/octet-stream",
  },
])(
  "arquivo comum identifica $descricao pelos bytes e só entrega para baixar",
  async ({ bytes, tipo }) => {
    const a = await pessoaComAceite();
    const b = await pessoaComAceite();
    const reserva = await pedido(a, "pedir", {
      operation_id: ambiente.novoId(),
      purpose: "drive_comum",
      name: "sintetico.docx",
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    expect(reserva.status).toBe(200);
    const { data: envio } = (await reserva.json()) as {
      data: { id: string; version_id: string; upload_url: string };
    };
    expect(
      (
        await a.comando("registrarEnvioDoDrive", {
          entity_id: envio.id,
          changes: { name: { next: "sintetico.docx" }, parent_id: { next: null } },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
    expect(
      (await armazenamento.atender(new Request(envio.upload_url, { method: "PUT", body: bytes })))
        .ok,
    ).toBe(true);
    expect(
      (
        await pedido(a, "finalizar", {
          id: envio.id,
          version_id: envio.version_id,
          operation_id: ambiente.novoId(),
        })
      ).status,
    ).toBe(200);
    expect((await pedido(b, envio.id)).status).toBe(404);
    const leitura = await pedido(a, envio.id);
    const { data: arquivo } = (await leitura.json()) as {
      data: { url: string; type: string; name: string };
    };
    expect(arquivo).toMatchObject({ type: tipo, name: "sintetico.docx" });
    const conteudo = await armazenamento.atender(new Request(arquivo.url));
    expect(conteudo.headers.get("content-type")).toBe(tipo);
    expect(conteudo.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(conteudo.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await conteudo.arrayBuffer())).toEqual(bytes);
    expect((await a.consulta("drive")).corpo.data.total_bytes).toBe(bytes.length);
  },
);
