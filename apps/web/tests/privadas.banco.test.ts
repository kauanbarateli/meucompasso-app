/**
 * Sem sessão, nenhum dado privado aparece em nenhum endereço. As rotas são descobertas nas
 * pastas da aplicação: tela ou rota nova já nasce coberta, e só sai da regra quem entrar na
 * lista de públicas, com o motivo.
 */

import { fuso } from "@app/base/tempo";
import { CAMINHOS_DO_TIMBRO } from "@app/reunioes/servidor";
import { CAMINHOS_DE_ARQUIVOS } from "@app/servidor/arquivos";
import { criarCancelamentoDeEmail } from "@app/servidor/email";
import { type Ambiente, abrirAmbiente, ORIGEM, type Pessoa } from "@app/testes/ambiente";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTA, MODULOS, montagem } from "../servidor/montagem.ts";
import { CAMINHOS_DA_AUTORIZACAO } from "../servidor/oauth.ts";
import { PaginaPublica } from "../telas/conheca/pagina-publica.tsx";

let cookie: string | null = null;
vi.mock("next/headers", () => ({
  headers: async () => new Headers(cookie ? { cookie } : {}),
}));

vi.mock("next/server.js", async (original) => ({
  ...(await original<typeof import("next/server.js")>()),
  // O pedido é exercitado no processo, e a prova aciona o executor montado explicitamente.
  after: vi.fn(),
}));

const PUBLICAS: Record<string, string> = {
  "/conheca": "é a página pública",
  "/privacidade": "política de privacidade, que se lê sem conta",
  "/privacidade/[versao]": "versões publicadas da política",
  "/termos": "termos de uso, que se leem sem conta",
  "/termos/[versao]": "versões publicadas dos termos",
  "/contato": "por onde pedir sobre os próprios dados",
  "/situacao": "quem não consegue entrar precisa saber o que está fora; não lê dado de conta",
  "/entrar": "é a entrada",
  "/criar-conta": "é o cadastro, atrás do interruptor",
  "/recuperar-senha": "a pessoa que perdeu a senha precisa pedir um link sem sessão",
  "/nova-senha": "o link permite abrir o formulário sem sessão",
  "/confirmar-email": "mostra a orientação do link sem dados de conta",
  "/recuperar-conta": "mostra as escolhas sem ler dados da conta anterior",
  "/cancelar-avisos": "formulário do link de e-mail, sem dados da conta",
  "/api/cancelar-avisos": "o código autoriza cancelar o canal sem sessão",
  "/api/comecar-outra-conta": "exige a prova de posse e cria outra identidade",
  "/api/confirmar-email": "retorna a mesma recusa para link inválido ou sem sessão",
  "/api/reenviar-confirmacao": "não envia nem expõe dados sem sessão",
  "/api/trocar-email": "não altera endereço sem sessão e senha",
  "/api/recuperar-senha": "solicita o link com resposta igual para qualquer endereço",
  "/api/conferir-recuperacao": "confere só a validade do link que a pessoa já recebeu",
  "/api/nova-senha": "o link de uso único autoriza definir a senha sem sessão",
  "/api/operacao": "fechada com 404 até existir credencial própria de operação",
  "/api/operacao/vivo": "sonda pública sem segredo; revela apenas se o serviço está no ar ou fora",
  "/api/operacao/diagnostico":
    "sem segredo de sessão; recebe eventos filtrados com origem e cotas verificadas",
  "/api/entrar": "abre a sessão",
  "/api/aplicativo/entrada": "o app pergunta, antes de qualquer conta, se há cadastro e os textos",
  "/api/aplicativo/entrar": "é a entrada do app: senha e código, sem sessão",
  "/api/aplicativo/criar-conta": "é o cadastro do app, com as travas do cadastro do site",
  "/api/aplicativo/recuperar-senha": "pede o link com resposta igual para qualquer endereço",
  "/api/conta": "cria a conta e abre a sessão",
  "/api/saude":
    "diz só a versão no ar, para quem publica e vigia; o banco fica em /api/saude/banco",
  "/oauth/aceite": "exige pedido assinado e sessão, que a biblioteca confere",
  "/oauth/entrada": "é a entrada de quem chega por outro aplicativo",
  "/oauth/oauth2/authorize": "só encaminha para a entrada ou para a tela de autorização",
  "/oauth/oauth2/token": "troca de código, sem cookie",
  "/oauth/aparelho/encerrar":
    "exige o acesso do Mac ou Timbro, sem cookie, e encerra só a ligação dele",
  "/oauth/.well-known/oauth-authorization-server": "metadados públicos",
};

