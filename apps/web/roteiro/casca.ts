/**
 * O que muda de uma casca para a outra no roteiro: como se chega a um Painel vazio e como se
 * provocam as falhas. Os cenários são os mesmos.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fuso, instante, somarDias } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarBanco } from "@app/servidor/banco";
import { criarIdentidade } from "@app/servidor/identidade";
import { exigirBancoLocal } from "@app/testes/banco-local";
import {
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";
import { sql } from "kysely";
import { textosAtuais } from "../legal/textos.ts";
import { type DesfechoDoEnvio, recusaDeProva } from "./envios.ts";
import { COM_DATA_DE_HOJE } from "./relogio-das-capturas.ts";

/** Mantém a página se o navegador perguntar e deixa a prova conferir se isso ocorreu. */
export function ouvirAvisosDeSaida(page: Page) {
  const avisos: string[] = [];
  page.on("dialog", async (aviso) => {
    if (aviso.type() === "beforeunload") avisos.push(aviso.type());
    await aviso.dismiss();
  });
  return avisos;
}

/** Acompanha pedidos desde antes da abertura, inclusive falhas e respostas recusadas. */
export function acompanharPedidosDaApi(page: Page) {
  const pendentes = new Set<Request>();
  const iniciou = (pedido: Request) => {
    if (new URL(pedido.url()).pathname.startsWith("/api/")) {
      pendentes.add(pedido);
    }
  };
  const terminou = (pedido: Request) => pendentes.delete(pedido);
  page.on("request", iniciou);
  page.on("requestfinished", terminou);
  page.on("requestfailed", terminou);
  return {
    aguardar: () => expect.poll(() => pendentes.size).toBe(0),
    ignorar: (pedido: Request) => pendentes.delete(pedido),
    encerrar() {
      page.off("request", iniciou);
      page.off("requestfinished", terminou);
      page.off("requestfailed", terminou);
    },
  };
}

export interface OpcoesDoRoteiro {
  casca: "next" | "memoria";
  /** A casca web ligada ao serviço que envia e-mail, quando o do projeto não envia. */
  servidorComEnvio: string | undefined;
}

export interface Acesso {
  email: string;
  senha: string;
  /** O identificador da conta, que os pedidos da tela levam no cabeçalho. */
  titular: string;
}

function ambiente(nome: string): string {
  const valor = process.env[nome];
  if (!valor) throw new Error(`Falta ${nome}. Rode pelo comando roteiro.`);
  return valor;
}

/** Atravessa a configuração inicial deixando cada etapa para depois, até o primeiro registro. */
export async function passarPelaConfiguracao(pagina: Page) {
  await pagina.getByRole("button", { name: "Vamos começar" }).click();
  const etapa = pagina.locator(".moldura-rotulo");
  const abrir = pagina.getByRole("button", { name: "Abrir meu dia" });
  const adiar = pagina.getByRole("button", {
    name: /^(Usar só o nome|Decidir depois|Configurar o Cofre depois|Agora não|Revisar e começar)$/,
  });
  // Sem serviço para conectar, a etapa das contas só tem "Continuar".
  const semServico = pagina.getByText("Não há serviço para conectar agora.");
  await expect(etapa).toBeVisible();
  for (let passo = 0; passo < 5 && !(await abrir.isVisible()); passo++) {
    const antes = (await etapa.textContent()) ?? "";
    await expect(adiar.or(semServico).first()).toBeVisible();
    await ((await semServico.isVisible())
      ? pagina.getByRole("button", { name: "Continuar", exact: true })
      : adiar.first()
    ).click();
    await expect(etapa).not.toHaveText(antes);
  }
  await abrir.click();
  await expect(
    pagina.getByRole("heading", { name: "O que você quer organizar primeiro?" }),
  ).toBeVisible();
}

