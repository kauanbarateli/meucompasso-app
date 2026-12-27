/**
 * Porta de identidade. A biblioteca de login fica atrás dela, com as tabelas em um esquema
 * que o papel da pessoa não alcança.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { type Id, identificador } from "@app/base/identificadores";
import type { Instante } from "@app/base/tempo";
import { oauthProvider, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { getSessionCookie } from "better-auth/cookies";
import { hashPassword } from "better-auth/crypto";
import { jwt } from "better-auth/plugins";
import { Kysely, PostgresDialect } from "kysely";
import type { Pool } from "pg";
import { descreverFalha } from "./lib/diagnostico.ts";
import type { Canal } from "./modulo.ts";

export interface Sessao {
  titular: Id;
  canal: Canal;
  cliente: string;
  capacidades: "todas" | ReadonlySet<string>;
  /** Cabeçalhos que a resposta precisa levar, como a renovação do cookie. */
  cabecalhos?: Headers;
}

/**
 * Há cookie de sessão no pedido, com ou sem o prefixo de https? Não diz se ele vale. Sem ele,
 * a pessoa é visitante, e quem pergunta não precisa montar o serviço nem abrir o banco.
 */
export function temCookieDeSessao(cookie: string | null): cookie is string {
  return cookie !== null && getSessionCookie(new Headers({ cookie })) !== null;
}

export interface VerificadorDeSessao {
  /**
   * `renovar: false` é para quem não consegue devolver o cookie: renovar ali gastaria a
   * renovação sem o navegador saber, e ele descartaria o cookie no prazo antigo.
   */
  sessaoDe(
    pedido: Request,
    agora: Instante,
    opcoes?: { renovar?: boolean },
  ): Promise<Sessao | null>;
}

export interface SessaoAberta {
  titular: Id;
  /** Os `Set-Cookie` inteiros: HttpOnly, SameSite, Secure e validade saem só daqui. */
  cookies: string[];
}

export interface Identidade extends VerificadorDeSessao {
  tratarAutorizacao(pedido: Request, agora: Instante): Promise<Response>;
  tratarAceite(pedido: Request): Promise<Response>;
  tratarEntrada(pedido: Request): Promise<Response>;
  /**
   * Cria o acesso e abre a sessão. Com o e-mail já em uso, a senha certa só abre a sessão, e a
   * errada devolve nulo. A regra da senha é de quem chama.
   */
  cadastrar(dados: { nome: string; email: string; senha: string }): Promise<SessaoAberta | null>;
  /** Nulo quando o e-mail e a senha não conferem. */
  abrirSessao(dados: { email: string; senha: string }): Promise<SessaoAberta | null>;
  /** Encerra a sessão do cookie. Devolve os `Set-Cookie` que o apagam no navegador. */
  sair(pedido: Request): Promise<string[]>;
  /** Só para dados sintéticos. */
  criarAcesso(dados: { nome: string; email: string; senha: string }): Promise<Id>;
  /** Devolve o cabeçalho `cookie` de uma sessão nova. */
  entrar(dados: { email: string; senha: string }): Promise<string>;
}

export interface FontesDaIdentidade {
  conexoes: Pool;
  segredo: string;
  /** Endereço público do serviço. */
  origem: string;
}

const DIA = 60 * 60 * 24;

/*
 * A biblioteca calcula o derivado da senha dentro da transação do cadastro, com uma conexão presa
 * pelo tempo do cálculo. Ele é feito antes dela, e ela só o recolhe.
 */
const derivadoPronto = new AsyncLocalStorage<{ senha: string; derivado: string }>();

async function derivar(senha: string): Promise<string> {
  const pronto = derivadoPronto.getStore();
  return pronto?.senha === senha ? pronto.derivado : hashPassword(senha);
}

async function comDerivadoPronto<T>(senha: string, criar: () => Promise<T>): Promise<T> {
  return derivadoPronto.run({ senha, derivado: await hashPassword(senha) }, criar);
}