const NAO_ENCONTRADAS = ["/api", "/api/[...caminho]"];

/** A volta do provedor é navegação: leva a uma tela, em vez de responder em JSON. */
const VOLTAS = ["/api/conexoes/[servico]/retorno", "/api/conexoes/google/seletor/retorno"];

/** Quem chama é outro serviço, sem sessão de pessoa: a prova é outra, e cookie não vale nada. */
const DE_FORA: Record<string, string> = {
  "/api/webhooks/clickup/[canal]": "é o ClickUp que chama, e a prova é a assinatura (ADR 0107)",
  "/api/mcp": "é o agente de fora que chama, e a prova é o acesso dele (ADR 0125)",
};

const ARQUIVOS = import.meta.glob<Record<string, unknown>>("../app/**/{page,route}.{ts,tsx}");

const enderecoDe = (arquivo: string) =>
  arquivo.replace("../app", "").replace(/\/(page|route)\.tsx?$/, "") || "/";

const ARQUIVO_SINTETICO = "0190c3f4-7b1a-7000-8000-000000000001";
const EXPORTACAO = "/api/v1/exportacao";
const PARTE_SINTETICA = `${EXPORTACAO}/${ARQUIVO_SINTETICO}/1`;
const POR_CAMINHO: Record<string, readonly string[]> = {
  "/api/v1/exportacao/[[...parte]]": [EXPORTACAO, PARTE_SINTETICA],
  "/oauth/[...caminho]": CAMINHOS_DA_AUTORIZACAO,
  "/api/v1/timbro/[...caminho]": CAMINHOS_DO_TIMBRO.map((prefixo) =>
    prefixo.endsWith("/account") || prefixo.endsWith("/occurrences")
      ? prefixo
      : `${prefixo}/${ARQUIVO_SINTETICO}`,
  ),
  "/api/v1/arquivos/[...caminho]": CAMINHOS_DE_ARQUIVOS.map((caminho) =>
    caminho.replace("[id]", ARQUIVO_SINTETICO),
  ),
};

// A rota que atende vários caminhos entra um a um, pela lista que ela mesma obedece.
const rotas = Object.entries(ARQUIVOS).flatMap(([arquivo, carregar]) => {
  const endereco = enderecoDe(arquivo);
  const enderecos = POR_CAMINHO[endereco] ?? [endereco];
  return enderecos.map((cada) => ({ endereco: cada, arquivo, carregar }));
});
const privadas = rotas.filter(
  ({ endereco }) =>
    !Object.hasOwn(PUBLICAS, endereco) &&
    !Object.hasOwn(DE_FORA, endereco) &&
    !NAO_ENCONTRADAS.includes(endereco),
);

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
  const { host, port, user, database } = ambiente.configuracao("app_service");
  vi.stubEnv("BANCO_SERVICO_URL", `postgresql://${user}@${host}:${port}/${database}`);
  vi.stubEnv("SESSAO_SEGREDO", ambiente.fontes.chave);
  vi.stubEnv("RECIBO_CHAVE", ambiente.fontes.chave);
  vi.stubEnv("CRON_SECRET", ambiente.fontes.chave);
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

const SEM_SESSAO = [
  ["sem cookie", null],
  ["com cookie inventado", "better-auth.session_token=inventado.assinatura"],
] as const;