/** Conta sintética nova, sem tarefa, no banco descartável desta execução. */
export async function criarConta(
  regiao = "America/Sao_Paulo",
  /** `semAceite` deixa a conta parada na tela do aceite. */
  {
    semAceite = false,
    nome = process.env.CAPTURAS === "1" ? "Pessoa Sintética" : "Clara Sintética",
    /** Deixa a configuração inicial por fazer, como a de quem acaba de se cadastrar. */
    comConfiguracao = false,
  } = {},
): Promise<Acesso> {
  const endereco = ambiente("BANCO_SERVICO_URL");
  exigirBancoLocal(endereco);
  const banco = criarBanco({ connectionString: endereco });
  const identidade = criarIdentidade({
    conexoes: banco.conexoes,
    segredo: ambiente("SESSAO_SEGREDO"),
    origem: ambiente("APP_ORIGEM"),
  });
  try {
    const acesso = {
      email: `${randomBytes(6).toString("hex")}@exemplo.invalid`,
      senha: randomBytes(12).toString("hex"),
    };
    const titular = await identidade.criarAcesso({ ...acesso, nome });
    await banco.comoPessoa(titular, async (transacao) => {
      await contaNoServidor.criar(
        transacao,
        { titular, fuso: fuso(regiao) },
        instante(new Date().toISOString()),
      );
      // Como as contas que já existem, esta não é levada à configuração.
      if (!comConfiguracao)
        await sql`UPDATE account_onboarding SET current_step = 'revisao',
          finished_at = statement_timestamp() WHERE owner_id = ${titular}`.execute(transacao);
    });
    if (!semAceite) await aceitar(banco, titular, textosAtuais());
    return { ...acesso, titular };
  } finally {
    await banco.fechar();
  }
}

/**
 * O código que iria no e-mail de recuperação, emitido pelo caminho do serviço: o link fica preso
 * ao endereço que o pediu, e uma linha gravada à mão no banco não vale.
 */
export async function emitirRecuperacao(email: string): Promise<string> {
  const endereco = ambiente("BANCO_SERVICO_URL");
  exigirBancoLocal(endereco);
  const banco = criarBanco({ connectionString: endereco });
  const identidade = criarIdentidade({
    conexoes: banco.conexoes,
    segredo: ambiente("SESSAO_SEGREDO"),
    origem: ambiente("APP_ORIGEM"),
  });
  try {
    const token = await identidade.senhas.emitirRecuperacao(
      email,
      instante(new Date().toISOString()),
      3600,
    );
    if (!token) throw new Error("A conta sintética não aceitou recuperação.");
    return token;
  } finally {
    await banco.fechar();
  }
}

export async function entrar(page: Page, { email, senha }: Acesso) {
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
}

/** O "Salvo" que a tela mostra. A linha inteira não serve: o texto do leitor continua "Salvo". */
export const notaSalva = (page: Page) =>
  page.locator(".nota-situacao > span:not(.leitor)").filter({ hasText: /^Salvo$/ });

/** O cartão da nota na lista: o botão de opções ao lado dele também leva o título no nome. */
export const cartaoDaNota = (dono: Page | Locator, titulo: string) =>
  dono.getByRole("button", { name: titulo }).and(dono.locator(".notas-cartao"));

/**
 * Fecha a aba como quem fecha sem rede. Ao sair, a tela de Notas ainda tenta gravar o que falta,
 * num pedido que sobrevive à página e passa por fora das rotas do roteiro: sem isto ele chega ao
 * serviço, e não sobra texto que só o rascunho tenha.
 */
export async function fecharSemRede(page: Page) {
  await page.evaluate(() => {
    window.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
  });
  await page.close({ runBeforeUnload: false });
}

