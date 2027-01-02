/**
 * Texto novo que pede novo aceite: o caminho único recusa tudo, sem gravar nada, até a pessoa
 * aceitar. Só restam ler os textos, aceitar e sair.
 */
import { aceitar } from "@app/conta/servidor";
import { criarApi } from "@app/servidor/api";
import type { Canal } from "@app/servidor/modulo";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exigidos, TEXTOS, textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS } from "../servidor/montagem.ts";

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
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

const V1 = { privacidade: 1, termos: 1 };
const TERMOS_NOVOS = { privacidade: 1, termos: 2 };

const apiQueExige = (aceitesExigidos: Record<string, number>, canal?: Canal, titular?: string) =>
  criarApi({
    ...ambiente.fontes,
    aceitesExigidos,
    ...(canal && {
      // Sessão de um cliente autorizado, sem cookie: a troca do código já tem testes próprios.
      sessoes: {
        sessaoDe: async () => ({
          titular: titular as Pessoa["titular"],
          canal,
          cliente: "cliente-de-teste",
          doAplicativo: false,
          capacidades: new Set(["tarefas.ler", "tarefas.escrever"]),
        }),
      },
    }),
  });

const pedir = async (
  api: ReturnType<typeof criarApi>,
  caminho: string,
  cabecalhos: Record<string, string>,
  corpo?: unknown,
) => {
  const resposta = await api.tratar(
    new Request(`${ORIGEM}${caminho}`, {
      method: corpo ? "POST" : "GET",
      headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    }),
  );
  return { status: resposta.status, corpo: await resposta.json() };
};
const tarefasDe = (titular: string) =>
  ambiente.comoAdmin("SELECT title FROM tasks WHERE owner_id = $1", [titular]);
const recibosDe = (titular: string) =>
  ambiente.comoAdmin("SELECT 1 FROM operation_receipts WHERE owner_id = $1", [titular]);
const nova = (pessoa: Pessoa) =>
  pessoa.envelope("criarTarefa", {
    changes: {
      title: { next: "Na fila" },
      description: { next: "" },
      due_on: { next: null },
    },
  });

const RECUSA = {
  error: {
    code: "aceite_pendente",
    message: "Há um texto novo para aceitar. Abra /aceite, leia, aceite e tente de novo.",
  },
};

it("recusa comando e consulta sem gravar nada, e o mesmo envio passa depois do aceite", async () => {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, V1);
  const api = apiQueExige(TERMOS_NOVOS);
  const envio = nova(pessoa);

  const comando = await pedir(api, "/api/v1/comandos", pessoa.cabecalhos, envio);
  const consulta = await pedir(api, "/api/v1/consultas/listaDeTarefas", pessoa.cabecalhos);
  const conta = await pedir(api, "/api/v1/consultas/minhaConta", pessoa.cabecalhos);

  for (const resposta of [comando, consulta, conta]) {
    expect(resposta.status).toBe(403);
    expect(resposta.corpo).toMatchObject(RECUSA);
    expect(resposta.corpo).not.toHaveProperty("receipt");
    expect(resposta.corpo).not.toHaveProperty("data");
  }
  expect(await tarefasDe(pessoa.titular)).toEqual([]);
  expect(await recibosDe(pessoa.titular)).toEqual([]);

  await aceitar(ambiente.banco, pessoa.titular, TERMOS_NOVOS);
  const depois = await pedir(api, "/api/v1/comandos", pessoa.cabecalhos, envio);

  expect(depois.corpo.receipt.result).toBe("applied");
  expect(await tarefasDe(pessoa.titular)).toEqual([{ title: "Na fila" }]);
});

it.each(["mac", "agente"] as const)("vale também para o cliente de canal %s", async (canal) => {
  const pessoa = await ambiente.pessoa();
  const api = apiQueExige(V1, canal, pessoa.titular);

  const comando = await pedir(api, "/api/v1/comandos", {}, nova(pessoa));
  const consulta = await pedir(api, "/api/v1/consultas/listaDeTarefas", {});

  expect([comando.status, consulta.status]).toEqual([403, 403]);
  expect(comando.corpo.error.code).toBe("aceite_pendente");
  expect(await tarefasDe(pessoa.titular)).toEqual([]);
});

it("quem aceitou uma versão mais nova que a exigida passa", async () => {
  const pessoa = await ambiente.pessoa();
  await aceitar(ambiente.banco, pessoa.titular, { privacidade: 2, termos: 2 });

  const resposta = await pedir(
    apiQueExige(V1),
    "/api/v1/consultas/listaDeTarefas",
    pessoa.cabecalhos,
  );

  expect(resposta.status).toBe(200);
});

