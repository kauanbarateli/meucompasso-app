/**
 * O app de verdade, com janela. Só roda pelo `scripts/ensaiar.sh`, depois de compilado:
 * abre o app de ensaio, conduz a página pela entrada padrão e captura só a janela dele.
 */
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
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
      pedido.on("end", () => {
        if (leAsTarefasDeHoje(path, corpo)) controle.conferenciasDoAceite++;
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
  // Commit de prova do MS-27: a abertura que não responde conta onde parou.
  const porque = () => {
    const partes = [`saiu=${processo.exitCode}/${processo.signalCode}`];
    partes.push(`saida=${escrito.replaceAll("\n", " | ").slice(-500)}`);
    try {
      const pasta = `${homedir()}/Library/Logs/DiagnosticReports`;
      const quedas = readdirSync(pasta).filter((nome) => nome.endsWith(".ips"));
      partes.push(`quedas=${quedas.length}:${quedas.join(",").slice(0, 120)}`);
      const nome = quedas.find((um) => um.startsWith(arquivo));
      if (nome) {
        const bruto = readFileSync(join(pasta, nome), "utf8");
        const queda = JSON.parse(bruto.slice(bruto.indexOf("\n") + 1));
        const linha = (queda.threads ?? []).find((uma: { triggered?: boolean }) => uma.triggered);
        const quadros = (linha?.frames ?? [])
          .map((quadro: { symbol?: string }) => quadro.symbol)
          .filter(Boolean)
          .slice(0, 8);
        partes.push(
          `queda=${queda.exception?.type} ${queda.termination?.indicator ?? ""} ${JSON.stringify(queda.asi ?? {}).slice(0, 200)} em ${quadros.join(" < ").slice(0, 400)}`,
        );
      }
    } catch (erro) {
      partes.push(`quedas: ${String(erro).slice(0, 100)}`);
    }
    try {
      const registro = execFileSync(
        "/usr/bin/log",
        [
          "show",
          "--last",
          "1m",
          "--style",
          "compact",
          "--predicate",
          `eventMessage CONTAINS "${arquivo}" AND (eventMessage CONTAINS "deny" OR eventMessage CONTAINS "rror" OR eventMessage CONTAINS "crash")`,
        ],
        { encoding: "utf8", timeout: 8_000, maxBuffer: 20_000_000 },
      );
      partes.push(
        `registro=${registro
          .split("\n")
          .slice(1, 5)
          .map((l) => l.slice(24, 200))
          .join(" | ")}`,
      );
    } catch (erro) {
      partes.push(`registro: ${String(erro).slice(0, 80)}`);
    }
    return partes.join(" ;; ").slice(0, 1400);
  };
  const ler = (pedido = "abrir") =>
    new Promise<Record<string, unknown>>((pronto, falhou) => {
      const pronta = respostas.shift();
      if (pronta) return pronto(pronta);
      // O primeiro lançamento num Mac novo pode demorar: a abertura espera mais.
      const limite = pedido === "abrir" ? 45_000 : 20_000;
      const prazo = setTimeout(() => {
        const detalhe = pedido === "abrir" ? ` :: ${porque()}` : "";
        falhou(new Error(`O app não respondeu em ${limite / 1000} s a: ${pedido}${detalhe}`));
      }, limite);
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

  it("sem conta, cria a conta, passa pelo primeiro acesso, sai e volta pela senha", async () => {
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

  for (const [modo, titulo, encerrar] of [
    ["KILL", "Tarefa MS27 apos kill", (a: App) => a.matar()],
    ["FECHAR", "Tarefa MS27 apos fechar", (a: App) => a.fechar()],
  ] as const) {
    it(`diagnostico MS-27 ${modo}`, async () => {
      const caixa = `[...document.querySelectorAll(".tarefas-de-hoje li")].find((li) =>
        li.textContent.includes(${JSON.stringify(titulo)}))`;
      const banco = criarBanco({ connectionString: process.env.BANCO_SERVICO_URL ?? "" });
      const { rows } = await banco.conexoes.query<{ id: Id }>(
        'SELECT id FROM identity."user" WHERE email = $1',
        [EMAIL_DA_CONTA_NOVA],
      );
      const titular = rows[0]?.id as Id;
      const adicionar = `(${MAIS_TAREFA} || ${botaoLigado("Adicionar tarefa")})`;
      const noServico = () =>
        banco.comoPessoa(
          titular,
          async (base) =>
            (
              await base
                .selectFrom("tasks")
                .select("id")
                .where("owner_id", "=", titular)
                .where("title", "=", titulo)
                .execute()
            ).length,
        );
      const notas: string[] = [];
      let app = await abrir(contaNova);
      const viu = (cond: string) =>
        app.ate(cond).then(
          () => "sim",
          () => "nao",
        );
      /** A fila como está no disco, lida pela ponte: as linhas são cifradas. */
      const guardada = () =>
        app
          .js<string>(`
          const ponte = window.webkit.messageHandlers.ponte;
          let depois = null, revisao = null, naCopia = 0;
          const fila = [];
          do {
            const r = await ponte.postMessage(
              { contract: "ponte-mac/v1", type: "copia", action: "motorLer", depois, revisao });
            if (!r?.ok) return "erro " + r?.error?.code;
            for (const { id, valor } of r.data.linhas) {
              const dela = JSON.stringify(valor).includes(${JSON.stringify(titulo)});
              if (id.startsWith("fila.")) {
                const p = valor.pendencia;
                fila.push(p.comando.command + "/" + p.estado + "/env=" + Number(p.enviada) + (dela ? "/ESTA" : ""));
              } else if (id.startsWith("copia.tarefa~") && dela) naCopia++;
            }
            revisao = r.data.revisao;
            depois = r.data.proxima;
          } while (depois !== null);
          return "[" + fila.join(",") + "] copia=" + naCopia;
        `)
          .catch((erro) => `falhou ${String(erro).slice(0, 60)}`);
      const trilha = () =>
        app.js<string>(`return (globalThis.__ms27 ?? []).join(" ").slice(0, 520);`);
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
        await app.ate(caixa);
        notas.push(`antes: servico=${await noServico()} fila=${await guardada()}`);
        await encerrar(app);
        app = await abrir(contaNova);
        notas.push(`reaberto: painel=${await viu(comTexto(titulo))}`);
        notas.push(`fila=${await guardada()}`);
        notas.push(`trilha=${await trilha()}`);
        await app.js('window.dispatchEvent(new Event("focus"));');
        await pausa(3_000);
        notas.push(`apos foco=${await viu(comTexto(titulo))}`);
        await app.js(`document.querySelector('nav a[href="/tarefas"]').click();`);
        await app.ate(`document.querySelector("main h1")?.textContent === "Tarefas"`);
        notas.push(`lista=${await viu(comTexto(titulo))}`);
        await app.menu("Painel");
        await app.ate(comTexto("Tarefas de hoje"));
        notas.push(`volta ao painel=${await viu(comTexto(titulo))}`);
        const texto = (await app.texto()).replace(/\s+/g, " ");
        notas.push(
          `tela=${texto.slice(texto.indexOf("Tarefas de hoje"), texto.indexOf("Tarefas de hoje") + 120)}`,
        );
        rede.controle.fora = false;
        await app.js('window.dispatchEvent(new Event("focus"));');
        await expect
          .poll(noServico, { timeout: 30_000 })
          .toBe(1)
          .catch(() => {});
        notas.push(`com rede: servico=${await noServico()} painel=${await viu(comTexto(titulo))}`);
        await app.fechar();
      } catch (erro) {
        notas.push(`parou: ${String(erro).replace(/\s+/g, " ").slice(0, 300)}`);
      } finally {
        rede.controle.fora = false;
        await banco.fechar();
      }
      throw new Error(`MS27 ${modo} :: ${notas.join(" | ")}`);
    }, 150_000);
  }
});
