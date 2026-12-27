import { createHash } from "node:crypto";
import { fuso } from "@app/base/tempo";
import { criarArmazenamentoEmMemoria } from "@app/conectores/armazenamento";
import { sql } from "kysely";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it } from "vitest";
import { abrirAmbiente, ORIGEM } from "../../testes/ambiente.ts";
import { criarApiDeArquivos } from "../arquivos.ts";
import { criarExportacao } from "../exportacao.ts";
import { criarApiDeExportacao } from "../lib/exportacao-http.ts";
import { definirServidor } from "../modulo.ts";
import { criarExecutor } from "../trabalhos.ts";
import { contaDeTeste } from "./apoio.ts";

const SENHA = "Uma frase sintética para a prova da exportação";
const caminho = "/api/v1/exportacao";
const prazosDoRetrato: { prazo: string; somente_leitura: string }[] = [];
const modulo = definirServidor({
  id: "exemplo",
  inventario: [],
  comandos: {},
  consultas: {},
  finalidadesDeArquivo: { foto: { tamanhoMaximo: 10_000_000, tipos: ["image/png"], imagem: true } },
  dadosDaConta: {
    exportar: async () => ({}),
    excluirDoTitular: async () => {},
    partes: [
      {
        tipo: "anotacao",
        leitura: {
          titulo: "Anotações",
          arquivo: "anotacoes",
          campos: {
            id: { rotulo: "Identificador" },
            label: { rotulo: "Anotação" },
          },
        },
        async contar({ banco, titular }) {
          const configuracao = await sql<{ prazo: string; somente_leitura: string }>`
            SELECT current_setting('transaction_timeout') AS prazo,
                   current_setting('transaction_read_only') AS somente_leitura`.execute(banco);
          if (configuracao.rows[0]) prazosDoRetrato.push(configuracao.rows[0]);
          const { rows } = await sql<{ total: string }>`
          SELECT count(*) AS total FROM export_test_notes WHERE owner_id = ${titular}`.execute(
            banco,
          );
          return Number(rows[0]?.total);
        },
        async ler({ banco, titular }, depois, limite) {
          const { rows } = await sql<{ id: string; label: string }>`
          SELECT id, label FROM export_test_notes WHERE owner_id = ${titular}
            AND id > ${depois ?? ""} ORDER BY id LIMIT ${limite}`.execute(banco);
          return {
            linhas: rows,
            depois: rows.length === limite ? (rows.at(-1)?.id ?? null) : null,
          };
        },
      },
    ],
  },
});

const moduloSoNoAplicativo = definirServidor({
  id: "somente-no-aplicativo",
  inventario: [
    {
      tabela: "public.export_test_restricted",
      colunas: { label: "texto" },
      guarda: "Registros sintéticos com acesso restrito",
      para: "Provar a exclusão do pacote",
      prazo: "Durante a prova",
      recebe: [],
    },
  ],
  comandos: {},
  consultas: {},
  dadosDaConta: {
    soNoAplicativo: true,
    motivoDaExclusao: "Área de teste com acesso próprio.",
    excluirDoTitular: async () => {},
  },
});

let ambiente: Awaited<ReturnType<typeof abrirAmbiente>>;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ conta: contaDeTeste, modulos: [modulo] });
  await ambiente.comoAdmin(`
    CREATE TABLE export_test_notes (owner_id uuid NOT NULL, id text NOT NULL, label text NOT NULL);
    ALTER TABLE export_test_notes ENABLE ROW LEVEL SECURITY;
    CREATE POLICY titular ON export_test_notes TO app_person USING (owner_id = current_owner_id());
    GRANT SELECT ON export_test_notes TO app_person;
    CREATE TABLE export_test_restricted (owner_id uuid NOT NULL, label text NOT NULL);
    CREATE TABLE export_test_prazos (transacao text NOT NULL, instrucao text NOT NULL);
    CREATE FUNCTION export_test_prazo_do_plano() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path = pg_catalog, public AS $$
    BEGIN
      INSERT INTO public.export_test_prazos VALUES
        (current_setting('transaction_timeout'), current_setting('statement_timeout'));
      RETURN NEW;
    END $$;
    CREATE TRIGGER export_test_prazo BEFORE INSERT ON account_export_file_plan
      FOR EACH ROW EXECUTE FUNCTION export_test_prazo_do_plano();
  `);
});
afterAll(() => ambiente?.fechar());

