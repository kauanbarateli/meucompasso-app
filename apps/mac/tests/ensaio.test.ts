/**
 * O app de verdade, com janela. Só roda pelo `scripts/ensaiar.sh`, depois de compilado:
 * abre o app de ensaio, conduz a página pela entrada padrão e captura só a janela dele.
 */
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { cp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Id } from "@app/base/identificadores";
import { diaCivilDe, fuso, instante } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarBanco } from "@app/servidor/banco";
import { criarIdentidade } from "@app/servidor/identidade";
import { exigirBancoLocal } from "@app/testes/banco-local";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";

const PASTA = process.env.ENSAIO_DO_APP ?? "";
const ENSAIO_DO_COFRE = process.env.ENSAIO_DO_COFRE === "1";
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const lerJson = (caminho: string) => JSON.parse(readFileSync(caminho, "utf8"));
const { arquivo } = lerJson(join(RAIZ, "apps/mac/identidade.json"));
const NOME = lerJson(join(RAIZ, "produto.json")).name as string;
const MENUS = [NOME, "Arquivo", "Editar", "Visualizar", "Ir", "Comandos", "Janela"];
const PROVAS = join(RAIZ, "dist/mac/provas");
const SEM_REDE = "(version 1)(allow default)(deny network*)";
/** A cópia sem isolamento guarda dados fora do contêiner: identificador que só o ensaio usa. */
const ID_SEM_REDE = process.env.ENSAIO_ID_SEM_REDE ?? "br.organizacaopessoal.mac.semrede.ensaio";
/** A cópia que entra de verdade, com dados e item de Chaveiro que são só dela. */
const ID_DA_ENTRADA = "br.organizacaopessoal.mac.contanova.ensaio";
const EMAIL_DA_CONTA_NOVA = "conta-nova@exemplo.invalid";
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
  processo: number;
  /** Resolve quando o processo acaba. */
  fim: Promise<void>;
  /** Tudo o que o app escreveu na saída e na saída de erro. */
  escrito(): string;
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

/** A conferência do aceite lê as tarefas de hoje: a consulta vai sozinha ou dentro de um lote. */
function leAsTarefasDeHoje(path: string | undefined, corpo: string) {
  if (path === "/api/v1/consultas/tarefasDeHoje") return true;
  if (path !== "/api/v1/lote-de-consultas") return false;
  const { consultas } = JSON.parse(corpo) as { consultas: { nome: string }[] };
  return consultas.some(({ nome }) => nome === "tarefasDeHoje");
}

/**
 * Entre o app e o serviço. Com `cortar`, o envio chega e é aplicado, e a resposta se perde.
 */