export interface Casca {
  /** Chega a um Painel vazio, de uma conta nova no fuso pedido. */
  abrir(regiao?: string): Promise<void>;
  /** O próximo envio é aplicado e a resposta se perde no caminho. */
  perderProximaResposta(): Promise<void>;
  /** Deixa o próximo envio no ar. Quem solta diz o que acontece com ele. */
  segurarEnvio(): Promise<(fim?: DesfechoDoEnvio) => Promise<void>>;
  /**
   * Chamada antes de recarregar: a pergunta pela tarefa de antes fica sem resposta. Devolve quem
   * a responde.
   */
  segurarPergunta(): Promise<() => Promise<void>>;
  /** Segura as prioridades até o roteiro liberar a resposta. */
  segurarSeuDia(): Promise<() => Promise<void>>;
  /** Faz a ação e espera o envio que ela dispara terminar. */
  enviando(acao: () => Promise<void>): Promise<void>;
  /** O que a tela desta conta manda junto do cookie, para pedir à API por fora dela. */
  cabecalhos(): Record<string, string>;
  /** Cria, por fora da tela, uma tarefa de ontem ainda aberta. */
  tarefaDeOntem(titulo: string): Promise<void>;
}

function cascaNext(page: Page): Casca {
  let conta = "";
  const cabecalhos = () => ({ "x-app-account": conta });
  return {
    cabecalhos,
    async abrir(regiao) {
      const acesso = await criarConta(regiao);
      conta = acesso.titular;
      await entrar(page, acesso);
    },
    async perderProximaResposta() {
      await page.route(
        "**/api/v1/comandos",
        async (rota) => {
          // O pedido chega ao serviço e é aplicado; só a resposta não volta.
          await rota.fetch();
          await rota.abort("connectionfailed");
        },
        { times: 1 },
      );
    },
    async segurarPergunta() {
      let soltar = () => {};
      const solta = new Promise<void>((pronto) => {
        soltar = pronto;
      });
      await page.route("**/api/v1/consultas/detalheDaTarefa**", async (rota) => {
        await solta;
        await rota.continue();
      });
      return async () => soltar();
    },
    async segurarSeuDia() {
      let soltar = () => {};
      const solta = new Promise<void>((pronto) => {
        soltar = pronto;
      });
      await page.route("**/api/v1/consultas/tarefasDoSeuDia**", async (rota) => {
        await solta;
        await rota.continue();
      });
      return async () => soltar();
    },
    async segurarEnvio() {
      let soltar: (fim?: DesfechoDoEnvio) => void = () => {};
      const solto = new Promise<DesfechoDoEnvio | undefined>((pronto) => {
        soltar = pronto;
      });
      await page.route(
        "**/api/v1/comandos",
        async (rota) => {
          const fim = await solto;
          if (!fim) return rota.continue();
          if (fim === "recusada") {
            return rota.fulfill({
              json: { receipt: recusaDeProva(rota.request().postDataJSON()) },
            });
          }
          // Sem resposta: o serviço aplica, e ela se perde na volta.
          if (fim === "sem_resposta") await rota.fetch();
          await rota.abort("connectionfailed");
        },
        { times: 1 },
      );
      return async (fim) => soltar(fim);
    },
    async enviando(acao) {
      // Depois do envio a tela lê de novo: é essa leitura que se espera.
      const envio = page.waitForResponse("**/api/v1/comandos");
      await acao();
      await envio;
    },
    async tarefaDeOntem(titulo) {
      const lido = await page.request.get("/api/v1/consultas/tarefasDeHoje", {
        headers: cabecalhos(),
      });
      const { hoje } = (await lido.json()).data;
      const novo = () => crypto.randomUUID();
      const resposta = await page.request.post("/api/v1/comandos", {
        headers: { ...cabecalhos(), origin: ambiente("APP_ORIGEM") },
        data: {
          contract: "sync/v1",
          command: "criarTarefa",
          operation_id: novo(),
          entity_id: novo(),
          observed_version: null,
          after: null,
          changes: {
            title: { next: titulo },
            description: { next: "" },
            due_on: { next: somarDias(hoje, -1) },
          },
          created_at: new Date().toISOString(),
        },
      });
      expect((await resposta.json()).receipt.result).toBe("applied");
    },
  };
}

