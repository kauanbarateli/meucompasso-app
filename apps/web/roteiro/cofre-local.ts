/** Prova local do mesmo cliente empacotado para os dois motores. Usa somente dados sintéticos. */
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { lerProduto } from "@app/base/produto";
import { chromium, expect, type Page, webkit } from "@playwright/test";

const [pasta, motor = "chromium", modo = "vetores"] = process.argv.slice(2);
if (!pasta || !["chromium", "webkit"].includes(motor))
  throw new Error("Informe a pasta e o motor.");
const raiz = resolve(pasta, "verificador/navegador");
const tipos: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
};
const politica = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ");
const servidor = createServer(async (pedido, resposta) => {
  try {
    const caminho = new URL(pedido.url ?? "/", "http://localhost").pathname;
    const arquivo = resolve(raiz, `.${caminho}`);
    if (!arquivo.startsWith(raiz + sep)) throw new Error("Caminho recusado.");
    const bytes = await readFile(arquivo);
    resposta
      .writeHead(200, {
        "content-type": tipos[extname(arquivo)] ?? "application/octet-stream",
        "content-security-policy": politica,
        "cache-control": "no-store",
      })
      .end(bytes);
  } catch {
    resposta.writeHead(404).end();
  }
});

async function provarTela(pagina: Page, origem: string, tema: string) {
  const senha = "Marcação sintética do Cofre ☆ 27";
  const pedidos: Promise<string>[] = [];
  const trafego: { metodo: string; caminho: string }[] = [];
  const operacoes: { nome: string; campos: string[] }[] = [];
  const registros: string[] = [];
  let situacao: Record<string, unknown> = { state: "empty" };
  let configuracoes = 0;
  let confirmacoes = 0;
  let configuracao: Record<string, string> = {};
  let passeAtivo = false;
  const passe = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const itens = new Map<string, { item_id: string; version: number; envelope: string }>();
  const resumo = (texto: string) =>
    createHash("sha256").update(Buffer.from(texto, "base64url")).digest("base64url");
  pagina.on("request", (pedido) => {
    pedidos.push(
      pedido
        .allHeaders()
        .then((headers) => JSON.stringify([headers, pedido.url(), pedido.postData()])),
    );
    const caminho = new URL(pedido.url()).pathname;
    trafego.push({ metodo: pedido.method(), caminho });
  });
  pagina.on("console", (mensagem) => registros.push(mensagem.text()));
  pagina.on("pageerror", (erro) => registros.push(erro.message));
  await pagina.addInitScript(() => {
    const passos: string[] = [];
    for (const metodo of ["pushState", "replaceState"] as const) {
      const original = history[metodo].bind(history);
      history[metodo] = (...argumentos) => {
        passos.push(JSON.stringify(argumentos));
        original(...argumentos);
      };
    }
    Object.assign(window, { passosDoHistorico: passos });
  });
  await pagina.route("**/api/v1/consultas/situacaoDoCofre", (rota) =>
    rota.fulfill({ json: { data: situacao } }),
  );
  await pagina.route("**/api/v1/comandos", async (rota) => {
    const pedido = rota.request().postDataJSON();
    const campos = pedido.changes;
    operacoes.push({ nome: pedido.command, campos: Object.keys(campos).sort() });
    if (pedido.command === "configurarCofre") {
      configuracoes++;
      assert.deepEqual(Object.keys(campos).sort(), [
        "format",
        "kdf",
        "key_proof_hash",
        "pass_proof_hash",
        "password_envelope",
        "password_salt",
        "password_verifier_hash",
        "recovery_envelope",
        "recovery_verifier_hash",
        "vault_id",
      ]);
      configuracao = Object.fromEntries(
        Object.entries(campos).map(([nome, valor]) => [nome, (valor as { next: string }).next]),
      );
      situacao = {
        format: campos.format.next,
        kdf: campos.kdf.next,
        vault_id: campos.vault_id.next,
        password_salt: campos.password_salt.next,
        state: "unconfirmed",
        revision: 1,
        generation: 1,
      };
    } else if (pedido.command === "confirmarCofre") {
      confirmacoes++;
      assert.equal(pedido.command, "confirmarCofre");
      assert.deepEqual(Object.keys(campos).sort(), ["revision", "state", "vault_id"]);
      assert.equal(campos.vault_id.next, situacao.vault_id);
      situacao = { ...situacao, state: "confirmed", revision: 2 };
    } else {
      assert.ok(passeAtivo && pedido.authorization === passe);
      assert.ok(["criarItemDoCofre", "editarItemDoCofre"].includes(pedido.command));
      const antes = itens.get(pedido.entity_id);
      if (pedido.command === "editarItemDoCofre" && antes?.version !== pedido.observed_version) {
        await rota.fulfill({ json: { receipt: { result: "conflict", version: antes?.version } } });
        return;
      }
      const version = (antes?.version ?? 0) + 1;
      if (campos.deleted.next) itens.delete(pedido.entity_id);
      else
        itens.set(pedido.entity_id, {
          item_id: pedido.entity_id,
          version,
          envelope: campos.envelope.next,
        });
      await rota.fulfill({ json: { receipt: { result: "applied", version } } });
      return;
    }
    await rota.fulfill({
      json: { receipt: { result: "applied", version: situacao.revision } },
    });
  });
  await pagina.route("**/api/v1/privadas/*", async (rota) => {
    const nome = new URL(rota.request().url()).pathname.split("/").at(-1);
    const corpo = rota.request().postDataJSON();
    if (
      nome === "abrirCofrePorSenha" &&
      resumo(corpo.verifier) === configuracao.password_verifier_hash
    ) {
      await rota.fulfill({ json: { data: { envelope: configuracao.password_envelope } } });
    } else if (
      nome === "pedirPasseDoCofre" &&
      resumo(corpo.proof) === configuracao.pass_proof_hash
    ) {
      passeAtivo = true;
      await rota.fulfill({ json: { data: { aberto: true }, authorization: passe } });
    } else if (nome === "listarItensDoCofre" && passeAtivo && corpo.authorization === passe) {
      await rota.fulfill({ json: { data: { items: [...itens.values()], after: null } } });
    } else if (nome === "bloquearCofre" && corpo.authorization === passe) {
      passeAtivo = false;
      await rota.fulfill({ json: { data: { bloqueado: true } } });
    } else {
      await rota.fulfill({
        status: 403,
        json: { error: { code: "sem_permissao", message: "Recusado." } },
      });
    }
  });

  const captura = (nome: string) =>
    pagina.screenshot({ path: resolve(pasta ?? "", `${motor}-${tema}-${nome}.png`) });
  await pagina.goto(`${origem}/tela.html?tema=${tema}`);
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect(pagina.locator("[data-assistente=fechado]")).toBeVisible();
  await captura("bloqueado");
  const protecao = pagina.getByRole("button", { name: "Ver proteção" });
  await protecao.click();
  const dialogo = pagina.getByRole("dialog", { name: "Proteção do Cofre" });
  await expect(dialogo).toBeVisible();
  await expect(
    dialogo.getByText(`O acesso é separado da sua conta do ${lerProduto().nome}.`, { exact: true }),
  ).toBeVisible();
  await expect(
    dialogo.getByText("O bloqueio está previsto ao sair ou após 5 minutos sem uso.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    dialogo.getByText("A busca geral e o Timbro ficam fora do Cofre.", { exact: true }),
  ).toBeVisible();
  await captura("protecao");
  await pagina.keyboard.press("Escape");
  await expect(protecao).toBeFocused();

  async function gerar(acao: string) {
    await pagina.getByRole("button", { name: acao }).first().click();
    const campo = pagina.getByLabel("Senha do Cofre", { exact: true });
    await expect(campo).toHaveAttribute("autocomplete", "off");
    await campo.fill(senha);
    await expect(pagina.getByText("Senha forte", { exact: true })).toBeVisible();
    await pagina.getByRole("checkbox", { name: /ninguém recupera/ }).check();
    await captura("senha");
    await pagina.getByRole("button", { name: "Gerar chave" }).click();
    const chave = pagina.getByLabel("Chave de recuperação", { exact: true });
    await expect(chave).toBeVisible({ timeout: 20_000 });
    return (await chave.textContent()) ?? "";
  }

  const anterior = await gerar("Configurar Cofre");
  const antesDoRecarregamento = await pagina.evaluate(() => ({
    endereco: location.href,
    historico: history.state,
    passos: (window as Window & { passosDoHistorico?: string[] }).passosDoHistorico,
  }));
  await pagina.reload();
  await expect(pagina.getByText(anterior, { exact: true })).toHaveCount(0);
  const atual = await gerar("Retomar configuração");
  assert.ok(anterior && atual && atual !== anterior, "A retomada precisa gerar outra chave.");
  await expect(pagina.getByText("A chave anterior não vale mais.")).toBeVisible();
  await captura("chave");
  await expect(pagina.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await pagina.getByRole("checkbox", { name: /Anotei a chave/ }).check();
  await pagina.getByRole("button", { name: "Continuar" }).click();
  const campos = pagina.getByRole("textbox", { name: /^Grupo \d+$/ });
  await expect(campos).toHaveCount(2);
  const partes = atual.split("-");
  const responder = async (correto: boolean) => {
    for (const campo of await campos.all()) {
      const id = await campo.getAttribute("id");
      const rotulo = await pagina.locator(`label[for="${id}"]`).textContent();
      const grupo = partes[Number(rotulo?.split(" ").at(-1)) - 1];
      assert.ok(grupo, "O desafio precisa nomear um grupo da chave.");
      await campo.fill(correto ? grupo : "!!!!");
    }
    await pagina.getByRole("button", { name: "Confirmar chave" }).click();
  };
  await captura("confirmacao");
  await responder(false);
  await expect(pagina.getByRole("alert")).toContainText("Os grupos não conferem");
  assert.equal(confirmacoes, 0);
  const revalidacao = pagina.waitForResponse(
    (resposta) =>
      new URL(resposta.url()).pathname === "/api/v1/consultas/situacaoDoCofre" && resposta.ok(),
  );
  await responder(true);
  await revalidacao;
  await expect(pagina.getByRole("status")).toContainText("Chave confirmada");
  assert.equal(configuracoes, 2);
  assert.equal(confirmacoes, 1);

  // O mesmo cliente deriva, abre, cifra e bloqueia sem pôr os textos em pedidos.
  await pagina.getByRole("button", { name: "Desbloquear" }).first().click();
  await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(senha);
  await pagina.getByRole("button", { name: "Desbloquear" }).click();
  await expect(pagina.getByRole("heading", { name: "Itens privados" })).toBeVisible({
    timeout: 20_000,
  });
  await pagina.getByRole("button", { name: "Novo item" }).click();
  await pagina.getByLabel("Título").fill("Marcador sintético do item");
  await pagina.getByLabel("Usuário").fill("usuario-sintetico");
  await pagina.getByLabel("Senha", { exact: true }).fill("segredo-sintetico-do-item");
  await pagina.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(
    pagina.getByRole("button", { name: "Marcador sintético do item, Login", exact: true }),
  ).toBeVisible();
  await expect(pagina.getByRole("heading", { name: "Marcador sintético do item" })).toBeVisible();
  await pagina.getByRole("button", { name: "Bloquear", exact: true }).click();
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect(pagina.getByText("Marcador sintético do item")).toHaveCount(0);

  // A casca protege a página ao dormir ou bloquear a tela, inclusive com edição em curso.
  await pagina.getByRole("button", { name: "Desbloquear" }).first().click();
  await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(senha);
  await pagina.getByRole("button", { name: "Desbloquear" }).click();
  await expect(pagina.getByRole("heading", { name: "Itens privados" })).toBeVisible({
    timeout: 20_000,
  });
  await pagina.getByRole("button", { name: "Novo item" }).click();
  await pagina.getByLabel("Título").fill("Rascunho sintético de repouso");
  await pagina.evaluate(() => window.dispatchEvent(new Event("casca:proteger")));
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect(pagina.getByText("Rascunho sintético de repouso")).toHaveCount(0);
  await expect(
    pagina.getByText("O Cofre foi bloqueado e a edição não salva foi perdida."),
  ).toBeVisible();
  // Uma segunda notificação, ao voltar, não apaga o aviso de perda.
  await pagina.evaluate(() => window.dispatchEvent(new Event("casca:proteger")));
  await expect(
    pagina.getByText("O Cofre foi bloqueado e a edição não salva foi perdida."),
  ).toBeVisible();

  const armazenamento = await pagina.evaluate(async () => ({
    local: { ...localStorage },
    sessao: { ...sessionStorage },
    cookies: document.cookie,
    bancos: await indexedDB.databases(),
    caches: await caches.keys(),
    endereco: location.href,
    historico: history.state,
    passos: (window as Window & { passosDoHistorico?: string[] }).passosDoHistorico,
  }));
  const visivel = JSON.stringify([
    await Promise.all(pedidos),
    registros,
    antesDoRecarregamento,
    armazenamento,
  ]);
  const marcadores = [
    senha,
    "Marcador sintético do item",
    "usuario-sintetico",
    "segredo-sintetico-do-item",
    encodeURIComponent(senha),
    anterior,
    atual,
    anterior.replace(/-/g, ""),
    atual.replace(/-/g, ""),
  ];
  for (const valor of marcadores) {
    assert.ok(
      !visivel.includes(valor),
      "Uma credencial apareceu em pedido, registro, erro ou armazenamento.",
    );
  }
  assert.deepEqual(armazenamento.bancos, []);
  assert.deepEqual(armazenamento.caches, []);
  await writeFile(
    resolve(pasta ?? "", `${motor}-${tema}-trafego.json`),
    JSON.stringify({ motor, tema, pedidos: trafego, operacoes }, null, 2),
  );
  console.log(
    `${motor} ${tema}: fluxo, histórico, 2 configurações, confirmação e ausência de credenciais em ${pedidos.length} pedidos.`,
  );
}

await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
const endereco = servidor.address();
assert.ok(endereco && typeof endereco !== "string");
const origem = `http://127.0.0.1:${endereco.port}`;
try {
  const navegador = await (motor === "webkit" ? webkit : chromium).launch();
  try {
    if (modo === "vetores") {
      const pagina = await navegador.newPage({ viewport: { width: 1440, height: 900 } });
      await pagina.goto(`${origem}/pagina.html`);
      const prova = await pagina.evaluate(async () =>
        (
          window as Window & {
            prova?: { conferir(): Promise<{ passou: number; falhou: string[] }> };
          }
        ).prova?.conferir(),
      );
      assert.ok(prova && prova.passou > 0, "Os vetores não foram executados.");
      assert.deepEqual(prova.falhou, []);
      console.log(`${motor}: ${prova.passou} provas dos vetores passaram.`);
    } else {
      for (const tema of modo === "telas" ? ["claro", "grafite"] : [modo]) {
        const tela = await navegador.newPage({ viewport: { width: 1440, height: 900 } });
        try {
          await provarTela(tela, origem, tema);
        } finally {
          await tela.close();
        }
      }
    }
  } finally {
    await navegador.close();
  }
} finally {
  servidor.close();
}
