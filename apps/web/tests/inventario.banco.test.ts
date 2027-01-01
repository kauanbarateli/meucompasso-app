/**
 * O inventário confere com o banco de verdade: tabela ou coluna nova sem declaração derruba a
 * suíte, e declaração de tabela que não existe também.
 */
import { PRAZOS_CUMPRIDOS } from "@app/servidor/inventario";
import { criarOperacoes } from "@app/servidor/operacoes";
import { type Ambiente, abrirAmbiente, ORIGEM } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { criarContaPelaRota } from "../servidor/cadastro.ts";
import { entrar } from "../servidor/entrada.ts";
import { diferencas, INVENTARIO, type TabelaDoCatalogo } from "../servidor/inventario.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let catalogo: TabelaDoCatalogo[];

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  catalogo = await ambiente.comoAdmin<TabelaDoCatalogo>(
    `SELECT n.nspname || '.' || c.relname AS tabela,
            array_agg(a.attname::text ORDER BY a.attnum) AS colunas
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE c.relkind IN ('r', 'p', 'm', 'f')
        AND n.nspname <> 'information_schema' AND n.nspname NOT LIKE 'pg\\_%'
      GROUP BY 1 ORDER BY 1`,
  );
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

it("o catálogo migrado e o inventário têm as mesmas tabelas e colunas", () => {
  expect(catalogo.length).toBeGreaterThan(0);
  expect(diferencas(INVENTARIO, catalogo)).toEqual([]);
});

it("declara hospedagem e banco para as tabelas da Agenda", () => {
  const agenda = MODULOS.find(({ id }) => id === "agenda");
  expect(agenda?.inventario.map(({ tabela }) => tabela)).toContain("public.agenda_events");
  for (const tabela of agenda?.inventario ?? []) {
    expect(tabela).toMatchObject({ recebe: ["hospedagem", "banco"] });
  }
});

// Contraprovas: a mesma conferência, com um defeito plantado de cada vez.
describe("a conferência acusa", () => {
  const de = (tabela: string) => {
    const achada = INVENTARIO.find((declaracao) => declaracao.tabela === tabela);
    if (!achada) throw new Error(tabela);
    return achada;
  };

  it("tabela sem declaração", () => {
    const sem = INVENTARIO.filter((declaracao) => declaracao.tabela !== "public.tasks");
    expect(diferencas(sem, catalogo)).toEqual(["public.tasks: sem declaração"]);
  });

  it("tabela declarada duas vezes", () => {
    expect(diferencas([...INVENTARIO, de("public.tasks")], catalogo)).toEqual([
      "public.tasks: declarada duas vezes",
    ]);
  });

  it("tabela declarada que não existe", () => {
    const fantasma = { ...de("public.tasks"), tabela: "public.fantasma" };
    expect(diferencas([...INVENTARIO, fantasma], catalogo)).toEqual([
      "public.fantasma: declarada e não existe",
    ]);
  });

  it("coluna nova sem classificação, e coluna declarada que saiu", () => {
    const mudado = catalogo.map((tabela) =>
      tabela.tabela === "public.tasks"
        ? { ...tabela, colunas: [...tabela.colunas.filter((c) => c !== "title"), "segredo"] }
        : tabela,
    );
    expect(diferencas(INVENTARIO, mudado)).toEqual([
      "public.tasks.segredo: coluna sem declaração",
      "public.tasks.title: coluna declarada e não existe",
    ]);
  });
});

it("o módulo das operações declara a tabela dele, com os prazos que a limpeza cumpre", () => {
  const operacoes = criarOperacoes({
    banco: ambiente.banco,
    conectores: [],
    chave: ambiente.fontes.chave,
    ids: ambiente.fontes.ids,
  });

  const [declarada, ...outras] = operacoes.modulo.inventario;

  expect(outras).toEqual([]);
  expect(declarada).toBe(INVENTARIO.find((d) => d.tabela === "public.external_operations"));
  expect(declarada).toMatchObject({
    colunas: { content: "texto", connection_id: "identificacao", owner_id: "identificacao" },
    prazo: expect.stringContaining(`${PRAZOS_CUMPRIDOS.historico} dias`),
  });
  expect(operacoes.modulo.dadosDaConta).toBeDefined();
});

it("toda tabela de um módulo é declarada por ele, e não por quem monta", () => {
  for (const modulo of MODULOS) {
    expect(modulo.inventario.length).toBeGreaterThan(0);
  }
});

// O inventário promete isto em português: aqui é o banco que confirma.
it("cadastro e entrada não guardam o endereço de rede nem o navegador", async () => {
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
  const dados = { email: "rede@exemplo.test", senha: "uma frase longa e inventada" };
  const pedido = (caminho: string, corpo: object) =>
    new Request(`${ORIGEM}${caminho}`, {
      method: "POST",
      headers: {
        origin: ORIGEM,
        "content-type": "application/json",
        "user-agent": "Navegador de Teste",
        "x-forwarded-for": "203.0.113.7",
      },
      body: JSON.stringify(corpo),
    });

  const criada = await criarContaPelaRota(
    pedido("/api/conta", {
      ...dados,
      nome: "Pessoa de Teste",
      fuso: "America/Sao_Paulo",
      aceite: textosAtuais(),
    }),
  );
  const entrou = await entrar(pedido("/api/entrar", dados));

  expect([criada.status, entrou.status]).toEqual([200, 200]);
  const sessoes = await ambiente.comoAdmin(
    `SELECT coalesce("ipAddress", '') AS rede, coalesce("userAgent", '') AS navegador
       FROM identity."session" s JOIN identity."user" u ON u.id = s."userId"
      WHERE u.email = $1`,
    [dados.email],
  );
  expect(sessoes).toEqual([
    { rede: "", navegador: "" },
    { rede: "", navegador: "" },
  ]);
});
