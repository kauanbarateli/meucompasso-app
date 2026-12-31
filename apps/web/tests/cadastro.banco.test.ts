import { randomBytes } from "node:crypto";
import type { Id } from "@app/base/identificadores";
import { criarIdentidade } from "@app/servidor/identidade";
import { type Ambiente, abrirAmbiente, apagarLinhaDaConta, ORIGEM } from "@app/testes/ambiente";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { textosAtuais } from "../legal/textos.ts";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";

/** As versões que o cadastro pede hoje. */
const ATUAIS = textosAtuais() as { privacidade: number; termos: number };

let ambiente: Ambiente;
let POST: (pedido: Request) => Promise<Response>;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("APP_ORIGEM", ORIGEM);
  vi.spyOn(console, "log").mockImplementation(() => {});
  ({ POST } = await import("../app/api/conta/route.ts"));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  // Deixa o processo sem conexão aberta para a base poder ser apagada.
  await ambiente?.comoAdmin(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app_service' AND datname = current_database()",
  );
  await ambiente?.fechar();
});

const sorteado = () => randomBytes(6).toString("hex");
const nova = () => ({
  nome: "Clara Sintética",
  email: `${sorteado()}@exemplo.invalid`,
  senha: `correta-${sorteado()}`,
  fuso: "America/Manaus",
  aceite: ATUAIS,
});

async function pedir(corpo: unknown, cabecalhos: Record<string, string> = {}) {
  const resposta = await POST(
    new Request(`${ORIGEM}/api/conta`, {
      method: "POST",
      headers: { origin: ORIGEM, "content-type": "application/json", ...cabecalhos },
      body: typeof corpo === "string" ? corpo : JSON.stringify(corpo),
    }),
  );
  return {
    status: resposta.status,
    // biome-ignore lint/suspicious/noExplicitAny: o teste confere o formato que veio.
    corpo: (await resposta.json()) as any,
    cookies: resposta.headers.getSetCookie(),
    cache: resposta.headers.get("cache-control"),
  };
}

const doEmail = (email: string) =>
  ambiente.comoAdmin<{ id: string; name: string; emailVerified: boolean; timezone: string | null }>(
    `SELECT u.id, u.name, u."emailVerified", a.timezone FROM identity."user" u
       LEFT JOIN accounts a ON a.owner_id = u.id WHERE u.email = $1`,
    [email.toLowerCase()],
  );

const cabecalhoDe = (cookies: string[]) => cookies.map((cookie) => cookie.split(";")[0]).join("; ");

