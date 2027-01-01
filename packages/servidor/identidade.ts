/**
 * Porta de identidade. A biblioteca de login fica atrás dela, com as tabelas em um esquema
 * que o papel da pessoa não alcança.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { type Id, identificador } from "@app/base/identificadores";
import type { Relogio } from "@app/base/relogio";
import type { Instante } from "@app/base/tempo";
import { oauthProvider, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { APIError, type BetterAuthOptions, betterAuth } from "better-auth";
import { getCookies, getSessionCookie } from "better-auth/cookies";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { jwt } from "better-auth/plugins";
import { serializeSignedCookie } from "better-call";
import { Kysely, PostgresDialect, sql } from "kysely";
import type { Pool } from "pg";
import {
  apagarCopiasAnteriores,
  apresentacao,
  CAMPOS_DO_APARELHO,
  DIAS_SEM_CONTATO,
  encerrarAparelho,
  encerrarAparelhoDoAcesso,
  encerrarAparelhos,
  JANELA_DE_REPETICAO_S,
  marcarContato,
  registrarAparelho,
} from "./lib/aparelhos.ts";
import {
  AGENTES,
  APLICATIVOS,
  agente,
  aplicativo,
  type CapacidadeDoAplicativo,
} from "./lib/aplicativos.ts";
import { confirmacaoDeEmail } from "./lib/confirmacao-de-email.ts";
import { descreverFalha } from "./lib/diagnostico.ts";
import { disputaDeEndereco } from "./lib/disputa-de-endereco.ts";
import { bancoComProvaDaSenha, comProvaDaSenha, verificarSenha } from "./lib/entrada-com-senha.ts";
import { eraDeContaExcluida } from "./lib/exclusao-de-identidade.ts";
import {
  navegadorDoCookie,
  resumoAntigoDoNavegador,
  resumoDoNavegador,
} from "./lib/navegador-rascunho.ts";
import { trocarChaveDoNavegador } from "./lib/rascunhos-sessao.ts";
import { Recusa } from "./lib/recusa.ts";
import { senhasDeAcesso } from "./lib/senhas-de-acesso.ts";
import { trocaDeEmail } from "./lib/troca-de-email.ts";
import type { Canal, Transacao } from "./modulo.ts";

export { DIAS_SEM_CONTATO } from "./lib/aparelhos.ts";
export { AGENTES, agente, type CapacidadeDoAplicativo } from "./lib/aplicativos.ts";

export interface Sessao {
  titular: Id;
  canal: Canal;
  cliente: string;
  /** Identificador opaco e estável durante a sessão, sem expor a credencial. */
  sessao?: string;
  capacidades: "todas" | ReadonlySet<string>;
  /**
   * Sessão de primeira parte: o cookie da web ou um app instalado da lista fechada, com aparelho
   * vivo. É o que uma operação só do aplicativo exige. A pessoa não concede isso no aceite.
   */
  doAplicativo: boolean;
  /** Cliente nativo delegado, sem acesso de primeira parte. */
  nativoDelegado?: boolean;
  /** Identificador do aparelho autenticado; não vem do pedido nem segue à tela. */
  aparelho?: string;
  /** Identificador interno da sessão web, nunca entregue à tela. */
  idDaSessao?: string;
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
   * Com renovação, um uso atual estende a sessão no banco. A pintura consulta sem mudar
   * o prazo, porque o proxy já registra o uso na navegação.
   */
  sessaoDe(
    pedido: Request,
    agora: Instante,
    /** `deAgente`: só o servidor MCP pede, e aí só o acesso de um agente de fora vale. */
    opcoes?: { renovar?: boolean; deAgente?: boolean },
  ): Promise<Sessao | null>;
  /** O derivado fica só no serviço e é reconferido na transação da escrita. */
  verificarSenhaDaConta?(titular: Id, senha: string): Promise<string | null>;
}

/** A leitura lenta não conserva uma autorização que mudou durante o envio. */
export async function lerComSessao<T>(
  sessao: Sessao,
  relogio: Relogio,
  ler: () => Promise<T>,
  consultar: (agora: Instante) => Promise<Sessao | null>,
  inicio: Instante,
): Promise<{ corpo: T; sessao: Sessao }> {
  const corpo = await ler();
  const agora = relogio.agora();
  const demora = Date.parse(agora) - Date.parse(inicio);
  if (demora >= 0 && demora <= 1000) return { corpo, sessao };
  const atual = await consultar(agora);
  if (!atual || atual.titular !== sessao.titular || atual.cliente !== sessao.cliente)
    throw new Recusa("sem_sessao");
  return { corpo, sessao: atual };
}

const tokenDoPedido = (pedido: Request) =>
  pedido.headers.has("cookie")
    ? undefined
    : /^Bearer ([A-Za-z0-9_-]+)$/i.exec(pedido.headers.get("authorization") ?? "")?.[1];

const resumoDe = (valor: string) => createHash("sha256").update(valor).digest("base64url");

/** Identifica a sessão para sua reconferência dentro da transação, sem guardar o token. */
export function vinculoDaSessaoParaGravacao(pedido: Request, sessao: Sessao) {
  if (sessao.canal === "web" && sessao.idDaSessao)
    return { sessaoWeb: sessao.idDaSessao, tokenHash: null, cliente: null, aparelho: null };
  const token = tokenDoPedido(pedido);
  if (sessao.canal !== "mac" || !sessao.doAplicativo || !sessao.aparelho || !token) return null;
  return {
    sessaoWeb: null,
    tokenHash: resumoDe(token),
    cliente: sessao.cliente,
    aparelho: sessao.aparelho,
  };
}

export class IdentidadeOcupada extends Error {}

