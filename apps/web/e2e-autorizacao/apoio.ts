/**
 * O serviço dos testes de navegador: a rota de `/oauth` atrás de um servidor HTTP mínimo, sem o
 * Next, contra o Postgres desta cópia, e um cliente nativo escutando no loopback.
 *
 * Um por processo, e não um por arquivo: como em produção, a rota guarda a identidade e a origem
 * com que ligou.
 */
import { createHash, randomBytes } from "node:crypto";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Id } from "@app/base/identificadores";
import { instante } from "@app/base/tempo";
import { aceitar } from "@app/conta/servidor";
import { criarBanco } from "@app/servidor/banco";
import { criarIdentidade } from "@app/servidor/identidade";
import { test as base, type Page } from "@playwright/test";
import { GET, POST } from "../app/oauth/[...caminho]/route.ts";
import { exigidos } from "../legal/textos.ts";

export { expect } from "@playwright/test";

export const ESQUEMA = "app.exemplo:/retorno";
const VERIFICADOR = "x".repeat(64);

interface Servico {
  /** Retorno cadastrado de cada cliente. */
  retornos: { loopback: string; ipv6: string; esquema: string };
  /** O que chegou ao cliente nativo. */
  recebidos: URL[];
  /** Para onde o serviço mandou o navegador. */
  destinos: string[];
  /** As políticas de segurança de conteúdo que saíram nas respostas. */
  politicas: string[];
  aprovacoes(cliente: keyof Servico["retornos"]): Promise<number>;
  /** Pede autorização sem sessão, entra na conta e devolve a resposta da tela de aceite. */
  chegarAoAceite(
    page: Page,
    cliente: keyof Servico["retornos"],
  ): ReturnType<Page["waitForResponse"]>;
}