describe("criar conta", () => {
  it("entra na hora, com o e-mail pendente e o fuso guardado", async () => {
    const dados = nova();
    const resposta = await pedir(dados);

    expect(resposta.status).toBe(200);
    expect(resposta.cache).toBe("no-store");
    expect(await doEmail(dados.email)).toEqual([
      {
        id: resposta.corpo.data.conta,
        name: "Clara Sintética",
        emailVerified: false,
        timezone: "America/Manaus",
      },
    ]);
    const lida = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/tarefasDeHoje`, {
        headers: {
          cookie: cabecalhoDe(resposta.cookies),
          "x-app-account": resposta.corpo.data.conta,
        },
      }),
    );
    expect(lida.status).toBe(200);
  });

  it("aceita aos 53:59 e recusa aos 54:00 antes de criar identidade", async () => {
    let idade = 53 * 60_000 + 59_000;
    const consulta = vi.spyOn(montagem().banco.conexoes, "query");
    const configurar = () =>
      consulta.mockResolvedValueOnce({ rows: [{ bloqueada: idade >= 54 * 60_000 }] } as never);
    try {
      const aceita = nova();
      configurar();
      expect((await pedir(aceita)).status).toBe(200);
      expect(await doEmail(aceita.email)).toHaveLength(1);
      idade = 54 * 60_000;
      const recusada = nova();
      configurar();
      expect((await pedir(recusada)).status).toBe(503);
      expect(await doEmail(recusada.email)).toEqual([]);
    } finally {
      consulta.mockRestore();
    }
  });

  it("decide os atributos do cookie: fora do alcance da página e desta origem", async () => {
    const cookies = (await pedir(nova())).cookies;
    expect(cookies).toHaveLength(2);
    const sessao = cookies.find((cookie) => cookie.startsWith("better-auth.session_token="));
    const navegador = cookies.find((cookie) => cookie.startsWith("__Host-draft_browser="));
    expect(sessao).toMatch(/^better-auth\.session_token=/);
    expect(sessao?.split("; ").slice(1).sort()).toEqual(
      ["HttpOnly", "Max-Age=34560000", "Path=/", "SameSite=Lax"].sort(),
    );
    expect(navegador).toMatch(/^__Host-draft_browser=[A-Za-z0-9_-]{43};/);
    expect(navegador?.split("; ").slice(1).sort()).toEqual(
      ["HttpOnly", "Max-Age=2592000", "Path=/", "SameSite=Lax", "Secure"].sort(),
    );
  });

  it("marca o cookie como Secure quando o serviço é https", async () => {
    const identidade = criarIdentidade({
      conexoes: ambiente.banco.conexoes,
      segredo: ambiente.fontes.chave,
      origem: "https://exemplo.invalid",
    });
    const sessao = await identidade.cadastrar(nova());

    expect(sessao?.cookies[0]).toMatch(/^__Secure-better-auth\.session_token=.*; Secure/);
  });

  // Uma queda no meio não pode deixar acesso pela metade: o e-mail ficaria sem saída.
  it.each(["user", "account", "session"])(
    "queda ao gravar em %s não deixa nada, e repetir entra",
    async (tabela) => {
      const dados = nova();
      const oQueFicou = () =>
        ambiente.comoAdmin(
          `SELECT count(u.id)::int AS usuarios, count(c.id)::int AS credenciais,
                  count(s.id)::int AS sessoes
             FROM identity."user" u
             LEFT JOIN identity."account" c ON c."userId" = u.id
             LEFT JOIN identity."session" s ON s."userId" = u.id
            WHERE u.email = $1`,
          [dados.email],
        );
      await ambiente.comoAdmin(
        `CREATE OR REPLACE FUNCTION public.queda_de_teste() RETURNS trigger LANGUAGE plpgsql
           AS $$ BEGIN RAISE EXCEPTION 'queda de teste'; END $$`,
      );
      await ambiente.comoAdmin(
        `CREATE TRIGGER queda BEFORE INSERT ON identity."${tabela}"
           FOR EACH ROW EXECUTE FUNCTION public.queda_de_teste()`,
      );
      const calado = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const interrompido = await pedir(dados);
        expect(interrompido.status).toBeGreaterThanOrEqual(500);
        expect(interrompido.cookies).toEqual([]);
      } finally {
        await ambiente.comoAdmin(`DROP TRIGGER queda ON identity."${tabela}"`);
        calado.mockRestore();
      }
      expect(await oQueFicou()).toEqual([{ usuarios: 0, credenciais: 0, sessoes: 0 }]);

      const repetido = await pedir(dados);

      expect([repetido.status, repetido.cookies.length]).toEqual([200, 2]);
      expect(
        repetido.cookies.filter((cookie) => cookie.includes("better-auth.session_token=")),
      ).toHaveLength(1);
      expect(
        repetido.cookies.filter((cookie) => cookie.startsWith("__Host-draft_browser=")),
      ).toHaveLength(1);
      expect(await oQueFicou()).toEqual([{ usuarios: 1, credenciais: 1, sessoes: 1 }]);
      expect(await doEmail(dados.email)).toEqual([
        expect.objectContaining({ timezone: "America/Manaus" }),
      ]);
    },
  );

  it("o reenvio de quem perdeu a resposta entra na conta já criada, sem duplicar", async () => {
    const dados = nova();
    const primeira = await pedir(dados);
    const segunda = await pedir({ ...dados, nome: "Outro Nome", fuso: "America/Belem" });

    expect(segunda.status).toBe(200);
    expect(segunda.corpo.data).toEqual(primeira.corpo.data);
    expect(segunda.cookies).toHaveLength(2);
    expect(
      segunda.cookies.filter((cookie) => cookie.includes("better-auth.session_token=")),
    ).toHaveLength(1);
    expect(
      segunda.cookies.filter((cookie) => cookie.startsWith("__Host-draft_browser=")),
    ).toHaveLength(1);
    expect(await doEmail(dados.email)).toEqual([
      expect.objectContaining({ name: "Clara Sintética", timezone: "America/Manaus" }),
    ]);
  });

  it("dois envios ao mesmo tempo deixam um acesso e uma conta", async () => {
    const dados = nova();
    const respostas = await Promise.all([pedir(dados), pedir(dados)]);

    expect(respostas.map((resposta) => resposta.status)).toContain(200);
    for (const resposta of respostas) expect([200, 503]).toContain(resposta.status);
    expect(await doEmail(dados.email)).toHaveLength(1);
    expect((await pedir(dados)).status).toBe(200);
  });

  // Mais envios que conexões: uma transação que pedisse uma segunda travaria todas.
  it("quarenta envios juntos entram, sem esgotar as conexões", { timeout: 30_000 }, async () => {
    const respostas = await Promise.all(Array.from({ length: 40 }, () => pedir(nova())));

    expect(respostas.map((resposta) => resposta.status)).toEqual(Array(40).fill(200));
  });

  it("completa a conta que ficou sem registro, e só com a senha certa", async () => {
    const dados = nova();
    const { corpo } = await pedir(dados);
    // Conta e aceite entram juntos: quando um falta, faltam os dois.
    for (const tabela of ["policy_acceptances", "accounts"]) {
      await ambiente.comoAdmin(`DELETE FROM ${tabela} WHERE owner_id = $1`, [corpo.data.conta]);
    }

    expect((await pedir({ ...dados, senha: "outra-senha-7" })).status).toBe(409);
    expect((await doEmail(dados.email))[0]?.timezone).toBeNull();
    expect((await pedir(dados)).status).toBe(200);
    expect((await doEmail(dados.email))[0]?.timezone).toBe("America/Manaus");
  });

  it("e-mail já usado oferece entrar, sem nome, data nem situação", async () => {
    const dados = nova();
    await pedir(dados);
    const antes = await ambiente.comoAdmin(
      `SELECT count(*)::int AS sessoes FROM identity."session"`,
    );

    const resposta = await pedir({
      ...dados,
      email: dados.email.toUpperCase(),
      nome: "Intrusa",
      senha: "outra-senha-7",
    });

    expect(resposta.status).toBe(409);
    expect(resposta.cookies).toEqual([]);
    expect(resposta.corpo).toEqual({
      error: {
        code: "email_em_uso",
        message: "Este e-mail já tem cadastro. Entre com a sua senha.",
      },
    });
    expect(await doEmail(dados.email)).toEqual([
      expect.objectContaining({ name: "Clara Sintética" }),
    ]);
    expect(
      await ambiente.comoAdmin(`SELECT count(*)::int AS sessoes FROM identity."session"`),
    ).toEqual(antes);
  });

  const FRACA = "Essa senha é fácil de adivinhar ou já vazou. Escolha outra.";

  it.each([
    ["curta", "1234567", "A senha precisa ter 8 caracteres ou mais."],
    ["vazada", "Password", FRACA],
    ["comum no Brasil", "Mudar123", FRACA],
    ["comum com letra trocada", "Mudar@123", FRACA],
  ])("recusa senha %s com orientação, sem criar nada", async (_caso, senha, motivo) => {
    const dados = { ...nova(), senha };
    const resposta = await pedir(dados);

    expect([resposta.status, resposta.corpo.error]).toEqual([
      400,
      { code: "invalido", field: "senha", message: motivo },
    ]);
    expect(resposta.cookies).toEqual([]);
    expect(await doEmail(dados.email)).toEqual([]);
  });

  // O teclado pode mandar o acento junto da letra ou solto, e a pessoa não vê a diferença.
  const COMPOSTA = "coração-é-ótimo";
  // 128 letras que não se repetem em bloco nem em sequência.
  const LONGA = Array.from({ length: 128 }, (_, i) => "éàõçíúâêô"[(i * i + i * 3) % 9])
    .join("")
    .slice(0, 120)
    .concat("cavalo-7");
  it.each([
    ["composta", COMPOSTA, COMPOSTA.normalize("NFD")],
    ["decomposta", COMPOSTA.normalize("NFD"), COMPOSTA],
    ["longa", LONGA, LONGA.normalize("NFD")],
    ["longa e decomposta", LONGA.normalize("NFD"), LONGA],
    ["feita de ligaduras", "\ufb01\ufb02\ufb00\ufb03", "fiflffffi"],
  ])("senha %s no cadastro entra depois da outra forma", async (_caso, naCriacao, naEntrada) => {
    const dados = { ...nova(), senha: naCriacao };
    expect((await pedir(dados)).status).toBe(200);
    const { identidade } = montagem();

    for (const senha of [naCriacao, naEntrada]) {
      expect(await identidade.abrirSessao({ email: dados.email, senha })).not.toBeNull();
    }
  });

  // O que o cadastro aceita, a rota de entrada lê: 128 letras decompostas passam de 320 unidades.
  it("a senha mais comprida que o cadastro aceita entra pela rota de entrada", async () => {
    const senha = Array.from({ length: 128 }, (_, i) => "ậấắệộựể"[(i * i + i * 3 + (i >> 4)) % 7])
      .join("")
      .normalize("NFD");
    expect(senha.length).toBeGreaterThan(320);
    const dados = { ...nova(), senha };
    expect((await pedir(dados)).status).toBe(200);
    const { POST: entrar } = await import("../app/api/entrar/route.ts");

    const resposta = await entrar(
      new Request(`${ORIGEM}/api/entrar`, {
        method: "POST",
        headers: { origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ email: dados.email, senha }),
      }),
    );

    const cookies = resposta.headers.getSetCookie();
    expect([resposta.status, cookies.length]).toEqual([200, 2]);
    expect(cookies.filter((cookie) => cookie.includes("better-auth.session_token="))).toHaveLength(
      1,
    );
    expect(cookies.filter((cookie) => cookie.startsWith("__Host-draft_browser="))).toHaveLength(1);
  });

  it("recusa o e-mail como senha", async () => {
    const dados = nova();
    const resposta = await pedir({ ...dados, senha: dados.email.toUpperCase() });

    expect(resposta.corpo.error.message).toBe("Não use o seu e-mail como senha.");
    expect(await doEmail(dados.email)).toEqual([]);
  });

  it("recusa a senha fraca antes de olhar se o e-mail existe", async () => {
    const dados = nova();
    await pedir(dados);
    const fraca = { ...dados, senha: "password" };

    expect((await pedir(fraca)).corpo).toEqual(
      (await pedir({ ...fraca, email: nova().email })).corpo,
    );
  });

  it.each([
    ["nome", { nome: "   " }],
    ["nome", { nome: "a".repeat(101) }],
    ["email", { email: "sem-arroba" }],
    ["fuso", { fuso: "Marte/Olympus" }],
    ["fuso", { fuso: "+03:00" }],
    ["senha", { senha: 12345678 }],
  ])("recusa o campo %s", async (field, mudanca) => {
    const dados = { ...nova(), ...mudanca };
    const resposta = await pedir(dados);

    expect([resposta.status, resposta.corpo.error.field]).toEqual([400, field]);
    expect(await doEmail(String(dados.email))).toEqual([]);
  });

  it.each([
    ["corpo que não é JSON", "{", {}],
    ["formulário de outra página", "nome=x", { "content-type": "text/plain" }],
    ["corpo grande demais", JSON.stringify({ nome: "x".repeat(20_000) }), {}],
  ])("recusa %s", async (_caso, corpo, cabecalhos) => {
    expect((await pedir(corpo, cabecalhos)).status).toBe(400);
  });

  it.each(["http://outro.exemplo.invalid", ""])("recusa a origem %j", async (origin) => {
    const dados = nova();

    expect((await pedir(dados, { origin })).status).toBe(403);
    expect(await doEmail(dados.email)).toEqual([]);
  });

  it("a pausa informa a situação e mantém a entrada disponível", async () => {
    vi.stubEnv("CADASTRO_PAUSADO", "sim");
    try {
      const dados = nova();
      const resposta = await pedir(dados);
      expect(resposta.status).toBe(503);
      expect(resposta.corpo).toMatchObject({ error: { code: "cadastro_pausado" } });
      expect(await doEmail(dados.email)).toEqual([]);
      const { POST: entrar } = await import("../app/api/entrar/route.ts");
      const entrada = await entrar(
        new Request(`${ORIGEM}/api/entrar`, {
          method: "POST",
          headers: { origin: ORIGEM, "content-type": "application/json" },
          body: JSON.stringify({ email: dados.email, senha: dados.senha }),
        }),
      );
      expect(entrada.status).toBe(401);
    } finally {
      vi.stubEnv("CADASTRO_PAUSADO", "nao");
    }
  });

  it("com o interruptor desligado, não existe", async () => {
    vi.stubEnv("CADASTRO_ABERTO", "nao");
    const dados = nova();
    const resposta = await pedir(dados);
    vi.stubEnv("CADASTRO_ABERTO", "sim");

    expect(resposta.status).toBe(404);
    expect(await doEmail(dados.email)).toEqual([]);
  });
});

describe("o aceite dos textos", () => {
  const aceitesDe = (email: string) =>
    ambiente.comoAdmin<{ document: string; text_version: number; accepted_at: Date }>(
      `SELECT p.document, p.text_version, p.accepted_at FROM policy_acceptances p
         JOIN identity."user" u ON u.id = p.owner_id
        WHERE u.email = $1 ORDER BY p.document`,
      [email],
    );
  const nadaFoiCriado = async (email: string) => {
    expect(await doEmail(email)).toEqual([]);
    expect(await aceitesDe(email)).toEqual([]);
  };

  it("fica gravado com a versão e o instante do banco, na mesma transação da conta", async () => {
    const dados = nova();

    expect((await pedir(dados)).status).toBe(200);

    const aceites = await aceitesDe(dados.email);
    expect(aceites.map((a) => [a.document, a.text_version])).toEqual([
      ["privacidade", ATUAIS.privacidade],
      ["termos", ATUAIS.termos],
    ]);
    const [iguais] = await ambiente.comoAdmin<{ iguais: boolean; agora: boolean }>(
      // A mesma transação: o `xmin` é o número dela, e `now()` é o começo dela.
      `SELECT bool_and(p.xmin = a.xmin) AS iguais,
              bool_and(now() - p.accepted_at < interval '1 minute') AS agora
         FROM policy_acceptances p JOIN accounts a USING (owner_id)
         JOIN identity."user" u ON u.id = a.owner_id WHERE u.email = $1`,
      [dados.email],
    );
    expect(iguais).toEqual({ iguais: true, agora: true });
  });

  it.each([
    ["sem o campo", undefined],
    ["desmarcado", null],
    ["vazio", {}],
    ["só com um dos textos", { termos: 1 }],
  ])("sem aceite não nasce conta: %s", async (_caso, aceite) => {
    const dados = { ...nova(), aceite };

    const resposta = await pedir(dados);

    expect([resposta.status, resposta.corpo.error.field]).toEqual([400, "aceite"]);
    await nadaFoiCriado(dados.email);
  });

  it.each([
    ["versão que ainda não existe", { ...ATUAIS, privacidade: ATUAIS.privacidade + 1 }],
    ["a política anterior", { ...ATUAIS, privacidade: 1 }],
    ["texto que não existe", { ...ATUAIS, outro: 1 }],
  ])("recusa %s sem criar nada", async (_caso, aceite) => {
    const dados = { ...nova(), aceite };

    const resposta = await pedir(dados);

    expect([resposta.status, resposta.corpo.error.code]).toEqual([409, "texto_mudou"]);
    await nadaFoiCriado(dados.email);
  });

  it("repetir depois de resposta perdida não duplica nem muda o instante", async () => {
    const dados = nova();
    await pedir(dados);
    const primeiros = await aceitesDe(dados.email);

    expect((await pedir(dados)).status).toBe(200);

    expect(await aceitesDe(dados.email)).toEqual(primeiros);
  });

  it("o diagnóstico leva só a contagem por versão", async () => {
    const registro = vi.mocked(console.log);
    registro.mockClear();
    const dados = nova();
    await pedir(dados);
    await pedir(dados);

    const linhas = registro.mock.calls.map(([linha]) => JSON.parse(String(linha)));
    expect(linhas.filter((linha) => linha.evento === "aceite")).toEqual([
      { evento: "aceite", documento: "privacidade", versao: ATUAIS.privacidade, contagem: 1 },
      { evento: "aceite", documento: "termos", versao: ATUAIS.termos, contagem: 1 },
    ]);
  });

  it("a pessoa não escolhe o instante nem reescreve o que já aceitou", async () => {
    const dados = nova();
    const { corpo } = await pedir(dados);
    const titular = corpo.data.conta as Id;
    for (const escrita of [
      sql`INSERT INTO policy_acceptances (owner_id, document, text_version, accepted_at)
          VALUES (${titular}, 'termos', 9, '2000-01-01')`,
      sql`UPDATE policy_acceptances SET accepted_at = '2000-01-01'`,
      sql`DELETE FROM policy_acceptances`,
    ]) {
      await expect(
        montagem().banco.comoPessoa(titular, (banco) => escrita.execute(banco)),
      ).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("a pessoa não apaga a conta direto, nem a apaga e recria na mesma transação", async () => {
    const dados = nova();
    const { corpo } = await pedir(dados);
    const titular = corpo.data.conta as Id;
    const antes = await aceitesDe(dados.email);

    await expect(
      montagem().banco.comoPessoa(titular, (banco) => sql`DELETE FROM accounts`.execute(banco)),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      montagem().banco.comoPessoa(titular, async (banco) => {
        await sql`DELETE FROM accounts WHERE owner_id = ${titular}`.execute(banco);
        await sql`INSERT INTO accounts (owner_id, timezone, created_at)
                  VALUES (${titular}, 'UTC', now())`.execute(banco);
      }),
    ).rejects.toMatchObject({ code: "42501" });

    expect(await aceitesDe(dados.email)).toEqual(antes);
    expect(antes).toHaveLength(2);
  });

  it("apagar uma linha não leva outras junto onde a pessoa pode apagar", async () => {
    const caminhos = await ambiente.comoAdmin<{ pai: string; filha: string }>(
      `SELECT c.confrelid::regclass::text AS pai, c.conrelid::regclass::text AS filha
         FROM pg_constraint c
        WHERE c.contype = 'f' AND c.confdeltype <> 'a' AND c.confdeltype <> 'r'
          AND has_table_privilege('app_person', c.confrelid, 'DELETE')`,
    );

    // Aceita só a filha que não fica na cópia de ninguém sem aviso. Nenhuma delas tem linha na
    // lista de exclusões da cópia de segurança, que hoje só recebe contas.
    const permitidos: { pai: string; filha: string; motivo: string }[] = [
      {
        pai: "projects",
        filha: "project_clickup_tasks",
        motivo:
          "o vínculo externo não entra na cópia do aparelho; a exportação lê a tabela atual no retrato",
      },
      {
        pai: "drive_transcripts",
        filha: "meeting_derivatives",
        motivo: "o derivado não sobrevive à transcrição; não tem linha própria no diário",
      },
      {
        pai: "drive_transcripts",
        filha: "meeting_summary_state",
        motivo: "o andamento é da transcrição; a saída é anotada pelo banco no diário",
      },
      {
        pai: "drive_transcripts",
        filha: "meeting_search_entries",
        motivo:
          "o índice é derivado da transcrição, fica fora da cópia e não tem linha própria no diário",
      },
      {
        pai: "drive_transcripts",
        filha: "meeting_suggestion_state",
        motivo: "a procura sai com a transcrição e é anotada no diário",
      },
      {
        pai: "drive_transcripts",
        filha: "meeting_suggestion_decisions",
        motivo: "a decisão sai com a transcrição e é anotada no diário",
      },
      {
        pai: "drive_transcripts",
        filha: "meeting_event_links",
        motivo: "o vínculo é da transcrição; a saída é anotada pelo banco no diário",
      },
      {
        pai: "google_calendars",
        filha: "meeting_event_links",
        motivo: "o vínculo aponta o calendário; a saída é anotada pelo banco no diário",
      },
      {
        pai: "google_calendars",
        filha: "meeting_calendar_rules",
        motivo: "a regra não vale sem o calendário; a saída é anotada pelo banco no diário",
      },
      {
        pai: "meeting_calendar_rules",
        filha: "meeting_occurrence_refs",
        motivo: "referência opaca e com prazo; não tem linha própria no diário",
      },
      {
        pai: "connections",
        filha: "google_drive_items",
        motivo: "a referência fica, sem a conexão; Conexões a solta e anota antes",
      },
    ];
    for (const { pai, filha } of permitidos) {
      expect(caminhos).toContainEqual({ pai, filha });
    }
    expect(
      caminhos.filter(
        ({ pai, filha }) =>
          !permitidos.some((permitido) => permitido.pai === pai && permitido.filha === filha),
      ),
    ).toEqual([]);
  });

  it("a exclusão da conta leva os aceites junto", async () => {
    const dados = nova();
    const { corpo } = await pedir(dados);
    const titular = corpo.data.conta as Id;

    await montagem().banco.comoPessoa(titular, (banco) =>
      CONTA.dadosDaConta.excluirDoTitular({ banco, titular } as never),
    );
    await apagarLinhaDaConta(montagem().banco, titular);

    expect(await aceitesDe(dados.email)).toEqual([]);
    expect((await doEmail(dados.email))[0]?.timezone).toBeNull();
  });

  it("a exclusão alcança só a conta do titular da transação", async () => {
    const [a, b] = [nova(), nova()];
    const titularDeA = (await pedir(a)).corpo.data.conta as Id;
    const titularDeB = (await pedir(b)).corpo.data.conta as Id;

    // Mesmo pedindo pela outra conta, sai a de quem abriu a transação.
    await montagem().banco.comoPessoa(titularDeA, (banco) =>
      CONTA.dadosDaConta.excluirDoTitular({ banco, titular: titularDeB } as never),
    );
    await apagarLinhaDaConta(montagem().banco, titularDeA);

    expect(await aceitesDe(a.email)).toEqual([]);
    expect((await doEmail(a.email))[0]?.timezone).toBeNull();
    expect(await aceitesDe(b.email)).toHaveLength(2);
    expect((await doEmail(b.email))[0]?.timezone).toBe("America/Manaus");
  });
});