/** Revalida um cliente ligado à sessão do navegador e mantém as linhas vivas até gravar. */
export async function conferirClienteNaTransacao(
  banco: Transacao,
  pedido: Request,
  sessao: Pick<Sessao, "titular" | "cliente" | "canal" | "nativoDelegado">,
  capacidade: string,
  agora: Instante,
): Promise<"sem_sessao" | "sem_permissao" | null> {
  const token = tokenDoPedido(pedido);
  if (!token || aplicativo(sessao.cliente)) return "sem_sessao";

  // A identidade é privada do papel do serviço. A transação conserva os bloqueios
  // depois de voltar ao papel da pessoa, antes de ter acesso à escrita do produto.
  await sql`SET LOCAL ROLE NONE`.execute(banco);
  try {
    const credencial = sessao.nativoDelegado
      ? await sql`
      SELECT 1
      FROM identity."oauthAccessToken" t
      JOIN identity."oauthClient" c ON c."clientId" = t."clientId"
      JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
      JOIN identity.authorization_code_grant g ON g.code_hash = t."authorizationCodeId"
        AND g.owner_id = a.owner_id AND g.client_id = a.client_id AND g.generation = a.generation
      JOIN identity.device d ON d.owner_id = g.owner_id AND d.client_id = g.client_id
        AND d.id = g.device_id AND d.generation = g.device_generation
      WHERE t.token = ${resumoDe(token)} AND a.owner_id = ${sessao.titular} AND a.client_id = ${sessao.cliente}
        AND t."expiresAt" > ${agora} AND t.revoked IS NULL AND a.revoked_at IS NULL
        AND g.ended_at IS NULL AND d.ended_at IS NULL
        AND d.last_contact_at > ${agora}::timestamptz - make_interval(days => ${DIAS_SEM_CONTATO})
        AND NOT coalesce(c.disabled, false) AND a.channel = ${sessao.canal}
      FOR SHARE OF t, c, a, g, d NOWAIT
    `.execute(banco)
      : await sql`
      SELECT 1
      FROM identity."oauthAccessToken" t
      JOIN identity."oauthClient" c ON c."clientId" = t."clientId"
      JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
      JOIN identity.authorization_code_grant g
        ON g.code_hash = t."authorizationCodeId" AND g.owner_id = a.owner_id
        AND g.client_id = a.client_id AND g.generation = a.generation
      JOIN identity."session" s ON s.id = t."sessionId" AND s."userId" = t."userId"
      WHERE t.token = ${resumoDe(token)} AND a.owner_id = ${sessao.titular} AND a.client_id = ${sessao.cliente}
        AND t."expiresAt" > ${agora} AND s."expiresAt" > ${agora}
        AND t.revoked IS NULL AND a.revoked_at IS NULL AND NOT coalesce(c.disabled, false)
        AND a.channel = ${sessao.canal}
      FOR SHARE OF t, c, a, g, s NOWAIT
    `.execute(banco);

    const permissoes = credencial.rows.length
      ? await sql`
        SELECT 1 FROM identity.client_capability p
        JOIN identity.approved_client_capability v USING (owner_id, client_id, capability)
        WHERE p.owner_id = ${sessao.titular} AND p.client_id = ${sessao.cliente}
          AND p.capability = ${capacidade}
        FOR SHARE OF p, v NOWAIT
      `.execute(banco)
      : null;
    await sql`SET LOCAL ROLE app_person`.execute(banco);
    if (!permissoes) return "sem_sessao";
    return permissoes.rows.length ? null : "sem_permissao";
  } catch (erro) {
    // As operações de identidade chegam às linhas em ordens diferentes. A
    // publicação devolve todos os bloqueios antes de tentar de novo.
    if ((erro as { code?: string } | null)?.code === "55P03") throw new IdentidadeOcupada();
    throw erro;
  }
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
  /**
   * Marca a sessão que a entrada do aplicativo acabou de abrir: ela vence com o código, e
   * apagá-la não tranca o Cofre da pessoa.
   */
  marcarEntradaDoAplicativo(cookies: readonly string[]): Promise<void>;
  /**
   * O código de uso único do aplicativo da lista, para uma sessão que acabou de conferir a senha
   * dentro dele (ADR 0141). A senha digitada no próprio app é o aceite: não há tela no meio. A
   * troca do código segue igual, com o verificador que só o app tem.
   */
  codigoDoAplicativo(dados: {
    cookies: readonly string[];
    cliente: string;
    retorno: string;
    desafioDoCodigo: string;
    /** Os cabeçalhos de quem chamou, de onde sai só o endereço de rede. */
    rede: Headers;
  }): Promise<string>;
  /** Nulo quando o e-mail e a senha não conferem. */
  abrirSessao(dados: { email: string; senha: string }): Promise<SessaoAberta | null>;
  /** Devolve a prova interna para ser reconferida na transação; nunca sai do serviço. */
  provarSenha(
    pedido: Request,
    titular: Id,
    senha: string,
  ): Promise<{ derivado: string; sessao: string; email: string } | null>;
  provarSessao(pedido: Request, titular: Id): Promise<string | null>;
  /** Confere a senha do cookie, sem renovar nem abrir sessão. Falso indica senha incorreta. */
  confirmarSenha(pedido: Request, senha: string): Promise<boolean>;
  /** Encerra a sessão do cookie. Devolve os `Set-Cookie` que o apagam no navegador. */
  sair(pedido: Request): Promise<string[]>;
  /** Só para dados sintéticos. */
  criarAcesso(dados: { nome: string; email: string; senha: string }): Promise<Id>;
  /** Devolve o cabeçalho `cookie` de uma sessão nova. */
  entrar(dados: { email: string; senha: string }): Promise<string>;
  senhas: Omit<ReturnType<typeof senhasDeAcesso>, "trocarSenha"> & {
    trocarSenha(
      pedido: Request,
      dados: { senhaAtual: string; senha: string; agora: Instante },
      validar: (email: string) => string | null,
    ): ReturnType<ReturnType<typeof senhasDeAcesso>["trocarSenha"]>;
  };
  confirmacaoDeEmail: ReturnType<typeof confirmacaoDeEmail>;
  trocarEmail: ReturnType<typeof trocaDeEmail>;
  disputa: {
    emitir: ReturnType<typeof disputaDeEndereco>["emitir"];
    comecarOutra(
      dados: { token: string; nome: string; senha: string; agora: Instante },
      validar: (email: string) => string | null,
    ): ReturnType<ReturnType<typeof disputaDeEndereco>["comecarOutra"]>;
  };
  aparelhos: {
    /** Recusa o próximo pedido dele. Falso: a conta não tem este aparelho ativo. */
    encerrar(titular: Id, cliente: string, aparelho: string): Promise<boolean>;
    /** Todos os da conta, e o código ainda não trocado. Devolve quantos estavam ativos. */
    encerrarTodos(titular: Id): Promise<number>;
  };
}

const RECUSAS_DA_CONFIRMACAO = {
  sem_sessao: "Entre de novo para continuar.",
  canal_nao_permitido: "Confirme a senha pelo navegador.",
  senha_longa: "A senha ultrapassa o limite permitido.",
  limite: "Muitas tentativas. Aguarde e tente novamente.",
  indisponivel: "Não foi possível conferir a senha agora. Tente de novo.",
} as const;

export class RecusaDaConfirmacaoDeSenha extends Error {
  readonly codigo: keyof typeof RECUSAS_DA_CONFIRMACAO;

  constructor(codigo: keyof typeof RECUSAS_DA_CONFIRMACAO) {
    super(RECUSAS_DA_CONFIRMACAO[codigo]);
    this.codigo = codigo;
    this.name = "RecusaDaConfirmacaoDeSenha";
  }
}

export interface FontesDaIdentidade {
  conexoes: Pool;
  segredo: string;
  /** Reserva própria da sessão já verificada; nulo quando a credencial precisa aguardar. */
  reservarCredencial?: (
    sessao: string,
  ) => Promise<{ concluir: (correta: boolean) => Promise<void> } | null>;
  limiteDeSenhaAtivo?: () => boolean;
  /** Se a tela de entrada dos aplicativos oferece criar conta. O interruptor é do cadastro. */
  criarContaNaEntrada?: () => boolean;
  /** Endereço público do serviço. */
  origem: string;
  /** O cabeçalho em que a borda entrega o endereço de quem chama (`CABECALHO_DE_REDE`). */
  cabecalhoDeRede?: string | undefined;
  /** A biblioteca liga o limite dela em produção. Só a prova o liga fora de lá; nada o desliga. */
  limiteDaBibliotecaLigado?: boolean;
  /** O que os aplicativos instalados pedem, com o texto da tela de aceite. */
  capacidadesDosAplicativos?: readonly CapacidadeDoAplicativo[] | undefined;
  /** O que se pode dar a um agente de fora; a pessoa escolhe quais, no aceite. */
  capacidadesDosAgentes?: readonly CapacidadeDoAplicativo[] | undefined;
  clientesNativosDelegados?:
    | Readonly<
        Record<
          string,
          {
            tipo: string;
            canal: Canal;
            capacidades: readonly CapacidadeDoAplicativo[];
            naoEnvia: string;
          }
        >
      >
    | undefined;
}

const DIA = 60 * 60 * 24;
/** Quanto vale o código de uso único, em segundos. */
const VALIDADE_DO_CODIGO = 600;
const VALIDADE_DA_SESSAO = 30 * DIA;
// O navegador guarda o identificador emitido na entrada. A validade deslizante de 30 dias é
// controlada no banco, para nenhuma leitura atrasada poder recolocar o cookie de outra conta.
const IDADE_DO_COOKIE = 400 * DIA;
const cookieDeSessao = /^(?:__Secure-)?better-auth[.]session_token=/;