describe("o que o aplicativo exige", () => {
  const versao = (numero: number, pedeNovoAceite: boolean) => ({
    documento: "termos" as const,
    numero,
    data: "2026-12-26",
    pedeNovoAceite,
    rascunho: true,
    titulo: "Termos",
    secoes: [],
  });

  it("é a última versão que pede aceite: a correção sem pedido não trava ninguém", () => {
    expect(
      exigidos({ privacidade: [], termos: [versao(1, true), versao(2, true), versao(3, false)] }),
    ).toEqual({ termos: 2 });
  });

  it("a versão 2 não exigia novo aceite, a 3 exige e os termos continuam na 1", () => {
    expect(exigidos({ ...TEXTOS, privacidade: TEXTOS.privacidade.slice(0, 2) })).toEqual(V1);
    expect(textosAtuais()).toEqual({ privacidade: 3, termos: 1 });
    expect(exigidos()).toEqual(textosAtuais());
  });
});

it.each([1, 2])(
  "quem aceitou a versão %i só volta a gravar e ler depois da 3",
  async (privacidade) => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, { privacidade, termos: 1 });
    const api = apiQueExige(exigidos());
    const envio = nova(pessoa);
    const recusado = await pedir(api, "/api/v1/comandos", pessoa.cabecalhos, envio);
    const bloqueada = await pedir(api, "/api/v1/consultas/listaDeTarefas", pessoa.cabecalhos);
    for (const resposta of [recusado, bloqueada]) {
      expect(resposta.status).toBe(403);
      expect(resposta.corpo).toMatchObject(RECUSA);
    }
    expect(await recibosDe(pessoa.titular)).toEqual([]);
    await aceitar(ambiente.banco, pessoa.titular, textosAtuais());

    const comando = await pedir(api, "/api/v1/comandos", pessoa.cabecalhos, envio);
    const consulta = await pedir(api, "/api/v1/consultas/listaDeTarefas", pessoa.cabecalhos);

    expect([comando.status, consulta.status]).toEqual([200, 200]);
    expect(comando.corpo.receipt.result).toBe("applied");
  },
);

