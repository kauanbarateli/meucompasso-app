/**
 * O app de verdade, com janela. Só roda pelo `scripts/ensaiar.sh`, depois de compilado:
 * abre o app de ensaio, conduz a página pela entrada padrão e captura só a janela dele.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { cp, mkdir, readdir, rm, stat } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Id } from "@app/base/identificadores";
import { fuso, instante } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarBanco } from "@app/servidor/banco";
import { criarIdentidade } from "@app/servidor/identidade";
import { exigirBancoLocal } from "@app/testes/banco-local";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";

const PASTA = process.env.ENSAIO_DO_APP ?? "";
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const lerJson = (caminho: string) => JSON.parse(readFileSync(caminho, "utf8"));
const { arquivo } = lerJson(join(RAIZ, "apps/mac/identidade.json"));
const NOME = lerJson(join(RAIZ, "produto.json")).name as string;
const PROVAS = join(RAIZ, "dist/mac/provas");
const SEM_REDE = "(version 1)(allow default)(deny network*)";
/** A cópia sem isolamento guarda dados fora do contêiner: identificador que só o ensaio usa. */
const ID_SEM_REDE = process.env.ENSAIO_ID_SEM_REDE ?? "br.organizacaopessoal.mac.semrede.ensaio";
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

interface Estado {
  titulo: string;
  menus: string[][];
  url: string;
  abertosFora: string[];
  sistema: string;
}

interface App {
  janela: number;
  ordem<T = Record<string, unknown>>(ordem: Record<string, string>): Promise<T>;
  estado(): Promise<Estado>;
  js<T>(corpo: string): Promise<T>;
  ate(condicao: string): Promise<void>;
  texto(): Promise<string>;
  menu(item: string): Promise<void>;
  fechar(): Promise<void>;
  matar(): Promise<void>;
}

/**
 * Entre o app e o serviço. Com `cortar`, o envio chega e é aplicado, e a resposta se perde.
 */
function atravessador(atras: number) {
  const controle = {
    cortar: false,
    fora: false,
    aceitePendente: false,
    tentativasDeComando: 0,
    conferenciasDoAceite: 0,
  };
  const servidor: Server = createServer((pedido, resposta) => {
    if (controle.fora) {
      resposta.destroy();
      return;
    }
    const { url: path, method, headers } = pedido;
    if (path === "/api/v1/comandos") controle.tentativasDeComando++;
    if (
      controle.aceitePendente &&
      (path === "/api/v1/comandos" ||
        path === "/api/v1/sync/recebimento" ||
        path?.startsWith("/api/v1/consultas/"))
    ) {
      if (path === "/api/v1/consultas/tarefasDeHoje") controle.conferenciasDoAceite++;
      pedido.resume();
      resposta.writeHead(403, { "content-type": "application/json" });
      resposta.end(
        JSON.stringify({
          error: { code: "aceite_pendente", message: "Há um texto novo para aceitar." },
        }),
      );
      return;
    }
    const destino = { host: "127.0.0.1", port: atras, path, method, headers };
    const ida = request(destino, (volta) => {
      if (controle.cortar && path === "/api/v1/comandos") {
        volta.resume().on("end", () => resposta.destroy());
        return;
      }
      resposta.writeHead(volta.statusCode ?? 502, volta.headers);
      volta.pipe(resposta);
    });
    ida.on("error", () => resposta.destroy());
    pedido.pipe(ida);
  });
  return { servidor, controle };
}

const abertos = new Set<ChildProcess>();
const pausa = (ms: number) => new Promise((pronto) => setTimeout(pronto, ms));
const binario = (pasta: string) => join(pasta, `${arquivo}.app/Contents/MacOS/${arquivo}`);