function atravessador(atras: number) {
  const controle = {
    cortar: false,
    semRede: false,
    comandos: 0,
    fora: false,
    aceitePendente: false,
    tentativasDeComando: 0,
    conferenciasDoAceite: 0,
    segurarRecusa: undefined as Promise<void> | undefined,
  };
  const servidor: Server = createServer((pedido, resposta) => {
    if (controle.fora) {
      resposta.destroy();
      return;
    }
    const { url: path, method, headers } = pedido;
    if (path === "/api/v1/comandos") controle.comandos++;
    if (controle.semRede) {
      pedido.socket.destroy();
      return;
    }
    if (path === "/api/v1/comandos") controle.tentativasDeComando++;
    if (
      controle.aceitePendente &&
      (path === "/api/v1/comandos" ||
        path === "/api/v1/sync/recebimento" ||
        path === "/api/v1/lote-de-consultas" ||
        path?.startsWith("/api/v1/consultas/"))
    ) {
      let corpo = "";
      pedido.setEncoding("utf8");
      pedido.on("data", (parte) => {
        corpo += parte;
      });
      pedido.on("end", async () => {
        if (leAsTarefasDeHoje(path, corpo)) {
          controle.conferenciasDoAceite++;
          await controle.segurarRecusa;
        }
        resposta.writeHead(403, { "content-type": "application/json" });
        resposta.end(
          JSON.stringify({
            error: { code: "aceite_pendente", message: "Há um texto novo para aceitar." },
          }),
        );
      });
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
  const fim = new Promise<void>((pronto) =>
    processo.on("exit", () => {
      // Quem já saiu não volta a sair: a limpeza esperaria por um fim que já passou.
      abertos.delete(processo);
      pronto();
    }),
  );
  let escrito = "";
  for (const saida of [processo.stdout, processo.stderr]) {
    saida.on("data", (parte) => {
      escrito += parte;
    });
  }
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
    processo: processo.pid as number,
    fim,
    escrito: () => escrito,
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

/** O pedido de encerrar que o desligamento do Mac e o Dock mandam, sem ser o sinal do processo. */
function pedirAoSistemaParaEncerrar(app: App) {
  const roteiro = `ObjC.import("AppKit"); $.NSRunningApplication.runningApplicationWithProcessIdentifier(${app.processo}).terminate`;
  execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", roteiro]);
}

/** Falha se o app não sair no limite. */
async function saiuEm(app: App, limiteMs: number) {
  let relogio: NodeJS.Timeout | undefined;
  const estourou = new Promise<never>((_, falhou) => {
    relogio = setTimeout(() => falhou(new Error(`O app não saiu em ${limiteMs} ms.`)), limiteMs);
  });
  await Promise.race([app.fim, estourou]).finally(() => clearTimeout(relogio));
}

/** Só a janela do app, pelo número dela. */
function capturar(app: App, nome: string) {
  execFileSync("/usr/sbin/screencapture", ["-x", "-o", `-l${app.janela}`, `${PROVAS}/${nome}.png`]);
}

/** O botão com este nome, já ligado: durante a abertura as telas o mostram desligado. */
const botaoLigado = (texto: string) =>
  `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(texto)} && !b.disabled)`;
/** Com tarefa no bloco, o botão é só o ícone: o nome está no rótulo. */
const MAIS_TAREFA = `document.querySelector('button[aria-label="Adicionar tarefa"]:not([disabled])')`;
/** A pasta da cópia leva no nome um hash do identificador da conta. */
function pastaDaCopia(app: string, titular: string): string {
  const saida = execFileSync(binario(app), ["--mostrar-dados"], {
    encoding: "utf8",
    timeout: 20_000,
  });
  const dados = saida.split(/\r?\n/)[0];
  if (!dados) throw new Error("O app não informou sua pasta de dados.");
  return join(dados, "copias", createHash("sha256").update(`copia\0${titular}`).digest("hex"));
}
/** O apontador só é gravado quando a cópia alcança o que há no serviço. */
async function copiaPublicada(pasta: string) {
  await expect
    .poll(async () => (await stat(join(pasta, "atual")).catch(() => null))?.isFile(), {
      timeout: 20_000,
      message: "A cópia não foi publicada.",
    })
    .toBe(true);
}
const comTexto = (texto: string) => `document.body.innerText.includes(${JSON.stringify(texto)})`;
const clicar = (texto: string) =>
  `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(texto)}).click();`;

describe.skipIf(!PASTA)("o app de Mac com janela", { timeout: 60_000 }, () => {
  let servidor: ChildProcess;
  let titularDoEnsaio: Id;
  const instalada = join(PASTA, "Applications");
  const semRede = join(PASTA, "sem-rede");
  const contaNova = join(PASTA, "conta-nova");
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
      {
        cwd: join(RAIZ, "apps/web"),
        stdio: "ignore",
        env: { ...process.env, ...(ENSAIO_DO_COFRE && { COFRE_CONTAS_DE_TESTE: titularDoEnsaio }) },
      },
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

    // Sem conta no arquivo, só o endereço, o app de ensaio usa a entrada de verdade. Continua com
    // o isolamento do macOS, e com o identificador dele.
    await rm(contaNova, { recursive: true, force: true });
    await cp(join(PASTA, "antes"), contaNova, { recursive: true, verbatimSymlinks: true });
    const pacote = join(contaNova, `${arquivo}.app`);
    const dela = join(pacote, "Contents/Info.plist");
    execFileSync("plutil", ["-replace", "CFBundleIdentifier", "-string", ID_DA_ENTRADA, dela]);
    await writeFile(
      join(pacote, "Contents/Resources/ensaio.json"),
      JSON.stringify({ api: origem }),
    );
    execFileSync("bash", [join(RAIZ, "apps/mac/scripts/assinar.sh"), pacote, ID_DA_ENTRADA]);
  }, 120_000);

  // Um caso que falha no meio não deixa o app dele aberto, nem a rede cortada, para o seguinte.
  afterEach(async () => {
    Object.assign(rede.controle, {
      cortar: false,
      semRede: false,
      fora: false,
      aceitePendente: false,
    });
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
    for (const pasta of [instalada, semRede, contaNova]) {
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

  /** As credenciais do app passam a ser de uma conta nova, e a sessão aberta cai. */
  async function trocarDeConta(nova: string) {
    const { email } = lerJson(join(PASTA, "conta.json"));
    const titular = await criarConta(nova);
    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
    try {
      const passar = 'UPDATE identity."user" SET email = $2 WHERE email = $1';
      await banco.conexoes.query(passar, [email, `antes-de-${nova}`]);
      await banco.conexoes.query(passar, [nova, email]);
      await banco.conexoes.query("DELETE FROM identity.session");
    } finally {
      await banco.fechar();
    }
    return titular;
  }

  it.skip("configura o Cofre pela sessão de ensaio do pacote", async () => {
    const app = await abrir(instalada);
    await app.ate("document.querySelector('a[href=\"/cofre\"]')");
    await app.js("document.querySelector('a[href=\"/cofre\"]').click();");
    await app.ate(comTexto("Cofre bloqueado"));
    expect((await app.estado()).url).toBe("pacote://app/cofre");
    await app.js(clicar("Configurar Cofre"));
    await app.ate(comTexto("Crie a senha do Cofre"));
    await app.js(`
      const input = document.getElementById("cofre-senha-propria");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Senha sintética do ensaio nativo ☆");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector(".cofre-tela input[type=checkbox]").click();
    `);
    await app.js(clicar("Gerar chave"));
    await app.ate('document.querySelector(".cofre-chave")?.textContent.length === 44');
    capturar(app, "cofre-chave-sintetica");
    await app.js(clicar("Interromper configuração"));
    await app.ate(comTexto("Retomar configuração"));
    expect(await app.js('return !document.querySelector(".cofre-chave");')).toBe(true);
    await app.fechar();
  });

  it("passa da versão no ar para a nova com a mesma cópia, e Ajustes abre", async () => {
    const relato: Record<string, unknown> = {};
    const { email, senha } = lerJson(join(PASTA, "conta.json"));
    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
    const contar = (titulo: string) =>
      banco.comoPessoa(titularDoEnsaio, async (base) => {
        const tarefas = await base
          .selectFrom("tasks")
          .select("id")
          .where("owner_id", "=", titularDoEnsaio)
          .where("title", "=", titulo)
          .execute();
        return tarefas.length;
      });
    /** Troca o app no mesmo lugar, com o mesmo identificador. A marca muda só a assinatura. */
    async function trocar(versao: "antes" | "depois", marca: string) {
      await rm(contaNova, { recursive: true, force: true });
      await cp(join(PASTA, versao), contaNova, { recursive: true, verbatimSymlinks: true });
      const pacote = join(contaNova, `${arquivo}.app`);
      const info = join(pacote, "Contents/Info.plist");
      execFileSync("plutil", ["-replace", "CFBundleIdentifier", "-string", ID_DA_ENTRADA, info]);
      execFileSync("plutil", ["-replace", "CFBundleVersion", "-string", marca, info]);
      await writeFile(
        join(pacote, "Contents/Resources/ensaio.json"),
        JSON.stringify({ api: origem }),
      );
      execFileSync("bash", [join(RAIZ, "apps/mac/scripts/assinar.sh"), pacote, ID_DA_ENTRADA]);
    }
    const painel = `location.pathname === "/" && ${comTexto("Tarefas de hoje")}`;
    /** Abre e, se o acesso não abrir sozinho, entra pela senha, que não pergunta nada ao macOS. */
    async function entrar(etapa: string) {
      const app = await abrir(contaNova);
      const trancado = comTexto("O acesso guardado não abriu");
      const formulario = `document.querySelector('main button[type="submit"]:not([disabled])') && document.getElementById("senha")`;
      await app.ate(`(${painel}) || (${trancado}) || (${formulario})`);
      if (await app.js(`return Boolean(${trancado});`)) {
        relato[`${etapa}.acesso`] = "trancado";
        await app.js(clicar("Entrar com a senha"));
      } else relato[`${etapa}.acesso`] = (await app.js(`return Boolean(${painel});`)) ? "abriu" : "sem";
      if (relato[`${etapa}.acesso`] !== "abriu") {
        await app.ate(formulario);
        await app.js(`
          for (const [id, valor] of Object.entries(${JSON.stringify({ email, senha })})) {
            const campo = document.getElementById(id);
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, valor);
            campo.dispatchEvent(new Event("input", { bubbles: true }));
          }
          document.querySelector('main button[type="submit"]').click();`);
        await app.ate(painel);
      }
      await pausa(2_500);
      return app;
    }
    async function lerAjustes(app: App, etapa: string) {
      await app.js(`document.querySelector('a[href="/ajustes"]').click();`);
      await app.ate(`document.querySelector("main h1")?.textContent === "Ajustes"`);
      await pausa(4_000);
      const lido = await app.js<{ falhas: string[]; texto: string; comeco: string }>(`
        const texto = document.body.innerText;
        return { texto, falhas: texto.split("\\n").map((l, i, todas) => [l, todas.slice(Math.max(0, i - 4), i + 1).filter(Boolean).join(" / ")]).filter(([l]) => /Não foi possível|Tentar|não respondeu/.test(l)).map(([, junto]) => junto.slice(-160)), comeco: texto.replace(/\\s+/g, " ").slice(0, 900) };`);
      relato[`${etapa}.ajustes`] = {
        falhas: lido.falhas,
        ...(etapa === "3nova" ? { comeco: lido.comeco } : {}),
        nome: lido.texto.includes("Conta de Ensaio"),
        imagem: lido.texto.includes("Imagem do Painel"),
        perfis: /perfis/i.test(lido.texto),
        menu: /menu/i.test(lido.texto),
        chave: lido.texto.includes("Abrir a chave"),
      };
      capturar(app, `ms53-${etapa}`);
      await app.js(`document.querySelector('nav a[href="/"]').click();`);
      await app.ate(painel);
      return lido;
    }
    const adicionar = `(${MAIS_TAREFA} || ${botaoLigado("Adicionar tarefa")})`;
    async function escrever(app: App, titulo: string) {
      await app.ate(adicionar);
      await app.js(`${adicionar}.click();`);
      await app.ate('document.querySelector("dialog[open] input")');
      await app.js(`
        const campo = document.querySelector("dialog[open] input");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, ${JSON.stringify(titulo)});
        campo.dispatchEvent(new Event("input", { bubbles: true }));
        ${clicar("Salvar tarefa")}
      `);
    }
    const guardados = async () =>
      (await readdir(pastaDaCopia(contaNova, titularDoEnsaio), { recursive: true }))
        .filter((nome) => !/-(wal|shm|journal)$/.test(nome))
        .sort();
    try {
      execFileSync(binario(contaNova), ["--apagar-dados"], { timeout: 20_000 });
      // 1. A versão no ar, com a cópia pronta.
      await trocar("antes", "1");
      let app = await entrar("1noar");
      await copiaPublicada(pastaDaCopia(contaNova, titularDoEnsaio));
      await lerAjustes(app, "1noar");
      await app.fechar();
      const antes = await guardados();

      // 2. A mesma versão com outra assinatura: o defeito de hoje.
      await trocar("antes", "2");
      app = await entrar("2defeito");
      await lerAjustes(app, "2defeito");
      await app.fechar();

      // 3. A versão nova por cima.
      await trocar("depois", "3");
      app = await entrar("3nova");
      const nova = await lerAjustes(app, "3nova");
      relato["3nova.aviso"] = /[^\n]*chave da cópia[^\n]*\n[^\n]*/.exec(nova.texto)?.[0] ?? null;
      await escrever(app, "Salva com a chave trancada");
      await expect.poll(() => contar("Salva com a chave trancada"), { timeout: 15_000 }).toBe(1);
      await app.fechar();
      relato["3nova.copiaIgual"] = JSON.stringify(await guardados()) === JSON.stringify(antes);

      // 4. De volta à versão que criou a chave: ela abre a cópia, e algo fica na fila.
      await trocar("antes", "1");
      app = await entrar("4volta");
      rede.controle.fora = true;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await app.ate(comTexto("Dados de "));
      await escrever(app, "Ficou na fila");
      await app.ate(comTexto("Tarefa salva neste Mac"));
      await app.matar();
      rede.controle.fora = false;

      // 5. A versão nova, com a chave trancada e algo na fila.
      await trocar("depois", "3");
      app = await entrar("5fila");
      relato["5fila.aviso"] = await app.js(`return ${comTexto("1 alteração está guardada neste Mac")};`);
      await escrever(app, "Quis passar na frente");
      await app.ate(comTexto("Não foi salvo"));
      relato["5fila.texto"] = await app.js(
        `return [...document.querySelectorAll("dialog input")].some((c) => c.value === "Quis passar na frente");`,
      );
      await pausa(2_000);
      relato["5fila.banco"] = [await contar("Ficou na fila"), await contar("Quis passar na frente")];
      await app.matar();

      // 6. Com a chave aberta de novo, a fila sai uma vez.
      await trocar("antes", "1");
      app = await entrar("6sai");
      await expect.poll(() => contar("Ficou na fila"), { timeout: 20_000 }).toBe(1);
      await pausa(3_000);
      relato["6sai.banco"] = [await contar("Ficou na fila"), await contar("Quis passar na frente")];
      await app.fechar();
      relato.fim = true;
    } catch (erro) {
      relato.parou = String((erro as Error).message).replace(/\s+/g, " ").slice(0, 700);
    } finally {
      await banco.fechar();
    }
    throw new Error(`RELATO ${JSON.stringify(relato)}`);
  }, 400_000);

  it.skip("leva o ícone no pacote, também na versão com o produto trocado", () => {
    for (const versao of ["antes", "depois"]) {
      const conteudo = join(PASTA, versao, `${arquivo}.app`, "Contents");
      const info = join(conteudo, "Info.plist");
      const nome = execFileSync("plutil", ["-extract", "CFBundleIconFile", "raw", "-o", "-", info]);
      expect(nome.toString().trim()).toBe("icone");
      const icns = readFileSync(join(conteudo, "Resources/icone.icns"));
      expect(icns.subarray(0, 4).toString()).toBe("icns");
    }
  });

  it.skip("mostra o Painel do pacote e grava uma tarefa pela ponte", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Nenhuma tarefa para hoje."));
    const estado = await app.estado();
    console.log(`sistema: ${estado.sistema}`);
    expect(estado.url).toBe("pacote://app/");
    expect(estado.titulo).toBe(NOME);
    expect(estado.menus.map(([titulo]) => titulo)).toEqual(MENUS);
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

  it.skip("muda de tela pelo menu lateral, e recarregar continua nela", async () => {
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
    // Sem texto por salvar, encerrar não pergunta nada.
    await app.menu(`Encerrar ${NOME}`);
    await app.fim;
  });

  it.skip("abre a Biblioteca pelo menu do app e relê a página gravada pela ponte nativa", async () => {
    const app = await abrir(instalada);
    const atalho = `document.querySelector('nav a[href="/biblioteca"]')`;
    const titulo = `document.querySelector("main h1")?.textContent === "Biblioteca"`;
    const janelaAberta = `document.querySelector("dialog[open]")`;
    const preencher = (campos: Record<string, string>) =>
      app.js(`
        const janela = ${janelaAberta};
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
        for (const [rotulo, valor] of Object.entries(${JSON.stringify(campos)})) {
          const rotuloDoCampo = [...janela.querySelectorAll("label")]
            .find((label) => label.textContent.trim() === rotulo);
          const campo = rotuloDoCampo.control;
          set.call(campo, valor);
          campo.dispatchEvent(new Event("input", { bubbles: true }));
        }
      `);

    await app.ate(atalho);
    await app.js(`${atalho}.click();`);
    await app.ate(`${titulo} && ${comTexto("Adicione um livro para acompanhar sua leitura.")}`);
    expect((await app.estado()).url).toBe("pacote://app/biblioteca");

    await app.js(clicar("Adicionar livro"));
    await app.ate(`${janelaAberta}?.querySelector("input")`);
    await preencher({
      Título: "Livro do ensaio",
      "Página atual": "120",
      "Total de páginas": "240",
    });
    await app.js(clicar("Adicionar ao painel"));
    await app.ate(`!${janelaAberta} && ${comTexto("Página 120 de 240")}`);

    await app.js(clicar("Registrar leitura"));
    await app.ate(`${janelaAberta}?.querySelector("input")`);
    await preencher({ "Página em que parou": "90", "Minutos lidos": "7" });
    await app.js(clicar("Salvar leitura"));
    // A volta exige que o recibo de confirmação atravesse o Swift e chegue ao diálogo.
    await app.ate(`${janelaAberta}?.innerText.includes("Confirmar volta")`);
    await app.js(clicar("Confirmar volta"));
    await app.ate(`!${janelaAberta} && ${comTexto("Página 90 de 240")}`);

    await app.js('document.documentElement.dataset.antesDeRecarregar = "sim";');
    await app.menu("Recarregar");
    await app.ate(`
      !document.documentElement.dataset.antesDeRecarregar && ${titulo} &&
      ${comTexto("Página 90 de 240")} && ${comTexto("37,5%")}
    `);
    await app.ate(`
      [...document.querySelectorAll('[aria-label="Registros de leitura"] li')].some(
        (registro) => registro.innerText.includes("Página 90") && registro.innerText.includes("7 min")
      )
    `);
    expect((await app.estado()).url).toBe("pacote://app/biblioteca");
    await app.fechar();
  });

  it.skip("abre o Drive pelo menu, cria uma pasta e a relê ao recarregar o app", async () => {
    const app = await abrir(instalada);
    const nome = "Pasta do ensaio de recarga";
    const menu = `document.querySelector('nav a[href="/drive"]')`;
    const tela = `document.querySelector("main h1")?.textContent === "Drive"`;
    const pasta = `[...document.querySelectorAll("main a.drive-pasta")]
      .filter((link) => link.textContent.trim() === ${JSON.stringify(nome)})`;

    await app.ate(menu);
    await app.js(`${menu}.click();`);
    await app.ate(`${tela} && document.querySelector(".drive-botoes")`);
    expect((await app.estado()).url).toBe("pacote://app/drive");

    await app.ate(botaoLigado("Nova pasta"));
    await app.js(`${botaoLigado("Nova pasta")}.click();`);
    await app.ate(`document.querySelector("dialog[open] #drive-nome")`);
    await app.js(`
      const campo = document.querySelector("dialog[open] #drive-nome");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, ${JSON.stringify(nome)});
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      ${clicar("Criar pasta")}
    `);
    await app.ate(`!document.querySelector("dialog[open]") && (${pasta}).length === 1`);
    const endereco = await app.js<string>(`return (${pasta})[0].getAttribute("href");`);
    expect(endereco).toMatch(/^\/drive\?pasta=[0-9a-f-]{36}$/);

    await app.js('document.documentElement.dataset.ensaioDrive = "antes";');
    await app.menu("Recarregar");
    // O marcador sumir prova que o resultado veio de outro documento.
    await app.ate(
      `${tela} && !document.documentElement.dataset.ensaioDrive && (${pasta}).length === 1`,
    );
    expect((await app.estado()).url).toBe("pacote://app/drive");
    expect(await app.js(`return (${pasta})[0].getAttribute("href");`)).toBe(endereco);
    await app.fechar();
  });

  it.skip("recarregada com o envio sem recibo, confirma a tarefa em vez de criar outra", async () => {
    const TITULO = "Envio que ficou sem recibo";
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    // Sem contexto seguro não há trava, e a tela descarta o que guardou.
    expect(await app.js("return [isSecureContext, typeof navigator.locks?.request];")).toEqual([
      true,
      "function",
    ]);
    await app.ate(MAIS_TAREFA);
    rede.controle.cortar = true;
    await app.js(`${MAIS_TAREFA}.click();`);
    await app.ate(`document.querySelector("dialog[open] input")`);
    await app.js(`
      const campo = document.querySelector("dialog[open] input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, ${JSON.stringify(TITULO)});
      campo.dispatchEvent(new Event("input", { bubbles: true }));
      ${clicar("Salvar tarefa")}
    `);
    // Sem recibo, a janela diz que a tarefa ficou no Mac, e a lista pede que se confira.
    await app.ate(comTexto("Tarefa salva neste Mac"));
    // O que foi escrito não fica no armazenamento do navegador.
    expect(await app.js("return JSON.stringify({ ...sessionStorage });")).not.toContain(TITULO);
    await app.js(clicar("Voltar ao painel"));
    await app.ate(comTexto("Confira a tarefa antes de enviar."));

    rede.controle.cortar = false;
    await app.js('document.documentElement.dataset.antesDeRecarregar = "sim";');
    await app.menu("Recarregar");
    await app.ate(
      `!document.documentElement.dataset.antesDeRecarregar && ${botaoLigado("Enviar de novo")}`,
    );
    capturar(app, "retomada");
    await app.js(`${botaoLigado("Enviar de novo")}.click();`);
    // O reenvio responde antes de contar: é a mesma tarefa.
    await app.ate(comTexto("Recebido"));

    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
    try {
      const tarefas = await banco.comoPessoa(titularDoEnsaio, (base) =>
        base
          .selectFrom("tasks")
          .select("id")
          .where("owner_id", "=", titularDoEnsaio)
          .where("title", "=", TITULO)
          .execute(),
      );
      expect(tarefas).toHaveLength(1);
    } finally {
      await banco.fechar();
    }
    await app.fechar();
  });

  it.skip("sem texto por salvar, o sinal e o pedido do sistema encerram na hora", async () => {
    for (const encerrar of [
      (app: App) => process.kill(app.processo, "SIGTERM"),
      pedirAoSistemaParaEncerrar,
    ]) {
      const app = await abrir(instalada);
      await app.ate(comTexto("Tarefa do ensaio"));
      encerrar(app);
      await saiuEm(app, 3_000);
    }
  });

  it.skip("com texto por salvar, Ir > Painel, Recarregar e Encerrar perguntam antes", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    const pergunta = `document.querySelector(".casca-descarte")`;
    const campo = `document.querySelector("dialog[open] input")`;
    const escrever = async () => {
      await app.ate(MAIS_TAREFA);
      await app.js(`${MAIS_TAREFA}.click();`);
      await app.ate(campo);
      await app.js(`
        const campo = ${campo};
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, "Ainda por salvar");
        campo.dispatchEvent(new Event("input", { bubbles: true }));
      `);
    };
    await escrever();
    for (const pedir of [
      () => app.menu("Painel"),
      () => app.menu("Recarregar"),
      () => app.menu(`Encerrar ${NOME}`),
      async () => pedirAoSistemaParaEncerrar(app),
    ]) {
      await pedir();
      await app.ate(pergunta);
      await app.js(clicar("Continuar editando"));
      await app.ate(`!${pergunta}`);
      expect(await app.js(`return ${campo}.value;`)).toBe("Ainda por salvar");
    }
    await app.menu("Painel");
    await app.ate(pergunta);
    await app.js(clicar("Descartar"));
    await app.ate(`!${campo} && ${comTexto("Tarefa do ensaio")}`);

    await escrever();
    await app.menu(`Encerrar ${NOME}`);
    await app.ate(pergunta);
    // O processo pode terminar antes de confirmar o clique na saída padrão.
    await Promise.race([app.js(clicar("Descartar")), app.fim]);
    await app.fim;
  });

  it.skip("com a página travada, ⌘R recarrega e o pedido do sistema encerra assim mesmo", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    // O laço tem fim: um conserto que falhe não deixa um processo preso para sempre.
    const travar = async () => {
      await app.js(`
        window.marcaDoEnsaio = true;
        setTimeout(() => { const fim = Date.now() + 30_000; while (Date.now() < fim); }, 100);
      `);
      await pausa(500);
    };
    await travar();
    await app.menu("Recarregar");
    // A casca espera 2 segundos pela resposta antes de trocar a janela web.
    await pausa(3_000);
    await app.ate(`!window.marcaDoEnsaio && ${comTexto("Tarefa do ensaio")}`);
    // Travada de novo, o pedido do sistema encerra no prazo da casca, de 2 segundos.
    await travar();
    pedirAoSistemaParaEncerrar(app);
    await saiuEm(app, 5_000);
  });

  it.skip("manda o link externo ao navegador do sistema, sem mudar a janela", async () => {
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

  it.skip("não deixa a página usar a rede nem levar a janela para fora", async () => {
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

  it.skip("abre a vitrine de componentes dentro do app", async () => {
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

  // Antes da troca de versão: com assinatura local, a versão nova não abre a chave da cópia que a
  // anterior guardou (ADR 0029), e sem a cópia o Quadro não move nada sem rede.
  it.skip("lê a tarefa em andamento da web e mantém a posição no Quadro ao recarregar", async () => {
    const { email, senha } = lerJson(join(PASTA, "conta.json"));
    const entrada = await fetch(`${origem}/api/entrar`, {
      method: "POST",
      headers: { origin: origem, "content-type": "application/json" },
      body: JSON.stringify({ email, senha }),
    });
    expect(entrada.ok).toBe(true);
    const {
      data: { conta },
    } = await entrada.json();
    const cabecalhos = {
      origin: origem,
      cookie: entrada.headers
        .getSetCookie()
        .map((valor) => valor.split(";")[0])
        .join("; "),
      "x-app-account": conta as string,
      "content-type": "application/json",
    };
    async function comandar(
      command: string,
      entity_id: string,
      observed_version: number | null,
      changes: Record<string, unknown>,
    ): Promise<number> {
      const resposta = await fetch(`${origem}/api/v1/comandos`, {
        method: "POST",
        headers: cabecalhos,
        body: JSON.stringify({
          contract: "sync/v1",
          command,
          entity_id,
          observed_version,
          changes,
          operation_id: randomUUID(),
          after: null,
          created_at: new Date().toISOString(),
        }),
      });
      expect(resposta.ok, command).toBe(true);
      const { receipt } = await resposta.json();
      expect(receipt.result, command).toBe("applied");
      return receipt.version;
    }

    const hoje = diaCivilDe(instante(new Date().toISOString()), fuso("America/Sao_Paulo"));
    const primeira = "10000000-0000-4000-8000-000000000001";
    const segunda = "20000000-0000-4000-8000-000000000002";
    const titulo = "Tarefa em andamento da web";
    const outra = "Outra tarefa em andamento da web";
    const aberta = "Tarefa a fazer da web";
    async function criar(id: string, title: string) {
      return comandar("criarTarefa", id, null, {
        title: { next: title },
        description: { next: "" },
        due_on: { next: hoje },
      });
    }
    for (const [id, title] of [
      [primeira, outra],
      [segunda, titulo],
    ] as const) {
      const versao = await criar(id, title);
      const iniciada = await comandar("iniciarTarefa", id, versao, {
        status: { seen: "open", next: "in_progress" },
      });
      if (id === segunda) {
        // A ordem gravada é o inverso da ordem dos identificadores.
        await comandar("moverTarefa", id, iniciada, {
          board_move: {
            seen: null,
            next: { source_column: "open", column: "in_progress", before_id: primeira },
          },
        });
      }
    }
    await criar(randomUUID(), aberta);

    const app = await abrir(instalada);
    const erroPainel = comTexto("Não foi possível carregar as tarefas.");
    const erroLista = `(${comTexto("Sem resposta. Confira a conexão")} || ${erroPainel})`;
    const cartoes = `[...document.querySelectorAll('[data-coluna-quadro="in_progress"] .quadro-titulo')]
      .map((botao) => botao.textContent.trim())`;
    await app.ate(`(${comTexto(titulo)} || ${erroPainel})`);
    const painel = await app.texto();

    await app.js(`document.querySelector('nav a[href="/tarefas"]').click();`);
    await app.ate(`document.querySelector("main h1")?.textContent === "Tarefas" &&
      (${comTexto(titulo)} || ${erroLista})`);
    const lista = await app.texto();

    await app.js(clicar("Quadro"));
    await app.ate(`${cartoes}.length > 0 || ${erroLista}`);
    const quadro = await app.js<string[]>(`return ${cartoes};`);
    const antes = await app.texto();
    expect.soft(painel).toContain(titulo);
    expect.soft(painel).toContain(aberta);
    expect.soft(lista).toContain(titulo);
    expect.soft(lista).toContain(aberta);
    expect.soft(quadro, antes).toEqual([titulo, outra]);

    await app.js('document.documentElement.dataset.antesDeRecarregar = "sim";');
    await app.menu("Recarregar");
    await app.ate(`!document.documentElement.dataset.antesDeRecarregar &&
      (${cartoes}.length > 0 || ${erroLista})`);
    expect(await app.js(`return ${cartoes};`), await app.texto()).toEqual([titulo, outra]);
    expect((await app.estado()).url).toBe("pacote://app/tarefas?visualizacao=quadro");

    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
    const situacaoNoServico = () =>
      banco.comoPessoa(titularDoEnsaio, (base) =>
        base
          .selectFrom("tasks")
          .select("status")
          .where("owner_id", "=", titularDoEnsaio)
          .where("id", "=", segunda)
          .executeTakeFirst(),
      );
    try {
      rede.controle.semRede = true;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await app.ate(comTexto("Sem internet"));
      const alca = `document.querySelector('[data-alca-quadro="${segunda}"]')`;
      // A tela diz "Sem internet" antes de a cópia responder: a alça liga quando ela responde.
      await app.ate(`${alca} && !${alca}.disabled`);
      await app.js(
        `${alca}.focus(); ${alca}.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));`,
      );
      await app.js(
        `${alca}.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));`,
      );
      await app.js(
        `${alca}.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));`,
      );
      await app.ate(
        `document.querySelector('[data-coluna-quadro="done"] [data-cartao-quadro="${segunda}"]')`,
      );
      await app.ate('document.querySelector(".envio-indicador")');
      await app.js('document.querySelector(".envio-indicador").click();');
      await app.ate(
        "/[1-9][0-9]* mudanças? esper(?:a|am) a internet/.test(document.body.innerText)",
      );
      expect(await situacaoNoServico()).toMatchObject({ status: "in_progress" });
      rede.controle.semRede = false;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await expect
        .poll(async () => (await situacaoNoServico())?.status, { timeout: 20_000 })
        .toBe("done");
    } finally {
      rede.controle.semRede = false;
      await banco.fechar();
    }
    await app.fechar();
  });

  it.skip("instalada por cima com outro nome, guarda os dados locais e mostra o nome novo", async () => {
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

  it.skip("com a entrada em outra conta, nada da anterior fica na janela", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    await trocarDeConta("outra@exemplo.invalid");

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

  it.skip("sem conta, cria a conta, passa pelo primeiro acesso, sai e volta pela senha", async () => {
    const email = EMAIL_DA_CONTA_NOVA;
    const senha = `ensaio-${randomBytes(12).toString("hex")}`;
    const errada = `outra-${randomBytes(12).toString("hex")}`;
    execFileSync(binario(contaNova), ["--apagar-dados"], { timeout: 20_000 });
    /** Só o item do acesso: os atributos não pedem permissão, e o conteúdo não é lido. */
    const temAcesso = () =>
      spawnSync("/usr/bin/security", [
        ...["find-generic-password", "-a", "sessao"],
        ...["-s", `${ID_DA_ENTRADA}.sessao`],
      ]).status === 0;
    const preencher = (campos: Record<string, string>) => `
      for (const [id, valor] of Object.entries(${JSON.stringify(campos)})) {
        const campo = document.getElementById(id);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(campo, valor);
        campo.dispatchEvent(new Event("input", { bubbles: true }));
      }`;
    const noPainel = `location.pathname === "/" && ${comTexto("Tarefas de hoje")}`;

    const endereco = process.env.BANCO_SERVICO_URL ?? "";
    exigirBancoLocal(endereco);
    const banco = criarBanco({ connectionString: endereco });
    /** O primeiro acesso como o serviço o guardou. */
    const andamento = async () => {
      const { rows } = await banco.conexoes.query<{ id: Id }>(
        'SELECT id FROM identity."user" WHERE email = $1',
        [email],
      );
      const dono = rows[0]?.id as Id;
      return banco.comoPessoa(dono, (base) =>
        base
          .selectFrom("account_onboarding")
          .select(["current_step", "completed_steps", "resume_seen"])
          .where("owner_id", "=", dono)
          .executeTakeFirstOrThrow(),
      );
    };

    /** A senha não fica nos arquivos do app, no registro do processo nem na saída dele. */
    async function semSegredo(app: App, momento: string) {
      await app.ordem({ acao: "gravarMarca", valor: "controle-da-busca" });
      const { achados } = await app.ordem<{
        achados: { arquivos: string[]; registros?: number }[];
      }>({ acao: "procurar", valor: ["controle-da-busca", senha, errada].join("\n") });
      const [controle, ...segredos] = achados;
      expect(controle?.arquivos, momento).toContain("marca-de-ensaio.txt");
      expect(controle?.registros, "o registro do processo foi lido").toBeDefined();
      expect(segredos, momento).toEqual([
        { arquivos: [], registros: 0 },
        { arquivos: [], registros: 0 },
      ]);
      expect([senha, errada].filter((s) => app.escrito().includes(s)).length, momento).toBe(0);
    }

    try {
      let app = await abrir(contaNova);
      await app.ate(`document.querySelector("main h1")?.textContent === "Entrar"`);
      expect(temAcesso(), "sem conta, nada no Chaveiro").toBe(false);

      await app.js(`[...document.querySelectorAll("a")]
        .find((a) => a.textContent.trim() === "Criar uma conta").click();`);
      await app.ate(`document.querySelector("#nome") && document.querySelector('[name="aceite"]')`);
      await app.js(`${preencher({ nome: "Pessoa de Ensaio", email })}
        document.querySelector('[name="aceite"]').click();`);
      await app.ate(botaoLigado("Continuar"));
      await app.js(`${botaoLigado("Continuar")}.click();`);
      await app.ate(botaoLigado("Criar conta e continuar"));
      await app.js(`${preencher({ senha, confirmacao: senha })}
        ${botaoLigado("Criar conta e continuar")}.click();`);

      // O app troca a janela e abre o primeiro acesso, nas boas-vindas.
      await app.ate(`location.pathname === "/primeiro-acesso" && ${botaoLigado("Vamos começar")}`);
      expect((await app.estado()).url).toBe("pacote://app/primeiro-acesso");
      expect(temAcesso(), "o acesso foi para o Chaveiro do ensaio").toBe(true);

      await app.js(`${botaoLigado("Vamos começar")}.click();`);
      await app.ate(
        `document.querySelector("#configuracao-nome") && ${botaoLigado("Continuar depois")}`,
      );
      await expect
        .poll(async () => (await andamento()).current_step, { timeout: 15_000 })
        .toBe("perfil");
      expect((await andamento()).completed_steps).toContain("boas_vindas");
      await app.js(`${botaoLigado("Continuar depois")}.click();`);
      await app.ate(noPainel);
      await semSegredo(app, "depois de criar a conta");
      await app.fechar();

      // Quem deixou pela metade é convidado a voltar uma única vez, ao abrir de novo.
      app = await abrir(contaNova);
      await app.ate(comTexto("Voltar de onde parou"));
      await expect
        .poll(async () => (await andamento()).resume_seen, { timeout: 15_000 })
        .toBe(true);
      await app.js(`${botaoLigado("Usar o app agora")}.click();`);
      await app.ate(noPainel);
      await app.fechar();

      app = await abrir(contaNova);
      await app.ate(noPainel);
      await pausa(1_500);
      expect((await app.estado()).url).toBe("pacote://app/");

      await app.menu("Sair da conta…");
      await app.ate(botaoLigado("Sair"));
      await app.js(`${botaoLigado("Sair")}.click();`);
      await app.ate(`document.querySelector("main h1")?.textContent === "Entrar"`);
      expect(temAcesso(), "sair leva o acesso").toBe(false);

      const enviar = `document.querySelector('main button[type="submit"]:not([disabled])')`;
      const entrar = async (digitada: string) => {
        await app.ate(enviar);
        await app.js(`${preencher({ email, senha: digitada })} ${enviar}.click();`);
      };
      await entrar(errada);
      await app.ate(comTexto("E-mail ou senha incorretos."));
      expect(temAcesso(), "senha errada não deixa acesso").toBe(false);

      await entrar(senha);
      await app.ate(noPainel);
      await pausa(1_500);
      expect((await app.estado()).url, "não volta ao primeiro acesso").toBe("pacote://app/");
      expect(temAcesso()).toBe(true);
      await semSegredo(app, "depois de entrar pela senha");
      await app.fechar();
    } finally {
      await banco.fechar();
    }
  }, 120_000);

  // No app com a entrada de verdade: a conta fica no Chaveiro. A conta de ensaio mora só na
  // memória, e depois de um KILL sem rede não haveria de quem abrir a cópia.
  it.skip("cria, conclui e reabre sem rede e repete uma única vez após KILL e resposta perdida", async () => {
    const titulo = "Tarefa que sobrevive ao envio";
    const linhas = `[...document.querySelectorAll(".tarefas-de-hoje li")].filter((li) =>
      li.textContent.includes(${JSON.stringify(titulo)}))`;
    const caixa = `${linhas}[0].querySelector("input[type=checkbox]")`;
    const conferirTarefa = async (janela: App) => {
      // A tarefa também pode aparecer em Seu dia. Conferir cada lista no seu próprio lugar.
      await janela.ate(`${linhas}.length === 1 && !${caixa}.checked`);
      await janela.js(`document.querySelector('nav a[href="/tarefas"]').click();`);
      const itens = `[...document.querySelectorAll("button[data-tarefa]")].filter((item) =>
        item.textContent.trim() === ${JSON.stringify(titulo)})`;
      await janela.ate(`${itens}.length === 1`);
      const id = await janela.js<string>(`return ${itens}[0].dataset.tarefa;`);
      await janela.js(`document.querySelector('nav a[href="/"]').click();`);
      await janela.ate(`${linhas}.length === 1 && !${caixa}.checked`);
      return id;
    };
    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
    const { rows } = await banco.conexoes.query<{ id: Id }>(
      'SELECT id FROM identity."user" WHERE email = $1',
      [EMAIL_DA_CONTA_NOVA],
    );
    const titular = rows[0]?.id as Id;
    // Sem tarefa nenhuma o botão leva o texto; com tarefa, só o rótulo.
    const adicionar = `(${MAIS_TAREFA} || ${botaoLigado("Adicionar tarefa")})`;
    const efeitos = () =>
      banco.comoPessoa(titular, async (base) => {
        const tarefas = await base
          .selectFrom("tasks")
          .select(["id", "status", "version"])
          .where("owner_id", "=", titular)
          .where("title", "=", titulo)
          .execute();
        const [tarefa] = tarefas;
        if (!tarefa || tarefas.length !== 1) return { tarefas, diario: [] };
        const diario = await base
          .selectFrom("change_log")
          .select("operation_id")
          .where("owner_id", "=", titular)
          .where("entity_id", "=", tarefa.id)
          .orderBy("change_number")
          .execute();
        return { tarefas, diario };
      });
    let app = await abrir(contaNova);
    try {
      await app.ate(adicionar);
      await copiaPublicada(pastaDaCopia(contaNova, titular));
      rede.controle.fora = true;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await app.ate(comTexto("Dados de "));
      await app.ate(adicionar);
      await app.js(`${adicionar}.click();`);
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
      app = await abrir(contaNova);
      await app.ate(comTexto(titulo));
      const idLocal = await conferirTarefa(app);
      const tentativas = rede.controle.tentativasDeComando;
      rede.controle.aceitePendente = true;
      rede.controle.fora = false;
      await app.js('window.dispatchEvent(new Event("focus"));');
      await app.ate(comTexto("Há um texto novo para aceitar"));
      // O navegador confirma o aceite enquanto a recusa anterior ainda está em trânsito.
      const recusa = Promise.withResolvers<void>();
      rede.controle.segurarRecusa = recusa.promise;
      try {
        const conferencias = rede.controle.conferenciasDoAceite;
        await app.js('window.dispatchEvent(new Event("focus"));');
        await expect
          .poll(() => rede.controle.conferenciasDoAceite, { timeout: 15_000 })
          .toBeGreaterThan(conferencias);
        expect(await app.js(`return ${comTexto("Há um texto novo para aceitar")}`)).toBe(true);
        expect(rede.controle.tentativasDeComando).toBe(tentativas);
        expect((await efeitos()).tarefas).toEqual([]);

        rede.controle.cortar = true;
        rede.controle.aceitePendente = false;
        await app.js('window.dispatchEvent(new Event("focus"));');
        // Só a resposta de uma nova conferência pode soltar a fila.
        expect(rede.controle.tentativasDeComando).toBe(tentativas);
      } finally {
        rede.controle.segurarRecusa = undefined;
        recusa.resolve();
      }
      await expect.poll(async () => (await efeitos()).diario.length, { timeout: 15_000 }).toBe(1);

      await app.matar();
      rede.controle.cortar = false;
      app = await abrir(contaNova);
      await app.ate(comTexto(titulo));
      await expect.poll(async () => (await efeitos()).diario.length, { timeout: 15_000 }).toBe(3);
      const { tarefas, diario } = await efeitos();
      expect(await conferirTarefa(app)).toBe(idLocal);
      expect(tarefas).toEqual([expect.objectContaining({ id: idLocal, status: "open" })]);
      expect(Number(tarefas[0]?.version)).toBe(3);
      expect(new Set(diario.map(({ operation_id }) => operation_id)).size).toBe(3);
    } finally {
      rede.controle.fora = false;
      rede.controle.cortar = false;
      rede.controle.aceitePendente = false;
      await banco.fechar();
    }
  }, 120_000);

  it.skip("sem rede, abre a estrutura e diz que está sem internet", async () => {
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
    expect(estado.menus.map(([titulo]) => titulo)).toEqual(MENUS);
    capturar(app, "sem-rede");
    await app.fechar();
  });

  it.skip("lê mil tarefas no Mac depois que o serviço desliga", async () => {
    // Conta própria, semeada antes de o app abrir nela: o que entra direto no banco fica fora do
    // diário, e uma cópia que já existisse nunca o receberia.
    const titular = await trocarDeConta("mil@exemplo.invalid");
    const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
    const agora = new Date().toISOString();
    const marca = "Amostra de tarefa copiada";
    try {
      await banco.comoPessoa(titular, (transacao) =>
        transacao
          .insertInto("tasks")
          .values(
            Array.from({ length: 1_000 }, (_, indice) => ({
              owner_id: titular,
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

    const pasta = pastaDaCopia(instalada, titular);
    await copiaPublicada(pasta);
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
    // Sem rede a Lista cria e edita pela fila do Mac.
    await app.ate(botaoLigado("Nova tarefa"));
    await app.js(`[...document.querySelectorAll("button")].find((botao) =>
      botao.textContent.trim() === ${JSON.stringify(marca)}).click();`);
    await app.ate(`document.querySelector('dialog[open] h2')?.textContent === "Detalhes da tarefa" &&
      document.querySelector('dialog[open] textarea[id$="-descricao"]')?.value ===
        "Descrição de ensaio da leitura local."`);
    await app.ate(`[...document.querySelectorAll("dialog[open] button")].some((botao) =>
      botao.textContent.trim() === "Salvar" && !botao.disabled)`);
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
