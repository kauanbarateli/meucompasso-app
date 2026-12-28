/**
 * A entrada pelo navegador, no app de verdade, contra o serviço de mentira. Só roda com o app de
 * ensaio compilado só com o endereço do serviço (ver o README). O "navegador" é um WebKit
 * descartável deste ensaio: o do dono do computador não é aberto, e o app só anota o endereço.
 * O identificador, a porta e o item do Chaveiro são só daqui.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cp, mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, type Page, webkit } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type App,
  abertos,
  abrir,
  arquivo,
  binario,
  capturar,
  clicar,
  comTexto,
  pausa,
} from "./janela.ts";
import {
  CONTA_A,
  CONTA_B,
  EMAIL_A,
  SENHA_DE_ENSAIO,
  servicoDeMentira,
} from "./servico-de-mentira.ts";

const PASTA = process.env.ENSAIO_DA_ENTRADA ?? "";
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const CAPTURAS = join(RAIZ, "test-results/capturas-mc02-02");
const ID = "br.organizacaopessoal.mac.entrada.ensaio";
const SERVICO_DO_CHAVEIRO = `${ID}.sessao`;
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

/** Só diz se o item existe: os atributos não pedem permissão, e o conteúdo não é lido. */
const temItemNoChaveiro = () =>
  spawnSync("/usr/bin/security", ["find-generic-password", "-s", SERVICO_DO_CHAVEIRO]).status === 0;