async function pessoa(email: string) {
  const titular = await ambiente.identidade.criarAcesso({
    nome: "Pessoa sintética",
    email,
    senha: SENHA,
  });
  await ambiente.banco.comoPessoa(titular, (banco) =>
    contaDeTeste.criar(
      banco,
      { titular, fuso: fuso("America/Fortaleza") },
      ambiente.relogio.agora(),
    ),
  );
  const cookie = await ambiente.identidade.entrar({ email, senha: SENHA });
  return { titular, cookie, "x-app-account": titular };
}

it("atende dois pedidos concorrentes com um pacote, separa as partes e recusa outra conta e prazo vencido", async () => {
  const a = await pessoa("malote-a@exemplo.invalid");
  const b = await pessoa("malote-b@exemplo.invalid");
  await ambiente.comoAdmin(
    "INSERT INTO export_test_notes (owner_id, id, label) VALUES ($1,'1','<script>uma</script>'),($1,'2','duas'),($2,'3','privado de B')",
    [a.titular, b.titular],
  );
  await ambiente.comoAdmin(
    "INSERT INTO export_test_restricted (owner_id, label) VALUES ($1, 'conteúdo sintético restrito')",
    [a.titular],
  );
  const recursoDoControle = ambiente.novoId();
  await ambiente.banco.comoPessoa(a.titular, async (banco) => {
    await sql`INSERT INTO private_access_attempts (owner_id, scope, resource_id, channel)
      VALUES (${a.titular}, 'marcadordecontrole', ${recursoDoControle}, 'senha')`.execute(banco);
    const epoca = await sql<{
      epoch: string;
    }>`INSERT INTO private_access_epochs (owner_id, scope, resource_id)
      VALUES (${a.titular}, 'marcadordecontrole', ${recursoDoControle}) RETURNING epoch`.execute(
      banco,
    );
    await sql`INSERT INTO private_access_passes (owner_id, scope, resource_id, generation, epoch, session_hash, pass_hash, expires_at)
      VALUES (${a.titular}, 'marcadordecontrole', ${recursoDoControle}, 1, ${epoca.rows[0]?.epoch},
        ${"A".repeat(43)}, ${Buffer.alloc(32)}, now() + interval '5 minutes')`.execute(banco);
  });
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const fontes = {
    ...ambiente.fontes,
    modulos: [...ambiente.fontes.modulos, moduloSoNoAplicativo],
  };
  const arquivos = criarApiDeArquivos({ ...fontes, armazenamento });
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "blue" } })
    .png()
    .toBuffer();
  const arquivo = (acao: string, dados: object) =>
    arquivos.tratar(
      new Request(`${ORIGEM}/api/v1/arquivos/${acao}`, {
        method: "POST",
        headers: { ...a, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify(dados),
      }),
    );
  async function guardarFoto(name: string) {
    const solicitar = await arquivo("pedir", {
      operation_id: ambiente.novoId(),
      purpose: "foto",
      name,
      size: png.length,
      sha256: createHash("sha256").update(png).digest("hex"),
    });
    expect(solicitar.status).toBe(200);
    const { data: envio } = (await solicitar.json()) as {
      data: {
        id: string;
        version_id: string;
        upload_url: string;
        upload_headers: Record<string, string>;
      };
    };
    const enviado = await armazenamento.atender(
      new Request(envio.upload_url, {
        method: "PUT",
        headers: envio.upload_headers,
        body: Uint8Array.from(png),
      }),
    );
    expect(enviado.ok).toBe(true);
    const salvo = await arquivo("finalizar", {
      operation_id: ambiente.novoId(),
      id: envio.id,
      version_id: envio.version_id,
    });
    expect(salvo.status).toBe(200);
    return envio;
  }
  const envio = await guardarFoto("foto-sintetica.png");
  const outraFoto = await guardarFoto("outra-foto.png");
  const [{ final_key: chaveDaPrimeira } = {}, { final_key: chaveDaSegunda } = {}] =
    await ambiente.comoAdmin<{ final_key: string }>(
      "SELECT final_key FROM stored_versions WHERE owner_id = $1 ORDER BY object_id",
      [a.titular],
    );
  let releiturasDaPrimeira = 0;
  let interromperSegundoLote = true;
  let gravacoesDaCopia = 0;
  const exportacao = criarExportacao(fontes, {
    armazenamento: {
      ...armazenamento,
      async ler(chave) {
        if (chave === chaveDaPrimeira) releiturasDaPrimeira++;
        if (chave === chaveDaSegunda && interromperSegundoLote) {
          interromperSegundoLote = false;
          throw new Error("Leitura do segundo arquivo interrompida no simulador.");
        }
        return armazenamento.ler(chave);
      },
      async gravar(entrada) {
        await armazenamento.gravar(entrada);
        if (++gravacoesDaCopia === 2) throw new Error("Resposta da gravação perdida no simulador.");
      },
    },
    exclusoes: ["Credenciais"],
    limite: 4_096,
    loteDeArquivos: 1,
  });
  const api = criarApiDeExportacao(fontes, ambiente.identidade, exportacao);
  const executor = criarExecutor({ ...fontes, modulos: [exportacao.modulo] });
  const enviar = (url: string, headers: Record<string, string> = {}) =>
    api(new Request(`${ORIGEM}${url}`, { headers }));
  const pedir = () =>
    api(
      new Request(`${ORIGEM}${caminho}`, {
        method: "POST",
        headers: { ...a, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ password: SENHA }),
      }),
    );
  const [primeira, segunda] = await Promise.all([pedir(), pedir()]);
  expect([primeira.status, segunda.status]).toEqual([200, 200]);
  const p = await primeira.json();
  expect(await segunda.json()).toEqual(p);
  expect(p).toMatchObject({
    data: { status: "preparing", requested_at: ambiente.relogio.agora() },
  });
  await executor.executar();
  const interrompida = await enviar(caminho, a);
  expect(await interrompida.json()).toMatchObject({
    data: { status: "preparing", parts: [] },
  });
  ambiente.relogio.avancar(60_000);
  await executor.executar();
  expect(await (await enviar(caminho, a)).json()).toMatchObject({ data: { status: "preparing" } });
  ambiente.relogio.avancar(60_000);
  await executor.executar();
  expect(releiturasDaPrimeira, "uma queda no segundo lote não deve reler o primeiro").toBe(1);

  const resposta = await enviar(caminho, a);
  const { data } = (await resposta.json()) as {
    data: { status: string; expires_at: string; parts: { url: string }[] };
  };
  expect(prazosDoRetrato).toContainEqual({ prazo: "10min", somente_leitura: "on" });
  const prazosDoPlano = await ambiente.comoAdmin<{ transacao: string; instrucao: string }>(
    "SELECT transacao, instrucao FROM export_test_prazos",
  );
  expect(prazosDoPlano.length).toBeGreaterThan(0);
  expect(
    prazosDoPlano.every((prazo) => prazo.transacao === "30s" && prazo.instrucao === "25s"),
  ).toBe(true);
  expect(data).toMatchObject({ status: "ready", expires_at: "2026-03-23T14:02:00.000Z" });
  expect(data.parts.length).toBeGreaterThan(1);

  const caminhos = data.parts.map((parte) => parte.url);
  let texto = "";
  for (const url of caminhos) {
    const parte = await enviar(url, a);
    expect(parte.status).toBe(200);
    const bytes = Buffer.from(await parte.arrayBuffer());
    expect(bytes.length).toBeLessThanOrEqual(4096);
    texto += bytes.toString("utf8");
  }
  expect(texto).toContain("&lt;script&gt;uma&lt;/script&gt;");
  expect(texto).toContain('"contagem":2');
  const registrosDoPerfil = texto.match(/"modulo":"identidade","tipo":"perfil","registro":/g);
  expect(registrosDoPerfil).toHaveLength(1);
  expect(texto.includes(`foto-sintetica-${envio.version_id}.png`), "nome legível no TAR").toBe(
    true,
  );
  expect(texto.includes(`outra-foto-${outraFoto.version_id}.png`), "segundo arquivo no TAR").toBe(
    true,
  );
  expect(texto).toContain("foto-sintetica.png");
  expect(texto).toContain("\uFFFDPNG");
  expect(texto).not.toContain("privado de B");
  expect(texto).not.toContain(moduloSoNoAplicativo.id);
  expect(texto).not.toContain("conteúdo sintético restrito");
  expect(texto).not.toContain("marcadordecontrole");
  expect(texto.includes("Área de teste com acesso próprio."), "motivo no LEIA-ME").toBe(true);
  expect(p).toMatchObject({
    data: { exclusions: expect.arrayContaining(["Área de teste com acesso próprio."]) },
  });
  const url = caminhos[0] ?? "";
  expect((await enviar(url)).status).toBe(401);
  const cruzado = await enviar(url, b);
  const ausente = await enviar(`${caminho}/${ambiente.novoId()}/1`, b);
  expect(cruzado.status).toBe(404);
  expect(await cruzado.json()).toEqual(await ausente.json());

  const chaves = await ambiente.comoAdmin<{ id: string }>(
    "SELECT id FROM account_export_files WHERE owner_id = $1",
    [a.titular],
  );
  expect(chaves.length).toBeGreaterThan(1);
  await ambiente.comoAdmin(
    "UPDATE account_export_files SET remove_not_before = statement_timestamp() - interval '1 minute'",
  );
  ambiente.relogio.avancar(7 * 24 * 60 * 60 * 1_000);
  expect((await enviar(url, a)).status).toBe(404);
  armazenamento.falharProximaRemocao("depois");
  await executor.executar();
  expect((await enviar(url, a)).status).toBe(404);
  ambiente.relogio.avancar(60_000);
  await executor.executar();
  expect(await Promise.all(chaves.map(({ id }) => armazenamento.ler(id)))).toEqual(
    chaves.map(() => null),
  );
});