async function abrir(pasta: string, { semRede = false } = {}): Promise<App> {
  const processo = semRede
    ? spawn("/usr/bin/sandbox-exec", ["-p", SEM_REDE, binario(pasta)])
    : spawn(binario(pasta));
  abertos.add(processo);
  const fim = new Promise<void>((pronto) => processo.on("exit", () => pronto()));
  const respostas: Record<string, unknown>[] = [];
  const espera: ((resposta: Record<string, unknown>) => void)[] = [];
  createInterface({ input: processo.stdout }).on("line", (linha) => {
    if (!linha.startsWith("ensaio: ")) return;
    const resposta = JSON.parse(linha.slice("ensaio: ".length));
    const proximo = espera.shift();
    if (proximo) proximo(resposta);
    else respostas.push(resposta);
  });
  const ler = (pedido = "abrir") =>
    new Promise<Record<string, unknown>>((pronto, falhou) => {
      const pronta = respostas.shift();
      if (pronta) return pronto(pronta);
      const prazo = setTimeout(
        () => falhou(new Error(`O app não respondeu em 20 s a: ${pedido}`)),
        20_000,
      );
      espera.push((resposta) => {
        clearTimeout(prazo);
        pronto(resposta);
      });
    });
  const { janela } = (await ler()) as { janela: number };

  const app: App = {
    janela,
    async ordem<T>(ordem: Record<string, string>) {
      const pedido = JSON.stringify(ordem);
      processo.stdin.write(`${pedido}\n`);
      return (await ler(pedido)) as T;
    },
    estado: () => app.ordem<Estado>({ acao: "estado" }),
    async js<T>(corpo: string) {
      const { valor, erro } = await app.ordem({ acao: "js", corpo });
      if (erro) throw new Error(String(erro));
      return valor as T;
    },
    async ate(condicao) {
      for (let vez = 0; vez < 100; vez++) {
        // Erro da página, como no meio de uma navegação, é "ainda não". App mudo é falha.
        const { valor } = await app.ordem({ acao: "js", corpo: `return Boolean(${condicao});` });
        if (valor) return;
        await pausa(100);
      }
      throw new Error(`Não chegou: ${condicao}\n${await app.texto()}`);
    },
    texto: () => app.js<string>("return document.body.innerText;"),
    async menu(item) {
      expect(await app.ordem({ acao: "menu", item }), item).toEqual({ feito: true });
    },
    async matar() {
      processo.kill("SIGKILL");
      await fim;
      abertos.delete(processo);
    },
    async fechar() {
      processo.stdin.end();
      await fim;
      abertos.delete(processo);
    },
  };
  return app;
}

/** Só a janela do app, pelo número dela. */
function capturar(app: App, nome: string) {
  execFileSync("/usr/sbin/screencapture", ["-x", "-o", `-l${app.janela}`, `${PROVAS}/${nome}.png`]);
}

const comTexto = (texto: string) => `document.body.innerText.includes(${JSON.stringify(texto)})`;
const clicar = (texto: string) =>
  `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(texto)}).click();`;