const cookiesDaEntrada = (resposta: Response) =>
  resposta.headers
    .getSetCookie()
    .map((cookie) =>
      cookieDeSessao.test(cookie)
        ? cookie.replace(/; Max-Age=\d+/i, `; Max-Age=${IDADE_DO_COOKIE}`)
        : cookie,
    );

function semCookieDeSessao(resposta: Response) {
  const todos = resposta.headers.getSetCookie();
  if (!todos.some((cookie) => cookieDeSessao.test(cookie))) return resposta;
  const headers = new Headers(resposta.headers);
  headers.delete("set-cookie");
  for (const cookie of todos) {
    if (!cookieDeSessao.test(cookie)) headers.append("set-cookie", cookie);
  }
  return new Response(resposta.body, { status: resposta.status, headers });
}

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

const campoDeRede = (nome: string | undefined) => {
  const campo = nome?.trim() ?? "";
  return /^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(campo) ? campo : undefined;
};

/**
 * A biblioteca conta as tentativas por endereço, e sem ele soma as de todo mundo. Um pedido que o
 * serviço refaz por dentro leva o endereço de quem chamou, só o do cabeçalho configurado e só se
 * for um endereço.
 */
function enderecoDeRede(de: Headers, nome: string | undefined): Record<string, string> {
  const campo = campoDeRede(nome);
  const valor = campo ? de.get(campo)?.trim() : undefined;
  return campo && valor && isIP(valor) ? { [campo]: valor } : {};
}

/** O limite da biblioteca recusou: não é senha errada nem falha do serviço. */
export class LimiteDaBiblioteca extends Error {}

export function opcoesDeLogin({
  conexoes,
  segredo,
  origem,
  cabecalhoDeRede,
  limiteDaBibliotecaLigado,
}: FontesDaIdentidade) {
  const campo = campoDeRede(cabecalhoDeRede);
  const banco = new Kysely<unknown>({ dialect: new PostgresDialect({ pool: conexoes }) });
  return {
    // Sem a transação, uma queda no meio do cadastro deixa o acesso pela metade, e o e-mail sem saída.
    database: bancoComProvaDaSenha(banco),
    secret: segredo,
    baseURL: origem,
    basePath: "/oauth",
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      password: { hash: derivar, verify: verificarSenha },
    },
    // Trinta dias sem uso, como o Mac sem contato.
    session: { expiresIn: VALIDADE_DA_SESSAO, updateAge: DIA },
    advanced: {
      database: { generateId: "uuid" as const },
      ...(campo && { ipAddress: { ipAddressHeaders: [campo] } }),
    },
    ...(limiteDaBibliotecaLigado && { rateLimit: { enabled: true } }),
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
        codeExpiresIn: VALIDADE_DO_CODIGO,
        storeTokens: "hashed",
        refreshTokenReuseInterval: JANELA_DE_REPETICAO_S,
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
  return { titular: identificador(user.id), cookies: cookiesDaEntrada(resposta) };
}

/** Ligações fixas da entrada: nada do pedido pendente segue para o cadastro nem para a recuperação. */
export function ligacoesDaEntrada(pedido: Request, criarConta: boolean) {
  // "origem=app" é o que faz a web mandar voltar ao aplicativo: só o app do Mac.
  const doMac = new URL(pedido.url).searchParams.get("client_id") === "app-mac";
  const criar = criarConta
    ? `<p><a href="/criar-conta${doMac ? "?origem=app" : ""}" rel="noreferrer">Criar conta</a></p>`
    : "";
  return `${criar}<p><a href="/recuperar-senha" rel="noreferrer">Esqueci a senha</a></p>`;
}

/**
 * A sessão apagada entre a leitura e a renovação, por uma saída ou uma troca de senha no mesmo
 * instante, chega da biblioteca como um 401 lançado. É falta de sessão; o resto continua sendo
 * falha, para uma queda do banco não pôr ninguém para fora.
 */
async function semSessaoPerdida<T>(consulta: Promise<T>): Promise<T | null> {
  try {
    return await consulta;
  } catch (erro) {
    if (erro instanceof APIError && erro.status === "UNAUTHORIZED") return null;
    throw erro;
  }
}