it("a descoberta enxerga as rotas, e a lista de públicas não tem sobra", () => {
  const enderecos = rotas.map(({ endereco }) => endereco);
  expect(enderecos).toEqual(expect.arrayContaining(["/", "/api/v1/comandos", "/oauth/aceite"]));
  expect(Object.keys(PUBLICAS).filter((publica) => !enderecos.includes(publica))).toEqual([]);
  expect(Object.keys(DE_FORA).filter((livre) => !enderecos.includes(livre))).toEqual([]);
  expect(NAO_ENCONTRADAS.filter((endereco) => !enderecos.includes(endereco))).toEqual([]);
});

describe.each(SEM_SESSAO)("%s", (_caso, valor) => {
  it("o link de cancelamento não revela dados da pessoa", async () => {
    cookie = valor;
    const pessoa = await ambiente.pessoa();
    const [usuario] = await ambiente.comoAdmin<{ name: string; email: string }>(
      'SELECT name, email FROM identity."user" WHERE id = $1',
      [pessoa.titular],
    );
    if (!usuario) throw new Error("Pessoa sintética ausente.");
    const titulo = "Tarefa particular sintética";
    expect(
      (
        await pessoa.comando("criarTarefa", {
          changes: {
            title: { next: titulo },
            description: { next: "" },
            due_on: { next: null },
          },
        })
      ).corpo.receipt.result,
    ).toBe("applied");
    const codigo = criarCancelamentoDeEmail(`1:${"a".repeat(43)}`).emitir(
      pessoa.titular,
      "contaapagar",
    );
    const { default: Pagina } = await import("../app/cancelar-avisos/page.tsx");
    const html = renderToStaticMarkup(await Pagina({ searchParams: Promise.resolve({ codigo }) }));
    expect(html).toContain("Cancelar avisos por e-mail");
    for (const dado of [usuario.name, usuario.email, titulo, pessoa.titular]) {
      expect(html).not.toContain(dado);
    }
  });

  // A raiz tem dois rostos: o Painel com sessão, a página pública sem ela.
  it("a raiz mostra a página pública, sem conta nem dado", async () => {
    cookie = valor;
    const raiz = ARQUIVOS["../app/page.tsx"];
    if (!raiz) throw new Error("A raiz sumiu.");
    const { default: Pagina } = (await raiz()) as {
      default: () => Promise<{ type: unknown; props: object }>;
    };

    const tela = await Pagina();

    expect(tela.type).toBe(PaginaPublica);
    expect(tela.props).toEqual({});
  });

  const telas = privadas.filter(
    ({ endereco, arquivo }) => endereco !== "/" && arquivo.endsWith("page.tsx"),
  );
  it.each(telas)("a tela $endereco leva à entrada sem montar nada", async ({ carregar }) => {
    cookie = valor;
    const { default: Pagina } = (await carregar()) as {
      default: (props: { params: Promise<{ destino: string[] }> }) => Promise<unknown>;
    };

    await expect(
      Pagina({ params: Promise.resolve({ destino: ["tarefas"] }) }),
    ).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;[^;]*;\/entrar;/),
    });
  });

  it.each(privadas.filter(({ arquivo }) => arquivo.endsWith("route.ts")))(
    "a rota $endereco recusa todos os métodos",
    async ({ endereco, carregar }) => {
      const rota = await carregar();
      const metodos = ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((metodo) => metodo in rota);
      expect(metodos).not.toEqual([]);
      for (const metodo of metodos) {
        const tratar = rota[metodo] as (pedido: Request, contexto: object) => Promise<Response>;
        const resposta = await tratar(
          new Request(`${ORIGEM}${endereco.replace("[nome]", "tarefasDeHoje")}`, {
            method: metodo,
            headers: {
              origin: ORIGEM,
              "content-type": "application/json",
              ...(valor && { cookie: valor }),
            },
          }),
          { params: Promise.resolve({ nome: "tarefasDeHoje" }) },
        );
        // A consulta registrada só aceita GET; os outros métodos não chegam a executar uma consulta.
        if (VOLTAS.includes(endereco) && metodo === "GET") {
          expect(resposta.status).toBe(303);
          expect(resposta.headers.get("location")).toBe(new URL("/entrar", ORIGEM).href);
          expect(await resposta.text()).toBe("");
          continue;
        }
        const metodoInexistente =
          (endereco === "/api/v1/consultas/[nome]" || endereco === PARTE_SINTETICA) &&
          metodo !== "GET";
        expect([metodo, resposta.status]).toEqual([metodo, metodoInexistente ? 404 : 401]);
        const corpo = await resposta.text();
        if (corpo) expect(JSON.parse(corpo)).not.toHaveProperty("data");
      }
    },
  );

  it.each(rotas.filter(({ endereco }) => NAO_ENCONTRADAS.includes(endereco)))(
    "a rota desconhecida $endereco responde 404 sem dados nem endereço",
    async ({ endereco, carregar }) => {
      const rota = await carregar();
      for (const metodo of ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
        const tratar = rota[metodo] as (pedido: Request) => Promise<Response>;
        expect(tratar).toBeTypeOf("function");
        const caminho = endereco.replace("[...caminho]", "caminho-sintetico");
        const resposta = await tratar(
          new Request(`${ORIGEM}${caminho}`, {
            method: metodo,
            headers: valor ? { cookie: valor } : {},
          }),
        );
        expect(resposta.status).toBe(404);
        expect(resposta.headers.get("cache-control")).toBe("no-store");
        const corpo = await resposta.text();
        expect(corpo).not.toContain("caminho-sintetico");
        expect(JSON.parse(corpo)).not.toHaveProperty("data");
      }
    },
  );

  const consultas = MODULOS.flatMap((modulo) =>
    Object.entries(modulo.consultas).map(
      ([nome, consulta]) => [nome, consulta.entradaNoCorpo ? "POST" : "GET"] as const,
    ),
  );
  it.each(consultas)("a consulta %s recusa", async (nome, method) => {
    const resposta = await ambiente.api.tratar(
      new Request(`${ORIGEM}/api/v1/consultas/${nome}`, {
        method,
        headers: valor ? { cookie: valor } : {},
      }),
    );

    expect(resposta.status).toBe(401);
    expect(await resposta.json()).not.toHaveProperty("data");
  });
});