export function opcoesDeLogin({ conexoes, segredo, origem }: FontesDaIdentidade) {
  // biome-ignore lint/suspicious/noExplicitAny: as tabelas são da biblioteca.
  const banco = new Kysely<any>({ dialect: new PostgresDialect({ pool: conexoes }) });
  return {
    // Sem a transação, uma queda no meio do cadastro deixa o acesso pela metade, e o e-mail sem saída.
    database: { db: banco.withSchema("identity"), type: "postgres" as const, transaction: true },
    secret: segredo,
    baseURL: origem,
    basePath: "/oauth",
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      password: { hash: derivar },
    },
    // Trinta dias sem uso, como o Mac sem contato.
    session: { expiresIn: 30 * DIA, updateAge: DIA },
    advanced: { database: { generateId: "uuid" as const } },
    // Nada sai da máquina, e o registro da biblioteca levaria e-mail.
    telemetry: { enabled: false },
    logger: { disabled: true },
    onAPIError: { throw: true },
    disabledPaths: [
      "/token",
      "/sign-up/email",
      "/oauth2/create-client",
      "/admin/oauth2/create-client",
    ],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      oauthProvider({
        loginPage: "/oauth/entrada",
        consentPage: "/oauth/aceite",
        allowDynamicClientRegistration: false,
        storeTokens: "hashed",
        refreshTokenReuseInterval: 0,
        grantTypes: ["authorization_code", "refresh_token"],
        scopes: ["openid", "offline_access"],
      }),
    ],
  } satisfies BetterAuthOptions;
}

/**
 * A biblioteca guarda o derivado da forma NFKC, mas mede o tamanho no texto que recebe. Entregue
 * já nessa forma, a senha que entrou no cadastro entra depois, digitada de um jeito ou de outro.
 */
const naFormaGuardada = (senha: string) => senha.normalize("NFKC");

async function sessaoAberta(resposta: Response): Promise<SessaoAberta> {
  const { user } = (await resposta.json()) as { user: { id: string } };
  return { titular: identificador(user.id), cookies: resposta.headers.getSetCookie() };
}