describe.skipIf(!PASTA)("entrar no Mac pelo navegador", { timeout: 90_000 }, () => {
  let servico: ReturnType<typeof servicoDeMentira>;
  let navegador: Browser;
  let app: App;
  const instalada = join(PASTA, "Applications");
  /** O que o app escreveu nas saídas, somando as vezes em que foi aberto. */
  let escrito = "";

  /** Copia a versão compilada e a assina com o identificador deste ensaio. */
  async function instalar(versao: "antes" | "depois") {
    await rm(instalada, { recursive: true, force: true });
    await cp(join(PASTA, versao), instalada, { recursive: true, verbatimSymlinks: true });
    const pacote = join(instalada, `${arquivo}.app`);
    const info = join(pacote, "Contents/Info.plist");
    execFileSync("plutil", ["-replace", "CFBundleIdentifier", "-string", ID, info]);
    execFileSync("codesign", [
      ...["--force", "--sign", "-", "--options", "runtime", "--identifier", ID],
      ...["--entitlements", join(RAIZ, "apps/mac/App/entitlements.plist")],
      `-r=designated => identifier "${ID}"`,
      pacote,
    ]);
  }

  beforeAll(async () => {
    await mkdir(CAPTURAS, { recursive: true });
    const { api } = JSON.parse(await readFile(join(PASTA, "conta.json"), "utf8"));
    servico = servicoDeMentira(Number(new URL(api).port));
    await servico.ligar();
    navegador = await webkit.launch();
    await instalar("antes");
  }, 120_000);

  afterAll(async () => {
    for (const processo of abertos) processo.kill();
    await navegador?.close();
    await servico?.desligar();
    execFileSync(binario(instalada), ["--apagar-dados"], { timeout: 20_000 });
    execFileSync(LSREGISTER, ["-u", join(instalada, `${arquivo}.app`)]);
    expect(temItemNoChaveiro(), "o item do ensaio saiu do Chaveiro").toBe(false);
  }, 60_000);

  /** Na janela de abertura e na menor que o app aceita, nos dois temas. */
  async function fotografar(nome: string) {
    for (const [largura, altura, sufixo] of [
      ["900", "600", "-900"],
      ["1280", "820", ""],
    ] as const) {
      await app.ordem({ acao: "tamanho", largura, altura });
      for (const tema of ["claro", "grafite"]) {
        await app.js(
          `document.documentElement.dataset.mcTheme = ${JSON.stringify(tema)}; return true;`,
        );
        // Numa janela que não está repintando, a transição de cor para no meio, e a captura
        // misturaria os dois temas.
        await app.js(`
          getComputedStyle(document.body).color;
          for (const animacao of document.getAnimations()) {
            if (animacao instanceof CSSTransition) animacao.finish();
          }
          return true;
        `);
        await pausa(350);
        capturar(app, join(CAPTURAS, `${nome}-${tema}${sufixo}.png`));
      }
    }
    await app.js(`delete document.documentElement.dataset.mcTheme; return true;`);
  }

  /** Onde o foco está: o título da tela nova, e se o contorno dele aparece. */
  const foco = () =>
    app.js<{ marcado: string; texto: string; aVista: boolean }>(`
      const atual = document.activeElement;
      return {
        marcado: atual.tagName,
        texto: atual.textContent,
        aVista: getComputedStyle(atual).outlineStyle !== "none",
      };
    `);

  /** O foco está no título da tela, sem contorno: ninguém usou o teclado neste ensaio. */
  async function noTitulo(texto: string) {
    await app.ate(titulo(texto));
    expect(await app.ordem({ acao: "comoAtiva" })).toEqual({ feito: true });
    await app.ate(`document.activeElement.matches(":focus-visible")`);
    const lido = await foco();
    expect([lido.marcado, lido.texto, lido.aVista]).toEqual(["H1", texto, false]);
  }

  const titulo = (texto: string) =>
    `[...document.querySelectorAll("h1, h3")].some((h) => h.textContent === ${JSON.stringify(texto)})`;
  const ultimoPedido = async () => (await app.estado()).abertosFora.at(-1) as string;
  /** As portas que o processo do app está ouvindo. */
  const ouvindo = () =>
    spawnSync("/usr/sbin/lsof", ["-nP", "-a", "-p", String(app.processo), "-iTCP", "-sTCP:LISTEN"])
      .stdout.toString()
      .split("\n")
      .slice(1)
      .filter(Boolean)
      .map((linha) => linha.trim().split(/\s+/).at(-2) as string);

  async function noNavegador(endereco: string, fazer: (pagina: Page) => Promise<void>) {
    // Perfil novo e descartável a cada vez.
    const contexto = await navegador.newContext();
    const pagina = await contexto.newPage();
    await pagina.goto(endereco);
    await fazer(pagina);
    await contexto.close();
  }

  const autorizar = async (endereco: string) =>
    noNavegador(endereco, async (pagina) => {
      await pagina.getByRole("link", { name: "Autorizar" }).click();
      await expect.poll(() => pagina.textContent("h1")).toBe("Entrada recebida.");
    });

  async function fechar() {
    escrito += app.escrito();
    await app.fechar();
  }

  it("sem conta, mostra a entrada; cancelar ou fechar o navegador não muda nada", async () => {
    app = await abrir(instalada);
    await noTitulo("Que bom ter você aqui");
    expect(temItemNoChaveiro()).toBe(false);
    expect(ouvindo()).toEqual([]);
    await fotografar("entrada");

    await app.js(clicar("Entrar pelo navegador"));
    await noTitulo("Continue no navegador");
    await fotografar("entrada-esperando");
    const primeiro = await ultimoPedido();
    expect(ouvindo()).toEqual([expect.stringMatching(/^127\.0\.0\.1:\d+$/)]);
    const busca = new URL(primeiro).searchParams;
    expect([...busca.keys()].sort()).toEqual([
      "client_id",
      "code_challenge",
      "code_challenge_method",
      "redirect_uri",
      "response_type",
      "scope",
      "state",
    ]);

    // A pessoa fecha o navegador no meio: a tela continua oferecendo tentar de novo.
    await noNavegador(primeiro, async () => {});
    await app.js(clicar("Tentar de novo"));
    await pausa(500);
    const segundo = await ultimoPedido();
    expect(new URL(segundo).searchParams.get("state")).not.toBe(busca.get("state"));

    // O retorno da tentativa anterior não vale para a nova.
    const antigo = new URL(new URL(segundo).searchParams.get("redirect_uri") as string);
    antigo.searchParams.set("code", "codigo-de-outra-tentativa");
    antigo.searchParams.set("state", busca.get("state") as string);
    expect((await fetch(antigo)).status).toBe(404);
    expect(servico.estado.instalacoes).toEqual([]);

    await app.js(clicar("Cancelar"));
    await app.ate(titulo("Que bom ter você aqui"));
    expect(ouvindo()).toEqual([]);
    await expect(fetch(antigo)).rejects.toThrow();

    await app.js(clicar("Entrar pelo navegador"));
    await app.ate(titulo("Continue no navegador"));
    await noNavegador(await ultimoPedido(), async (pagina) => {
      await pagina.getByRole("link", { name: "Recusar" }).click();
      await expect.poll(() => pagina.textContent("h1")).toBe("Acesso não autorizado.");
    });
    await app.ate(comTexto("Você não autorizou o acesso."));
    await noTitulo("Que bom ter você aqui");
    await fotografar("entrada-recusada");
  });

  it("entra pelo navegador descartável, e o retorno usado não vale de novo", async () => {
    servico.estado.vida = 61;
    await app.js(clicar("Tentar de novo"));
    await app.ate(titulo("Continue no navegador"));
    const pedido = await ultimoPedido();
    let retorno = "";

    await noNavegador(pedido, async (pagina) => {
      const depois: string[] = [];
      pagina.on("request", (ida) => {
        if (retorno) depois.push(ida.url());
        if (ida.url().includes("/retorno?")) retorno = ida.url();
      });
      await pagina.getByRole("link", { name: "Autorizar" }).click();
      await expect.poll(() => pagina.textContent("h1")).toBe("Entrada recebida.");
      // Sem código nem estado no endereço que fica, e nada carregado de fora.
      await expect.poll(() => pagina.url()).toBe(new URL("/retorno", retorno).href);
      expect(depois).toEqual([]);
    });

    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    expect(temItemNoChaveiro()).toBe(true);
    expect(ouvindo()).toEqual([]);
    await expect(fetch(retorno)).rejects.toThrow();
    await fotografar("painel-conectado");
  });

  it("reaberto continua conectado, e renova uma vez só com vários pedidos juntos", async () => {
    await fechar();
    // O acesso guardado passa a estar na folga de renovação.
    await pausa(2_000);
    servico.estado.vida = 3600;
    servico.estado.perderRespostas = 1;
    const antes = servico.estado.renovacoes;

    app = await abrir(instalada);
    await app.ate(comTexto("Nenhuma tarefa para hoje."));

    // A primeira resposta se perdeu: o mesmo pedido foi repetido e recebeu o mesmo par.
    expect(servico.estado.renovacoes - antes).toBe(2);
    expect((await app.estado()).abertosFora).toEqual([]);
    expect(await app.texto()).not.toContain("Pausado");
  });

  it("encerrado com KILL entre receber e gravar, ao reabrir retoma sem pausar", async () => {
    const antes = servico.estado.renovacoes;
    expect(await app.ordem({ acao: "morrerAntesDeGravar" })).toEqual({ feito: true });
    // O acesso deixa de valer: o app renova, recebe o par e é encerrado antes de o gravar.
    servico.recusarOAcesso();
    await app.js(`window.dispatchEvent(new Event("focus")); return true;`);

    expect(await app.fim).toBe("SIGKILL");
    expect(servico.estado.renovacoes - antes).toBe(1);
    abertos.clear();

    app = await abrir(instalada);
    await app.ate(comTexto("Nenhuma tarefa para hoje."));

    // O mesmo pedido, com o token que ficou anotado, recebeu o mesmo par.
    expect(servico.estado.renovacoes - antes).toBe(2);
    expect(await app.texto()).not.toContain("Pausado");
    expect((await app.estado()).abertosFora).toEqual([]);
  });

  it("sem rede diz que está sem internet, e não que o acesso acabou", async () => {
    await servico.desligar();
    await app.js(`window.dispatchEvent(new Event("focus")); return true;`);
    await app.ate(comTexto("Sem internet"));
    expect(await app.texto()).not.toContain("Pausado");
    await servico.ligar();
    await app.menu("Recarregar");
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
  });

  it("texto novo para aceitar para o app e leva ao aceite no navegador", async () => {
    servico.estado.aceitesPendentes.add(CONTA_A);
    await app.menu("Recarregar");
    await noTitulo("Há um texto novo para aceitar");
    expect((await app.estado()).abertosFora).toEqual([]);
    await fotografar("aceite-pendente");
    await app.js(clicar("Abrir o aceite no navegador"));
    await pausa(300);
    expect((await app.estado()).abertosFora).toEqual([`${servico.origem}/aceite`]);
    // Aceito no navegador por outra conta, a deste Mac continua devendo.
    servico.estado.aceitesPendentes.delete(CONTA_B);
    await app.js(clicar("Já aceitei"));
    await pausa(500);
    expect(await app.js<boolean>(`return ${titulo("Há um texto novo para aceitar")};`)).toBe(true);
    servico.estado.aceitesPendentes.delete(CONTA_A);
    await app.js(clicar("Já aceitei"));
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
  });

  it("o aviso que fica na janela abre o aceite por cima dela, e o rascunho não se perde", async () => {
    await escreverNaJanela("Rascunho antes do texto novo");
    await app.js(`document.documentElement.dataset.mesmaPagina = "sim"; return true;`);
    const aceite = `document.querySelector(".casca-aceite")`;
    const link = `[...document.querySelectorAll("dialog a")].find((a) => a.textContent === "Ler e aceitar os textos")`;
    const noAceite = (nome: string) =>
      app.js(`
        [...document.querySelectorAll(".casca-aceite button")].find((b) => b.textContent.trim() === ${JSON.stringify(nome)}).click();
        return true;
      `);
    const intacto = async () => {
      await app.ate(`!${aceite}`);
      expect(await mesmaPagina(), "o documento não foi trocado").toBe(true);
      expect(await app.js<string>(`return ${campoDaTarefa}.value;`)).toBe(
        "Rascunho antes do texto novo",
      );
    };

    servico.estado.aceitesPendentes.add(CONTA_A);
    await app.js(clicar("Salvar tarefa"));
    await app.ate(aceite);
    servico.estado.aceitesPendentes.delete(CONTA_A);
    await noAceite("Já aceitei");
    await app.ate(`!${aceite}`);
    await app.ate(link);

    await app.js(`${link}.click(); return true;`);
    await app.ate(aceite);
    expect(await mesmaPagina()).toBe(true);
    await fotografar("aceite-por-cima-da-janela");
    await noAceite("Cancelar");
    await intacto();

    await app.js(`${link}.click(); return true;`);
    await app.ate(aceite);
    await app.js(`history.back(); return true;`);
    await intacto();

    // Pedido de janela nova, como o do menu de contexto. O de fora é o controle: ele chega ao
    // Swift, que o entrega ao navegador; o do pacote não pode carregar por cima deste documento.
    const emJanelaNova = (endereco: string) =>
      app.js(`
        const a = document.createElement("a");
        a.href = ${JSON.stringify(endereco)};
        a.target = "_blank";
        document.querySelector("dialog").append(a);
        a.click();
        a.remove();
        return true;
      `);
    await emJanelaNova("https://exemplo.invalid/controle");
    await pausa(500);
    expect((await app.estado()).abertosFora.at(-1)).toBe("https://exemplo.invalid/controle");
    await emJanelaNova("pacote://app/tarefas");
    await pausa(1_500);
    await intacto();

    // Sem data, para a lista de hoje dos passos seguintes continuar vazia.
    await app.js(`
      const prazo = document.querySelector("dialog select");
      prazo.value = "sem_data";
      prazo.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    `);
    await app.js(clicar("Salvar tarefa"));
    await app.ate(comTexto("Tarefa salva"));
    // Uma tarefa só: o envio recusado vai de novo como estava, com a mesma operação, e o prazo
    // mudado depois segue como edição dela.
    const feitos = servico.estado.envios.map(
      (envio) => JSON.parse(envio.operacao) as { command: string; entity_id: string },
    );
    expect(feitos.map((feito) => feito.command)).toEqual(["criarTarefa", "editarTarefa"]);
    expect(new Set(feitos.map((feito) => feito.entity_id)).size).toBe(1);
    // Os casos seguintes contam os envios do começo.
    servico.estado.envios.length = 0;
    await app.js(`document.querySelector("dialog .dialogo-fechar").click(); return true;`);
    await app.ate(`!document.querySelector("dialog")`);
  });

  it("acesso encerrado pausa; entrar de novo é a mesma instalação", async () => {
    servico.encerrar();
    await app.js(`window.dispatchEvent(new Event("focus")); return true;`);
    await noTitulo("Pausado até entrar de novo");
    expect(await app.texto()).toContain("Nada foi apagado.");
    await fotografar("pausado");

    await app.js(clicar("Entrar pelo navegador"));
    await app.ate(titulo("Continue no navegador"));
    await autorizar(await ultimoPedido());
    await app.ate(comTexto("Nenhuma tarefa para hoje."));

    expect(servico.estado.instalacoes).toHaveLength(2);
    expect(new Set(servico.estado.instalacoes).size).toBe(1);
  });

  /** Preenche e envia os campos de entrar, na tela ou na cobertura. */
  async function entrarComASenha(dentro: "main" | ".casca-sem-sessao") {
    const enviar = `document.querySelector('${dentro} button[type="submit"]:not([disabled])')`;
    await app.ate(enviar);
    await app.js(`
      const botao = ${enviar};
      botao.form.elements.email.value = ${JSON.stringify(EMAIL_A)};
      botao.form.elements.senha.value = ${JSON.stringify(SENHA_DE_ENSAIO)};
      botao.click();
      return true;
    `);
  }

  it("acesso pausado: entra com a senha, sem navegador, na mesma instalação", async () => {
    const [instalacoes, fora] = [
      servico.estado.instalacoes.length,
      (await app.estado()).abertosFora.length,
    ];
    servico.encerrar();
    await app.js(`window.dispatchEvent(new Event("focus")); return true;`);
    await noTitulo("Pausado até entrar de novo");

    await entrarComASenha("main");
    await app.ate(comTexto("Nenhuma tarefa para hoje."));

    expect(servico.estado.instalacoes).toHaveLength(instalacoes + 1);
    expect(new Set(servico.estado.instalacoes).size).toBe(1);
    expect((await app.estado()).abertosFora).toHaveLength(fora);
  });

  const campoDaTarefa = `document.querySelector("dialog input")`;
  const escreverNaJanela = async (texto: string) => {
    // O painel diz "Adicionar tarefa" e a lista, "Nova tarefa", que só liga com o dia sabido.
    const abrir = `[...document.querySelectorAll("button")].find((b) => !b.disabled && /(Adicionar|Nova) tarefa/.test(b.textContent))`;
    await app.ate(abrir);
    await app.js(`${abrir}.click(); return true;`);
    await app.ate(campoDaTarefa);
    // Pelo caminho do teclado, para a tela saber que há texto.
    await app.js(`
      const campo = ${campoDaTarefa};
      campo.focus();
      document.execCommand("insertText", false, ${JSON.stringify(texto)});
      return true;
    `);
    await app.ate(`${campoDaTarefa}.value === ${JSON.stringify(texto)}`);
  };
  const historico = () =>
    app.ordem<{ atras: number; adiante: number; gesto: boolean }>({ acao: "historico" });
  const irPara = (nome: string) =>
    app.js(`
      [...document.querySelectorAll("a")].find((a) => a.textContent.trim().startsWith(${JSON.stringify(nome)})).click();
      return true;
    `);
  /** Contexto, teclado, histórico da página e o menu do app, que não tem item de voltar. */
  async function voltarDeTodoJeito() {
    await app.ordem({ acao: "voltarDoContexto" });
    await pausa(200);
    await app.ordem({ acao: "voltarDoTeclado" });
    await pausa(200);
    await app.js(`history.back(); return true;`);
    await pausa(400);
  }

  it("texto por salvar e sessão encerrada: cobre, e voltar não fecha nem leva o texto", async () => {
    await irPara("Tarefas");
    await escreverNaJanela("Rascunho sintético de A");
    const antes = await historico();
    expect(antes.atras).toBeGreaterThanOrEqual(2);
    expect(antes.gesto).toBe(false);
    expect((await app.estado()).menus.flat().filter((item) => /voltar/i.test(item))).toEqual([]);

    servico.encerrar();
    await app.js(`window.dispatchEvent(new Event("focus")); return true;`);
    await app.ate(comTexto("A sessão acabou."));
    await voltarDeTodoJeito();

    expect(await app.js<string>(`return ${campoDaTarefa}.value;`)).toBe("Rascunho sintético de A");
    expect(await app.texto()).not.toContain("Rascunho sintético de A");
    await fotografar("coberta-com-texto");

    // Os estados da cobertura, para a conferência visual: esperando o navegador e cancelada.
    await app.js(clicar("Entrar pelo navegador"));
    await app.ate(comTexto("Continue no navegador. Esta tela espera a entrada."));
    await fotografar("coberta-esperando");
    await app.js(`
      [...document.querySelectorAll(".casca-sem-sessao button")]
        .find((b) => b.textContent === "Cancelar").click();
      return true;
    `);
    await app.ate(comTexto("Você cancelou a entrada."));
    await fotografar("coberta-cancelada");
  });

  /** Da cobertura à entrada, deixando o texto para trás por escolha. */
  async function sairEEntrar(como: "Autorizar" | "Outra conta") {
    await app.js(clicar("Sair desta página"));
    await app.ate(titulo("Pausado até entrar de novo"));
    await app.js(clicar("Entrar pelo navegador"));
    await app.ate(titulo("Continue no navegador"));
    await noNavegador(await ultimoPedido(), async (pagina) => {
      await pagina.getByRole("link", { name: como }).click();
      await expect.poll(() => pagina.textContent("h1")).toBe("Entrada recebida.");
    });
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    await pausa(500);
  }
  async function cobrirComTexto(texto: string) {
    await irPara("Tarefas");
    await escreverNaJanela(texto);
    servico.encerrar();
    await app.js(`window.dispatchEvent(new Event("focus")); return true;`);
    await app.ate(comTexto("A sessão acabou."));
  }
  async function semRastroDe(texto: string) {
    await voltarDeTodoJeito();
    const pagina = await app.js<string>(`return document.documentElement.outerHTML;`);
    expect(pagina).not.toContain(texto);
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
  }

  /** O botão da cobertura: o navegador abre, a página fica. */
  async function entrarDeNovo(como: "Autorizar" | "Outra conta", antesDoNavegador?: () => unknown) {
    await app.js(`document.documentElement.dataset.mesmaPagina = "sim"; return true;`);
    await app.js(clicar("Entrar pelo navegador"));
    await app.ate(comTexto("Continue no navegador. Esta tela espera a entrada."));
    await antesDoNavegador?.();
    await noNavegador(await ultimoPedido(), async (pagina) => {
      await pagina.getByRole("link", { name: como }).click();
      await expect.poll(() => pagina.textContent("h1")).toBe("Entrada recebida.");
    });
  }
  const mesmaPagina = () =>
    app.js<boolean>(`return document.documentElement.dataset.mesmaPagina === "sim";`);

  const segundoPlano = async (sim: boolean) =>
    expect(await app.ordem({ acao: "segundoPlano", valor: sim ? "sim" : "nao" })).toEqual({
      feito: true,
    });

  /**
   * A entrada termina no navegador e a pessoa clica em Cancelar antes de a página perguntar de
   * novo: aqui ela nem chega a criar o relógio que pergunta.
   */
  async function cancelarDepoisDeEntrar(como: "Autorizar" | "Outra conta") {
    await app.js(`window.relogio = window.setInterval; window.setInterval = () => 0; return true;`);
    const antes = servico.estado.instalacoes.length;
    await entrarDeNovo(como);
    // A troca do código já chegou ao serviço; falta o app gravar o que recebeu.
    for (let vez = 0; vez < 50 && servico.estado.instalacoes.length === antes; vez++) {
      await pausa(100);
    }
    expect(servico.estado.instalacoes.length).toBeGreaterThan(antes);
    await pausa(1_500);
    expect(await app.texto(), "a página ainda não sabe").toContain("Esta tela espera a entrada.");
    await app.js(`
      [...document.querySelectorAll(".casca-sem-sessao button")]
        .find((b) => b.textContent === "Cancelar").click();
      return true;
    `);
  }

  it("entra de novo sem sair da tela: o texto e o foco estão onde estavam, e grava uma vez", async () => {
    // Com o app escondido, como quando a pessoa está no navegador.
    await entrarDeNovo("Autorizar", () => segundoPlano(true));
    await pausa(3_000);
    const escondida = await app.js<{ visibilidade: string; coberta: boolean }>(`
      return {
        visibilidade: document.visibilityState,
        coberta: !!document.querySelector(".casca-sem-sessao"),
      };
    `);
    const voltou = Date.now();
    await segundoPlano(false);
    await app.ate(`!document.querySelector(".casca-sem-sessao")`);
    console.log(
      `segundo plano: página ${escondida.visibilidade}, cobertura ${
        escondida.coberta ? "ainda na tela" : "já retirada"
      } antes de voltar; sem cobertura ${Date.now() - voltou} ms depois de voltar`,
    );
    expect(await mesmaPagina()).toBe(true);
    expect(await app.js<string>(`return ${campoDaTarefa}.value;`)).toBe("Rascunho sintético de A");
    expect(await app.js<boolean>(`return document.activeElement === ${campoDaTarefa};`)).toBe(true);
    await fotografar("de-volta-com-o-texto");

    // Sem data, para a lista de hoje dos passos seguintes continuar vazia.
    await app.js(`
      const prazo = document.querySelector("dialog select");
      prazo.value = "sem_data";
      prazo.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    `);
    await app.js(clicar("Salvar tarefa"));
    await app.ate(comTexto("Tarefa salva"));
    expect(servico.estado.envios.map((envio) => envio.conta)).toEqual([CONTA_A]);
    await app.js(`document.querySelector("dialog .dialogo-fechar").click(); return true;`);
    await app.ate(`!document.querySelector("dialog")`);
  });

  it("coberta com texto, entra com a senha ali mesmo: a página e o texto ficam", async () => {
    await cobrirComTexto("Rascunho de quem entra pela senha");
    await app.js(`document.documentElement.dataset.mesmaPagina = "sim"; return true;`);
    await fotografar("coberta-com-senha");

    await entrarComASenha(".casca-sem-sessao");
    await app.ate(`!document.querySelector(".casca-sem-sessao")`);

    expect(await mesmaPagina()).toBe(true);
    expect(await app.js<string>(`return ${campoDaTarefa}.value;`)).toBe(
      "Rascunho de quem entra pela senha",
    );
    // Sem o texto, a janela fecha e os passos seguintes começam limpos.
    await app.js(`
      ${campoDaTarefa}.focus();
      document.execCommand("selectAll");
      document.execCommand("delete");
      return true;
    `);
    await app.ate(`${campoDaTarefa}.value === ""`);
    await app.js(`document.querySelector("dialog .dialogo-fechar").click(); return true;`);
    await app.ate(`!document.querySelector("dialog")`);
  });

  it("cancelar com a entrada já concluída, na mesma conta: vale a entrada, sem aviso", async () => {
    await cobrirComTexto("Rascunho cancelado de A");
    await cancelarDepoisDeEntrar("Autorizar");

    await app.ate(`!document.querySelector(".casca-sem-sessao")`);
    expect(await mesmaPagina()).toBe(true);
    expect(await app.js<string>(`return ${campoDaTarefa}.value;`)).toBe("Rascunho cancelado de A");
    expect(await app.texto()).not.toContain("Você cancelou a entrada.");
    // Sem o texto, a janela fecha e os passos seguintes começam limpos.
    await app.js(`
      window.setInterval = window.relogio;
      ${campoDaTarefa}.focus();
      document.execCommand("selectAll");
      document.execCommand("delete");
      return true;
    `);
    await app.ate(`${campoDaTarefa}.value === ""`);
    await app.js(`document.querySelector("dialog .dialogo-fechar").click(); return true;`);
    await app.ate(`!document.querySelector("dialog")`);
  });

  it("sai da página coberta e entra a mesma conta: voltar não traz a página de antes", async () => {
    await cobrirComTexto("Rascunho que fica para trás");
    await sairEEntrar("Autorizar");

    await semRastroDe("Rascunho que fica para trás");
    expect(servico.estado.envios).toHaveLength(1);
  });

  it("entra outra conta: nada da anterior, nem janela web nem histórico", async () => {
    await cobrirComTexto("Outro rascunho de A");
    await entrarDeNovo("Outra conta");
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    await pausa(500);
    expect(await mesmaPagina()).toBe(false);

    // A janela web foi trocada: não há o que voltar.
    expect((await historico()).atras).toBe(0);
    await semRastroDe("Outro rascunho de A");
    expect(servico.estado.envios.filter((envio) => envio.conta === CONTA_B)).toEqual([]);
    await fotografar("outra-conta");
  });

  it("volta a primeira conta com uma leitura da outra em voo: ela não chega a ninguém", async () => {
    await escreverNaJanela("Rascunho sintético de B");
    servico.estado.segurar.add(CONTA_B);
    await app.js(`window.dispatchEvent(new Event("focus")); return true;`);
    for (let vez = 0; vez < 50 && servico.estado.presos.length === 0; vez++) await pausa(100);
    expect(servico.estado.presos.length).toBeGreaterThan(0);
    servico.estado.segurar.clear();
    servico.encerrar();
    await app.js(`window.dispatchEvent(new Event("focus")); return true;`);
    await app.ate(comTexto("A sessão acabou."));
    await sairEEntrar("Autorizar");

    servico.soltar();
    await pausa(1_000);

    expect((await historico()).atras).toBe(0);
    await semRastroDe("Rascunho sintético de B");
    expect(servico.estado.envios).toHaveLength(1);
    expect(await app.texto()).not.toContain("A sessão acabou.");
  });

  it("cancelar com a entrada de outra conta já concluída: a janela anterior não fica", async () => {
    await cobrirComTexto("Último rascunho de A");
    await cancelarDepoisDeEntrar("Outra conta");

    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    await pausa(500);
    expect(await mesmaPagina()).toBe(false);
    expect((await historico()).atras).toBe(0);
    await semRastroDe("Último rascunho de A");
    expect(servico.estado.envios.filter((envio) => envio.conta === CONTA_B)).toEqual([]);
  });

  it("nenhum segredo fica na página, em endereço, em registro nem nos arquivos do app", async () => {
    const pagina = await app.js<string>(`
      const pronto = (pedido) =>
        new Promise((ok, falha) => {
          pedido.onsuccess = () => ok(pedido.result);
          pedido.onerror = () => falha(pedido.error);
        });
      // Controle: um registro sintético, para a leitura abaixo provar que lê.
      const criar = indexedDB.open("controle-da-busca", 1);
      criar.onupgradeneeded = () => criar.result.createObjectStore("itens");
      const controle = await pronto(criar);
      await pronto(
        controle.transaction("itens", "readwrite").objectStore("itens").put("achado-no-banco", 1),
      );
      controle.close();
      const bancos = [];
      for (const { name } of await indexedDB.databases()) {
        const banco = await pronto(indexedDB.open(name));
        for (const tabela of banco.objectStoreNames) {
          const tudo = await pronto(banco.transaction(tabela).objectStore(tabela).getAll());
          bancos.push({ name, tabela, tudo });
        }
        banco.close();
      }
      await pronto(indexedDB.deleteDatabase("controle-da-busca"));
      return JSON.stringify({
        endereco: location.href,
        local: { ...localStorage },
        sessao: { ...sessionStorage },
        biscoitos: document.cookie,
        bancos,
        documento: document.documentElement.outerHTML,
      });
    `);
    expect(pagina, "o IndexedDB foi lido").toContain("achado-no-banco");
    // Os argumentos de todos os processos da máquina; nada deles é escrito em lugar nenhum.
    const argumentos = () =>
      spawnSync("/bin/ps", ["-axww", "-o", "args="], { maxBuffer: 32 * 1024 * 1024 }).stdout;
    const comArgumentos = argumentos().toString();
    expect(comArgumentos.includes(binario(instalada)), "a lista traz o app").toBe(true);
    const { abertosFora, url } = await app.estado();
    // O código vai no endereço de retorno e o desafio no pedido: é o protocolo. Essa navegação é
    // a única exceção, o código vale uma vez e não serve sem o verificador. O resto não.
    const fora = [
      url,
      ...abertosFora,
      ...servico.estado.enderecos.filter((e) => !e.includes("/aceitar")),
    ];

    // Controle: a busca acha o que está nos arquivos.
    await app.ordem({ acao: "gravarMarca", valor: "controle-da-busca" });
    // Uma ordem para todos os valores: a resposta vem na mesma sequência.
    const procurar = (valores: string[]) =>
      app.ordem<{
        achados: { arquivos: string[]; registros?: number }[];
        lidos: number;
        entradas?: number;
      }>({ acao: "procurar", valor: valores.join("\n") });
    const controle = await procurar(["controle-da-busca"]);
    expect(controle.achados[0]?.arquivos).toContain("marca-de-ensaio.txt");
    console.log(`arquivos lidos: ${controle.lidos}; entradas de registro: ${controle.entradas}`);
    expect(controle.entradas).toBeDefined();

    const segredos = [...servico.estado.segredos];
    expect(segredos.length).toBeGreaterThan(5);
    const { achados } = await procurar(segredos);
    expect(achados).toHaveLength(segredos.length);
    // Sem a leitura do registro do sistema a prova reprova, nas duas buscas.
    expect(controle.achados[0]?.registros, "o registro do sistema foi lido").toBeDefined();
    for (const [i, valor] of segredos.entries()) {
      expect(pagina.includes(valor), "na página").toBe(false);
      expect(comArgumentos.includes(valor), "em argumento de processo").toBe(false);
      expect(
        fora.some((endereco) => endereco.includes(valor)),
        "em endereço",
      ).toBe(false);
      expect(`${escrito}${app.escrito()}`.includes(valor), "na saída do app").toBe(false);
      expect(achados[i]?.arquivos, "nos arquivos do app").toEqual([]);
      expect(achados[i]?.registros, "nos registros do processo").toBe(0);
    }
    console.log(`segredos procurados: ${segredos.length}`);
  });

  it("depois de trocar de versão com assinatura local, o app não pede senha nem trava", async () => {
    await fechar();
    await instalar("depois");
    // O processo que o macOS usa para pedir senha.
    const dialogos = () => spawnSync("/usr/bin/pgrep", ["-x", "SecurityAgent"]).stdout.toString();
    const antes = dialogos();

    app = await abrir(instalada);
    await app.ate(`document.querySelector("h1, h3, h2")`);
    await pausa(1_500);
    expect((await app.estado()).titulo).toBe("Nome Trocado no Ensaio");
    expect(dialogos(), "abrir o app não pede senha").toBe(antes);

    const trancado = await app.js<boolean>(`return ${titulo("O acesso guardado não abriu")};`);
    console.log(`a versão nova leu o Chaveiro da anterior: ${trancado ? "não" : "sim"}`);
    if (trancado) {
      await noTitulo("O acesso guardado não abriu");
      await fotografar("trancado");
      // O botão abriria o diálogo de verdade na tela de quem usa o Mac: o ensaio não o aperta.
      // Sai o item que o próprio ensaio criou, e a entrada segue como num Mac sem ele.
      await fechar();
      for (let vez = 0; vez < 5 && temItemNoChaveiro(); vez++) {
        spawnSync("/usr/bin/security", ["delete-generic-password", "-s", SERVICO_DO_CHAVEIRO]);
      }
      app = await abrir(instalada);
      await app.ate(titulo("Que bom ter você aqui"));
      await app.js(clicar("Entrar pelo navegador"));
      await app.ate(titulo("Continue no navegador"));
      await autorizar(await ultimoPedido());
    }
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    await fechar();

    // E o que ela gravou, ela lê.
    app = await abrir(instalada);
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    await fechar();
  });
});