it("reconhece a montagem órfã e agenda a limpeza diária mesmo após falha definitiva", async () => {
  const titular = await pessoa("pacote-orfao@exemplo.invalid");
  const armazenamento = criarArmazenamentoEmMemoria({
    agora: () => new Date(ambiente.relogio.agora()),
  });
  const fontes = ambiente.fontes;
  const exportacao = criarExportacao(fontes, { armazenamento, exclusoes: [] });
  const api = criarApiDeExportacao(fontes, ambiente.identidade, exportacao);
  const executor = criarExecutor({ ...fontes, modulos: [exportacao.modulo] });
  const pedido = (method: string) =>
    api(
      new Request(`${ORIGEM}${caminho}`, {
        method,
        headers: { ...titular, origin: ORIGEM, "content-type": "application/json" },
        ...(method === "POST" && { body: JSON.stringify({ password: SENHA }) }),
      }),
    );
  expect((await pedido("POST")).status).toBe(200);
  const [pacote] = await ambiente.comoAdmin<{ id: string; work_id: string }>(
    "SELECT id, work_id FROM account_exports WHERE owner_id = $1",
    [titular.titular],
  );
  if (!pacote) throw new Error("Pedido de cópia ausente.");
  await ambiente.comoAdmin(
    "UPDATE jobs SET status = 'running', attempts = 7, lease_until = $2 WHERE id = $1",
    [pacote.work_id, ambiente.relogio.agora()],
  );
  expect(await (await pedido("GET")).json()).toMatchObject({ data: { status: "preparing" } });
  await ambiente.comoAdmin("UPDATE jobs SET attempts = 8 WHERE id = $1", [pacote.work_id]);
  expect(await (await pedido("GET")).json()).toMatchObject({ data: { status: "failed" } });
  await ambiente.comoAdmin("DELETE FROM jobs WHERE id = $1", [pacote.work_id]);
  const [fragmento] = await ambiente.comoAdmin<{ id: string }>(
    `INSERT INTO account_export_files (owner_id, export_id, attempt_id, kind, source, position, size, remove_not_before)
     VALUES ($1, $2, gen_random_uuid(), 'fragment', 0, 1, 1, now() - interval '1 minute') RETURNING id`,
    [titular.titular, pacote.id],
  );
  if (!fragmento) throw new Error("Fragmento ausente.");
  expect(await (await pedido("GET")).json()).toMatchObject({ data: { status: "failed" } });
  await executor.limpar();
  await ambiente.comoAdmin(
    `UPDATE jobs SET status = 'failed', attempts = 8, finished_at = $2
     WHERE owner_id = $1 AND entity_id = $3 AND entity_type = 'limpar_tudo'`,
    [titular.titular, ambiente.relogio.agora(), pacote.id],
  );
  ambiente.relogio.avancar(2 * 86_400_000);
  await executor.limpar();
  await executor.executar();
  expect(
    await ambiente.comoAdmin("SELECT id FROM account_export_files WHERE id = $1", [fragmento.id]),
  ).toEqual([]);
  expect(await (await pedido("POST")).json()).toMatchObject({ data: { status: "preparing" } });
});