function cascaEmMemoria(page: Page): Casca {
  return {
    // Em memória não há serviço nem conta.
    cabecalhos: () => ({}),
    async abrir(regiao = "America/Sao_Paulo") {
      await page.goto(`/?fuso=${encodeURIComponent(regiao)}`);
      await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
    },
    async perderProximaResposta() {
      await page.evaluate(() => {
        window.memoria.perderRespostas = 1;
      });
    },
    async segurarPergunta() {
      await page.evaluate(() => sessionStorage.setItem("segurar_pergunta", "sim"));
      return () => page.evaluate(() => window.memoria.responderPerguntas());
    },
    async segurarSeuDia() {
      await page.evaluate(() => sessionStorage.setItem("segurar_seu_dia", "sim"));
      return () => page.evaluate(() => window.memoria.responderSeuDia());
    },
    async segurarEnvio() {
      await page.evaluate(() => {
        window.memoria.segurar = true;
      });
      return async (fim) => {
        // No pacote do Mac a leitura de antes do envio espera o lote. Solto antes de chegar, o
        // envio ficaria preso para sempre.
        await page.waitForFunction(() => !window.memoria.segurar);
        await page.evaluate((como) => window.memoria.soltar(como), fim);
      };
    },
    async enviando(acao) {
      await acao();
    },
    async tarefaDeOntem(titulo) {
      await page.evaluate((texto) => window.memoria.tarefaDeOntem(texto), titulo);
    },
  };
}

/** A hora das respostas acompanha o relógio do navegador, inclusive nas respostas simuladas. */
export async function fixarHoraDasConsultas(contexto: BrowserContext) {
  await contexto.addInitScript(() => {
    const buscar = window.fetch.bind(window);
    window.fetch = async (...argumentos) => {
      const resposta = await buscar(...argumentos);
      const pedido = argumentos[0];
      const url =
        typeof pedido === "string" ? pedido : pedido instanceof URL ? pedido.href : pedido.url;
      if (!url.includes("/api/v1/consultas/")) return resposta;
      const cabecalhos = new Headers(resposta.headers);
      cabecalhos.set("date", new Date().toUTCString());
      return new Proxy(resposta, {
        get(alvo, propriedade) {
          if (propriedade === "headers") return cabecalhos;
          const valor = Reflect.get(alvo, propriedade, alvo);
          return typeof valor === "function" ? valor.bind(alvo) : valor;
        },
      });
    };
  });
}

export const test = base.extend<OpcoesDoRoteiro & { app: Casca }>({
  casca: ["next", { option: true }],
  servidorComEnvio: [undefined, { option: true }],
  page: async ({ page }, usar, info) => {
    await page.clock.setFixedTime(new Date("2027-01-01T15:00:00Z"));
    await fixarHoraDasConsultas(page.context());
    if (process.env.CAPTURAS === "1") {
      info.setTimeout(info.timeout + 180_000);
      await page.addInitScript(() => sessionStorage.setItem("capturas-sinteticas", "1"));
      // Os testes que instalam o relógio precisam fazê-lo antes de qualquer outra operação nele.
      if (process.env.MC30_PERCURSO !== "1" && !process.env[COM_DATA_DE_HOJE]) {
        if (!readFileSync(info.file, "utf8").includes(".clock.install(")) {
          await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
        }
        await fixarHoraDasConsultas(page.context());
      }
    }
    await usar(page);
  },
  app: async ({ page, casca }, usar) => {
    await usar(casca === "next" ? cascaNext(page) : cascaEmMemoria(page));
  },
});
export { expect };

/**
 * `test.use(comEnvio)` nos casos que dependem do e-mail: abre o serviço que o envia, de faz de
 * conta. Sem `servidorComEnvio` no projeto, o servidor de sempre já serve.
 */
export const comEnvio = {
  baseURL: async (
    {
      baseURL,
      servidorComEnvio,
    }: { baseURL: string | undefined; servidorComEnvio: string | undefined },
    usar: (endereco: string | undefined) => Promise<void>,
  ) => usar(servidorComEnvio ?? baseURL),
};

/** A pasta das capturas do motor em uso, para um não gravar por cima do outro. */
export const capturasDoMotor = (pasta: string) =>
  test.info().project.name.endsWith("safari") ? `${pasta}-safari` : pasta;