export function criarIdentidade(fontes: FontesDaIdentidade): Identidade {
  const opcoes = opcoesDeLogin(fontes);
  const nativoDelegado = (cliente: unknown) =>
    typeof cliente === "string" && Object.hasOwn(fontes.clientesNativosDelegados ?? {}, cliente)
      ? fontes.clientesNativosDelegados?.[cliente]
      : undefined;
  const login = betterAuth(opcoes);
  const cookieDaEntrada = getCookies(opcoes).sessionToken;
  const emitirCookie = (token: string) =>
    serializeSignedCookie(cookieDaEntrada.name, token, fontes.segredo, {
      ...cookieDaEntrada.attributes,
      maxAge: IDADE_DO_COOKIE,
    });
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

  const recusa = (error: string) =>
    Response.json({ error }, { status: 400, headers: { "cache-control": "no-store" } });
  const marcaDeSessao = (via: "web" | "aplicativo", id: string) =>
    createHmac("sha256", fontes.segredo)
      .update(`sessao-privada/v1\n${via}\n`)
      .update(id)
      .digest("base64url");

  async function corpoDoToken(pedido: Request): Promise<Record<string, unknown> | null> {
    const tipo = pedido.headers.get("content-type") ?? "";
    try {
      if (/^application\/x-www-form-urlencoded\b/i.test(tipo)) {
        const corpo = await pedido.clone().formData();
        const unicos = ["grant_type", "refresh_token", "client_id", "code", ...CAMPOS_DO_APARELHO];
        if (unicos.some((chave) => corpo.getAll(chave).length > 1)) return null;
        return Object.fromEntries(corpo);
      }
      if (/^application\/json\b/i.test(tipo)) {
        const corpo: unknown = await pedido.clone().json();
        return corpo !== null && typeof corpo === "object"
          ? (corpo as Record<string, unknown>)
          : null;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * O cliente MCP diz para qual recurso quer o acesso (RFC 8707). Só existe um, e quem o prende é
   * o serviço: a biblioteca não o conhece e o recusaria.
   */
  const recursoDosAgentes = `${fontes.origem}/api/mcp`;
  const recursoErrado = (cliente: unknown, recurso: unknown) =>
    agente(cliente) !== undefined && recurso !== undefined && recurso !== recursoDosAgentes;

  /** O que o cliente diz de si não segue para a biblioteca: o serviço o usa e o esquece. */
  function semAparelho(pedido: Request, corpo: Record<string, unknown>): Request {
    const fora: readonly string[] = agente(corpo.client_id)
      ? [...CAMPOS_DO_APARELHO, "resource"]
      : CAMPOS_DO_APARELHO;
    if (!fora.some((campo) => campo in corpo)) return pedido;
    const resto = Object.fromEntries(
      Object.entries(corpo).filter(([chave]) => !fora.includes(chave)),
    );
    const cabecalhos = new Headers(pedido.headers);
    cabecalhos.delete("content-length");
    const emJson = /^application\/json\b/i.test(cabecalhos.get("content-type") ?? "");
    return new Request(pedido.url, {
      method: "POST",
      headers: cabecalhos,
      body: emJson ? JSON.stringify(resto) : new URLSearchParams(resto as Record<string, string>),
    });
  }

  async function trocarCodigo(
    pedido: Request,
    corpo: Record<string, unknown>,
    agora: Instante,
  ): Promise<Response> {
    const { code: codigo, client_id: cliente } = corpo;
    if (typeof codigo !== "string" || typeof cliente !== "string") return recusa("invalid_request");
    // Antes de qualquer consulta: com o aparelho mal apresentado, o código continua valendo.
    // O agente não diz de qual instalação é: há um aparelho por agente em cada conta.
    const deFora = agente(cliente);
    const aparelho = deFora
      ? { instalacao: cliente, nome: deFora.tipo, versao: "mcp" }
      : aplicativo(cliente) || nativoDelegado(cliente)
        ? apresentacao(corpo)
        : undefined;
    if (aparelho === null) return recusa("invalid_request");
    const concessao = resumoDe(codigo);
    const guardado = await fontes.conexoes.query(
      `SELECT 1 FROM identity.authorization_code_grant g
       JOIN identity.authorized_client a ON a.owner_id = g.owner_id AND a.client_id = g.client_id
       WHERE g.code_hash = $1 AND g.client_id = $2 AND g.generation = a.generation
         AND g.version = a.version AND a.revoked_at IS NULL AND g.ended_at IS NULL`,
      [concessao, cliente],
    );
    if (!guardado.rowCount) return recusa("invalid_grant");
    const resposta = await login.handler(semAparelho(pedido, corpo));
    if (!aparelho || !resposta.ok) return resposta;
    const registrado = await registrarAparelho(fontes.conexoes, {
      ...aparelho,
      concessao,
      cliente,
      agora,
    });
    if (!registrado) return recusa("invalid_grant");
    // Trocado o código, a sessão da entrada do aplicativo não tem mais para que existir. Só ela:
    // a sessão do navegador que autorizou pelo caminho antigo continua.
    // Uma falha aqui não derruba a entrada já feita: a sessão vence sozinha com o código.
    await fontes.conexoes
      .query(
        `DELETE FROM identity."session" WHERE entrada_do_aplicativo AND id IN (
           SELECT "sessionId" FROM identity."oauthRefreshToken" WHERE "authorizationCodeId" = $1)`,
        [concessao],
      )
      .catch((erro: unknown) =>
        console.error(JSON.stringify({ evento: "identidade", falha: descreverFalha(erro) })),
      );
    // O agente não precisa saber o identificador da conta nem o do aparelho dele.
    if (deFora) return resposta;
    const tokens = (await resposta.json()) as Record<string, unknown>;
    const cabecalhos = new Headers(resposta.headers);
    cabecalhos.delete("content-length");
    return Response.json(
      { ...tokens, account: registrado.conta, device_id: registrado.aparelho },
      { status: resposta.status, headers: cabecalhos },
    );
  }

  const contaExcluida = (token: string, agora: Instante) =>
    eraDeContaExcluida(
      (consulta, parametros) => fontes.conexoes.query(consulta, parametros),
      resumoDe(token),
      agora,
    );

  async function renovarAcesso(
    pedido: Request,
    corpo: Record<string, unknown>,
    agora: Instante,
  ): Promise<Response> {
    const { refresh_token: token, client_id: cliente } = corpo;
    if (typeof token !== "string" || typeof cliente !== "string") return recusa("invalid_request");
    const { rows } = await fontes.conexoes.query(
      `SELECT t.id, t.revoked, t."rotationReplayExpiresAt" AS repete_ate,
              t."authorizationCodeId" AS concessao, a.owner_id, a.revoked_at, g.code_hash,
              s.id AS session_id, s."expiresAt" > $3 AS session_active,
              g.device_id, d.id AS aparelho_ativo
         FROM identity."oauthRefreshToken" t
         LEFT JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
         LEFT JOIN identity."session" s ON s.id = t."sessionId" AND s."userId" = t."userId"
         LEFT JOIN identity.authorization_code_grant g ON g.code_hash = t."authorizationCodeId" AND g.owner_id = a.owner_id AND g.client_id = a.client_id AND g.generation = a.generation
         LEFT JOIN identity.device d ON d.owner_id = g.owner_id AND d.client_id = g.client_id AND d.id = g.device_id
               AND d.generation = g.device_generation AND d.ended_at IS NULL
               AND d.last_contact_at > $3::timestamptz - make_interval(days => $4)
        WHERE t.token = $1 AND t."clientId" = $2`,
      [resumoDe(token), cliente, agora, DIAS_SEM_CONTATO],
    );
    const linha = rows[0];
    if (!linha && (await contaExcluida(token, agora))) {
      return Response.json(
        { error: "conta_excluida" },
        { status: 410, headers: { "cache-control": "no-store" } },
      );
    }
    if (!linha?.owner_id) return recusa("invalid_grant");
    const { rows: estados } = await fontes.conexoes.query<{ ativa: boolean }>(
      "SELECT public.conta_ativa_para_renovacao($1::uuid) AS ativa",
      [linha.owner_id],
    );
    if (!estados[0]?.ativa)
      return Response.json(
        { error: "conta_suspensa" },
        { status: 403, headers: { "cache-control": "no-store" } },
      );
    const doAparelho = [aplicativo, nativoDelegado, agente].some((de) => de(cliente));

    // O aplicativo instalado vive pelo aparelho dele; o resto, pela sessão do navegador.
    const vivo = doAparelho ? linha?.aparelho_ativo : linha?.session_id && linha.session_active;
    if (!linha?.owner_id || linha.revoked_at || !linha.code_hash || !vivo)
      return recusa("invalid_grant");
    if (doAparelho && linha.revoked) {
      // Já trocado. A folga vale só enquanto os dois relógios concordam que vale: fora dela a
      // biblioteca derrubaria todos os aparelhos da pessoa, então ela nem é chamada.
      const limite = Math.max(Date.parse(agora), Date.now()) + 1000;
      if (!linha.repete_ate || linha.repete_ate.getTime() < limite) {
        await encerrarAparelho(fontes.conexoes, linha.owner_id, cliente, linha.device_id);
        return recusa("invalid_grant");
      }
    } else if (!linha.revoked) {
      await apagarCopiasAnteriores(fontes.conexoes, linha.concessao, linha.id);
    }
    if (doAparelho)
      await marcarContato(
        fontes.conexoes,
        { titular: linha.owner_id, cliente, id: linha.device_id },
        agora,
      );
    return login.handler(semAparelho(pedido, corpo));
  }

  async function tratarToken(pedido: Request, agora: Instante): Promise<Response> {
    const corpo = await corpoDoToken(pedido);
    if (!corpo) return recusa("invalid_request");
    if (recursoErrado(corpo.client_id, corpo.resource)) return recusa("invalid_target");
    if (corpo.grant_type === "authorization_code") return trocarCodigo(pedido, corpo, agora);
    if (corpo.grant_type === "refresh_token") return renovarAcesso(pedido, corpo, agora);
    return recusa("unsupported_grant_type");
  }

  /**
   * Grava a resposta da pessoa ao pedido, uma vez só, e devolve a concessão como ficou. O
   * aplicativo da lista nasce autorizado aqui, na primeira vez que ela aceita.
   */
  async function responderPedido(dados: {
    titular: string;
    cliente: string;
    pedido: string;
    aceitou: boolean;
    canal: Canal | undefined;
    capacidades: string[];
    vista: { version: number; generation: string } | undefined;
  }): Promise<"respondido" | "mudou" | { version: number; generation: string }> {
    const { titular, cliente, capacidades, canal } = dados;
    const conta = [titular, cliente];
    const conexao = await fontes.conexoes.connect();
    try {
      await conexao.query("BEGIN");
      await conexao.query("SET LOCAL lock_timeout = '5s'");
      await conexao.query("SET LOCAL statement_timeout = '10s'");
      const primeira = await conexao.query(
        `INSERT INTO identity.answered_consent (request_hash, expires_at)
         VALUES ($1, now() + interval '10 minutes') ON CONFLICT DO NOTHING`,
        [resumoDe(dados.pedido)],
      );
      if (!primeira.rowCount) {
        await conexao.query("ROLLBACK");
        return "respondido";
      }
      // Recusar um aplicativo da lista só gasta o pedido: não cria nem muda concessão.
      if (canal && !dados.aceitou) {
        await conexao.query("COMMIT");
        return { version: 0, generation: "" };
      }
      if (canal) {
        await conexao.query(
          `INSERT INTO identity.authorized_client (owner_id, client_id, channel)
           VALUES ($1, $2, $3) ON CONFLICT (owner_id, client_id) DO NOTHING`,
          [...conta, canal],
        );
        await conexao.query(
          `UPDATE identity.authorized_client SET revoked_at = NULL
            WHERE owner_id = $1 AND client_id = $2 AND revoked_at IS NOT NULL`,
          conta,
        );
        await conexao.query(
          `DELETE FROM identity.client_capability
            WHERE owner_id = $1 AND client_id = $2 AND capability <> ALL($3::text[])`,
          [...conta, capacidades],
        );
        await conexao.query(
          `INSERT INTO identity.client_capability (owner_id, client_id, capability)
           SELECT $1, $2, unnest($3::text[]) ON CONFLICT DO NOTHING`,
          [...conta, capacidades],
        );
      }
      const {
        rows: [atual],
      } = await conexao.query<{ version: number; generation: string; revoked_at: Date | null }>(
        "SELECT version, generation, revoked_at FROM identity.authorized_client WHERE owner_id = $1 AND client_id = $2 FOR UPDATE",
        conta,
      );
      const mudou =
        !canal &&
        (atual?.version !== dados.vista?.version || atual?.generation !== dados.vista?.generation);
      if (!atual || atual.revoked_at || mudou) {
        await conexao.query("ROLLBACK");
        return "mudou";
      }
      if (dados.aceitou) {
        await conexao.query(
          "DELETE FROM identity.approved_client_capability WHERE owner_id = $1 AND client_id = $2",
          conta,
        );
        await conexao.query(
          "INSERT INTO identity.approved_client_capability (owner_id, client_id, capability) SELECT $1, $2, unnest($3::text[])",
          [...conta, capacidades],
        );
      }
      await conexao.query("COMMIT");
      return atual;
    } catch (erro) {
      await conexao.query("ROLLBACK");
      throw erro;
    } finally {
      conexao.release();
    }
  }

  /** Devolve o retorno da biblioteca com o código, já preso à concessão; nulo se ela mudou. */
  async function registrarResposta(dados: {
    cabecalhos: Headers;
    titular: string;
    cliente: string;
    consulta: string;
    aceitou: boolean;
    gravada: { version: number; generation: string };
  }): Promise<string | null> {
    const { titular, cliente, aceitou, gravada } = dados;
    const resultado = await login.api.oauth2Consent({
      headers: dados.cabecalhos,
      body: { accept: aceitou, oauth_query: dados.consulta },
    });
    if (!aceitou) return resultado.url;
    const codigo = new URL(resultado.url).searchParams.get("code");
    if (!codigo) throw new Error("Autorização sem código.");
    const registro = await fontes.conexoes.query(
      `INSERT INTO identity.authorization_code_grant (code_hash, owner_id, client_id, generation, version)
       SELECT $1, owner_id, client_id, generation, version FROM identity.authorized_client
       WHERE owner_id = $2 AND client_id = $3 AND generation = $4 AND version = $5 AND revoked_at IS NULL`,
      [resumoDe(codigo), titular, cliente, gravada.generation, gravada.version],
    );
    return registro.rowCount ? resultado.url : null;
  }

  const cabecalhosDaEntrada = (cookies: readonly string[]) =>
    new Headers({
      cookie: cookies.map((cookie) => cookie.split(";", 1)[0]).join("; "),
      origin: fontes.origem,
    });

  /** Sem renovar: a sessão curta seria esticada para trinta dias pela própria leitura. */
  async function sessaoDaEntrada(cabecalhos: Headers) {
    const acesso = await login.api.getSession({
      headers: cabecalhos,
      query: { disableRefresh: true },
    });
    if (!acesso) throw new Error("Sessão da entrada indisponível.");
    return acesso;
  }

  const prenderAoCodigo = (sessao: string) =>
    fontes.conexoes.query(
      `UPDATE identity."session" SET entrada_do_aplicativo = true,
         "expiresAt" = least("expiresAt", clock_timestamp() + make_interval(secs => $2))
       WHERE id = $1`,
      [sessao, VALIDADE_DO_CODIGO],
    );

  const senhas = senhasDeAcesso(fontes.conexoes, VALIDADE_DA_SESSAO, fontes.segredo);
  const disputa = disputaDeEndereco(fontes.conexoes, fontes.segredo, VALIDADE_DA_SESSAO);
  const portas: Identidade = {
    confirmacaoDeEmail: confirmacaoDeEmail(fontes.conexoes, fontes.segredo),
    trocarEmail: trocaDeEmail(fontes.conexoes, fontes.segredo),
    disputa: {
      emitir: disputa.emitir,
      comecarOutra: (dados, validar) => disputa.comecarOutra(dados, validar, emitirCookie),
    },
    senhas: {
      ...senhas,
      async trocarSenha(pedido, dados, validar) {
        if (pedido.headers.has("authorization") || !temCookieDeSessao(pedido.headers.get("cookie")))
          return { situacao: "sem_sessao" };
        const acesso = await login.api.getSession({
          headers: pedido.headers,
          query: { disableRefresh: true },
        });
        if (!acesso || acesso.user.id !== pedido.headers.get("x-app-account"))
          return { situacao: "sem_sessao" };
        const reserva = fontes.reservarCredencial
          ? await fontes.reservarCredencial(acesso.session.id)
          : undefined;
        if (reserva === null) return { situacao: "limite" };
        const resultado = await senhas.trocarSenha(
          { ...dados, titular: acesso.user.id, sessao: acesso.session.id },
          validar,
          emitirCookie,
        );
        await reserva?.concluir(resultado.situacao !== "senha_atual_incorreta");
        return resultado;
      },
    },
    aparelhos: {
      encerrar: (titular, cliente, aparelho) =>
        encerrarAparelho(fontes.conexoes, titular, cliente, aparelho),
      encerrarTodos: (titular) => encerrarAparelhos(fontes.conexoes, titular),
    },
    async tratarAutorizacao(pedido, agora) {
      const url = new URL(pedido.url);
      if (pedido.method === "GET" && url.pathname === "/oauth/oauth2/authorize") {
        const prompts = url.searchParams.getAll("prompt");
        if (prompts.length > 1 || prompts[0]?.split(" ").includes("none"))
          return Response.json({ error: "invalid_request" }, { status: 400 });
        const valores = new Set((prompts[0] ?? "").split(" ").filter(Boolean));
        valores.add("consent");
        url.searchParams.set("prompt", [...valores].join(" "));
        if (agente(url.searchParams.get("client_id"))) {
          const recursos = url.searchParams.getAll("resource");
          if (recursos.some((recurso) => recurso !== recursoDosAgentes))
            return Response.json({ error: "invalid_target" }, { status: 400 });
          url.searchParams.delete("resource");
        }
        pedido = new Request(url, pedido);
      }
      // Ela derrubaria a renovação de todos os aparelhos da pessoa. Quem encerra é `aparelhos`.
      if (url.pathname === "/oauth/oauth2/revoke") return new Response(null, { status: 404 });
      // Só a credencial do Mac ou do cliente de transcrição encerra a própria ligação (ADR 0074).
      if (url.pathname === "/oauth/aparelho/encerrar") {
        if (pedido.method !== "POST") return new Response(null, { status: 404 });
        // O corpo não é lido nem conferido: o Next entrega um fluxo vazio mesmo sem nada na rede.
        const token = tokenDoPedido(pedido);
        const clientes = [
          ...Object.keys(APLICATIVOS),
          ...Object.keys(fontes.clientesNativosDelegados ?? {}),
        ];
        const encerrou =
          token !== undefined &&
          (await encerrarAparelhoDoAcesso(fontes.conexoes, resumoDe(token), agora, clientes));
        return new Response(null, {
          status: encerrou ? 204 : 401,
          headers: { "cache-control": "no-store" },
        });
      }
      if (pedido.method === "POST" && url.pathname === "/oauth/oauth2/token")
        return tratarToken(pedido, agora);
      const resposta =
        url.pathname === "/oauth/sign-in/email"
          ? await comProvaDaSenha(() => login.handler(pedido))
          : await login.handler(pedido);
      return pedido.method === "GET" ? semCookieDeSessao(resposta) : resposta;
    },
    async marcarEntradaDoAplicativo(cookies) {
      const { session } = await sessaoDaEntrada(cabecalhosDaEntrada(cookies));
      await prenderAoCodigo(session.id);
    },
    async codigoDoAplicativo({ cookies, cliente, retorno, desafioDoCodigo, rede }) {
      const app = aplicativo(cliente);
      const capacidades = (fontes.capacidadesDosAplicativos ?? []).map((c) => c.nome).sort();
      if (!app || capacidades.length === 0) throw new Error("Aplicativo não autorizado.");
      const cabecalhos = cabecalhosDaEntrada(cookies);
      const pedido = new URL("/oauth/oauth2/authorize", fontes.origem);
      pedido.search = new URLSearchParams({
        response_type: "code",
        client_id: cliente,
        redirect_uri: retorno,
        scope: "openid offline_access",
        state: randomBytes(32).toString("base64url"),
        code_challenge: desafioDoCodigo,
        code_challenge_method: "S256",
        prompt: "consent",
      }).toString();
      const sessao = await sessaoDaEntrada(cabecalhos);
      // A biblioteca confere o cliente, o retorno e o desafio, e assina o pedido.
      const resposta = await login.handler(
        new Request(pedido, {
          headers: {
            ...Object.fromEntries(cabecalhos),
            ...enderecoDeRede(rede, fontes.cabecalhoDeRede),
          },
        }),
      );
      if (resposta.status === 429) throw new LimiteDaBiblioteca();
      const aceite = new URL(resposta.headers.get("location") ?? "", fontes.origem);
      if (aceite.pathname !== "/oauth/aceite") throw new Error("Autorização recusada.");
      const assinados = new Set(["sig", "ba_param", ...aceite.searchParams.getAll("ba_param")]);
      const consulta = new URLSearchParams(
        [...aceite.searchParams].filter(([chave]) => assinados.has(chave)),
      ).toString();
      const gravada = await responderPedido({
        titular: sessao.user.id,
        cliente,
        pedido: aceite.searchParams.get("sig") ?? "",
        aceitou: true,
        canal: app.canal,
        capacidades,
        vista: undefined,
      });
      if (typeof gravada === "string") throw new Error("A concessão mudou.");
      const destino = await registrarResposta({
        cabecalhos,
        titular: sessao.user.id,
        cliente,
        consulta,
        aceitou: true,
        gravada,
      });
      const codigo = destino && new URL(destino).searchParams.get("code");
      if (!codigo) throw new Error("A concessão mudou.");
      // De novo depois do código: as leituras da biblioteca no caminho podem tê-la renovado.
      await prenderAoCodigo(sessao.session.id);
      return codigo;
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
        const ligacoes = ligacoesDaEntrada(pedido, fontes.criarContaNaEntrada?.() === true);
        return new Response(
          `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Entrar</title><main><h1>Entrar</h1><form method="post"><label>E-mail <input type="email" name="email" autocomplete="username" required></label><label>Senha <input type="password" name="senha" autocomplete="current-password" required></label><button>Entrar</button></form>${ligacoes}</main></html>`,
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
      const resposta = await comProvaDaSenha(() =>
        login.handler(
          new Request(new URL("/oauth/sign-in/email", fontes.origem), {
            method: "POST",
            headers: {
              origin: fontes.origem,
              "content-type": "application/json",
              accept: "application/json",
              ...enderecoDeRede(pedido.headers, fontes.cabecalhoDeRede),
            },
            body: JSON.stringify({
              email,
              password: naFormaGuardada(senha),
              oauth_query: consulta,
            }),
          }),
        ),
      );
      // Recusada pelo limite, a senha nem foi conferida: não pode contar como senha errada.
      if (resposta.status === 429)
        return new Response("Muitas tentativas. Aguarde e tente novamente.", {
          status: 429,
          headers: cabecalhos,
        });
      if (!resposta.ok)
        return new Response("Não foi possível entrar", { status: 401, headers: cabecalhos });
      const resultado = (await resposta.json()) as { url?: unknown };
      if (typeof resultado.url !== "string")
        return new Response("Não foi possível continuar", { status: 400, headers: cabecalhos });
      const destino = new URL(resultado.url, fontes.origem);
      if (destino.origin !== fontes.origem || destino.pathname !== "/oauth/aceite")
        return new Response("Não foi possível continuar", { status: 400, headers: cabecalhos });
      const saida = new Headers({ location: destino.toString(), "cache-control": "no-store" });
      for (const cookie of cookiesDaEntrada(resposta)) saida.append("set-cookie", cookie);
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
      const sessao = await semSessaoPerdida(login.api.getSession({ headers: pedido.headers }));
      if (!sessao) return new Response("Entre na sua conta", { status: 401 });
      const cliente = parametros.get("client_id") ?? "";
      const app = aplicativo(cliente);
      const delegado = nativoDelegado(cliente);
      const deFora = agente(cliente);
      const nativo = app ?? delegado ?? deFora;
      // O que o aplicativo da lista pede vem do serviço; o do outro cliente, da concessão dele.
      const permissoes = await fontes.conexoes.query(
        `SELECT a.version, a.generation, p.capability FROM identity.authorized_client a
         LEFT JOIN identity.client_capability p ON p.owner_id = a.owner_id AND p.client_id = a.client_id
         WHERE a.owner_id = $1 AND a.client_id = $2 AND a.revoked_at IS NULL ORDER BY p.capability`,
        [sessao.user.id, cliente],
      );
      const doServico =
        delegado?.capacidades ??
        (deFora ? fontes.capacidadesDosAgentes : fontes.capacidadesDosAplicativos) ??
        [];
      if (nativo ? doServico.length === 0 : permissoes.rows.length === 0)
        return new Response("Cliente não autorizado", { status: 403 });
      const capacidadesPedidas: string[] = nativo
        ? doServico.map((capacidade) => capacidade.nome).sort()
        : permissoes.rows
            .map((linha) => linha.capability)
            .filter((valor): valor is string => typeof valor === "string");
      const concedida = permissoes.rows[0];
      const assinatura = createHmac("sha256", fontes.segredo)
        .update(
          JSON.stringify([
            sessao.user.id,
            consulta,
            concedida?.generation,
            concedida?.version,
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
        const atual = await login.api.getSession({
          headers: pedido.headers,
          query: { disableRefresh: true, disableCookieCache: true },
        });
        if (!atual || atual.user.id !== sessao.user.id)
          return new Response("Entre na sua conta", { status: 401 });
        const recebida = corpo.get("permissoes_assinatura");
        if (
          typeof recebida !== "string" ||
          !/^[a-f0-9]{64}$/.test(recebida) ||
          !timingSafeEqual(Buffer.from(recebida, "hex"), Buffer.from(assinatura, "hex"))
        )
          return new Response("As capacidades mudaram; revise o pedido", { status: 409 });
        // Nada é respondido nem gravado: sai da sessão do navegador e volta à entrada do mesmo
        // pedido assinado.
        if (corpo.get("outra_conta") === "sim") {
          const volta = new Headers({
            location: `${fontes.origem}/oauth/entrada?${consulta}`,
            "cache-control": "no-store",
          });
          for (const cookie of await portas.sair(pedido)) volta.append("set-cookie", cookie);
          return new Response(null, { status: 303, headers: volta });
        }
        const aceitou = corpo.get("aceitar") === "sim";
        // Do agente, a concessão é o que a pessoa marcou, entre o que foi oferecido.
        const marcadas = new Set(corpo.getAll("capacidade"));
        const concedidas = deFora
          ? capacidadesPedidas.filter((nome) => marcadas.has(nome))
          : capacidadesPedidas;
        if (deFora && aceitou && concedidas.length === 0)
          return new Response("Marque o que o agente pode fazer, ou recuse.", { status: 400 });
        const gravada = await responderPedido({
          titular: sessao.user.id,
          cliente,
          pedido: parametros.get("sig") ?? "",
          aceitou,
          canal: nativo?.canal,
          capacidades: concedidas,
          vista: concedida,
        });
        if (gravada === "respondido")
          return new Response("Este pedido já foi respondido. Volte ao aplicativo.", {
            status: 409,
          });
        if (gravada === "mudou")
          return new Response("As capacidades mudaram; revise o pedido", { status: 409 });
        const destino = await registrarResposta({
          cabecalhos: pedido.headers,
          titular: sessao.user.id,
          cliente,
          consulta,
          aceitou,
          gravada,
        });
        if (!destino) return new Response("A concessão mudou; tente novamente", { status: 409 });
        return Response.redirect(destino, 303);
      }
      if (pedido.method !== "GET") return new Response(null, { status: 405 });
      const escapar = (valor: string) =>
        valor.replace(
          /[&<>"']/g,
          (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
        );
      let quemPede: string;
      if (nativo) {
        quemPede = `<p>${escapar(nativo.tipo)}</p>`;
      } else {
        const informado = await login.api.getOAuthClientPublic({
          headers: pedido.headers,
          query: { client_id: cliente },
        });
        quemPede = `<p>Nome informado pelo cliente: ${escapar(informado.client_name ?? informado.client_id)}. Esse nome não comprova sua identidade.</p>`;
      }
      const conta = escapar(sessao.user.name);
      const separada = await fontes.conexoes.query(
        "SELECT 1 FROM identity.separated_access WHERE user_id = $1",
        [sessao.user.id],
      );
      const email = escapar(separada.rowCount ? "Endereço não informado" : sessao.user.email);
      const acessoPersistente = (parametros.get("scope") ?? "")
        .split(" ")
        .includes("offline_access")
        ? "<p>Este cliente pede para manter o acesso.</p>"
        : "";
      // O Cofre só abre para sessão de primeira parte: a pessoa fica sabendo antes de aceitar.
      const tambemAbre = app
        ? "<p>Ele também abre o Cofre quando a conta tiver acesso a ele.</p>"
        : "";
      const textoDe = (nome: string) =>
        nativo ? (doServico.find((c) => c.nome === nome)?.texto ?? nome) : nome;
      const capacidades = deFora
        ? `<p>Só aceite se você acabou de pedir isso no seu agente. O nome acima não prova quem está pedindo.</p><fieldset><legend>O que ele pode ver e propor</legend>${capacidadesPedidas
            .map(
              (nome) =>
                `<p><label><input type="checkbox" name="capacidade" value="${escapar(nome)}"> ${escapar(textoDe(nome))}</label></p>`,
            )
            .join(
              "",
            )}</fieldset><p>O que o agente ler sai daqui e passa ao serviço dele. Ele não abre o Cofre, não executa nada no seu computador e não confirma nada em seu nome. Você corta o acesso em Ajustes, em Agentes conectados.</p>`
        : `<p>Capacidades: ${escapar(capacidadesPedidas.map(textoDe).join(", "))}</p>`;
      const titulo = nativo ? "Autorizar aplicativo" : "Autorizar cliente";
      const naoEnvia = delegado ? `<p>${escapar(delegado.naoEnvia)}</p>` : "";
      const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>${titulo}</title><main><h1>${titulo}</h1>${quemPede}<p>Conta: ${conta} (${email})</p><form method="post"><input type="hidden" name="permissoes_assinatura" value="${assinatura}"><button name="outra_conta" value="sim">Usar outra conta</button></form>${deFora ? "" : capacidades}${naoEnvia}${tambemAbre}${acessoPersistente}<form method="post"><input type="hidden" name="permissoes_assinatura" value="${assinatura}">${deFora ? capacidades : ""}<button name="aceitar" value="sim">Aceitar</button><button name="aceitar" value="nao">Recusar</button></form></main></html>`;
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
    async sessaoDe(pedido, agora, { renovar = true, deAgente = false } = {}) {
      const autorizacao = pedido.headers.get("authorization");
      const cookie = pedido.headers.has("cookie");
      if (autorizacao && cookie) return null;
      if (autorizacao) {
        const token = tokenDoPedido(pedido);
        if (!token) return null;
        const { rows } = await fontes.conexoes.query(
          `SELECT t."userId", t."clientId", t."refreshId", t."authorizationCodeId" AS concessao,
                  a.channel, d.id AS aparelho,
                  d.last_contact_at <= $2::timestamptz - interval '1 hour' AS contato_antigo,
                  EXISTS (
                    SELECT 1 FROM identity."oauthRefreshToken" r
                     WHERE r.id = t."refreshId" AND r.revoked IS NULL
                  ) AND EXISTS (
                    SELECT 1 FROM identity."oauthRefreshToken" r
                     WHERE r."authorizationCodeId" = t."authorizationCodeId"
                       AND r.revoked IS NOT NULL AND r."rotationReplayResponse" IS NOT NULL
                  ) AS copia_sobrando,
                  COALESCE(array_agg(p.capability) FILTER (WHERE v.capability IS NOT NULL), '{}') AS capabilities
             FROM identity."oauthAccessToken" t
             JOIN identity."oauthClient" c ON c."clientId" = t."clientId"
             JOIN identity.authorized_client a ON a.owner_id = t."userId" AND a.client_id = t."clientId"
             JOIN identity.authorization_code_grant g ON g.code_hash = t."authorizationCodeId" AND g.owner_id = a.owner_id AND g.client_id = a.client_id AND g.generation = a.generation
             LEFT JOIN identity."session" s ON s.id = t."sessionId" AND s."userId" = t."userId" AND s."expiresAt" > $2
             LEFT JOIN identity.device d ON d.owner_id = g.owner_id AND d.client_id = g.client_id AND d.id = g.device_id
                   AND d.generation = g.device_generation AND d.ended_at IS NULL
                   AND d.last_contact_at > public.referencia_atividade(g.owner_id, $2::timestamptz) - make_interval(days => $4)
             LEFT JOIN identity.client_capability p ON p.owner_id = a.owner_id AND p.client_id = a.client_id
             LEFT JOIN identity.approved_client_capability v ON v.owner_id = p.owner_id AND v.client_id = p.client_id AND v.capability = p.capability
            WHERE t.token = $1 AND t."expiresAt" > $2 AND t.revoked IS NULL
              AND COALESCE(c.disabled, false) = false AND a.revoked_at IS NULL
              AND CASE WHEN t."clientId" = ANY($3::text[]) THEN d.id IS NOT NULL ELSE s.id IS NOT NULL END
            GROUP BY t.id, a.channel, d.id, d.last_contact_at`,
          [
            resumoDe(token),
            agora,
            [
              ...Object.keys(APLICATIVOS),
              ...Object.keys(fontes.clientesNativosDelegados ?? {}),
              ...Object.keys(AGENTES),
            ],
            DIAS_SEM_CONTATO,
          ],
        );
        const registro = rows[0];
        // Sem isto o app pediria para entrar de novo e guardaria a cópia de uma conta que acabou.
        if (!registro && (await contaExcluida(token, agora))) throw new Recusa("conta_excluida");
        if (!registro || !["mac", "timbro", "agente"].includes(registro.channel)) return null;
        // O acesso de um agente de fora só abre o servidor MCP: nem a API, nem as páginas.
        if ((agente(registro.clientId) !== undefined) !== deAgente) return null;
        if (registro.copia_sobrando)
          await apagarCopiasAnteriores(fontes.conexoes, registro.concessao, registro.refreshId);
        if (registro.contato_antigo)
          await marcarContato(
            fontes.conexoes,
            { titular: registro.userId, cliente: registro.clientId, id: registro.aparelho },
            agora,
          );
        return {
          titular: identificador(registro.userId),
          canal: registro.channel as Canal,
          cliente: registro.clientId,
          ...(registro.aparelho && { aparelho: registro.aparelho as string }),
          sessao: marcaDeSessao("aplicativo", registro.concessao),
          capacidades: new Set<string>(registro.capabilities),
          // O canal não serve de prova: quem é do aplicativo é o cliente da lista.
          doAplicativo: aplicativo(registro.clientId) !== undefined && registro.aparelho !== null,
          nativoDelegado:
            nativoDelegado(registro.clientId) !== undefined && registro.aparelho !== null,
          ...(registro.aparelho ? { aparelho: String(registro.aparelho) } : {}),
        };
      }
      if (!cookie) return null;
      const response = await semSessaoPerdida(
        login.api.getSession({ headers: pedido.headers, query: { disableRefresh: !renovar } }),
      );
      if (!response) return null;
      return {
        titular: identificador(response.user.id),
        canal: "web",
        cliente: "navegador",
        sessao: marcaDeSessao("web", response.session.id),
        capacidades: "todas",
        doAplicativo: true,
        idDaSessao: response.session.id,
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
      const resposta = await comProvaDaSenha(() =>
        login.api.signInEmail({
          body: { email, password: naFormaGuardada(senha) },
          asResponse: true,
        }),
      );
      if (resposta.status === 400 || resposta.status === 401) return null;
      if (!resposta.ok) throw new Error("Não foi possível entrar.");
      return sessaoAberta(resposta);
    },
    async verificarSenhaDaConta(titular, senha) {
      if (!senha || senha.length > 1024) return null;
      const { rows } = await fontes.conexoes.query<{ password: string }>(
        `SELECT password FROM identity.account
         WHERE "userId" = $1 AND "providerId" = 'credential' AND password IS NOT NULL`,
        [titular],
      );
      const derivado = rows[0]?.password;
      return derivado &&
        (await verifyPassword({ hash: derivado, password: naFormaGuardada(senha) }))
        ? derivado
        : null;
    },
    async provarSessao(pedido, titular) {
      const acesso = await login.api.getSession({
        headers: pedido.headers,
        query: { disableRefresh: true, disableCookieCache: true },
      });
      return acesso?.user.id === titular ? acesso.session.id : null;
    },
    async provarSenha(pedido, titular, senha) {
      const sessao = await portas.provarSessao(pedido, titular);
      if (!sessao) return null;
      const { rows } = await fontes.conexoes.query<{ password: string; email: string }>(
        `SELECT c.password, u.email FROM identity.account c
         JOIN identity."user" u ON u.id = c."userId"
         WHERE c."userId" = $1 AND c."providerId" = 'credential' AND c.password IS NOT NULL`,
        [titular],
      );
      const derivado = rows[0]?.password;
      if (
        !rows[0] ||
        !derivado ||
        !(await verifyPassword({ hash: derivado, password: naFormaGuardada(senha) }))
      )
        return null;
      return { derivado, sessao, email: rows[0].email };
    },
    async confirmarSenha(pedido, digitada) {
      if (pedido.headers.has("authorization"))
        throw new RecusaDaConfirmacaoDeSenha("canal_nao_permitido");
      const cookie = pedido.headers.get("cookie");
      if (!temCookieDeSessao(cookie)) throw new RecusaDaConfirmacaoDeSenha("sem_sessao");

      const senha = naFormaGuardada(digitada);
      let sessaoAusente = false;
      try {
        const { password } = await login.$context;
        if (senha.length > password.config.maxPasswordLength)
          throw new RecusaDaConfirmacaoDeSenha("senha_longa");

        const sessao = {
          headers: new Headers({ cookie }),
          query: { disableRefresh: true, disableCookieCache: true },
        };
        let reserva: { concluir: (correta: boolean) => Promise<void> } | undefined;
        if (fontes.reservarCredencial && (fontes.limiteDeSenhaAtivo?.() ?? true)) {
          const acesso = await login.api.getSession(sessao);
          if (!acesso) throw new RecusaDaConfirmacaoDeSenha("sem_sessao");
          const solicitada = await fontes.reservarCredencial(acesso.session.id);
          if (!solicitada) throw new RecusaDaConfirmacaoDeSenha("limite");
          reserva = solicitada;
        }
        const resposta = await login.api.verifyPassword({
          ...sessao,
          body: { password: senha },
          asResponse: true,
        });
        if (resposta.ok) {
          await reserva?.concluir(true);
          return true;
        }
        if (resposta.status === 400) {
          const dados = (await resposta.json()) as { code?: string };
          if (dados.code === "INVALID_PASSWORD") {
            await reserva?.concluir(false);
            return false;
          }
        }
        // O middleware sensível converge falha na leitura do banco e sessão ausente em 401.
        // A leitura direta preserva a falha do banco, sem renovar a sessão.
        if (resposta.status === 401) sessaoAusente = !(await login.api.getSession(sessao));
      } catch (erro) {
        if (erro instanceof RecusaDaConfirmacaoDeSenha) throw erro;
        throw new RecusaDaConfirmacaoDeSenha("indisponivel");
      }
      throw new RecusaDaConfirmacaoDeSenha(sessaoAusente ? "sem_sessao" : "indisponivel");
    },
    async sair(pedido) {
      const acesso = await login.api.getSession({
        headers: pedido.headers,
        query: { disableRefresh: true },
      });
      if (acesso) {
        const conexao = await fontes.conexoes.connect();
        try {
          await conexao.query("BEGIN");
          const viva = await conexao.query(
            'SELECT 1 FROM identity."session" WHERE id = $1 AND "userId" = $2 AND "expiresAt" > clock_timestamp() FOR UPDATE',
            [acesso.session.id, acesso.user.id],
          );
          if (viva.rowCount) {
            const navegador = navegadorDoCookie(pedido.headers.get("cookie"));
            await trocarChaveDoNavegador(
              conexao,
              acesso.user.id,
              navegador
                ? [resumoDoNavegador(navegador, acesso.user.id), resumoAntigoDoNavegador(navegador)]
                : [],
            );
            await conexao.query('DELETE FROM identity."session" WHERE id = $1 AND "userId" = $2', [
              acesso.session.id,
              acesso.user.id,
            ]);
          }
          await conexao.query("COMMIT");
        } catch (erro) {
          await conexao.query("ROLLBACK");
          throw erro;
        } finally {
          conexao.release();
        }
      }
      // A biblioteca emite a remoção do cookie; a sessão e a chave já mudaram juntas.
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
    async entrar(dados) {
      const sessao = await portas.abrirSessao(dados);
      if (!sessao?.cookies.length) throw new Error("Não foi possível entrar.");
      return sessao.cookies.map((cookie) => cookie.split(";")[0]).join("; ");
    },
  };

  return {
    ...portas,
    tratarAutorizacao: protegida(portas.tratarAutorizacao),
    tratarEntrada: protegida(portas.tratarEntrada),
    tratarAceite: protegida(portas.tratarAceite),
  };
}
