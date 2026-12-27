import { createHash } from "node:crypto";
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
  ORIGEM,
  type Pessoa,
} from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, test } from "vitest";
import { exigidos, textosAtuais } from "../legal/textos.ts";

let ambiente: Ambiente;
let armazenamento: ReturnType<typeof criarArmazenamentoEmMemoria>;
let api: ReturnType<typeof criarApiDeArquivos>;
let executor: ReturnType<typeof criarExecutor>;
let indisponivel = false;
let chaveIndisponivel: string | undefined;
let falhasDaChave = 0;
const bytes = Buffer.from("%PDF-1.4\n%%EOF\n");

beforeAll(async () => {
  ambiente = await abrirAmbiente({
    conta: contaNoServidor,
    modulos: [contaNoServidor, arquivosNoServidor],
  });
  // Só a fonte de tempo muda nesta base descartável. Regras, gatilhos e prazos continuam sendo os reais.
  await ambiente.comoAdmin(`
    CREATE TABLE public.relogio_do_teste (agora timestamptz NOT NULL);
    GRANT SELECT ON public.relogio_do_teste TO PUBLIC;
    CREATE FUNCTION public.agora_do_teste() RETURNS timestamptz
      LANGUAGE sql STABLE AS 'SELECT agora FROM public.relogio_do_teste';
    CREATE FUNCTION public.statement_timestamp() RETURNS timestamptz
      LANGUAGE sql STABLE AS 'SELECT public.agora_do_teste()';
    CREATE FUNCTION public.clock_timestamp() RETURNS timestamptz
      LANGUAGE sql STABLE AS 'SELECT public.agora_do_teste()';
    CREATE FUNCTION public.now() RETURNS timestamptz
      LANGUAGE sql STABLE AS 'SELECT public.agora_do_teste()';
    ALTER TABLE public.stored_keys
      ALTER COLUMN created_at SET DEFAULT public.agora_do_teste(),
      ALTER COLUMN cleanup_at SET DEFAULT (public.agora_do_teste() + interval '24 hours');
    DO $$
    DECLARE definicao text;
    BEGIN
      EXECUTE format('ALTER DATABASE %I SET search_path = public, pg_catalog', current_database());
      -- Funções com caminho fixo no catálogo mantêm a resolução explícita do relógio.
      FOR definicao IN SELECT pg_get_functiondef(p.oid)
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'storage_private'
      LOOP
        IF definicao ~ '(statement_timestamp|clock_timestamp)[(][)]' THEN
          EXECUTE replace(replace(definicao, 'statement_timestamp()', 'public.agora_do_teste()'),
            'clock_timestamp()', 'public.agora_do_teste()');
        END IF;
      END LOOP;
    END $$;
  `);
  await ambiente.comoAdmin("INSERT INTO public.relogio_do_teste VALUES ($1)", [
    ambiente.relogio.agora(),
  ]);
  armazenamento = criarArmazenamentoEmMemoria({ agora: () => new Date(ambiente.relogio.agora()) });
  api = criarApiDeArquivos({ ...ambiente.fontes, armazenamento, aceitesExigidos: exigidos() });
  const provedor = {
    ...armazenamento,
    async remover(chave: string) {
      if (chave === chaveIndisponivel) {
        falhasDaChave++;
        throw new Error("Chave indisponível.");
      }
      if (indisponivel) throw new Error("Armazenamento indisponível.");
      await armazenamento.remover(chave);
    },
  };
  executor = criarExecutor({
    ...ambiente.fontes,
    modulos: [criarArquivosNoServidor({ banco: ambiente.banco, armazenamento: provedor })],
    armazenamento: provedor,
  });
});

afterAll(() => ambiente?.fechar());

async function avancarHoras(horas: number) {
  ambiente.relogio.avancar(horas * 3_600_000);
  await ambiente.comoAdmin("UPDATE public.relogio_do_teste SET agora = $1", [
    ambiente.relogio.agora(),
  ]);
}