// Canal desconhecido e assinatura errada são provados em `clickup-avisos.banco.test.ts`.
it.each(rotas.filter(({ endereco }) => Object.hasOwn(DE_FORA, endereco)))(
  "a rota de fora $endereco responde igual com e sem sessão, sem corpo",
  async ({ endereco, carregar }) => {
    const { POST } = (await carregar()) as {
      POST: (pedido: Request, contexto: object) => Promise<Response>;
    };
    const pessoa = await ambiente.pessoa();
    const canal = ambiente.novoId();
    const chamar = async (cabecalhos: Record<string, string>) => {
      const resposta = await POST(
        new Request(`${ORIGEM}${endereco.replace("[canal]", canal)}`, {
          method: "POST",
          headers: cabecalhos,
          body: "{}",
        }),
        { params: Promise.resolve({ canal }) },
      );
      return [resposta.status, await resposta.text()];
    };

    const sem = await chamar({});

    // Sem o provedor ligado, a rota não existe (404); ligado, o canal inventado é recusado (401).
    expect([401, 404]).toContain(sem[0]);
    expect(sem[1]).toBe("");
    expect(await chamar({ origin: ORIGEM, ...pessoa.cabecalhos })).toEqual(sem);
  },
);

it("o MCP sem credencial responde 401 e diz onde pedir o acesso", async () => {
  const rota = (await ARQUIVOS["../app/api/mcp/route.ts"]?.()) as Record<
    string,
    (pedido: Request) => Promise<Response>
  >;
  for (const method of ["GET", "POST", "DELETE"]) {
    const resposta = await rota[method]?.(new Request(`${ORIGEM}/api/mcp`, { method }));
    expect([method, resposta?.status, resposta?.headers.get("www-authenticate")]).toEqual([
      method,
      401,
      `Bearer resource_metadata="${ORIGEM}/.well-known/oauth-protected-resource/api/mcp"`,
    ]);
  }
});