/** As três portas da web para quem está com aceite pendente. */
describe("na web", () => {
  const formulario = (caminho: string, cookie: string | null, campos: Record<string, string>) =>
    new Request(`${ORIGEM}${caminho}`, {
      method: "POST",
      headers: {
        origin: ORIGEM,
        "content-type": "application/x-www-form-urlencoded",
        ...(cookie && { cookie }),
      },
      body: new URLSearchParams(campos),
    });
  const ATUAIS = textosAtuais();
  /** O que a tela manda: a versão atual de cada texto. */
  const MARCADO = {
    aceite: "on",
    privacidade: String(ATUAIS.privacidade),
    termos: String(ATUAIS.termos),
  };
  const aceitesDe = (titular: string) =>
    ambiente.comoAdmin(
      "SELECT document, text_version FROM policy_acceptances WHERE owner_id = $1 ORDER BY 1",
      [titular],
    );
  const rota = async () => (await import("../app/api/aceite/route.ts")).POST;
  const paraOnde = (resposta: Response) => [resposta.status, resposta.headers.get("location")];

  it("aceitar grava a versão mostrada e leva ao Painel", async () => {
    const pessoa = await ambiente.pessoa();
    const POST = await rota();

    const resposta = await POST(
      formulario("/api/aceite", pessoa.cookie, { ...MARCADO, conta: pessoa.titular }),
    );

    expect(paraOnde(resposta)).toEqual([303, "/"]);
    expect(await aceitesDe(pessoa.titular)).toEqual([
      { document: "privacidade", text_version: ATUAIS.privacidade },
      { document: "termos", text_version: ATUAIS.termos },
    ]);
  });

  it("quem aceitou a versão atual não é chamado a aceitar de novo, e nada novo se grava", async () => {
    const pessoa = await ambiente.pessoa();
    await aceitar(ambiente.banco, pessoa.titular, ATUAIS);
    const POST = await rota();

    const resposta = await POST(
      formulario("/api/aceite", pessoa.cookie, { ...MARCADO, conta: pessoa.titular }),
    );

    expect(paraOnde(resposta)).toEqual([303, "/"]);
    expect(await aceitesDe(pessoa.titular)).toEqual([
      { document: "privacidade", text_version: ATUAIS.privacidade },
      { document: "termos", text_version: 1 },
    ]);
  });

  it.each([
    ["desmarcado", { privacidade: "1", termos: "1" }, "/aceite?erro=marque"],
    ["versão que já não é a atual", { ...MARCADO, termos: "9" }, "/aceite?erro=mudou"],
    ["a política 2", { ...MARCADO, privacidade: "2" }, "/aceite?erro=mudou"],
    ["a política anterior", { ...MARCADO, privacidade: "1" }, "/aceite?erro=mudou"],
    ["sem a versão de um texto", { aceite: "on", termos: "1" }, "/aceite?erro=mudou"],
  ])("não grava %s", async (_caso, campos, destino) => {
    const pessoa = await ambiente.pessoa();
    const POST = await rota();

    const resposta = await POST(
      formulario("/api/aceite", pessoa.cookie, { ...campos, conta: pessoa.titular }),
    );

    expect(paraOnde(resposta)).toEqual([303, destino]);
    expect(await aceitesDe(pessoa.titular)).toEqual([]);
  });

  it.each(["aceite", "sair"] as const)(
    "%s não age sobre outra conta informada no formulário",
    async (caminho) => {
      const a = await ambiente.pessoa();
      const b = await ambiente.pessoa();
      const POST =
        caminho === "aceite" ? await rota() : (await import("../app/api/sair/route.ts")).POST;
      const sessoes = () =>
        ambiente.comoAdmin(
          'SELECT id, "userId" FROM identity."session" WHERE "userId" = ANY($1::uuid[]) ORDER BY id',
          [[a.titular, b.titular]],
        );
      const antes = {
        sessoes: await sessoes(),
        a: await aceitesDe(a.titular),
        b: await aceitesDe(b.titular),
      };
      const pedir = (conta: string) =>
        POST(formulario(`/api/${caminho}`, a.cookie, { ...MARCADO, conta }));
      const alheia = await pedir(b.titular);
      const ausente = await pedir(ambiente.novoId());
      expect(paraOnde(alheia)).toEqual(paraOnde(ausente));
      expect(alheia.status).toBe(303);
      expect(await alheia.text()).not.toContain(b.titular);
      expect({
        sessoes: await sessoes(),
        a: await aceitesDe(a.titular),
        b: await aceitesDe(b.titular),
      }).toEqual(antes);
    },
  );

  it("recusa o aceite sem sessão e o vindo de outra origem", async () => {
    const pessoa = await ambiente.pessoa();
    const POST = await rota();
    const deFora = formulario("/api/aceite", pessoa.cookie, { ...MARCADO, conta: pessoa.titular });
    deFora.headers.set("origin", "https://outro.exemplo.invalid");

    expect((await POST(formulario("/api/aceite", null, MARCADO))).status).toBe(401);
    expect((await POST(deFora)).status).toBe(403);
    expect(await aceitesDe(pessoa.titular)).toEqual([]);
  });

  it("sair encerra a sessão no banco e apaga o cookie", async () => {
    const { POST } = await import("../app/api/sair/route.ts");
    const pessoa = await ambiente.pessoa();

    const resposta = await POST(formulario("/api/sair", pessoa.cookie, { conta: pessoa.titular }));

    expect(paraOnde(resposta)).toEqual([303, "/"]);
    expect(resposta.headers.getSetCookie().join()).toMatch(/session_token=;.*Max-Age=0/i);
    const depois = await pedir(
      apiQueExige(V1),
      "/api/v1/consultas/listaDeTarefas",
      pessoa.cabecalhos,
    );
    expect(depois.status).toBe(401);
  });

  it("sair recusa outra origem", async () => {
    const { POST } = await import("../app/api/sair/route.ts");
    const pessoa = await ambiente.pessoa();
    const deFora = formulario("/api/sair", pessoa.cookie, { conta: pessoa.titular });
    deFora.headers.set("origin", "https://outro.exemplo.invalid");

    expect((await POST(deFora)).status).toBe(403);
    expect(
      (await pedir(ambiente.api, "/api/v1/consultas/listaDeTarefas", pessoa.cabecalhos)).status,
    ).toBe(200);
  });

  // A tela foi montada para uma conta e outra entrou no mesmo navegador, em outra aba.
  it.each([
    ["de outra conta", (outra: string) => ({ conta: outra })],
    ["sem dizer a conta", () => ({})],
  ])("não grava nem sai pelo formulário %s", async (_caso, daTela) => {
    const antiga = await ambiente.pessoa();
    const atual = await ambiente.pessoa();
    const campos = daTela(antiga.titular);
    const aceitar = await rota();
    const { POST: sair } = await import("../app/api/sair/route.ts");

    const aceite = await aceitar(
      formulario("/api/aceite", atual.cookie, { ...MARCADO, ...campos }),
    );
    const saida = await sair(formulario("/api/sair", atual.cookie, campos));

    expect(paraOnde(aceite)).toEqual([303, "/aceite?erro=conta"]);
    expect(paraOnde(saida)).toEqual([303, "/aceite?erro=conta"]);
    expect(saida.headers.getSetCookie().join()).not.toMatch(/Max-Age=0/i);
    expect(await aceitesDe(atual.titular)).toEqual([]);
    expect(await aceitesDe(antiga.titular)).toEqual([]);
    expect(
      (await pedir(ambiente.api, "/api/v1/consultas/listaDeTarefas", atual.cabecalhos)).status,
    ).toBe(200);
  });
});