async function pedido(pessoa: Pessoa, acao: string, corpo?: unknown, tratador = api) {
  return tratador.tratar(
    new Request(`${ORIGEM}/api/v1/arquivos/${acao}`, {
      method: corpo === undefined ? "GET" : "POST",
      headers: { ...pessoa.cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      ...(corpo !== undefined && { body: JSON.stringify(corpo) }),
    }),
  );
}

async function pessoaComAceite() {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  return pessoa;
}

async function enviar(pessoa: Pessoa, name: string, object_id?: string) {
  const reserva = await pedido(pessoa, "pedir", {
    operation_id: ambiente.novoId(),
    purpose: "drive_pdf",
    ...(object_id && { object_id }),
    name,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
  expect(reserva.ok).toBe(true);
  const { data } = (await reserva.json()) as {
    data: { id: string; version_id: string; upload_url: string };
  };
  if (!object_id) {
    expect(
      (
        await pessoa.comando("registrarEnvioDoDrive", {
          entity_id: data.id,
          changes: { name: { next: name }, parent_id: { next: null } },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
  }
  expect(
    (await armazenamento.atender(new Request(data.upload_url, { method: "PUT", body: bytes }))).ok,
  ).toBe(true);
  return data;
}

function finalizar(pessoa: Pessoa, data: { id: string; version_id: string }, tratador = api) {
  return pedido(
    pessoa,
    "finalizar",
    {
      id: data.id,
      version_id: data.version_id,
      operation_id: ambiente.novoId(),
    },
    tratador,
  );
}

async function arquivoNaLixeira(idade: number) {
  const pessoa = await pessoaComAceite();
  const data = await enviar(pessoa, "apostila.pdf");
  expect((await finalizar(pessoa, data)).ok).toBe(true);
  const [versao] = await ambiente.comoAdmin<{ final_key: string }>(
    "SELECT final_key FROM stored_versions WHERE owner_id = $1 AND id = $2",
    [pessoa.titular, data.version_id],
  );
  if (!versao) throw new Error("Envio sem versão publicada.");
  await avancarHoras(idade);
  await executor.executar();
  expect(
    (
      await pessoa.comando("excluirItemDoDrive", {
        entity_id: data.id,
        observed_version: 1,
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  return { pessoa, id: data.id as string, chave: versao.final_key };
}

async function esvaziar(pessoa: Pessoa, id: string) {
  expect(
    (
      await pessoa.comando("esvaziarLixeiraDoDrive", {
        entity_id: id,
        observed_version: 2,
      })
    ).corpo.receipt.result,
  ).toBe("applied");
}

async function passarHoras(horas: number, aCada = 1) {
  for (let passo = 0; passo < horas; passo += aCada) {
    await avancarHoras(aCada);
    await executor.executar();
  }
}

function trabalhos(chave: string) {
  return ambiente.comoAdmin<{
    status: string;
    attempts: number;
    error_type: string | null;
    run_at: Date;
    prazo: Date;
  }>(
    `SELECT j.status, j.attempts, j.error_type, j.run_at, greatest(q.remove_after, q.not_before) AS prazo
     FROM jobs j LEFT JOIN storage_private.removal_queue q ON q.storage_key = j.entity_id
     WHERE j.kind = 'arquivos' AND j.entity_id = $1 ORDER BY j.created_at, j.id`,
    [chave],
  );
}

test.each([1, 48])(
  "esvaziar remove os bytes de arquivo com %i h no prazo da fila",
  async (idade) => {
    const { pessoa, id, chave } = await arquivoNaLixeira(idade);
    await esvaziar(pessoa, id);
    const agendado = (await trabalhos(chave)).find(({ status }) => status === "pending");
    expect(agendado).toBeDefined();
    expect(await armazenamento.ler(chave)).not.toBeNull();
    expect((await pessoa.consulta("drive")).corpo.data).toMatchObject({
      total_bytes: 0,
      trash_bytes: 0,
    });

    await passarHoras(23);
    expect(await armazenamento.ler(chave)).not.toBeNull();
    await passarHoras(49);
    const depois = await trabalhos(chave);
    expect(depois.map(({ status }) => status)).toContain("done");
    expect(depois.some(({ status }) => status === "failed")).toBe(false);
    expect(await armazenamento.ler(chave)).toBeNull();
    expect(agendado?.run_at).toEqual(agendado?.prazo);
  },
);

test("a limpeza dos 30 dias agenda a chave pelo prazo e remove os bytes", async () => {
  const { chave } = await arquivoNaLixeira(1);
  await avancarHoras(29 * 24);
  await executor.executar();
  await executor.limpar();
  expect((await trabalhos(chave)).filter(({ status }) => status === "pending")).toHaveLength(0);
  await avancarHoras(3 * 24);
  await executor.limpar();
  const agendado = (await trabalhos(chave)).find(({ status }) => status === "pending");
  expect(agendado).toBeDefined();

  await passarHoras(23);
  expect(await armazenamento.ler(chave)).not.toBeNull();
  await passarHoras(49);
  expect(await armazenamento.ler(chave)).toBeNull();
  expect(agendado?.run_at).toEqual(agendado?.prazo);
});

test("a rotina diária retoma uma chave cujo trabalho se perdeu", async () => {
  const { pessoa, id, chave } = await arquivoNaLixeira(48);
  await esvaziar(pessoa, id);
  await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 AND entity_id = $2", [
    pessoa.titular,
    chave,
  ]);
  await avancarHoras(25);
  await executor.limpar();
  await executor.limpar();
  expect(await trabalhos(chave)).toHaveLength(1);
  await executor.executar();
  expect(await armazenamento.ler(chave)).toBeNull();
});

test("um trabalho que chega cedo espera mesmo com o serviço dois segundos adiantado", async () => {
  const { pessoa, id, chave } = await arquivoNaLixeira(48);
  await esvaziar(pessoa, id);
  await ambiente.comoAdmin("DELETE FROM jobs WHERE owner_id = $1 AND entity_id = $2", [
    pessoa.titular,
    chave,
  ]);
  await ambiente.comoAdmin(
    `INSERT INTO jobs (owner_id, id, kind, entity_type, entity_id, created_at)
     VALUES ($1, gen_random_uuid(), 'arquivos', 'chave', $2, $3)`,
    [pessoa.titular, chave, ambiente.relogio.agora()],
  );
  await executor.executar();
  expect(await armazenamento.ler(chave)).not.toBeNull();
  const fila = await trabalhos(chave);
  expect(fila).toContainEqual(
    expect.objectContaining({
      status: "done",
      attempts: 1,
      error_type: null,
    }),
  );
  const proximo = fila.find(({ status }) => status === "pending");
  if (!proximo) throw new Error("Falta a próxima passagem.");
  expect(proximo.attempts).toBe(0);
  const antesDoPrazo =
    (Date.parse(proximo.prazo.toISOString()) - Date.parse(ambiente.relogio.agora())) / 3_600_000;
  await avancarHoras(antesDoPrazo - 1 / 3600);
  ambiente.relogio.avancar(2_000);
  expect(proximo.run_at.getTime()).toBeGreaterThan(Date.parse(ambiente.relogio.agora()));
  await executor.executar();
  expect(await trabalhos(chave)).toEqual(fila);
  expect(await armazenamento.ler(chave)).not.toBeNull();

  await avancarHoras(1 / 60);
  await executor.executar();
  expect(await armazenamento.ler(chave)).toBeNull();
});

test("a rotina diária retoma a remoção após um dia de indisponibilidade", async () => {
  const { pessoa, id, chave } = await arquivoNaLixeira(48);
  await esvaziar(pessoa, id);
  await avancarHoras(24);
  indisponivel = true;
  try {
    await passarHoras(24);
    expect(await armazenamento.ler(chave)).not.toBeNull();
    expect(await trabalhos(chave)).toContainEqual(
      expect.objectContaining({ status: "failed", attempts: 8 }),
    );
  } finally {
    indisponivel = false;
  }
  await executor.limpar();
  await executor.executar();
  expect(await armazenamento.ler(chave)).toBeNull();
});

test("o nome atual do Drive aparece na leitura e segue a limpeza do FN-05", async () => {
  const pessoa = await pessoaComAceite();
  const arquivo = await enviar(pessoa, "original.pdf");
  expect((await finalizar(pessoa, arquivo)).ok).toBe(true);
  const renomeado = await pessoa.comando("editarItemDoDrive", {
    entity_id: arquivo.id,
    observed_version: 1,
    changes: { name: { seen: "original.pdf", next: "Novo\u202e nome\u200b.pdf" } },
  });
  expect(renomeado.corpo.receipt.result).toBe("applied");
  expect((await pessoa.consulta("drive")).corpo.data.items).toContainEqual(
    expect.objectContaining({ id: arquivo.id, name: "Novo nome.pdf" }),
  );
  const resposta = await pedido(pessoa, arquivo.id);
  expect(resposta.ok).toBe(true);
  expect((await resposta.json()).data.name).toBe("Novo nome.pdf");
  const semNome = await pessoa.comando("criarPasta", {
    changes: { name: { next: "\u200b\u202e" }, parent_id: { next: null } },
  });
  expect(semNome.corpo.receipt.result).toBe("rejected");
});

test("a confirmação de um envio já cancelado recebe uma recusa clara", async () => {
  const pessoa = await pessoaComAceite();
  const arquivo = await enviar(pessoa, "cancelado.pdf");
  expect(
    (await pessoa.comando("excluirItemDoDrive", { entity_id: arquivo.id, observed_version: 1 }))
      .corpo.receipt.result,
  ).toBe("applied");
  const resposta = await finalizar(pessoa, arquivo);
  expect(resposta.status).toBe(409);
  expect((await resposta.json()).error.code).toBe("envio_cancelado");
  expect(await pedido(pessoa, arquivo.id)).toHaveProperty("status", 404);
});

test("remove a versão cancelada enquanto o arquivo publicado ainda está na lixeira", async () => {
  const pessoa = await pessoaComAceite();
  const original = await enviar(pessoa, "original.pdf");
  expect((await finalizar(pessoa, original)).ok).toBe(true);
  const substituta = await enviar(pessoa, "original.pdf", original.id);
  const escrita = Promise.withResolvers<void>();
  const concluir = Promise.withResolvers<void>();
  const provedor = {
    ...armazenamento,
    async gravar(entrada: Parameters<typeof armazenamento.gravar>[0]) {
      await armazenamento.gravar(entrada);
      escrita.resolve();
      await concluir.promise;
    },
  };
  const pausada = criarApiDeArquivos({
    ...ambiente.fontes,
    armazenamento: provedor,
    aceitesExigidos: exigidos(),
  });
  const emVoo = finalizar(pessoa, substituta, pausada);
  try {
    await Promise.race([
      escrita.promise,
      emVoo.then(() => {
        throw new Error("A versão não chegou ao armazenamento.");
      }),
    ]);
    expect(
      (await pessoa.comando("excluirItemDoDrive", { entity_id: original.id, observed_version: 1 }))
        .corpo.receipt.result,
    ).toBe("applied");
  } finally {
    concluir.resolve();
  }
  expect((await emVoo).ok).toBe(false);

  const versoes = await ambiente.comoAdmin<{ version_id: string; storage_key: string }>(
    "SELECT version_id, storage_key FROM stored_keys WHERE owner_id = $1 AND kind = 'final'",
    [pessoa.titular],
  );
  const publicada = versoes.find(
    ({ version_id }) => version_id === original.version_id,
  )?.storage_key;
  const sobra = versoes.find(({ version_id }) => version_id === substituta.version_id)?.storage_key;
  if (!publicada || !sobra) throw new Error("Faltam as chaves das duas versões.");
  expect(await armazenamento.ler(sobra)).not.toBeNull();
  await avancarHoras(25);
  await executor.executar();
  await executor.limpar();
  await executor.executar();
  expect(await armazenamento.ler(sobra)).toBeNull();
  expect(await armazenamento.ler(publicada)).not.toBeNull();
  expect((await pessoa.consulta("drive")).corpo.data).toMatchObject({
    total_bytes: bytes.length,
    trash_bytes: bytes.length,
  });
  expect(
    (
      await pessoa.comando("editarItemDoDrive", {
        entity_id: original.id,
        observed_version: 2,
        changes: { trashed: { seen: true, next: false } },
      })
    ).corpo.receipt.result,
  ).toBe("applied");
  expect(await armazenamento.ler(publicada)).not.toBeNull();
});

async function excluirContaComArquivos(quantidade: number) {
  const pessoa = await pessoaComAceite();
  for (let numero = 0; numero < quantidade; numero++) {
    const envio = await enviar(pessoa, `arquivo ${numero}.pdf`);
    expect((await finalizar(pessoa, envio)).ok).toBe(true);
  }
  const registros = await ambiente.comoAdmin<{ storage_key: string }>(
    "SELECT storage_key FROM stored_keys WHERE owner_id = $1",
    [pessoa.titular],
  );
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
  await ambiente.banco.comoPessoa(pessoa.titular, (banco) =>
    contaNoServidor.dadosDaConta.excluirDoTitular({
      banco,
      titular: pessoa.titular,
      agora: ambiente.relogio.agora(),
      fuso: fuso("America/Sao_Paulo"),
    }),
  );
  await apagarLinhaDaConta(ambiente.banco, pessoa.titular);
  expect(
    await ambiente.comoAdmin("SELECT 1 FROM accounts WHERE owner_id = $1", [pessoa.titular]),
  ).toHaveLength(0);
  const chaves = registros.map(({ storage_key }) => storage_key);
  expect(await pendentesSemTitular(chaves)).toHaveLength(quantidade * 2);
  return chaves;
}

function pendentesSemTitular(chaves: string[]) {
  return ambiente.comoAdmin<{ storage_key: string }>(
    `SELECT storage_key FROM storage_private.removal_queue
     WHERE owner_id IS NULL AND storage_key = ANY($1::uuid[])
     ORDER BY greatest(remove_after, coalesce(not_before, remove_after)), storage_key`,
    [chaves],
  );
}

test("120 chaves de uma conta excluída saem no mesmo dia e as da outra conta ficam", async () => {
  const outra = await arquivoNaLixeira(1);
  const chaves = await excluirContaComArquivos(60);
  await executor.limpar();
  expect(await pendentesSemTitular(chaves)).toHaveLength(120);
  await avancarHoras(25);
  await executor.limpar();
  expect(await pendentesSemTitular(chaves)).toHaveLength(0);
  for (const chave of chaves) expect(await armazenamento.ler(chave)).toBeNull();
  expect(await armazenamento.ler(outra.chave)).not.toBeNull();
});

test("uma chave sem titular que falha sempre espera prazos crescentes sem bloquear as outras", async () => {
  const chaves = await excluirContaComArquivos(2);
  chaveIndisponivel = (await pendentesSemTitular(chaves))[0]?.storage_key;
  if (!chaveIndisponivel) throw new Error("Falta a primeira chave da fila.");
  falhasDaChave = 0;
  try {
    await avancarHoras(25);
    await executor.limpar();
    expect(await pendentesSemTitular(chaves)).toEqual([{ storage_key: chaveIndisponivel }]);
    for (const chave of chaves.filter((chave) => chave !== chaveIndisponivel)) {
      expect(await armazenamento.ler(chave)).toBeNull();
    }
    const rodada = () =>
      executor.atender(
        new Request(`${ORIGEM}/api/trabalhos`, {
          method: "POST",
          headers: { authorization: "Bearer segredo-sintetico" },
        }),
        "segredo-sintetico",
      );
    await rodada();
    expect(falhasDaChave).toBe(1);
    await avancarHoras(1 / 60);
    await rodada();
    expect(falhasDaChave).toBe(2);
    await avancarHoras(1 / 60);
    await rodada();
    expect(falhasDaChave).toBe(2);
    await avancarHoras(1 / 60);
    await rodada();
    expect(falhasDaChave).toBe(3);
  } finally {
    chaveIndisponivel = undefined;
  }
});