/**
 * A trava do aceite (ADR 0026) nas mesmas rotas: tela ou rota nova com sessão já nasce presa, e
 * só sai quem entrar aqui, com o motivo.
 */
const { "/oauth/aceite": _presaPelaTrava, ...PUBLICAS_SEM_TRAVA } = PUBLICAS;
const SEM_TRAVA: Record<string, string> = {
  ...PUBLICAS_SEM_TRAVA,
  ...DE_FORA,
  "/oauth/entrada": "só abre a sessão: a tela seguinte é a de autorização, que é presa",
  "/oauth/oauth2/authorize": "não mostra nada da pessoa: encaminha para a tela presa",
  "/oauth/oauth2/token": "troca e renovação seguem, e o token só recebe aceite_pendente",
  "/aceite": "é a tela do aceite",
  "/aceite/baixar-dados": "permite à pessoa abrir a sua cópia enquanto decide sobre o texto",
  [EXPORTACAO]: "permite à pessoa pedir e consultar a sua cópia com aceite pendente",
  [PARTE_SINTETICA]: "permite à pessoa baixar a sua própria parte com aceite pendente",
  "/conta-suspensa":
    "quem pediu a exclusão desiste sem aceitar texto novo; sem pedido, manda ao início, que é preso",
  "/api/aceite": "é onde se aceita",
  "/api/sair": "quem não aceita precisa conseguir sair",
  "/api/trabalhos": "é do agendador, sem sessão de pessoa",
  "/api/saude/banco": "é de quem publica e vigia: pede o segredo de saúde e não lê dado de pessoa",
};
// Endereço desconhecido responde 404 a qualquer um: não há o que prender.
const travadas = rotas.filter(
  ({ endereco }) => !Object.hasOwn(SEM_TRAVA, endereco) && !NAO_ENCONTRADAS.includes(endereco),
);