async function ligar(desfazer: (() => unknown)[]): Promise<Servico> {
  const {
    host,
    porta,
    senha: senhaDoBanco,
    banco: nome,
  } = JSON.parse(process.env.BANCO_DO_NAVEGADOR ?? "null");
  const endereco = `postgresql://app_service:${senhaDoBanco}@${host}:${porta}/${nome}`;
  const banco = criarBanco({ connectionString: endereco });
  desfazer.push(() => banco.fechar());

  async function ouvir(tratar: RequestListener, ip: string) {
    const servidor: Server = createServer(tratar);
    await new Promise<void>((pronto) => servidor.listen(0, ip, pronto));
    desfazer.push(() => {
      servidor.closeAllConnections();
      servidor.close();
    });
    return (servidor.address() as AddressInfo).port;
  }

  let origem = "";
  const recebidos: URL[] = [];
  const destinos: string[] = [];
  const politicas: string[] = [];
  origem = `http://127.0.0.1:${await ouvir(async (entrada, saida) => {
    const partes: Buffer[] = [];
    for await (const parte of entrada) partes.push(parte as Buffer);
    const pedido = new Request(new URL(entrada.url ?? "/", origem), {
      method: entrada.method ?? "GET",
      headers: entrada.headers as Record<string, string>,
      body: partes.length ? Buffer.concat(partes) : null,
    });
    const resposta = await (entrada.method === "POST" ? POST : GET)(pedido);
    const destino = resposta.headers.get("location");
    if (destino) destinos.push(destino);
    const politica = resposta.headers.get("content-security-policy");
    if (politica) politicas.push(politica);
    for (const [cabecalho, valor] of resposta.headers) saida.setHeader(cabecalho, valor);
    const cookies = resposta.headers.getSetCookie();
    if (cookies.length) saida.setHeader("set-cookie", cookies);
    saida.writeHead(resposta.status);
    saida.end(Buffer.from(await resposta.arrayBuffer()));
  }, "127.0.0.1")}`;

  const segredo = randomBytes(32).toString("hex");
  Object.assign(process.env, {
    BANCO_SERVICO_URL: endereco,
    SESSAO_SEGREDO: segredo,
    RECIBO_CHAVE: randomBytes(32).toString("hex"),
    APP_ORIGEM: origem,
  });

  // A base é uma só para todos os processos: cada um tem a própria conta e os próprios clientes.
  const marca = randomBytes(4).toString("hex");
  const email = `retorno-${marca}@exemplo.invalid`;
  const senha = randomBytes(12).toString("hex");
  const identidade = criarIdentidade({ conexoes: banco.conexoes, segredo, origem });
  const titular = await identidade.criarAcesso({ nome: "Pessoa Sintética", email, senha });
  // Conta com os textos aceitos: sem eles, a tela de autorização leva antes ao aceite.
  await aceitar(banco, titular as Id, exigidos(), {
    fuso: "America/Sao_Paulo",
    agora: instante(new Date().toISOString()),
  });

  const cliente: RequestListener = (entrada, saida) => {
    const chegou = new URL(entrada.url ?? "/", "http://cliente.invalid");
    if (chegou.pathname === "/retorno") recebidos.push(chegou);
    saida.end("recebido");
  };
  const retornos = {
    loopback: `http://127.0.0.1:${await ouvir(cliente, "127.0.0.1")}/retorno`,
    ipv6: `http://[::1]:${await ouvir(cliente, "::1")}/retorno`,
    esquema: ESQUEMA,
  };
  for (const [apelido, cadastrado] of [
    ["loopback", "http://127.0.0.1/retorno"],
    ["ipv6", "http://[::1]/retorno"],
    ["esquema", ESQUEMA],
  ]) {
    const id = `${apelido}-${marca}`;
    await banco.conexoes.query(
      `INSERT INTO identity."oauthClient" ("clientId", "name", "redirectUris", "tokenEndpointAuthMethod", "grantTypes", "responseTypes", "requirePKCE", "applicationType") VALUES ($1, $1, $2::jsonb, 'none', '["authorization_code"]'::jsonb, '["code"]'::jsonb, true, 'native')`,
      [id, JSON.stringify([cadastrado])],
    );
    await banco.conexoes.query(
      "INSERT INTO identity.authorized_client (owner_id, client_id, channel) VALUES ($1, $2, 'mac')",
      [titular, id],
    );
    await banco.conexoes.query(
      "INSERT INTO identity.client_capability (owner_id, client_id, capability) VALUES ($1, $2, 'anotacoes.ler')",
      [titular, id],
    );
  }

  return {
    retornos,
    recebidos,
    destinos,
    politicas,
    async aprovacoes(apelido) {
      const { rows } = await banco.conexoes.query(
        "SELECT count(*)::int AS total FROM identity.approved_client_capability WHERE client_id = $1",
        [`${apelido}-${marca}`],
      );
      return rows[0].total;
    },
    async chegarAoAceite(page, apelido) {
      const pedido = new URLSearchParams({
        response_type: "code",
        client_id: `${apelido}-${marca}`,
        redirect_uri: retornos[apelido],
        scope: "openid",
        state: "estado-do-cliente",
        code_challenge: createHash("sha256").update(VERIFICADOR).digest("base64url"),
        code_challenge_method: "S256",
      });
      await page.goto(`${origem}/oauth/oauth2/authorize?${pedido}`);
      await page.getByLabel("E-mail").fill(email);
      await page.getByLabel("Senha").fill(senha);
      const resposta = page.waitForResponse((r) => new URL(r.url()).pathname === "/oauth/aceite");
      await page.getByRole("button", { name: "Entrar" }).click();
      return resposta;
    },
  };
}

export const test = base.extend<{ semRestos: undefined }, { servico: Servico }>({
  servico: [
    // biome-ignore lint/correctness/noEmptyPattern: o Playwright exige o padrão vazio.
    async ({}, usar) => {
      const desfazer: (() => unknown)[] = [];
      try {
        await usar(await ligar(desfazer));
      } finally {
        for (const passo of desfazer.reverse()) await passo();
      }
    },
    { scope: "worker" },
  ],
  semRestos: [
    async ({ servico }, usar) => {
      servico.recebidos.length = 0;
      servico.destinos.length = 0;
      servico.politicas.length = 0;
      await usar(undefined);
    },
    { auto: true },
  ],
});