describe.skipIf(!PASTA)("o app de Mac com janela", { timeout: 60_000 }, () => {
  let servidor: ChildProcess;
  let titularDoEnsaio: Id;
  const instalada = join(PASTA, "Applications");
  const semRede = join(PASTA, "sem-rede");
  const origem = process.env.APP_ORIGEM ?? "";
  /** O serviço fica atrás do atravessador, que é quem atende na porta da origem. */
  const PORTA = Number(new URL(origem || "http://127.0.0.1:3257").port);
  const rede = atravessador(PORTA + 1000);

  async function instalar(versao: "antes" | "depois") {
    await rm(instalada, { recursive: true, force: true });
    await cp(join(PASTA, versao), instalada, { recursive: true, verbatimSymlinks: true });
  }

  beforeAll(async () => {
    await mkdir(PROVAS, { recursive: true });
    titularDoEnsaio = await criarConta();
    await new Promise<void>((pronto, falhou) => {
      rede.servidor.once("error", falhou).listen(PORTA, "127.0.0.1", pronto);
    });
    servidor = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(PORTA + 1000)],
      { cwd: join(RAIZ, "apps/web"), stdio: "ignore" },
    );
    for (let vez = 0; ; vez++) {
      if ((await fetch(`${origem}/entrar`).catch(() => null))?.ok) break;
      if (vez === 100) throw new Error("O serviço não subiu.");
      await pausa(200);
    }
    await instalar("antes");

    // A cópia do ensaio sem rede: identificador próprio e sem o isolamento do macOS, que não
    // se soma ao `sandbox-exec`.
    await cp(join(PASTA, "antes"), semRede, { recursive: true, verbatimSymlinks: true });
    const app = join(semRede, `${arquivo}.app`);
    const info = join(app, "Contents/Info.plist");
    execFileSync("plutil", ["-replace", "CFBundleIdentifier", "-string", ID_SEM_REDE, info]);
    execFileSync("codesign", ["--force", "--sign", "-", "--options", "runtime", app]);
  }, 120_000);

  // Um caso que falha no meio não deixa o app dele aberto para o seguinte.
  afterEach(async () => {
    for (const processo of abertos) {
      const fim = new Promise((pronto) => processo.once("exit", pronto));
      processo.kill();
      await fim;
    }
    abertos.clear();
  });

  afterAll(async () => {
    for (const processo of abertos) processo.kill();
    servidor?.kill();
    rede.servidor.closeAllConnections();
    rede.servidor.close();
    for (const pasta of [instalada, semRede]) {
      execFileSync(binario(pasta), ["--apagar-dados"], { timeout: 20_000 });
      execFileSync(LSREGISTER, ["-u", join(pasta, `${arquivo}.app`)]);
    }
    for (const resto of ["Caches", "WebKit", "HTTPStorages", "Preferences"]) {
      const nome = resto === "Preferences" ? `${ID_SEM_REDE}.plist` : ID_SEM_REDE;
      await rm(join(homedir(), "Library", resto, nome), { recursive: true, force: true });
    }
  }, 60_000);

  async function criarConta(outroEmail?: string) {
    const endereco = process.env.BANCO_SERVICO_URL ?? "";
    exigirBancoLocal(endereco);
    const conta = lerJson(join(PASTA, "conta.json"));
    const { senha } = conta;
    const email = outroEmail ?? conta.email;
    const banco = criarBanco({ connectionString: endereco });
    const identidade = criarIdentidade({
      conexoes: banco.conexoes,
      segredo: process.env.SESSAO_SEGREDO ?? "",
      origem,
    });
    try {
      const titular = await identidade.criarAcesso({ email, senha, nome: "Conta de Ensaio" });
      await banco.comoPessoa(titular, (transacao) =>
        contaNoServidor.criar(
          transacao,
          { titular, fuso: fuso("America/Sao_Paulo") },
          instante(new Date().toISOString()),
        ),
      );
      await aceitar(banco, titular, textosAtuais());
      return titular;
    } finally {
      await banco.fechar();
    }
  }

  /** As credenciais do app passam a ser de outra conta, e a sessão aberta cai. */
  async function trocarDeConta() {
    const { email } = lerJson(join(PASTA, "conta.json"));
    await criarConta("outra@exemplo.invalid");
    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
    try {
      const passar = 'UPDATE identity."user" SET email = $2 WHERE email = $1';
      await banco.conexoes.query(passar, [email, "anterior@exemplo.invalid"]);
      await banco.conexoes.query(passar, ["outra@exemplo.invalid", email]);
      await banco.conexoes.query("DELETE FROM identity.session");
    } finally {
      await banco.fechar();
    }
  }

  it("mostra o Painel do pacote e grava uma tarefa pela ponte", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    const estado = await app.estado();
    console.log(`sistema: ${estado.sistema}`);
    expect(estado.url).toBe("pacote://app/");
    expect(estado.titulo).toBe(NOME);
    expect(estado.menus.map(([titulo]) => titulo)).toEqual([
      NOME,
      "Arquivo",
      "Editar",
      "Visualizar",
      "Ir",
      "Janela",
    ]);
    expect(await app.texto()).not.toContain("Sem internet");

    await app.js(clicar("Adicionar tarefa"));
    await app.ate(`document.querySelector("dialog[open] input")`);
    await app.js(`
      const campo = document.querySelector("dialog[open] input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, "Tarefa do ensaio");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      ${clicar("Salvar tarefa")}
    `);
    await app.ate(comTexto("Tarefa salva"));
    await app.js(clicar("Voltar ao painel"));
    await app.menu("Recarregar");
    await pausa(500);
    await app.ate(comTexto("Tarefa do ensaio"));
    // O tema é o da janela do ensaio, sem mexer no do Mac.
    for (const tema of ["claro", "escuro"]) {
      expect(await app.ordem({ acao: "tema", valor: tema })).toEqual({ feito: true });
      await app.ate(
        `matchMedia("(prefers-color-scheme: dark)").matches === ${tema === "escuro"} &&
          document.querySelector(".menu-assinatura").naturalWidth > 0`,
      );
      await pausa(500);
      capturar(app, `painel-${tema}`);
    }
    await app.fechar();
  });

  it("muda de tela pelo menu lateral, e recarregar continua nela", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    const titulo = `document.querySelector("main h1")?.textContent`;
    await app.js(`document.querySelector('nav a[href="/tarefas"]').click();`);
    await app.ate(`${titulo} === "Tarefas"`);
    expect((await app.estado()).url).toBe("pacote://app/tarefas");
    await app.menu("Recarregar");
    await pausa(500);
    await app.ate(`${titulo} === "Tarefas" && ${comTexto("Tarefa do ensaio")}`);
    capturar(app, "tarefas");
    await app.menu("Painel");
    await app.ate(comTexto("Tarefas de hoje"));
    expect((await app.estado()).url).toBe("pacote://app/");
    await app.fechar();
  });

  it("cria, conclui e reabre sem rede e repete uma única vez após KILL e resposta perdida", async () => {
    const titulo = "Tarefa que sobrevive ao envio";
    const caixa = `[...document.querySelectorAll(".tarefas-de-hoje li")].find((li) =>
      li.textContent.includes(${JSON.stringify(titulo)})).querySelector("input[type=checkbox]")`;
    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
    const efeitos = () =>
      banco.comoPessoa(titularDoEnsaio, async (base) => {
        const tarefas = await base
          .selectFrom("tasks")
          .select(["id", "status", "version"])
          .where("owner_id", "=", titularDoEnsaio)
          .where("title", "=", titulo)
          .execute();
        const [tarefa] = tarefas;
        if (!tarefa || tarefas.length !== 1) return { tarefas, diario: [] };
        const diario = await base
          .selectFrom("change_log")
          .select("operation_id")
          .where("owner_id", "=", titularDoEnsaio)
          .where("entity_id", "=", tarefa.id)
          .orderBy("change_number")
          .execute();
        return { tarefas, diario };
      });
    let app = await abrir(instalada);
    try {
      await app.ate(comTexto("Tarefas de hoje"));
      rede.controle.fora = true;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await app.ate(comTexto("Sem internet"));
      await app.js(`document.querySelector('button[aria-label="Adicionar tarefa"]').click();`);
      await app.ate('document.querySelector("dialog[open] input")');
      await app.js(`
        const campo = document.querySelector("dialog[open] input");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, ${JSON.stringify(titulo)});
        campo.dispatchEvent(new Event("input", { bubbles: true }));
        ${clicar("Salvar tarefa")}
      `);
      await app.ate(comTexto("Tarefa salva neste Mac"));
      await app.js(clicar("Voltar ao painel"));
      await app.ate(`${caixa} && !${caixa}.checked`);
      await app.js(`${caixa}.click();`);
      await app.ate(`${caixa}.checked`);
      await app.js(`${caixa}.click();`);
      await app.ate(`!${caixa}.checked`);
      expect((await efeitos()).tarefas).toEqual([]);

      await app.matar();
      app = await abrir(instalada);
      await app.ate(comTexto(titulo));
      const tentativas = rede.controle.tentativasDeComando;
      rede.controle.aceitePendente = true;
      rede.controle.fora = false;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await app.ate(comTexto("Há um texto novo para aceitar"));
      const conferencias = rede.controle.conferenciasDoAceite;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await expect.poll(() => rede.controle.conferenciasDoAceite).toBeGreaterThan(conferencias);
      expect(await app.js(`return ${comTexto("Há um texto novo para aceitar")}`)).toBe(true);
      expect(rede.controle.tentativasDeComando).toBe(tentativas);
      expect((await efeitos()).tarefas).toEqual([]);

      rede.controle.cortar = true;
      rede.controle.aceitePendente = false;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await expect.poll(async () => (await efeitos()).diario.length).toBe(1);

      await app.matar();
      rede.controle.cortar = false;
      app = await abrir(instalada);
      await app.ate(comTexto(titulo));
      await expect.poll(async () => (await efeitos()).diario.length, { timeout: 15_000 }).toBe(3);
      const { tarefas, diario } = await efeitos();
      expect(tarefas).toMatchObject([{ status: "open" }]);
      expect(Number(tarefas[0]?.version)).toBe(3);
      expect(new Set(diario.map(({ operation_id }) => operation_id)).size).toBe(3);
    } finally {
      rede.controle.fora = false;
      rede.controle.cortar = false;
      rede.controle.aceitePendente = false;
      await banco.fechar();
    }
  });

  it("recarregada com o envio sem recibo, confirma a tarefa em vez de criar outra", async () => {
    const TITULO = "Envio que ficou sem recibo";
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    // Sem contexto seguro não há trava, e a tela descarta o que guardou.
    expect(await app.js("return [isSecureContext, typeof navigator.locks?.request];")).toEqual([
      true,
      "function",
    ]);
    rede.controle.cortar = true;
    // Com tarefa na lista, o botão é só o ícone: o nome está no rótulo.
    await app.js(`document.querySelector('button[aria-label="Adicionar tarefa"]').click();`);
    await app.ate(`document.querySelector("dialog[open] input")`);
    await app.js(`
      const campo = document.querySelector("dialog[open] input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, ${JSON.stringify(TITULO)});
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      ${clicar("Salvar tarefa")}
    `);
    await app.ate(`document.querySelector('dialog[open] [role="alert"]')`);
    const guardado = await app.js<string>(`return sessionStorage.getItem("tarefas.envio");`);
    // Fica só o identificador da tarefa: nem o que foi escrito, nem de quem é.
    expect(JSON.parse(guardado ?? "null")).toEqual({
      tarefa: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });

    rede.controle.cortar = false;
    await app.menu("Recarregar");
    await app.ate(comTexto("Tarefa salva"));
    capturar(app, "retomada");
    await app.js(clicar("Voltar ao painel"));
    await app.menu("Recarregar");
    await pausa(500);
    await app.ate(comTexto(TITULO));
    expect(
      await app.js(`return document.body.innerText.split(${JSON.stringify(TITULO)}).length - 1;`),
    ).toBe(1);
    await app.fechar();
  });

  it("manda o link externo ao navegador do sistema, sem mudar a janela", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefas de hoje"));
    // Um clique por chamada: abrir janela nova exige gesto, que um temporizador atrasado perde.
    for (const [destino, alvo] of [
      ["https://exemplo.invalid/mesma", ""],
      ["https://exemplo.invalid/nova", "_blank"],
    ]) {
      await app.js(`
        const link = Object.assign(document.createElement("a"), ${JSON.stringify({ href: destino, target: alvo })});
        document.body.append(link);
        link.click();
      `);
      await pausa(300);
    }
    const estado = await app.estado();
    expect(estado.abertosFora).toEqual([
      "https://exemplo.invalid/mesma",
      "https://exemplo.invalid/nova",
    ]);
    expect(estado.url).toBe("pacote://app/");
    await app.fechar();
  });

  it("não deixa a página usar a rede nem levar a janela para fora", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefas de hoje"));
    expect(
      await app.js(
        `return fetch(${JSON.stringify(`${origem}/entrar`)}, { mode: "no-cors" }).then(() => "saiu", () => "barrada");`,
      ),
    ).toBe("barrada");
    await app.js(`location.assign(${JSON.stringify(`${origem}/entrar`)});`);
    await pausa(700);
    const estado = await app.estado();
    expect(estado.url).toBe("pacote://app/");
    expect(estado.abertosFora).toEqual([]);
    await app.fechar();
  });

  it("abre a vitrine de componentes dentro do app", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefas de hoje"));
    await app.menu("Vitrine de componentes");
    await app.ate(`location.pathname === "/vitrine.html" && document.querySelector("h1")`);
    expect((await app.estado()).url).toBe("pacote://app/vitrine.html");
    await pausa(500);
    capturar(app, "vitrine");
    await app.menu("Painel");
    await app.ate(comTexto("Tarefas de hoje"));
    await app.fechar();
  });

  it("instalada por cima com outro nome, guarda os dados locais e mostra o nome novo", async () => {
    let app = await abrir(instalada);
    await app.ate(comTexto("Tarefas de hoje"));
    expect(await app.ordem({ acao: "gravarMarca", valor: "antes da troca" })).toEqual({
      feito: true,
    });
    await app.js(`localStorage.setItem("marca", "antes da troca");`);
    // O WebKit grava o armazenamento em segundo plano.
    await pausa(2000);
    await app.fechar();

    await instalar("depois");
    app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    const estado = await app.estado();
    expect(estado.titulo).toBe("Nome Trocado no Ensaio");
    expect(estado.menus[0]).toContain("Encerrar Nome Trocado no Ensaio");
    expect(await app.ordem({ acao: "lerMarca" })).toEqual({ valor: "antes da troca" });
    expect(await app.js(`return localStorage.getItem("marca");`)).toBe("antes da troca");
    capturar(app, "nome-trocado");
    await app.fechar();
  });

  it("com a entrada em outra conta, nada da anterior fica na janela", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    await trocarDeConta();

    // A leitura de quando a janela volta à frente já encontra a sessão derrubada.
    await app.js(`window.dispatchEvent(new Event("focus"));`);
    await app.ate(comTexto("A sessão acabou"));
    // Coberta: o texto visível não traz nada da conta anterior.
    expect(await app.texto()).not.toContain("Tarefa do ensaio");
    capturar(app, "sem-sessao");

    await app.js(clicar("Sair desta página"));
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    expect(await app.texto()).not.toContain("Tarefa do ensaio");
    await app.fechar();
  });

  it("sem rede, abre a estrutura e diz que está sem internet", async () => {
    // O serviço está no ar: o que falta é só a rede do app.
    expect((await fetch(`${origem}/entrar`)).ok).toBe(true);
    const app = await abrir(semRede, { semRede: true });
    for (let quadro = 1; quadro <= 6; quadro++) {
      capturar(app, `sem-rede-${quadro}`);
      await pausa(250);
    }
    await app.ate(comTexto("Sem internet"));
    const texto = await app.texto();
    expect(texto).toContain("Tarefas de hoje");
    expect(texto).toContain("Não foi possível carregar as tarefas.");
    const estado = await app.estado();
    expect(estado.url).toBe("pacote://app/");
    expect(estado.menus.length).toBe(6);
    capturar(app, "sem-rede");
    await app.fechar();
  });

  it("lê mil tarefas no Mac depois que o serviço desliga", async () => {
    const endereco = process.env.BANCO_SERVICO_URL ?? "";
    exigirBancoLocal(endereco);
    const banco = criarBanco({ connectionString: endereco });
    const agora = new Date().toISOString();
    const marca = "Amostra de tarefa copiada";
    try {
      await banco.comoPessoa(titularDoEnsaio, (transacao) =>
        transacao
          .insertInto("tasks")
          .values(
            Array.from({ length: 1_000 }, (_, indice) => ({
              owner_id: titularDoEnsaio,
              id: crypto.randomUUID(),
              title: indice === 0 ? marca : `Tarefa sintética ${indice}`,
              description: "Descrição de ensaio da leitura local.",
              due_on: indice === 0 ? "2026-01-01" : null,
              created_at: agora,
              changed_at: agora,
              changed_channel: "app",
            })),
          )
          .execute(),
      );
    } finally {
      await banco.fechar();
    }
    const app = await abrir(instalada);
    await app.ate(comTexto(marca));

    const dados = execFileSync(binario(instalada), ["--mostrar-dados"], {
      encoding: "utf8",
      timeout: 20_000,
    }).split(/\r?\n/)[0];
    if (!dados) throw new Error("O app não informou sua pasta de dados.");
    const pasta = join(dados, "copias", titularDoEnsaio);
    for (let tentativa = 0; ; tentativa += 1) {
      if ((await stat(join(pasta, "atual")).catch(() => null))?.isFile()) break;
      if (tentativa === 200) throw new Error("A cópia das mil tarefas não foi publicada.");
      await pausa(100);
    }
    let bytes = 0;
    for (const item of await readdir(pasta, { recursive: true, withFileTypes: true })) {
      if (item.isFile()) bytes += (await stat(join(item.parentPath, item.name))).size;
    }

    const desligado = new Promise((pronto) => servidor.once("exit", pronto));
    servidor.kill();
    await desligado;
    const inicio = performance.now();
    await app.js(`window.dispatchEvent(new Event("focus"));
      document.querySelector('nav a[href="/tarefas"]').click();`);
    await app.ate(
      `document.querySelector("main h1")?.textContent === "Tarefas" && ${comTexto(marca)}`,
    );
    const primeiraLista = performance.now() - inicio;
    await app.ate(comTexto("Dados de "));
    await app.ate(`[...document.querySelectorAll("button")].some((botao) =>
      botao.disabled && botao.textContent.trim() === "Nova tarefa" &&
      document.getElementById(botao.getAttribute("aria-describedby"))?.textContent.includes("Para criar pela Lista ou editar, conecte-se à internet."))`);
    await app.js(`[...document.querySelectorAll("button")].find((botao) =>
      botao.textContent.trim() === ${JSON.stringify(marca)}).click();`);
    await app.ate(`document.querySelector('dialog[open] h2')?.textContent === "Detalhes da tarefa" &&
      document.querySelector('dialog[open] textarea[id$="-descricao"]')?.value ===
        "Descrição de ensaio da leitura local."`);
    await app.ate(`[...document.querySelectorAll("dialog[open] button")].some((botao) =>
      botao.textContent.trim() === "Salvar" && botao.disabled)`);
    console.info(
      JSON.stringify({
        evento: "lista_local",
        tarefas: 1_000,
        ms: Math.round(primeiraLista),
        bytes,
      }),
    );
    expect(bytes).toBeGreaterThan(0);
    await app.fechar();
  }, 90_000);
});