describe("com sessão e texto por aceitar", () => {
  let pessoa: Pessoa;
  // Uma por caso: rota solta que encerre a sessão não esconde o resultado das seguintes.
  beforeEach(async () => {
    pessoa = await ambiente.pessoa();
  });

  it("o recebimento verifica o aceite antes de validar o corpo", async () => {
    const rota = privadas.find(({ endereco }) => endereco === "/api/v1/sync/recebimento");
    if (!rota) throw new Error("Rota de recebimento ausente.");
    const { POST } = (await rota.carregar()) as { POST: (pedido: Request) => Promise<Response> };
    for (const corpo of [
      "{}",
      "{",
      JSON.stringify({ contract: "sync/v1", request_id: ambiente.novoId(), cursor: null }),
    ]) {
      const resposta = await POST(
        new Request(`${ORIGEM}/api/v1/sync/recebimento`, {
          method: "POST",
          headers: { origin: ORIGEM, "content-type": "application/json", ...pessoa.cabecalhos },
          body: corpo,
        }),
      );
      expect(resposta.status).toBe(403);
      expect(await resposta.json()).toMatchObject({ error: { code: "aceite_pendente" } });
    }
  });

  it("quem pediu a exclusão vê a tela e desiste sem aceitar o texto novo", async () => {
    await ambiente.comoAdmin(
      `UPDATE accounts SET deletion_requested_at = now(), deletion_due_at = now() + interval '7 days'
       WHERE owner_id = $1`,
      [pessoa.titular],
    );
    cookie = pessoa.cookie;
    const carregar = (endereco: string) => {
      const rota = privadas.find((r) => r.endereco === endereco);
      if (!rota) throw new Error(`Rota ausente: ${endereco}.`);
      return rota.carregar();
    };
    const { default: Pagina } = (await carregar("/conta-suspensa")) as {
      default: () => Promise<{ props: { conta: string } }>;
    };
    expect((await Pagina()).props.conta).toBe(pessoa.titular);

    const { DELETE } = (await carregar("/api/exclusao")) as {
      DELETE: (pedido: Request) => Promise<Response>;
    };
    const resposta = await DELETE(
      new Request(`${ORIGEM}/api/exclusao`, {
        method: "DELETE",
        headers: { origin: ORIGEM, ...pessoa.cabecalhos },
      }),
    );
    expect(resposta.status).toBe(200);
    expect(
      await ambiente.comoAdmin(
        "SELECT deletion_requested_at AS em FROM accounts WHERE owner_id = $1",
        [pessoa.titular],
      ),
    ).toEqual([{ em: null }]);
  });

  it("a lista de exceções da trava não tem sobra", () => {
    const enderecos = rotas.map(({ endereco }) => endereco);
    expect(Object.keys(SEM_TRAVA).filter((livre) => !enderecos.includes(livre))).toEqual([]);
  });

  it("abre a tela de baixar dados do titular mesmo com aceite pendente", async () => {
    cookie = pessoa.cookie;
    const rota = privadas.find(({ endereco }) => endereco === "/aceite/baixar-dados");
    if (!rota) throw new Error("Tela da cópia ausente do registro de rotas privadas.");
    const { default: Pagina } = (await rota.carregar()) as {
      default: () => Promise<{ type: unknown }>;
    };
    expect((await Pagina()).type).toBe("main");
  });

  it("pede, consulta e baixa uma parte real com aceite pendente, sempre pelo titular", async () => {
    const email = `${ambiente.novoId()}@exemplo.invalid`;
    const senha = "Frase sintética para a prova da cópia";
    const titular = await ambiente.identidade.criarAcesso({
      nome: "Pessoa sintética",
      email,
      senha,
    });
    await ambiente.banco.comoPessoa(titular, (banco) =>
      CONTA.criar(banco, { titular, fuso: fuso("America/Sao_Paulo") }, ambiente.relogio.agora()),
    );
    const sessao = await ambiente.identidade.entrar({ email, senha });
    const cabecalhos = { cookie: sessao, "x-app-account": titular };
    const rota = privadas.find(({ endereco }) => endereco === EXPORTACAO);
    if (!rota) throw new Error("API da cópia ausente do registro de rotas privadas.");
    const { GET, POST } = (await rota.carregar()) as {
      GET: (pedido: Request) => Promise<Response>;
      POST: (pedido: Request) => Promise<Response>;
    };
    const pedido = await POST(
      new Request(`${ORIGEM}${EXPORTACAO}`, {
        method: "POST",
        headers: { ...cabecalhos, origin: ORIGEM, "content-type": "application/json" },
        body: JSON.stringify({ password: senha }),
      }),
    );
    expect(pedido.status).toBe(200);
    expect(await pedido.json()).toMatchObject({ data: { status: "preparing" } });
    await montagem().executor.executar();

    const resposta = await GET(new Request(`${ORIGEM}${EXPORTACAO}`, { headers: cabecalhos }));
    expect(resposta.status).toBe(200);
    const { data } = (await resposta.json()) as {
      data: { status: string; parts: { url: string }[] };
    };
    expect(data.status).toBe("ready");
    const parte = data.parts[0]?.url;
    if (!parte) throw new Error("A parte da cópia sintética está ausente.");
    const arquivo = await GET(new Request(`${ORIGEM}${parte}`, { headers: cabecalhos }));
    expect(arquivo.status).toBe(200);
    expect(arquivo.headers.get("content-type")).toBe("application/x-tar");
    await arquivo.arrayBuffer();
    expect(
      (await GET(new Request(`${ORIGEM}${parte}`, { headers: pessoa.cabecalhos }))).status,
    ).toBe(404);
  });

  it.each(travadas.filter(({ arquivo }) => arquivo.endsWith("page.tsx")))(
    "a tela $endereco leva ao aceite",
    async ({ carregar }) => {
      cookie = pessoa.cookie;
      const { default: Pagina } = (await carregar()) as {
        default: (props: object) => Promise<unknown>;
      };
      const props = {
        params: Promise.resolve({ destino: ["ajustes"] }),
        searchParams: Promise.resolve({}),
      };

      await expect((async () => Pagina(props))()).rejects.toMatchObject({
        digest: expect.stringMatching(/^NEXT_REDIRECT;[^;]*;\/aceite;/),
      });
    },
  );

  // Rota que confere o pedido antes da conta responde 400 aqui: dê a ela um pedido completo.
  it.each(travadas.filter(({ arquivo }) => arquivo.endsWith("route.ts")))(
    "a rota $endereco responde aceite_pendente em todos os métodos",
    async ({ endereco, carregar }) => {
      const rota = await carregar();
      for (const metodo of ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((m) => m in rota)) {
        const tratar = rota[metodo] as (pedido: Request, contexto: object) => Promise<Response>;
        const corpo =
          endereco === "/api/v1/comandos"
            ? pessoa.envelope("criarTarefa", {
                changes: {
                  title: { next: "Sintética" },
                  description: { next: "" },
                  due_on: { next: null },
                },
              })
            : // Pedido completo: campo que falta seria recusado antes de a conta ser lida.
              {
                operation_id: ambiente.novoId(),
                id: ambiente.novoId(),
                version_id: ambiente.novoId(),
                purpose: "sem-finalidade",
                name: "sintetico.pdf",
                size: 1,
                sha256: "0".repeat(64),
              };
        const resposta = await tratar(
          new Request(`${ORIGEM}${endereco.replace("[nome]", "tarefasDeHoje")}`, {
            method: metodo,
            headers: { origin: ORIGEM, "content-type": "application/json", ...pessoa.cabecalhos },
            ...(metodo !== "GET" && { body: JSON.stringify(corpo) }),
          }),
          { params: Promise.resolve({ nome: "tarefasDeHoje" }) },
        );
        // A autorização é uma tela: leva ao aceite, em vez de responder em JSON.
        if (endereco === "/oauth/aceite") {
          expect([metodo, resposta.status]).toEqual([metodo, 303]);
          expect(resposta.headers.get("location")).toMatch(/^\/aceite\?voltar=/);
          continue;
        }
        if (VOLTAS.includes(endereco) && metodo === "GET") {
          expect(resposta.status).toBe(303);
          expect(resposta.headers.get("location")).toBe(new URL("/aceite", ORIGEM).href);
          expect(await resposta.text()).toBe("");
          continue;
        }
        // Método que o caminho não tem não executa nada, com ou sem aceite.
        const postDeArquivo = /\/arquivos\/(pedir|finalizar|leituras)$/.test(endereco);
        const inexistente =
          (endereco === "/api/v1/consultas/[nome]" && metodo !== "GET") ||
          (endereco.startsWith("/api/v1/arquivos/") &&
            metodo !== (postDeArquivo ? "POST" : "GET"));
        if (inexistente) {
          expect([metodo, resposta.status]).toEqual([metodo, 404]);
          continue;
        }
        // Desistir não depende de aceitar texto novo: sem pedido em aberto, não há o que desistir.
        if (endereco === "/api/exclusao" && metodo === "DELETE") {
          expect([metodo, resposta.status]).toEqual([metodo, 409]);
          continue;
        }
        expect([metodo, resposta.status, await resposta.json()]).toMatchObject([
          metodo,
          403,
          endereco.startsWith("/api/v1/timbro/")
            ? { code: "aceite_pendente" }
            : { error: { code: "aceite_pendente" } },
        ]);
      }
    },
  );
});