export function criarIdentidade(fontes: FontesDaIdentidade): Identidade {
  const login = betterAuth(opcoesDeLogin(fontes));
  // Erro inesperado para aqui: o que sobe até o servidor é impresso com o detalhe do banco.
  const protegida =
    <P extends unknown[]>(porta: (...argumentos: P) => Promise<Response>) =>
    (...argumentos: P) =>
      porta(...argumentos).catch((erro: unknown) => {
        console.error(JSON.stringify({ evento: "identidade", falha: descreverFalha(erro) }));
        return Response.json(
          { error: "indisponivel" },
          { status: 500, headers: { "cache-control": "no-store" } },
        );
      });

  const portas: Identidade = {
    async tratarAutorizacao(pedido, agora) {
      const url = new URL(pedido.url);
      if (pedido.method === "GET" && url.pathname === "/oauth/oauth2/authorize") {
        const prompts = url.searchParams.getAll("prompt");
        if (prompts.length > 1 || prompts[0]?.split(" ").includes("none"))
          return Response.json({ error: "invalid_request" }, { status: 400 });
        const valores = new Set((prompts[0] ?? "").split(" ").filter(Boolean));
        valores.add("consent");
        url.searchParams.set("prompt", [...valores].join(" "));
        pedido = new Request(url, pedido);
      }
      if (pedido.method === "POST" && new URL(pedido.url).pathname === "/oauth/oauth2/token") {
        const tipo = pedido.headers.get("content-type") ?? "";
        let grant: unknown;
        let token: unknown;
        let codigo: unknown;
        let cliente: unknown;
        try {
          if (/^application\/x-www-form-urlencoded\b/i.test(tipo)) {
            const corpo = await pedido.clone().formData();
            if (
              ["grant_type", "refresh_token", "client_id", "code"].some(
                (chave) => corpo.getAll(chave).length > 1,
              )
            )
              return Response.json({ error: "invalid_request" }, { status: 400 });
            grant = corpo.get("grant_type");
            token = corpo.get("refresh_token");
            codigo = corpo.get("code");
            cliente = corpo.get("client_id");
          } else if (/^application\/json\b/i.test(tipo)) {
            const corpo = (await pedido.clone().json()) as Record<string, unknown>;
            grant = corpo.grant_type;
            token = corpo.refresh_token;
            codigo = corpo.code;
            cliente = corpo.client_id;
          } else {
            return Response.json({ error: "invalid_request" }, { status: 400 });
          }
        } catch {
          return Response.json({ error: "invalid_request" }, { status: 400 });
        }
        if (grant !== "authorization_code" && grant !== "refresh_token")
          return Response.json(
            { error: "unsupported_grant_type" },
            { status: 400, headers: { "cache-control": "no-store" } },
          );
        if (grant === "authorization_code") {
          if (typeof codigo !== "string" || typeof cliente !== "string")
            return Response.json({ error: "invalid_request" }, { status: 400 });
          const resumo = createHash("sha256").update(codigo).digest("base64url");
          const guardado = await fontes.conexoes.query(
            `SELECT 1 FROM identity.authorization_code_grant g
             JOIN identity.authorized_client a ON a.owner_id = g.owner_id AND a.client_id = g.client_id
             WHERE g.code_hash = $1 AND g.client_id = $2 AND g.generation = a.generation AND g.version = a.version AND a.revoked_at IS NULL`,
            [resumo, cliente],
          );
          if (!guardado.rowCount)
            return Response.json(
              { error: "invalid_grant" },
              { status: 400, headers: { "cache-control": "no-store" } },
            );
        }
        if (grant === "refresh_token" && (typeof token !== "string" || typeof cliente !== "string"))
          return Response.json({ error: "invalid_request" }, { status: 400 });
        if (grant === "refresh_token" && typeof token === "string" && typeof cliente === "string") {
          const resumo = createHash("sha256").update(token).digest("base64url");
          const { rows } = await fontes.conexoes.query(
            `SELECT a.revoked_at, s.id AS session_id, s."expiresAt" > $3 AS session_active, a.owner_id, g.code_hash
               FROM identity."oauthRefreshToken" t
               LEFT JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
               LEFT JOIN identity."session" s ON s.id = t."sessionId" AND s."userId" = t."userId"
               LEFT JOIN identity.authorization_code_grant g ON g.code_hash = t."authorizationCodeId" AND g.owner_id = a.owner_id AND g.client_id = a.client_id AND g.generation = a.generation
              WHERE t.token = $1 AND t."clientId" = $2`,
            [resumo, cliente, agora],
          );
          if (
            !rows.length ||
            !rows[0].owner_id ||
            rows[0].revoked_at ||
            !rows[0].session_id ||
            !rows[0].session_active ||
            !rows[0].code_hash
          )
            return Response.json(
              { error: "invalid_grant" },
              { status: 400, headers: { "cache-control": "no-store" } },
            );
        }
      }
      return login.handler(pedido);
    },
    async tratarEntrada(pedido) {
      const parametros = new URL(pedido.url).searchParams;
      const assinados = new Set(["sig", "ba_param", ...parametros.getAll("ba_param")]);
      const consulta = new URLSearchParams(
        [...parametros].filter(([chave]) => assinados.has(chave)),
      ).toString();
      if (!(await verifyOAuthQueryParams(consulta, fontes.segredo)))
        return new Response("Pedido inválido", { status: 400 });
      const cabecalhos = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      };
      if (pedido.method === "GET") {
        return new Response(
          '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Entrar</title><main><h1>Entrar</h1><form method="post"><label>E-mail <input type="email" name="email" autocomplete="username" required></label><label>Senha <input type="password" name="senha" autocomplete="current-password" required></label><button>Entrar</button></form></main></html>',
          { headers: cabecalhos },
        );
      }
      if (pedido.method !== "POST") return new Response(null, { status: 405 });
      if (pedido.headers.get("origin") !== fontes.origem)
        return new Response("Pedido recusado", { status: 403 });
      let formulario: FormData;
      try {
        formulario = await pedido.formData();
      } catch {
        return new Response("Pedido inválido", { status: 400 });
      }
      const email = formulario.get("email");
      const senha = formulario.get("senha");
      if (typeof email !== "string" || typeof senha !== "string")
        return new Response("Não foi possível entrar", { status: 400 });
      const resposta = await login.handler(
        new Request(new URL("/oauth/sign-in/email", fontes.origem), {
          method: "POST",
          headers: {
            origin: fontes.origem,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({ email, password: naFormaGuardada(senha), oauth_query: consulta }),
        }),
      );
      if (!resposta.ok)
        return new Response("Não foi possível entrar", { status: 401, headers: cabecalhos });
      const resultado = (await resposta.json()) as { url?: unknown };
      if (typeof resultado.url !== "string")
        return new Response("Não foi possível continuar", { status: 400, headers: cabecalhos });
      const destino = new URL(resultado.url, fontes.origem);
      if (destino.origin !== fontes.origem || destino.pathname !== "/oauth/aceite")
        return new Response("Não foi possível continuar", { status: 400, headers: cabecalhos });
      const saida = new Headers({ location: destino.toString(), "cache-control": "no-store" });
      for (const cookie of resposta.headers.getSetCookie()) saida.append("set-cookie", cookie);
      return new Response(null, { status: 303, headers: saida });
    },
    async tratarAceite(pedido) {
      const parametros = new URL(pedido.url).searchParams;
      const assinados = new Set(["sig", "ba_param", ...parametros.getAll("ba_param")]);
      const consulta = new URLSearchParams(
        [...parametros].filter(([chave]) => assinados.has(chave)),
      ).toString();
      if (!(await verifyOAuthQueryParams(consulta, fontes.segredo)))
        return new Response("Pedido inválido", { status: 400 });
      // A consulta é assinada pela biblioteca depois de ela conferir o retorno com o cadastro.
      const retorno = new URL(parametros.get("redirect_uri") ?? "");
      // A política de conteúdo não nomeia endereço IPv6, que vem entre colchetes: o navegador
      // bloquearia o retorno depois de o aceite gravado. Recusar aqui deixa a pessoa ver o motivo.
      if (retorno.hostname.startsWith("["))
        return new Response(
          "Retorno não atendido: endereço IPv6. No próprio computador, use 127.0.0.1",
          { status: 400, headers: { "content-type": "text/plain; charset=utf-8" } },
        );
      const sessao = await login.api.getSession({ headers: pedido.headers });
      if (!sessao) return new Response("Entre na sua conta", { status: 401 });
      const permissoes = await fontes.conexoes.query(
        `SELECT a.version, a.generation, p.capability FROM identity.authorized_client a
         LEFT JOIN identity.client_capability p ON p.owner_id = a.owner_id AND p.client_id = a.client_id
         WHERE a.owner_id = $1 AND a.client_id = $2 AND a.revoked_at IS NULL ORDER BY p.capability`,
        [sessao.user.id, parametros.get("client_id")],
      );
      if (permissoes.rows.length === 0)
        return new Response("Cliente não autorizado", { status: 403 });
      const capacidadesPedidas = permissoes.rows
        .map((linha) => linha.capability)
        .filter((valor): valor is string => typeof valor === "string");
      const assinatura = createHmac("sha256", fontes.segredo)
        .update(
          JSON.stringify([
            sessao.user.id,
            consulta,
            permissoes.rows[0].generation,
            permissoes.rows[0].version,
            capacidadesPedidas,
          ]),
        )
        .digest("hex");
      if (pedido.method === "POST") {
        if (pedido.headers.get("origin") !== fontes.origem)
          return new Response("Pedido recusado", { status: 403 });
        let corpo: FormData;
        try {
          corpo = await pedido.formData();
        } catch {
          return new Response("Pedido inválido", { status: 400 });
        }
        const recebida = corpo.get("permissoes_assinatura");
        if (
          typeof recebida !== "string" ||
          !/^[a-f0-9]{64}$/.test(recebida) ||
          !timingSafeEqual(Buffer.from(recebida, "hex"), Buffer.from(assinatura, "hex"))
        )
          return new Response("As capacidades mudaram; revise o pedido", { status: 409 });
        const conexao = await fontes.conexoes.connect();
        try {
          await conexao.query("BEGIN");
          await conexao.query("SET LOCAL lock_timeout = '5s'");
          await conexao.query("SET LOCAL statement_timeout = '10s'");
          const bloqueio = await conexao.query(
            "SELECT version, generation, revoked_at FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2 FOR UPDATE",
            [sessao.user.id, parametros.get("client_id")],
          );
          if (
            !bloqueio.rows[0] ||
            bloqueio.rows[0].revoked_at ||
            bloqueio.rows[0].version !== permissoes.rows[0].version ||
            bloqueio.rows[0].generation !== permissoes.rows[0].generation
          ) {
            await conexao.query("ROLLBACK");
            return new Response("As capacidades mudaram; revise o pedido", { status: 409 });
          }
          if (corpo.get("aceitar") === "sim") {
            await conexao.query(
              "DELETE FROM identity.approved_client_capability WHERE owner_id = $1 AND client_id = $2",
              [sessao.user.id, parametros.get("client_id")],
            );
            await conexao.query(
              "INSERT INTO identity.approved_client_capability (owner_id, client_id, capability) SELECT $1, $2, unnest($3::text[])",
              [sessao.user.id, parametros.get("client_id"), capacidadesPedidas],
            );
          }
          await conexao.query("COMMIT");
        } catch (erro) {
          await conexao.query("ROLLBACK");
          throw erro;
        } finally {
          conexao.release();
        }
        const resultado = await login.api.oauth2Consent({
          headers: pedido.headers,
          body: { accept: corpo.get("aceitar") === "sim", oauth_query: consulta },
        });
        if (corpo.get("aceitar") === "sim") {
          const codigo = new URL(resultado.url).searchParams.get("code");
          if (!codigo) return new Response("Não foi possível continuar", { status: 400 });
          const resumo = createHash("sha256").update(codigo).digest("base64url");
          const registro = await fontes.conexoes.query(
            `INSERT INTO identity.authorization_code_grant (code_hash, owner_id, client_id, generation, version)
             SELECT $1, owner_id, client_id, generation, version FROM identity.authorized_client
             WHERE owner_id = $2 AND client_id = $3 AND generation = $4 AND version = $5 AND revoked_at IS NULL`,
            [
              resumo,
              sessao.user.id,
              parametros.get("client_id"),
              permissoes.rows[0].generation,
              permissoes.rows[0].version,
            ],
          );
          if (!registro.rowCount)
            return new Response("A concessão mudou; tente novamente", { status: 409 });
        }
        return Response.redirect(resultado.url, 303);
      }
      if (pedido.method !== "GET") return new Response(null, { status: 405 });
      const cliente = await login.api.getOAuthClientPublic({
        headers: pedido.headers,
        query: { client_id: parametros.get("client_id") ?? "" },
      });
      const escapar = (valor: string) =>
        valor.replace(
          /[&<>"']/g,
          (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
        );
      const nome = escapar(cliente.client_name ?? cliente.client_id);
      const conta = escapar(sessao.user.name);
      const email = escapar(sessao.user.email);
      const acessoPersistente = (parametros.get("scope") ?? "")
        .split(" ")
        .includes("offline_access")
        ? "<p>Este cliente pede para manter o acesso.</p>"
        : "";
      const capacidades = escapar(
        permissoes.rows
          .map((linha) => linha.capability)
          .filter(Boolean)
          .join(", "),
      );
      const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Autorizar cliente</title><main><h1>Autorizar cliente</h1><p>Nome informado pelo cliente: ${nome}. Esse nome não comprova sua identidade.</p><p>Conta: ${conta} (${email})</p><p>Capacidades: ${capacidades}</p>${acessoPersistente}<form method="post"><input type="hidden" name="permissoes_assinatura" value="${assinatura}"><button name="aceitar" value="sim">Aceitar</button><button name="aceitar" value="nao">Recusar</button></form></main></html>`;
      // O navegador aplica form-action também ao 303: sem a origem do retorno, ele o bloqueia.
      const origemRetorno = ["http:", "https:"].includes(retorno.protocol)
        ? retorno.origin
        : retorno.protocol;
      return new Response(html, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "content-security-policy": `default-src 'none'; form-action 'self' ${origemRetorno}; base-uri 'none'; frame-ancestors 'none'`,
        },
      });
    },
    async sessaoDe(pedido, agora, { renovar = true } = {}) {
      const autorizacao = pedido.headers.get("authorization");
      const cookie = pedido.headers.has("cookie");
      if (autorizacao && cookie) return null;
      if (autorizacao) {
        const token = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(autorizacao)?.[1];
        if (!token) return null;
        const resumo = createHash("sha256").update(token).digest("base64url");
        const { rows } = await fontes.conexoes.query(
          `SELECT t."userId", t."clientId", a.channel,
                  COALESCE(array_agg(p.capability) FILTER (WHERE v.capability IS NOT NULL), '{}') AS capabilities
             FROM identity."oauthAccessToken" t
             JOIN identity."oauthClient" c ON c."clientId" = t."clientId"
             JOIN identity."session" s ON s.id = t."sessionId" AND s."userId" = t."userId"
             JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
             JOIN identity.authorization_code_grant g ON g.code_hash = t."authorizationCodeId" AND g.owner_id = a.owner_id AND g.client_id = a.client_id AND g.generation = a.generation
             LEFT JOIN identity.client_capability p ON p.owner_id = a.owner_id AND p.client_id = a.client_id
             LEFT JOIN identity.approved_client_capability v ON v.owner_id = p.owner_id AND v.client_id = p.client_id AND v.capability = p.capability
            WHERE t.token = $1 AND t."expiresAt" > $2 AND t.revoked IS NULL
              AND COALESCE(c.disabled, false) = false AND s."expiresAt" > $2 AND a.revoked_at IS NULL
            GROUP BY t."userId", t."clientId", a.channel`,
          [resumo, agora],
        );
        const registro = rows[0];
        if (!registro || !["mac", "timbro", "agente"].includes(registro.channel)) return null;
        return {
          titular: identificador(registro.userId),
          canal: registro.channel as Canal,
          cliente: registro.clientId,
          capacidades: new Set<string>(registro.capabilities),
        };
      }
      if (!cookie) return null;
      const { response, headers } = await login.api.getSession({
        headers: pedido.headers,
        query: { disableRefresh: !renovar },
        returnHeaders: true,
      });
      if (!response) return null;
      return {
        titular: identificador(response.user.id),
        canal: "web",
        cliente: "navegador",
        capacidades: "todas",
        cabecalhos: headers,
      };
    },
    async cadastrar({ nome, email, senha: digitada }) {
      const senha = naFormaGuardada(digitada);
      const criacao = await comDerivadoPronto(senha, () =>
        login.api.signUpEmail({
          body: { name: nome, email, password: senha },
          asResponse: true,
        }),
      );
      if (criacao.ok) return sessaoAberta(criacao);
      // E-mail em uso ou dois envios juntos. Com a senha certa, é o reenvio de quem a criou.
      const mesma = await portas.abrirSessao({ email, senha });
      if (mesma) return mesma;
      const { code } = (await criacao.json().catch(() => ({}))) as { code?: string };
      if (code?.startsWith("USER_ALREADY_EXISTS")) return null;
      throw new Error("Não foi possível criar o acesso.");
    },
    async abrirSessao({ email, senha }) {
      const resposta = await login.api.signInEmail({
        body: { email, password: naFormaGuardada(senha) },
        asResponse: true,
      });
      if (resposta.status === 401) return null;
      if (!resposta.ok) throw new Error("Não foi possível entrar.");
      return sessaoAberta(resposta);
    },
    async sair(pedido) {
      const resposta = await login.api.signOut({ headers: pedido.headers, asResponse: true });
      if (!resposta.ok) throw new Error("Não foi possível sair.");
      return resposta.headers.getSetCookie();
    },
    async criarAcesso({ nome, email, senha: digitada }) {
      const senha = naFormaGuardada(digitada);
      const { user } = await comDerivadoPronto(senha, () =>
        login.api.signUpEmail({ body: { name: nome, email, password: senha } }),
      );
      return identificador(user.id);
    },
    async entrar({ email, senha }) {
      const resposta = await login.api.signInEmail({
        body: { email, password: naFormaGuardada(senha) },
        asResponse: true,
      });
      const cookies = resposta.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
      if (!resposta.ok || !cookies.length) throw new Error("Não foi possível entrar.");
      return cookies.join("; ");
    },
  };

  return {
    ...portas,
    tratarAutorizacao: protegida(portas.tratarAutorizacao),
    tratarEntrada: protegida(portas.tratarEntrada),
    tratarAceite: protegida(portas.tratarAceite),
  };
}
