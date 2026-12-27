/**
 * O app de verdade, com janela. Só roda pelo `scripts/ensaiar.sh`, depois de compilado:
 * abre o app de ensaio, conduz a página pela entrada padrão e captura só a janela dele.
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { cp, mkdir, rm } from "node:fs/promises";
import { createServer, request, type Server } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fuso, instante } from "@app/base/tempo";
import { aceitar, contaNoServidor } from "@app/conta/servidor";
import { criarBanco } from "@app/servidor/banco";
import { criarIdentidade } from "@app/servidor/identidade";
import { exigirBancoLocal } from "@app/testes/banco-local";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { textosAtuais } from "../../web/legal/textos.ts";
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
  pedirAoSistemaParaEncerrar,
  saiuEm,
} from "./janela.ts";

const PASTA = process.env.ENSAIO_DO_APP ?? "";
const RAIZ = fileURLToPath(new URL("../../../", import.meta.url));
const lerJson = (caminho: string) => JSON.parse(readFileSync(caminho, "utf8"));
const NOME = lerJson(join(RAIZ, "produto.json")).name as string;
const PROVAS = join(RAIZ, "dist/mac/provas");
const prova = (nome: string) => `${PROVAS}/${nome}.png`;
/** A cópia sem isolamento guarda dados fora do contêiner: identificador que só o ensaio usa. */
const ID_SEM_REDE = "br.organizacaopessoal.mac.semrede.ensaio";
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

/**
 * Entre o app e o serviço. Com `cortar`, o envio chega e é aplicado, e a resposta se perde.
 */
function atravessador(atras: number) {
  const controle = { cortar: false };
  const servidor: Server = createServer((pedido, resposta) => {
    const { url: path, method, headers } = pedido;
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

describe.skipIf(!PASTA)("o app de Mac com janela", { timeout: 60_000 }, () => {
  let servidor: ChildProcess;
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
    await criarConta();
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
      capturar(app, prova(`painel-${tema}`));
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
    capturar(app, prova("tarefas"));
    await app.menu("Painel");
    await app.ate(comTexto("Tarefas de hoje"));
    expect((await app.estado()).url).toBe("pacote://app/");
    // Sem texto por salvar, encerrar não pergunta nada.
    await app.menu(`Encerrar ${NOME}`);
    await app.fim;
  });

  it("abre a Biblioteca pelo menu do app e relê a página gravada pela ponte nativa", async () => {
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

  it("abre o Drive pelo menu, cria uma pasta e a relê ao recarregar o app", async () => {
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

    await app.js(clicar("Nova pasta"));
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
    // Com o texto na janela, ⌘R pergunta antes: continuar fica no mesmo documento, com o texto.
    const pergunta = `document.querySelector(".casca-descarte")`;
    await app.js(`window.marcaDoEnsaio = true;`);
    await app.menu("Recarregar");
    await app.ate(pergunta);
    await app.js(clicar("Continuar editando"));
    await app.ate(`!${pergunta}`);
    expect(
      await app.js(
        `return [window.marcaDoEnsaio, document.querySelector("dialog[open] input").value];`,
      ),
    ).toEqual([true, TITULO]);
    await app.menu("Recarregar");
    await app.ate(pergunta);
    await app.js(clicar("Descartar"));
    await app.ate(comTexto("Tarefa salva"));
    capturar(app, prova("retomada"));
    await app.js(clicar("Voltar ao painel"));
    await app.menu("Recarregar");
    await pausa(500);
    await app.ate(comTexto(TITULO));
    expect(
      await app.js(`return document.body.innerText.split(${JSON.stringify(TITULO)}).length - 1;`),
    ).toBe(1);
    await app.fechar();
  });

  it("sem texto por salvar, o sinal e o pedido do sistema encerram na hora", async () => {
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

  it("com texto por salvar, Ir > Painel e Encerrar perguntam antes", async () => {
    const app = await abrir(instalada);
    await app.ate(comTexto("Tarefa do ensaio"));
    const pergunta = `document.querySelector(".casca-descarte")`;
    const campo = `document.querySelector("dialog[open] input")`;
    const escrever = async () => {
      await app.js(`document.querySelector('button[aria-label="Adicionar tarefa"]').click();`);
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
    // O clique sai depois da resposta desta ordem: o app acaba em seguida.
    await app.js(`setTimeout(() => { ${clicar("Descartar")} }, 100);`);
    await app.fim;
  });

  it("com a página travada, ⌘R recarrega e o pedido do sistema encerra assim mesmo", async () => {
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
    capturar(app, prova("vitrine"));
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
    capturar(app, prova("nome-trocado"));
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
    capturar(app, prova("sem-sessao"));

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
      capturar(app, prova(`sem-rede-${quadro}`));
      await pausa(250);
    }
    await app.ate(comTexto("Sem internet"));
    const texto = await app.texto();
    expect(texto).toContain("Tarefas de hoje");
    expect(texto).toContain("Não foi possível carregar as tarefas.");
    const estado = await app.estado();
    expect(estado.url).toBe("pacote://app/");
    expect(estado.menus.length).toBe(6);
    capturar(app, prova("sem-rede"));
    await app.fechar();
  });
});
