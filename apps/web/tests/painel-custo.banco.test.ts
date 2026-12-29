/** Conta as idas ao banco na abertura do Painel, com dados sintéticos e banco local. */
import { aceitar } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
let pessoa: Pessoa;

beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  pessoa = await ambiente.pessoa();
  // O serviço montado pelo aplicativo só atende quem aceitou os textos.
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

it("a abertura lê os perfis uma vez e mantém o custo das outras consultas", async () => {
  const { montagem } = await import("../servidor/montagem.ts");
  const { consultarNaPagina } = await import("../servidor/pagina.ts");
  const consultas: string[] = [];
  montagem().banco.conexoes.on("connect", (conexao) => {
    const original = conexao.query.bind(conexao) as (...a: unknown[]) => unknown;
    conexao.query = ((...args: unknown[]) => {
      const primeiro = args[0];
      consultas.push(typeof primeiro === "string" ? primeiro : (primeiro as { text: string }).text);
      return original(...args);
    }) as typeof conexao.query;
  });
  await consultarNaPagina("tarefasDeHoje", pessoa.cookie);
  consultas.length = 0;
  const comum = await consultarNaPagina("tarefasDeHoje", pessoa.cookie);
  expect(comum.situacao).toBe("pronta");
  expect(comum).not.toHaveProperty("perfisDoPainel");
  expect(consultas).toHaveLength(9);
  consultas.length = 0;
  const pagina = await consultarNaPagina("tarefasDeHoje", pessoa.cookie, undefined, "painel");
  expect(pagina.situacao).toBe("pronta");
  if (pagina.situacao !== "pronta") throw new Error("Pintura indisponível");
  expect(pagina.minhaConta).toMatchObject({ nome: expect.any(String), email: expect.any(String) });
  // O fuso vem pronto, para a sugestão não esperar outra ida, e a conta se lê uma vez só.
  expect(pagina.fusoDaConta).toMatchObject({ fuso: "America/Sao_Paulo", recusados: [] });
  // O menu sai na primeira pintura, lido junto da conta (ADR 0142).
  expect(pagina.preferenciaDoMenu).toMatchObject({ format: "capsula", version: 1 });
  // O perfil da sessão vem na mesma resposta antes de as ações ficarem visíveis.
  expect(pagina.perfisDoPainel).toEqual({ version: 1, state: null });
  const leiturasDosPerfis = consultas.filter((sql) => /\bFROM panel_profiles\b/i.test(sql));
  expect(leiturasDosPerfis).toHaveLength(1);
  expect(consultas.length - leiturasDosPerfis.length).toBe(9);
});

it("o menu escolhido já sai na primeira pintura", async () => {
  const escolheu = await ambiente.pessoa();
  await aceitar(ambiente.banco, escolheu.titular, textosAtuais());
  const resposta = await escolheu.comando("mudarPreferenciaDoMenu", {
    entity_id: escolheu.titular,
    observed_version: 1,
    changes: { format: { seen: "capsula", next: "veleiro" } },
  });
  expect(resposta.corpo.receipt.result).toBe("applied");
  const { consultarNaPagina } = await import("../servidor/pagina.ts");
  const pagina = await consultarNaPagina("tarefasDeHoje", escolheu.cookie);
  expect(pagina).toMatchObject({
    situacao: "pronta",
    preferenciaDoMenu: { id: escolheu.titular, version: 2, format: "veleiro" },
  });
  // O cofre só responde às contas liberadas no ambiente.
  vi.stubEnv("COFRE_CONTAS_DE_TESTE", escolheu.titular);
  expect(await consultarNaPagina("situacaoDoCofre", escolheu.cookie)).toMatchObject({
    situacao: "pronta",
    preferenciaDoMenu: { format: "veleiro" },
  });
});

it("consulta adicional respeita a capacidade da sessão", async () => {
  const api = criarApi({
    ...ambiente.fontes,
    sessoes: {
      sessaoDe: async () => ({
        titular: pessoa.titular,
        canal: "agente",
        cliente: "cliente-sintetico",
        doAplicativo: false,
        capacidades: new Set(["tarefas.ler"]),
      }),
    },
  });
  const resposta = await api.tratar(new Request(`${ORIGEM}/api/v1/consultas/tarefasDeHoje`), {
    consultasAdicionais: ["minhaConta"],
  });
  expect(resposta.status).toBe(403);
  expect(await resposta.text()).not.toContain("Pessoa Sintética");
});

it("cada pintura entrega somente o perfil de sua sessão", async () => {
  const outra = await ambiente.pessoa({ fuso: "America/Manaus" });
  await aceitar(ambiente.banco, outra.titular, textosAtuais());
  const { consultarNaPagina } = await import("../servidor/pagina.ts");
  const primeira = await consultarNaPagina("tarefasDeHoje", pessoa.cookie);
  const segunda = await consultarNaPagina("tarefasDeHoje", outra.cookie);
  expect(primeira.situacao).toBe("pronta");
  expect(segunda.situacao).toBe("pronta");
  if (primeira.situacao !== "pronta" || segunda.situacao !== "pronta")
    throw new Error("Pintura indisponível");
  expect(primeira.conta).toBe(pessoa.titular);
  expect(segunda.conta).toBe(outra.titular);
  expect(primeira.minhaConta).toMatchObject({ fuso: "America/Sao_Paulo" });
  expect(segunda.minhaConta).toMatchObject({ fuso: "America/Manaus" });
  expect((primeira.minhaConta as { email: string }).email).not.toBe(
    (segunda.minhaConta as { email: string }).email,
  );
});
