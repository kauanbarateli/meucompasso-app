/** Regressões da tela do Cofre em Chromium ou WebKit, com serviço sintético. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { chromium, expect, type Route, webkit } from "@playwright/test";

const [pasta, motor = "chromium"] = process.argv.slice(2);
if (!pasta) throw new Error("Informe a pasta.");
const raiz = resolve(pasta, "verificador/navegador");
const tipos: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
};
const servidor = createServer(async (pedido, resposta) => {
  try {
    const arquivo = resolve(raiz, `.${new URL(pedido.url ?? "/", "http://localhost").pathname}`);
    if (!arquivo.startsWith(raiz + sep)) throw new Error("fora");
    const bytes = await readFile(arquivo);
    resposta
      .writeHead(200, { "content-type": tipos[extname(arquivo)] ?? "application/octet-stream" })
      .end(bytes);
  } catch {
    resposta.writeHead(404).end();
  }
});
await new Promise<void>((ok) => servidor.listen(0, "127.0.0.1", ok));
const { port } = servidor.address() as { port: number };

const SENHA = "Marcação sintética do Cofre ☆ 27";
const SENHA_RECUPERADA = "Nova senha sintética do Cofre ☆ 28";
const PASSE = "A".repeat(43);
let situacao: Record<string, unknown> = { state: "empty" };
let semRede = false;
let falharSessao = false;
let leiturasDaSituacao = 0;
let acessoRecusado = false;
let passeVale = false;
let recusarPasse = false;
let expirarNaProximaListagem = false;
let pedidosDePasse = 0;
let pedidosDeBloqueio = 0;
let conflitoNoProximo = false;
let perderRespostaDaTroca = false;
let falharAntesDaTroca = false;
let recusarTroca = false;
let falhaDoItem: "recusado" | "perdido" | "cota" | "cota-local" | null = null;
const listagemDeProva: { segurar: boolean; liberar: (() => void) | null } = {
  segurar: false,
  liberar: null,
};
const envioDeProva: { segurar: boolean; liberar: (() => void) | null } = {
  segurar: false,
  liberar: null,
};
let perderRespostaDoRecomeco = false;
const recibosDeTroca = new Map<string, object>();
const enviosDeTroca: string[] = [];
const envios: string[] = [];
let configuracao: Record<string, string> = {};
const itens = new Map<string, { item_id: string; version: number; envelope: string }>();

const navegador = await (motor === "webkit" ? webkit : chromium).launch();
const contexto = await navegador.newContext();
const pagina = await contexto.newPage();
pagina.on("dialog", (dialogo) => void dialogo.accept());
await pagina.context().addInitScript(() => {
  window.confirm = () => false;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => {},
      readText: async () => {
        throw new Error("limpeza recusada sintética");
      },
    },
  });
});
await pagina.clock.install();
await pagina
  .context()
  .route("**/api/v1/consultas/minhaConta*", (rota) =>
    falharSessao ? rota.abort("connectionfailed") : rota.fulfill({ json: { data: {} } }),
  );
await pagina.context().route("**/api/v1/consultas/situacaoDoCofre*", (rota) => {
  leiturasDaSituacao++;
  return semRede
    ? rota.abort()
    : acessoRecusado
      ? rota.fulfill({ status: 403, json: { error: { code: "sem_permissao", message: "Não." } } })
      : rota.fulfill({ json: { data: situacao } });
});
await pagina.context().route("**/api/v1/privadas/*", async (rota) => {
  const nome = new URL(rota.request().url()).pathname.split("/").at(-1);
  if (nome === "abrirCofrePorSenha" || nome === "abrirCofrePorRecuperacao") {
    const { verifier } = rota.request().postDataJSON();
    const via = nome === "abrirCofrePorSenha" ? "password" : "recovery";
    const resumo = createHash("sha256")
      .update(Buffer.from(verifier, "base64url"))
      .digest("base64url");
    if (resumo !== configuracao[`${via}_verifier_hash`])
      return rota.fulfill({
        status: 403,
        json: { error: { code: "sem_permissao", message: "Não." } },
      });
    return rota.fulfill({ json: { data: { envelope: configuracao[`${via}_envelope`] } } });
  }
  if (nome === "pedirPasseDoCofre") {
    pedidosDePasse++;
    if (recusarPasse)
      return rota.fulfill({
        status: 403,
        json: { error: { code: "sem_permissao", message: "Não." } },
      });
    passeVale = true;
    return rota.fulfill({ json: { data: { aberto: true }, authorization: PASSE } });
  }
  if (nome === "listarItensDoCofre" && expirarNaProximaListagem) {
    expirarNaProximaListagem = false;
    passeVale = false;
  }
  if (nome === "listarItensDoCofre" && passeVale) {
    if (listagemDeProva.segurar) {
      await new Promise<void>((resolver) => {
        listagemDeProva.liberar = resolver;
      });
      listagemDeProva.segurar = false;
      listagemDeProva.liberar = null;
    }
    return rota.fulfill({ json: { data: { items: [...itens.values()], after: null } } });
  }
  if (nome === "bloquearCofre") {
    pedidosDeBloqueio++;
    return rota.fulfill({ json: { data: { bloqueado: true } } });
  }
  return rota.fulfill({ status: 403, json: { error: { code: "sem_permissao", message: "Não." } } });
});
await pagina.context().route("**/api/v1/comandos", async (rota) => {
  const { command, changes, entity_id, operation_id } = rota.request().postDataJSON();
  if (envioDeProva.segurar && command === "criarItemDoCofre") {
    await new Promise<void>((resolver) => {
      envioDeProva.liberar = resolver;
    });
    envioDeProva.segurar = false;
    envioDeProva.liberar = null;
  }
  if (command === "criarItemDoCofre" || command === "editarItemDoCofre") {
    envios.push(operation_id);
    const falha = falhaDoItem;
    falhaDoItem = null;
    if (falha === "perdido") return rota.abort();
    if (falha === "cota-local")
      return rota.fulfill({
        status: 429,
        json: {
          error: {
            code: "limite_gravacoes_conta_nova",
            message: "O limite de gravações desta conta foi atingido. Tente novamente amanhã.",
          },
        },
      });
    if (falha === "cota")
      return rota.fulfill({
        status: 429,
        json: {
          error: {
            code: "limite_gravacoes_conta_nova",
            message:
              "O limite diário de gravações desta conta foi atingido. Tente novamente em até 42 minutos.",
          },
        },
      });
    if (falha === "recusado")
      return rota.fulfill({ json: { receipt: { result: "rejected", version: null } } });
  }
  if (command === "editarItemDoCofre" && conflitoNoProximo) {
    conflitoNoProximo = false;
    return rota.fulfill({ json: { receipt: { result: "conflict", version: 2 } } });
  }
  if (command === "recomecarCofre") {
    if (perderRespostaDoRecomeco) {
      perderRespostaDoRecomeco = false;
      return rota.abort();
    }
    if (
      changes.account_password?.next !== "senha sintética da conta" ||
      changes.confirm?.next !== true
    )
      return rota.fulfill({
        status: 403,
        json: { error: { code: "sem_permissao", message: "Não." } },
      });
    itens.clear();
    situacao = { state: "empty" };
    passeVale = false;
    return rota.fulfill({ json: { receipt: { result: "applied", version: 4 } } });
  }
  if (command === "trocarCofrePorRecuperacao" || command === "trocarCofrePorSenha") {
    if (falharAntesDaTroca) {
      falharAntesDaTroca = false;
      return rota.abort();
    }
    if (recusarTroca) {
      recusarTroca = false;
      return rota.fulfill({
        status: 403,
        json: { error: { code: "sem_permissao", message: "Não." } },
      });
    }
    enviosDeTroca.push(operation_id);
    const anterior = recibosDeTroca.get(operation_id);
    if (anterior) return rota.fulfill({ json: { receipt: anterior } });
    for (const nome of [
      "password_salt",
      "password_envelope",
      "password_verifier_hash",
      "recovery_envelope",
      "recovery_verifier_hash",
    ])
      configuracao[nome] = changes[nome].next;
    situacao = {
      ...situacao,
      password_salt: configuracao.password_salt,
      generation: Number(situacao.generation) + 1,
      revision: Number(situacao.revision) + 1,
    };
    passeVale = false;
    const receipt = { result: "applied", version: situacao.revision };
    recibosDeTroca.set(operation_id, receipt);
    if (perderRespostaDaTroca) {
      perderRespostaDaTroca = false;
      return rota.abort();
    }
    return rota.fulfill({ json: { receipt } });
  }
  if (command === "configurarCofre") {
    configuracao = Object.fromEntries(
      Object.entries(changes).map(([nome, valor]) => [nome, (valor as { next: string }).next]),
    );
    const { format, kdf, vault_id, password_salt } = configuracao;
    situacao = {
      format,
      kdf,
      vault_id,
      password_salt,
      state: "unconfirmed",
      revision: 1,
      generation: 1,
    };
  } else if (command === "confirmarCofre")
    situacao = { ...situacao, state: "confirmed", revision: 2 };
  else if (!passeVale)
    return rota.fulfill({
      status: 403,
      json: { error: { code: "sem_permissao", message: "Não." } },
    });
  else if (changes.deleted?.next === true) itens.delete(entity_id);
  else
    itens.set(entity_id, {
      item_id: entity_id,
      version: (itens.get(entity_id)?.version ?? 0) + 1,
      envelope: changes.envelope.next,
    });
  return rota.fulfill({
    json: { receipt: { result: "applied", version: (situacao.revision as number) ?? 1 } },
  });
});

const botao = (name: string) => pagina.getByRole("button", { name, exact: true });
const item = (titulo: string, tipo: "Login" | "Nota segura" = "Login") =>
  botao(`${titulo}, ${tipo}`);
async function abrir() {
  await botao("Desbloquear").first().click();
  await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
  await botao("Desbloquear").click();
  await expect(pagina.getByRole("heading", { name: "Itens privados" })).toBeVisible({
    timeout: 30_000,
  });
}
async function guardar(titulo: string) {
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill(titulo);
  await pagina.getByLabel("Senha", { exact: true }).fill("segredo-sintetico");
  await botao("Guardar").click();
  await expect(item(titulo)).toBeVisible();
}
let errados = 0;
async function provar(nome: string, prova: () => Promise<void>) {
  try {
    await prova();
    console.log(`CERTO  ${nome}`);
  } catch (erro) {
    errados++;
    console.log(`ERRADO ${nome}: ${String(erro).split("\n")[0]}`);
  }
  semRede = false;
  falharSessao = false;
  perderRespostaDoRecomeco = false;
  falharAntesDaTroca = false;
  falhaDoItem = null;
  listagemDeProva.liberar?.();
  listagemDeProva.liberar = null;
  listagemDeProva.segurar = false;
  envioDeProva.liberar?.();
  envioDeProva.liberar = null;
  envioDeProva.segurar = false;
  acessoRecusado = false;
  recusarPasse = false;
  expirarNaProximaListagem = false;
  await pagina.goto(`http://127.0.0.1:${port}/tela.html`);
}

await pagina.goto(`http://127.0.0.1:${port}/tela.html`);
await botao("Configurar Cofre").first().click();
await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
await pagina.getByRole("checkbox", { name: /ninguém recupera/ }).check();
await botao("Gerar chave").click();
const chave = pagina.getByLabel("Chave de recuperação", { exact: true });
await expect(chave).toBeVisible({ timeout: 30_000 });
const partes = ((await chave.textContent()) ?? "").split("-");
await pagina.getByRole("checkbox", { name: /Anotei a chave/ }).check();
await botao("Continuar").click();
for (const campo of await pagina.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
  const rotulo = await pagina
    .locator(`label[for="${await campo.getAttribute("id")}"]`)
    .textContent();
  await campo.fill(partes[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
}
await botao("Confirmar chave").click();
await expect(pagina.getByText("Chave confirmada")).toBeVisible();

await provar("a cota de conta nova informa o limite e o tempo de espera", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Item sintético de cota");
  await pagina.getByLabel("Senha", { exact: true }).fill("segredo-sintetico");
  falhaDoItem = "cota";
  await botao("Guardar").click();
  await expect(
    pagina.getByText(
      "O limite diário de gravações desta conta foi atingido. Tente novamente em até 42 minutos.",
    ),
  ).toBeVisible();
  await expect(pagina.getByText("A conexão foi interrompida. Tente de novo.")).toHaveCount(0);
  await expect(botao("Tentar mesmo envio")).toHaveCount(0);
  await expect(pagina.getByLabel("Título")).toBeEnabled();
  await pagina.getByLabel("Título").fill("Item corrigido após cota");
  const antes = envios.length;
  await botao("Guardar").click();
  await expect(item("Item corrigido após cota")).toBeVisible();
  expect(envios[antes]).not.toBe(envios[antes - 1]);
});

await provar("a mensagem local da ponte também estima a espera da cota", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Item sintético de cota local");
  await pagina.getByLabel("Senha", { exact: true }).fill("segredo-sintetico");
  falhaDoItem = "cota-local";
  await botao("Guardar").click();
  await expect(
    pagina.getByText(
      /limite diário de gravações desta conta.*em cerca de [1-9][0-9]* (minutos?|horas?)\./,
    ),
  ).toBeVisible();
});

await provar("a cota ao excluir libera nova tentativa sem apagar o item", async () => {
  await abrir();
  await guardar("Item sintético para exclusão");
  falhaDoItem = "cota";
  await botao("Excluir").click();
  await pagina
    .getByRole("region", { name: "Excluir este item?" })
    .getByRole("button", { name: "Excluir" })
    .click();
  await expect(
    pagina.getByText(/limite diário de gravações desta conta.*42 minutos/),
  ).toBeVisible();
  await expect(item("Item sintético para exclusão")).toBeVisible();
  await expect(botao("Tentar mesmo envio")).toHaveCount(0);
  const antes = envios.length;
  await botao("Excluir").click();
  await pagina
    .getByRole("region", { name: "Excluir este item?" })
    .getByRole("button", { name: "Excluir" })
    .click();
  await expect(pagina.getByText("Item excluído.")).toBeVisible();
  expect(envios[antes]).not.toBe(envios[antes - 1]);
});

await provar("o item aberto explica o bloqueio e abre a proteção por teclado", async () => {
  await abrir();
  await guardar("Item sintético de proteção");
  await expect(pagina.locator(".cofre-tela[data-sem-retorno-de-foco]")).toBeVisible();
  const detalhe = pagina.getByRole("region", { name: "Detalhe do item" });
  await expect(detalhe.getByText("Bloqueio após 5 minutos sem uso", { exact: true })).toBeVisible();
  const protecao = detalhe.getByRole("button", { name: "Ver proteção", exact: true });
  await protecao.focus();
  await pagina.keyboard.press("Enter");
  const janela = pagina.getByRole("dialog", { name: "Proteção do Cofre" });
  await expect(janela).toBeVisible();
  await expect(
    janela.getByText("O bloqueio está previsto ao sair ou após 5 minutos sem uso."),
  ).toBeVisible();
  await pagina.keyboard.press("Escape");
  await expect(janela).toBeHidden();
  await expect(protecao).toBeFocused();
});

await provar("o bloqueio por inatividade fecha a proteção aberta sobre o item", async () => {
  await abrir();
  await guardar("Item sintético para bloqueio com proteção");
  const detalhe = pagina.getByRole("region", { name: "Detalhe do item" });
  await detalhe.getByRole("button", { name: "Ver proteção", exact: true }).click();
  await expect(pagina.getByRole("dialog", { name: "Proteção do Cofre" })).toBeVisible();
  await pagina.clock.fastForward(301_000);
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect(pagina.locator("dialog")).toHaveCount(0);
  await expect(pagina.getByText("Item sintético para bloqueio com proteção")).toHaveCount(0);
});

async function visibilidadeDoVigia(estado: "hidden" | "visible") {
  await pagina.evaluate((valor) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => valor });
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => valor === "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, estado);
}

await provar("ao voltar à aba, o foco e a posição no campo do Cofre são restaurados", async () => {
  await pagina.goto(`http://127.0.0.1:${port}/tela-vigia.html`);
  await expect(pagina.locator("html[data-vigia]")).toBeAttached();
  await abrir();
  await botao("Novo item").click();
  const titulo = pagina.getByLabel("Título");
  await titulo.fill("Rascunho com cursor");
  await titulo.focus();
  await titulo.evaluate((campo) => (campo as HTMLInputElement).setSelectionRange(4, 4));
  await visibilidadeDoVigia("hidden");
  await titulo.evaluate((campo) => (campo as HTMLElement).blur());
  await visibilidadeDoVigia("visible");
  await expect(titulo).toBeFocused();
  expect(await titulo.evaluate((campo) => (campo as HTMLInputElement).selectionStart)).toBe(4);
  await expect(titulo).toHaveValue("Rascunho com cursor");
});

await provar("ao bloquear escondido, a volta não foca o campo desmontado", async () => {
  await pagina.goto(`http://127.0.0.1:${port}/tela-vigia.html`);
  await expect(pagina.locator("html[data-vigia]")).toBeAttached();
  await abrir();
  await botao("Novo item").click();
  const titulo = pagina.getByLabel("Título");
  await titulo.fill("Rascunho que será protegido");
  await titulo.focus();
  await pagina.evaluate(() => {
    const campo = document.querySelector<HTMLInputElement>("#cofre-item-titulo");
    if (!campo) throw new Error("Campo ausente.");
    (window as typeof window & { campoFraco?: WeakRef<HTMLInputElement> }).campoFraco = new WeakRef(
      campo,
    );
  });
  await visibilidadeDoVigia("hidden");
  await pagina.clock.fastForward(301_000);
  await expect(pagina.locator("#cofre-item-titulo")).toHaveCount(0);
  await visibilidadeDoVigia("visible");
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  expect(
    await pagina.evaluate(
      () =>
        document.activeElement ===
        (window as typeof window & { campoFraco?: WeakRef<HTMLInputElement> }).campoFraco?.deref(),
    ),
  ).toBe(false);
});

await provar("o aviso de sessão abre sem guardar o campo do Cofre como foco nativo", async () => {
  await pagina.goto(`http://127.0.0.1:${port}/tela-vigia.html`);
  await expect(pagina.locator("html[data-vigia]")).toBeAttached();
  await abrir();
  await botao("Novo item").click();
  const titulo = pagina.getByLabel("Título");
  await titulo.fill("Rascunho sob aviso");
  await titulo.focus();
  await pagina.evaluate(() => {
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      document.documentElement.dataset.avisoComFocoReservado = String(
        Boolean(document.activeElement?.closest("[data-sem-retorno-de-foco]")),
      );
      return original.call(this);
    };
  });
  falharSessao = true;
  await visibilidadeDoVigia("visible");
  await expect(pagina.locator("dialog.aviso-da-sessao")).toBeVisible();
  await expect(pagina.locator("html")).toHaveAttribute("data-aviso-com-foco-reservado", "false");
});

await provar("trancar limpa o último campo lembrado sem expor seu conteúdo", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Senha", { exact: true }).fill("Senha sintética para o teste de foco");
  const lembrado = () =>
    pagina.evaluate(
      () => (window as unknown as { __cofreTemCampoLembrado: boolean }).__cofreTemCampoLembrado,
    );
  await expect.poll(lembrado).toBe(true);
  await botao("Bloquear").click();
  await botao("Descartar alterações").click();
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect.poll(lembrado).toBe(false);
  await expect(pagina.locator("#cofre-item-senha")).toHaveCount(0);
});

await provar("lista em leitura não impede criar nem escolher item", async () => {
  itens.clear();
  listagemDeProva.segurar = true;
  await abrir();
  await expect.poll(() => listagemDeProva.liberar !== null).toBe(true);
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Rascunho durante a primeira leitura");
  await botao("Cancelar").click();
  await expect(
    pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
  ).toBeVisible();
  await botao("Descartar alterações").click();
  listagemDeProva.liberar?.();
  await expect(pagina.getByText("Carregando itens…")).toHaveCount(0);
  await guardar("Item para escolher durante leitura");
  await expect(pagina.getByText("Carregando itens…")).toHaveCount(0);
  listagemDeProva.segurar = true;
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Item que inicia a leitura");
  await botao("Guardar").click();
  await expect.poll(() => listagemDeProva.liberar !== null).toBe(true);
  await item("Item para escolher durante leitura").click();
  await expect(
    pagina.getByRole("heading", { name: "Item para escolher durante leitura" }),
  ).toBeVisible();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Rascunho durante atualização");
  await item("Item para escolher durante leitura").click();
  await expect(
    pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
  ).toBeVisible();
  await botao("Descartar alterações").click();
  await expect(
    pagina.getByRole("heading", { name: "Item para escolher durante leitura" }),
  ).toBeVisible();
  listagemDeProva.liberar?.();
});

await provar(
  "cancelar, trocar item e bloquear preservam e descartam com pergunta na página",
  async () => {
    await abrir();
    await guardar("Item alvo sintético");
    await botao("Novo item").click();
    await botao("Cancelar").click();
    await expect(
      pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
    ).toHaveCount(0);
    await botao("Novo item").click();
    await pagina.getByLabel("Título").fill("Rascunho sintético");
    await pagina.getByLabel("Usuário").fill("Usuário sintético");
    await pagina.getByLabel("Senha", { exact: true }).fill("Senha sintética");
    await botao("Cancelar").click();
    await expect(
      pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
    ).toBeVisible();
    await expect(pagina.getByLabel("Senha", { exact: true })).toBeHidden();
    await pagina.keyboard.press("Escape");
    await pagina.keyboard.press("Escape");
    await expect(
      pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
    ).toBeVisible();
    await botao("Continuar editando").click();
    await expect(pagina.getByLabel("Senha", { exact: true })).toBeFocused();
    await expect(pagina.getByLabel("Usuário")).toHaveValue("Usuário sintético");
    await expect(pagina.getByLabel("Senha", { exact: true })).toHaveValue("Senha sintética");
    await item("Item alvo sintético").click();
    await botao("Continuar editando").click();
    await expect(pagina.getByLabel("Título")).toHaveValue("Rascunho sintético");
    await botao("Trocar senha e chave").click();
    await expect(
      pagina.getByRole("heading", { name: "Descartar a edição não salva para trocar a senha?" }),
    ).toBeVisible();
    await botao("Continuar editando").click();
    await botao("Bloquear").click();
    await expect(
      pagina.getByRole("heading", {
        name: "Descartar a edição que ainda não foi salva e bloquear?",
      }),
    ).toBeVisible();
    await botao("Continuar editando").click();
    await botao("Cancelar").click();
    await botao("Descartar alterações").click();
    await expect(pagina.getByLabel("Título")).toHaveCount(0);
    await item("Item alvo sintético").click();
    await botao("Editar").click();
    await botao("Cancelar").click();
    await expect(
      pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
    ).toHaveCount(0);
    await botao("Excluir").click();
    await expect(pagina.getByRole("heading", { name: "Excluir este item?" })).toBeVisible();
    await pagina
      .getByRole("region", { name: "Excluir este item?" })
      .getByRole("button", { name: "Cancelar" })
      .click();
    await expect(botao("Excluir")).toBeFocused();
    await botao("Excluir").click();
    await pagina
      .getByRole("region", { name: "Excluir este item?" })
      .getByRole("button", { name: "Excluir" })
      .click();
    await expect(pagina.getByText("Item excluído.")).toBeVisible();
  },
);

await provar(
  "as escolhas de trocar item, trocar senha e bloquear executam após o descarte",
  async () => {
    await abrir();
    await guardar("Destino sintético");
    await botao("Novo item").click();
    await pagina.getByLabel("Título").fill("Primeiro rascunho");
    await item("Destino sintético").click();
    await botao("Descartar alterações").click();
    await expect(botao("Editar")).toBeVisible();
    await botao("Editar").click();
    await pagina.getByLabel("Usuário").fill("Pessoa sintética");
    await botao("Trocar senha e chave").click();
    await botao("Descartar alterações").click();
    await expect(pagina.getByLabel("Senha atual do Cofre")).toBeVisible();
    await botao("Cancelar").click();
    await botao("Novo item").click();
    await pagina.getByLabel("Título").fill("Outro rascunho");
    await botao("Bloquear").click();
    await botao("Descartar alterações").click();
    await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(pagina.locator("#cofre-item-titulo")).toHaveCount(0);
  },
);

await provar("nota segura continua inteira e o bloqueio vence pergunta aberta", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Tipo").selectOption("note");
  await pagina.getByLabel("Título").fill("Nota sintética");
  await pagina.getByLabel("Nota", { exact: true }).fill("Texto da nota sintética");
  await botao("Cancelar").click();
  await botao("Continuar editando").click();
  await expect(pagina.getByLabel("Nota", { exact: true })).toHaveValue("Texto da nota sintética");
  await expect(pagina.getByLabel("Nota", { exact: true })).toBeFocused();
  await botao("Bloquear").click();
  await expect(
    pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva e bloquear?" }),
  ).toBeVisible();
  await pagina.clock.fastForward(301_000);
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect(pagina.locator("#cofre-item-nota")).toHaveCount(0);
  await expect(
    pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva e bloquear?" }),
  ).toHaveCount(0);
});

// Cada pergunta deve ser destruída pelos três meios, mesmo sem sessão aberta nesta aba.
async function abrirPerguntaDe(t: "excluir" | "troca" | "recomeço") {
  if (t === "excluir") {
    await abrir();
    await guardar("Item para bloqueio sintético");
    await botao("Excluir").click();
    return "Excluir este item?";
  }
  await botao("Desbloquear").first().click();
  if (t === "recomeço") {
    await botao("Perdi a senha e a chave").click();
    await pagina.getByLabel("Senha da conta").fill("senha sintética da conta");
    await pagina.getByRole("checkbox", { name: /itens serão apagados/ }).check();
    perderRespostaDoRecomeco = true;
    await botao("Apagar o Cofre").click();
    await expect(botao("Tentar de novo")).toBeVisible();
    await botao("Voltar").click();
    return "A exclusão pode ter sido concluída. Sair sem confirmar o resultado?";
  }
  await botao("Usar chave de recuperação").click();
  await pagina.getByLabel("Chave de recuperação", { exact: true }).fill(partes.join("-"));
  await botao("Continuar").click();
  await pagina.getByLabel("Nova senha do Cofre").fill("Senha sintética alternativa ☆ 72");
  await botao("Gerar nova chave").click();
  const chave = pagina.getByLabel("Nova chave de recuperação");
  await expect(chave).toBeVisible({ timeout: 30_000 });
  const grupos = ((await chave.textContent()) ?? "").split("-");
  await pagina.getByRole("checkbox", { name: /Anotei a nova chave/ }).check();
  await botao("Continuar").click();
  for (const campo of await pagina.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
    const rotulo = await pagina
      .locator(`label[for="${await campo.getAttribute("id")}"]`)
      .textContent();
    await campo.fill(grupos[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
  }
  falharAntesDaTroca = true;
  await botao("Confirmar troca").click();
  await expect(botao("Tentar de novo")).toBeVisible();
  await botao("Cancelar").click();
  return "A troca pode ter sido concluída. Guarde a chave nova e a anterior até confirmar qual funciona. Sair agora?";
}

for (const pergunta of ["excluir", "troca", "recomeço"] as const) {
  for (const motivo of ["tempo", "casca", "outra aba"] as const) {
    await provar(`bloqueio por ${motivo} encerra a pergunta de ${pergunta}`, async () => {
      itens.clear();
      const texto = await abrirPerguntaDe(pergunta);
      await expect(pagina.getByRole("heading", { name: texto })).toBeVisible();
      await pagina.keyboard.press("Escape");
      await expect(pagina.getByRole("heading", { name: texto })).toBeVisible();
      if (pergunta === "troca") {
        await botao("Continuar").click();
        await expect(pagina.getByRole("textbox", { name: /^Grupo \d+$/ }).last()).toBeFocused();
        await botao("Cancelar").click();
        await expect(pagina.getByRole("heading", { name: texto })).toBeVisible();
      } else if (pergunta === "recomeço") {
        await botao("Continuar").click();
        await expect(botao("Voltar")).toBeFocused();
        await botao("Voltar").click();
        await expect(pagina.getByRole("heading", { name: texto })).toBeVisible();
      }
      if (motivo === "tempo") await pagina.clock.fastForward(301_000);
      else if (motivo === "casca")
        await pagina.evaluate(() => window.dispatchEvent(new Event("casca:proteger")));
      else {
        const outra = await pagina.context().newPage();
        try {
          await outra.goto(`http://127.0.0.1:${port}/tela.html`);
          await outra.getByRole("button", { name: "Desbloquear", exact: true }).first().click();
          await outra.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
          await outra.getByRole("button", { name: "Desbloquear", exact: true }).click();
          await expect(outra.getByRole("heading", { name: "Itens privados" })).toBeVisible({
            timeout: 30_000,
          });
          await outra.getByRole("button", { name: "Bloquear", exact: true }).click();
          await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
        } finally {
          await outra.close();
        }
      }
      await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
      await expect(pagina.getByRole("heading", { name: texto })).toHaveCount(0);
      await expect(
        pagina.locator("#cofre-item-titulo, #cofre-recomeco-senha, #cofre-troca-primeiro"),
      ).toHaveCount(0);
      if (pergunta === "troca" && (motivo === "tempo" || motivo === "outra aba"))
        await expect(pagina.getByText(/tente primeiro a senha nova/)).toBeVisible();
    });
  }
}

await provar(
  "inatividade antes do envio na recuperação conserva as credenciais anteriores",
  async () => {
    await botao("Desbloquear").first().click();
    await botao("Usar chave de recuperação").click();
    await pagina.getByLabel("Chave de recuperação", { exact: true }).fill(partes.join("-"));
    await botao("Continuar").click();
    await pagina.getByLabel("Nova senha do Cofre").fill("Senha ainda não enviada ☆ 42");
    await pagina.clock.fastForward(301_000);
    await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(
      pagina.getByText(
        "Esta troca não foi feita. Se você trocou em outra aba, vale a chave de lá.",
      ),
    ).toBeVisible();
    await abrir();
  },
);

for (const motivo of ["casca", "outra aba"] as const) {
  await provar(`bloqueio por ${motivo} antes da troca explica que ela não foi feita`, async () => {
    await botao("Desbloquear").first().click();
    await botao("Usar chave de recuperação").click();
    await pagina.getByLabel("Chave de recuperação", { exact: true }).fill(partes.join("-"));
    await botao("Continuar").click();
    await pagina.getByLabel("Nova senha do Cofre").fill("Senha ainda não enviada ☆ 43");
    if (motivo === "casca")
      await pagina.evaluate(() => window.dispatchEvent(new Event("casca:proteger")));
    else {
      const outra = await pagina.context().newPage();
      try {
        await outra.goto(`http://127.0.0.1:${port}/tela.html`);
        await outra.getByRole("button", { name: "Desbloquear", exact: true }).first().click();
        await outra.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
        await outra.getByRole("button", { name: "Desbloquear", exact: true }).click();
        await expect(outra.getByRole("heading", { name: "Itens privados" })).toBeVisible({
          timeout: 30_000,
        });
        await outra.getByRole("button", { name: "Bloquear", exact: true }).click();
        await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
      } finally {
        await outra.close();
      }
    }
    await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(
      pagina.getByText(
        "Esta troca não foi feita. Se você trocou em outra aba, vale a chave de lá.",
      ),
    ).toBeVisible();
    const temCampo = await pagina.evaluate(
      () => (window as unknown as { __cofreTemCampoLembrado: boolean }).__cofreTemCampoLembrado,
    );
    expect(temCampo).toBe(false);
  });
}

await provar("não cancela o rascunho enquanto o envio está em curso", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Envio sintético em curso");
  envioDeProva.segurar = true;
  await botao("Guardar").click();
  await expect.poll(() => envioDeProva.liberar !== null).toBe(true);
  await expect(botao("Cancelar")).toBeDisabled();
  await expect(botao("Novo item")).toBeDisabled();
  await expect(pagina.getByLabel("Tipo")).toBeDisabled();
  await expect(pagina.getByLabel("Título")).toBeDisabled();
  await expect(pagina.getByLabel("Usuário")).toBeDisabled();
  await expect(pagina.getByLabel("Senha", { exact: true })).toBeDisabled();
  await expect(pagina.getByLabel("Endereço")).toBeDisabled();
  await expect(botao("Gerar senha")).toBeDisabled();
  await expect(pagina.getByLabel("Título")).toHaveValue("Envio sintético em curso");
  envioDeProva.liberar?.();
  await expect(item("Envio sintético em curso")).toBeVisible();
});

await provar("releitura impede editar ou excluir a versão antiga depois de guardar", async () => {
  itens.clear();
  await abrir();
  await guardar("Credencial sintética para releitura");
  await expect(botao("Editar")).toBeEnabled();
  await botao("Editar").click();
  await pagina.getByLabel("Senha", { exact: true }).fill("Senha nova sintética");
  listagemDeProva.segurar = true;
  await botao("Guardar").click();
  await expect.poll(() => listagemDeProva.liberar !== null).toBe(true);
  expect([...itens.values()].map((item) => item.version)).toEqual([2]);
  await expect(botao("Editar")).toBeDisabled();
  await expect(botao("Excluir")).toBeDisabled();
  await expect(botao("Novo item")).toBeEnabled();
  await expect(item("Credencial sintética para releitura")).toBeEnabled();
  listagemDeProva.liberar?.();
  await expect(botao("Editar")).toBeEnabled();
  await expect(botao("Excluir")).toBeEnabled();
  await botao("Editar").click();
  await expect(pagina.getByLabel("Senha", { exact: true })).toHaveValue("Senha nova sintética");
});

await provar("a nota também fica indisponível enquanto é enviada", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Tipo").selectOption("note");
  await pagina.getByLabel("Título").fill("Nota sintética durante envio");
  await pagina.getByLabel("Nota", { exact: true }).fill("Texto sintético da nota");
  envioDeProva.segurar = true;
  await botao("Guardar").click();
  await expect.poll(() => envioDeProva.liberar !== null).toBe(true);
  await expect(pagina.getByLabel("Nota", { exact: true })).toBeDisabled();
  await expect(pagina.getByLabel("Título")).toBeDisabled();
  envioDeProva.liberar?.();
  await expect(item("Nota sintética durante envio", "Nota segura")).toBeVisible();
});

await provar("campos do item desativam correção, capitalização e preenchimento", async () => {
  await abrir();
  await botao("Novo item").click();
  for (const rotulo of ["Título", "Usuário", "Senha", "Endereço"]) {
    const campo = pagina.getByLabel(rotulo, { exact: true });
    await expect(campo).toHaveAttribute("spellcheck", "false");
    await expect(campo).toHaveAttribute("autocomplete", "off");
    await expect(campo).toHaveAttribute("autocorrect", "off");
    await expect(campo).toHaveAttribute("autocapitalize", "off");
  }
  await pagina.getByLabel("Tipo").selectOption("note");
  const nota = pagina.getByLabel("Nota", { exact: true });
  await expect(nota).toHaveAttribute("spellcheck", "false");
  await expect(nota).toHaveAttribute("autocomplete", "off");
  await expect(nota).toHaveAttribute("autocorrect", "off");
  await expect(nota).toHaveAttribute("autocapitalize", "off");
});

await provar("o olho anuncia a ação de mostrar ou ocultar a senha", async () => {
  await abrir();
  await guardar("Olho sintético");
  await expect(botao("Mostrar senha").locator("svg.lucide-eye")).toBeVisible();
  await botao("Mostrar senha").click();
  await expect(botao("Ocultar senha").locator("svg.lucide-eye-off")).toBeVisible();
});

for (const falha of ["recusado", "perdido"] as const) {
  await provar(`envio ${falha} devolve o foco ao último campo sem liberar uma dúvida`, async () => {
    await abrir();
    await botao("Novo item").click();
    await pagina.getByLabel("Título").fill("Rascunho sintético de foco");
    const usuario = pagina.getByLabel("Usuário", { exact: true });
    await usuario.fill("pessoa-sintetica");
    falhaDoItem = falha;
    await botao("Guardar").click();
    if (falha === "recusado") {
      await expect(usuario).toBeEnabled();
      await expect(usuario).toBeFocused();
    } else {
      await expect(usuario).toBeDisabled();
      await expect(botao("Tentar mesmo envio")).toBeFocused();
    }
    await expect(usuario).toHaveValue("pessoa-sintetica");
  });
}

await provar("passe vencido não prende a edição", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Nota longa sintética");
  const antes = envios.length;
  passeVale = false; // seis minutos digitando: atividade na tela, nenhum pedido ao serviço
  await botao("Guardar").click();
  await expect(pagina.getByText(/Não recebemos o resultado/)).toHaveCount(0);
  await expect(item("Nota longa sintética")).toBeVisible();
  expect(envios.slice(antes)).toHaveLength(2);
  expect(envios[antes]).toBe(envios[antes + 1]);
});
await provar("a releitura renova o passe vencido e mostra o item", async () => {
  itens.clear();
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Item com passe renovado");
  const antes = pedidosDePasse;
  expirarNaProximaListagem = true;
  await botao("Guardar").click();
  await expect(item("Item com passe renovado")).toBeVisible();
  expect(pedidosDePasse).toBe(antes + 1);
});

await provar("tentar de novo renova o passe quando a renovação anterior foi recusada", async () => {
  itens.clear();
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Item após nova tentativa");
  const antes = pedidosDePasse;
  expirarNaProximaListagem = true;
  recusarPasse = true;
  await botao("Guardar").click();
  await expect(pagina.getByText("Não foi possível abrir os itens. Tente novamente.")).toBeVisible();
  expect(pedidosDePasse).toBe(antes + 1);
  recusarPasse = false;
  await botao("Tentar de novo").click();
  await expect(item("Item após nova tentativa")).toBeVisible();
  expect(pedidosDePasse).toBe(antes + 2);
});

await provar("queda de rede na releitura não descarta a edição", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Rascunho sintético");
  await pagina.clock.fastForward(61_000); // situacaoDoCofre vale 60 s
  semRede = true;
  await pagina.evaluate(() => window.dispatchEvent(new Event("focus")));
  await pagina.waitForTimeout(1_000);
  await expect(pagina.getByLabel("Título")).toHaveValue("Rascunho sintético", { timeout: 2_000 });
});
await provar("um item adulterado não esconde os outros", async () => {
  await abrir();
  await guardar("Item bom");
  const [bom] = itens.values();
  if (!bom) throw new Error("sem item");
  const ruim = Buffer.from(bom.envelope, "base64url");
  ruim[60] = (ruim[60] ?? 0) ^ 1;
  const item_id = "0198c3a0-0000-7000-8000-0000000000ff";
  itens.set(item_id, { item_id, version: 1, envelope: ruim.toString("base64url") });
  await botao("Bloquear").click();
  await abrir();
  await expect(item("Item bom")).toBeVisible({ timeout: 3_000 });
  await expect(botao("Item ilegível")).toBeVisible();
  await botao("Item ilegível").click();
  await expect(
    pagina.getByText("Não foi possível abrir este item. Ele não pode ser editado aqui."),
  ).toBeVisible();
  await expect(botao("Editar")).toHaveCount(0);
});
await provar("limpeza recusada depois de bloquear avisa que a senha ficou copiada", async () => {
  itens.clear();
  await abrir();
  await guardar("Item para copiar");
  await botao("Copiar senha").click();
  await botao("Bloquear").click();
  await pagina.clock.fastForward(31_000);
  await expect(
    pagina.getByText("Senha ainda está copiada. Copie outra coisa para apagar."),
  ).toBeVisible({ timeout: 3_000 });
});

await provar("renovação recusada conserva o rascunho e pede a senha", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Edição preservada sintética");
  passeVale = false;
  recusarPasse = true;
  await botao("Guardar").click();
  await expect(pagina.getByLabel("Título")).toHaveValue("Edição preservada sintética");
  await expect(pagina.getByLabel("Senha do Cofre", { exact: true })).toBeFocused();
  recusarPasse = false;
  await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
  await botao("Confirmar senha e tentar de novo").click();
  await expect(item("Edição preservada sintética")).toBeVisible();
});
await provar("conflito permite guardar a edição como cópia", async () => {
  await abrir();
  await guardar("Antes do conflito");
  await botao("Editar").click();
  await pagina.getByLabel("Título").fill("Cópia do conflito");
  conflitoNoProximo = true;
  await botao("Guardar").click();
  await expect(botao("Guardar como cópia")).toBeVisible();
  await botao("Guardar como cópia").click();
  await expect(item("Cópia do conflito")).toBeVisible();
});
await provar("recusa definitiva avisa que a edição foi perdida", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Rascunho sintético recusado");
  await pagina.clock.fastForward(61_000);
  acessoRecusado = true;
  await pagina.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(pagina.getByText(/edição não salva foi perdida/)).toBeVisible();
  await expect(pagina.getByLabel("Título")).toHaveCount(0);
});
await provar("cinco minutos sem atividade bloqueiam o Cofre sem chamar o serviço", async () => {
  await abrir();
  await expect(pagina.getByText("Carregando itens…")).toHaveCount(0);
  const bloqueiosAntes = pedidosDeBloqueio;
  const consultasAntes = leiturasDaSituacao;
  await pagina.clock.fastForward(301_000);
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  expect(pedidosDeBloqueio).toBe(bloqueiosAntes);
  expect(leiturasDaSituacao).toBe(consultasAntes);
});
await provar("a proteção da casca tranca mesmo com uma pergunta aberta", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Rascunho a proteger");
  await botao("Cancelar").click();
  await expect(
    pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
  ).toBeVisible();
  await pagina.evaluate(() => window.dispatchEvent(new Event("casca:proteger")));
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect(pagina.locator("#cofre-item-titulo")).toHaveCount(0);
  await expect(
    pagina.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
  ).toHaveCount(0);
});
await provar("recarregar e fechar uma aba bloqueada preserva a edição da outra", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Edição mantida na outra aba");
  const bloqueada = await pagina.context().newPage();
  await bloqueada.goto(`http://127.0.0.1:${port}/tela.html`);
  await expect(bloqueada.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await bloqueada.reload();
  await expect(bloqueada.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await bloqueada.close();
  // O aviso entre abas é assíncrono; dê tempo para qualquer mensagem indevida chegar.
  await pagina.waitForTimeout(300);
  await expect(pagina.getByLabel("Título")).toHaveValue("Edição mantida na outra aba");
  await expect(pagina.getByRole("heading", { name: "Itens privados" })).toBeVisible();
});
await provar(
  "cada aba bloqueia após sua própria inatividade sem apagar a edição da outra",
  async () => {
    await abrir();
    const outra = await pagina.context().newPage();
    outra.on("dialog", (dialogo) => void dialogo.accept());
    try {
      await outra.goto(`http://127.0.0.1:${port}/tela.html`);
      await outra.getByRole("button", { name: "Desbloquear", exact: true }).first().click();
      await outra.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
      await outra.getByRole("button", { name: "Desbloquear", exact: true }).click();
      await expect(outra.getByRole("heading", { name: "Itens privados" })).toBeVisible({
        timeout: 30_000,
      });
      await outra.getByRole("button", { name: "Novo item" }).click();
      await pagina.clock.fastForward(120_000);
      const titulo = outra.getByLabel("Título");
      await titulo.click();
      await titulo.fill("Edição sintética em atividade");
      await pagina.clock.fastForward(181_000);
      await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
      await expect(outra.getByRole("heading", { name: "Itens privados" })).toBeVisible();
      await expect(titulo).toHaveValue("Edição sintética em atividade");
      await pagina.clock.fastForward(120_000);
      await expect(outra.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
      await expect(outra.getByLabel("Título")).toHaveCount(0);
      await expect(outra.getByText(/edição não salva foi perdida/)).toBeVisible();
    } finally {
      await outra.close();
    }
  },
);

await provar("bloquear uma aba fecha a outra e avisa perda da edição", async () => {
  await abrir();
  const outra = await pagina.context().newPage();
  outra.on("dialog", (dialogo) => void dialogo.accept());
  try {
    await outra.goto(`http://127.0.0.1:${port}/tela.html`);
    await outra.getByRole("button", { name: "Desbloquear", exact: true }).first().click();
    await outra.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
    await outra.getByRole("button", { name: "Desbloquear", exact: true }).click();
    await expect(outra.getByRole("heading", { name: "Itens privados" })).toBeVisible({
      timeout: 30_000,
    });
    await outra.getByRole("button", { name: "Novo item" }).click();
    await outra.getByLabel("Título").fill("Edição da outra aba");
    await outra.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(
      outra.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
    ).toBeVisible();
    await botao("Bloquear").click();
    await expect(outra.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(outra.getByText(/edição não salva foi perdida/)).toBeVisible();
    await expect(
      outra.getByRole("heading", { name: "Descartar a edição que ainda não foi salva?" }),
    ).toHaveCount(0);
    await expect(outra.locator("#cofre-item-titulo")).toHaveCount(0);
  } finally {
    await outra.close();
  }
});

await provar("relê a situação ao iniciar e antes de conferir a via", async () => {
  const antes = leiturasDaSituacao;
  await abrir();
  expect(leiturasDaSituacao).toBeGreaterThan(antes);
  await botao("Trocar senha e chave").click();
  const antesDaVia = leiturasDaSituacao;
  await pagina.getByLabel("Senha atual do Cofre").fill(SENHA);
  await botao("Continuar").click();
  await expect(pagina.getByLabel("Nova senha do Cofre")).toBeVisible({ timeout: 30_000 });
  expect(leiturasDaSituacao).toBeGreaterThan(antesDaVia);
});

await provar("esconde a nova chave de recuperação após cinco minutos", async () => {
  await botao("Desbloquear").first().click();
  await botao("Usar chave de recuperação").click();
  await pagina.getByLabel("Chave de recuperação", { exact: true }).fill(partes.join("-"));
  await botao("Continuar").click();
  await pagina.getByLabel("Nova senha do Cofre").fill("Outra senha sintética de ensaio ☆");
  await botao("Gerar nova chave").click();
  const chave = pagina.getByLabel("Nova chave de recuperação");
  await expect(chave).toBeVisible({ timeout: 30_000 });
  await pagina.clock.fastForward(150_000);
  await pagina.keyboard.press("Tab");
  await pagina.clock.fastForward(150_001);
  await expect(chave).toHaveText("Chave oculta");
  await expect(botao("Mostrar chave")).toBeVisible();
});

const relerSituacao = async () => {
  await pagina.clock.fastForward(61_000); // situacaoDoCofre vale 60 s
  await pagina.evaluate(() => window.dispatchEvent(new Event("focus")));
};
const chegarAChaveNova = async () => {
  await abrir();
  await botao("Trocar senha e chave").click();
  await pagina.getByLabel("Senha atual do Cofre").fill(SENHA);
  await botao("Continuar").click();
  await pagina.getByLabel("Nova senha do Cofre").fill("Senha sintética que não chega a valer ☆");
  await botao("Gerar nova chave").click();
  const nova = pagina.getByLabel("Nova chave de recuperação");
  await expect(nova).toBeVisible({ timeout: 30_000 });
  return nova;
};

await provar("[defeito] troca em outro aparelho encerra o Cofre aberto aqui", async () => {
  await abrir();
  await guardar("Item visível depois da troca");
  situacao = {
    ...situacao,
    generation: Number(situacao.generation) + 1,
    revision: Number(situacao.revision) + 1,
  };
  passeVale = false;
  await relerSituacao();
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect(pagina.getByText("Item visível depois da troca")).toHaveCount(0);
});

await provar("passe recusado relê a geração e bloqueia a edição antiga", async () => {
  await abrir();
  await botao("Novo item").click();
  await pagina.getByLabel("Título").fill("Edição antiga sintética");
  const antes = situacao;
  try {
    situacao = { ...situacao, generation: Number(situacao.generation) + 1 };
    passeVale = false;
    recusarPasse = true;
    await botao("Guardar").click();
    await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(pagina.getByText(/edição não salva foi perdida/)).toBeVisible();
  } finally {
    situacao = antes;
  }
});

await provar("[defeito] outro Cofre no lugar deste também encerra o aberto", async () => {
  await abrir();
  const antes = situacao;
  try {
    situacao = { state: "empty" };
    passeVale = false;
    await relerSituacao();
    await expect(pagina.getByRole("heading", { name: "Itens privados" })).toHaveCount(0);
  } finally {
    situacao = antes;
  }
});

await provar("troca em outro aparelho antes do envio bloqueia e avisa", async () => {
  await chegarAChaveNova();
  const antes = situacao;
  try {
    situacao = {
      ...situacao,
      generation: Number(situacao.generation) + 1,
      revision: Number(situacao.revision) + 1,
    };
    await relerSituacao();
    await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(pagina.getByText(/mudou em outro aparelho/)).toBeVisible();
  } finally {
    situacao = antes;
  }
});

await provar("[defeito] queda na releitura não apaga a chave nova que a pessoa anota", async () => {
  const nova = await chegarAChaveNova();
  const anotada = await nova.textContent();
  semRede = true;
  await relerSituacao();
  await pagina.waitForTimeout(1_000);
  await expect(nova).toHaveText(anotada ?? "", { timeout: 2_000 });
});

await provar(
  "[defeito] recomeço gravado com resposta perdida não deixa o cartão vazio",
  async () => {
    await botao("Desbloquear").first().click();
    await botao("Perdi a senha e a chave").click();
    await expect(pagina.getByText(/apagados definitivamente/)).toBeVisible();
    const antes = situacao;
    try {
      situacao = { state: "empty" }; // o serviço apagou; esta tela não recebeu o recibo
      await relerSituacao();
      await expect(botao("Configurar Cofre").first()).toBeVisible();
    } finally {
      situacao = antes;
    }
  },
);

await provar("recupera em outro aparelho e repete a troca depois da resposta perdida", async () => {
  itens.clear();
  await abrir();
  await guardar("Item preservado na troca");
  await botao("Bloquear").click();
  await botao("Desbloquear").first().click();
  await botao("Usar chave de recuperação").click();
  await pagina.getByLabel("Chave de recuperação", { exact: true }).fill(partes.join("-"));
  await botao("Continuar").click();
  await pagina.getByLabel("Nova senha do Cofre").fill(SENHA_RECUPERADA);
  await botao("Gerar nova chave").click();
  const chaveNova = pagina.getByLabel("Nova chave de recuperação");
  await expect(chaveNova).toBeVisible({ timeout: 30_000 });
  const novasPartes = ((await chaveNova.textContent()) ?? "").split("-");
  expect(novasPartes.join("-")).not.toBe(partes.join("-"));
  await pagina.getByRole("checkbox", { name: /Anotei a nova chave/ }).check();
  await botao("Continuar").click();
  for (const campo of await pagina.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
    const rotulo = await pagina
      .locator(`label[for="${await campo.getAttribute("id")}"]`)
      .textContent();
    await campo.fill(novasPartes[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
  }
  perderRespostaDaTroca = true;
  await botao("Confirmar troca").click();
  await expect(botao("Tentar de novo")).toBeVisible();
  await botao("Cancelar").click();
  await expect(
    pagina.getByRole("heading", { name: /A troca pode ter sido concluída/ }),
  ).toBeVisible();
  await botao("Continuar").click();
  await expect(botao("Tentar de novo")).toBeVisible();
  semRede = true;
  await relerSituacao();
  await pagina.waitForTimeout(1_000);
  await expect(botao("Tentar de novo")).toBeVisible();
  semRede = false;
  await botao("Tentar de novo").click();
  await expect(pagina.getByText(/Senha e chave alteradas/)).toBeVisible();
  expect(enviosDeTroca).toHaveLength(2);
  expect(enviosDeTroca[0]).toBe(enviosDeTroca[1]);
  await botao("Desbloquear").first().click();
  await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA_RECUPERADA);
  await botao("Desbloquear").click();
  await expect(item("Item preservado na troca")).toBeVisible({ timeout: 30_000 });
});

await provar("troca voluntária mantém o item sem recifrá-lo", async () => {
  await botao("Desbloquear").first().click();
  await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA_RECUPERADA);
  await botao("Desbloquear").click();
  await expect(item("Item preservado na troca")).toBeVisible({ timeout: 30_000 });
  const antes = [...itens.values()][0]?.envelope;
  await botao("Trocar senha e chave").click();
  await pagina.getByLabel("Senha atual do Cofre").fill(SENHA_RECUPERADA);
  await botao("Continuar").click();
  await pagina.getByLabel("Nova senha do Cofre").fill("Outra senha sintética do Cofre ☆ 29");
  await botao("Gerar nova chave").click();
  const chave = pagina.getByLabel("Nova chave de recuperação");
  await expect(chave).toBeVisible({ timeout: 30_000 });
  const grupos = ((await chave.textContent()) ?? "").split("-");
  await pagina.getByRole("checkbox", { name: /Anotei a nova chave/ }).check();
  await botao("Continuar").click();
  for (const campo of await pagina.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
    const rotulo = await pagina
      .locator(`label[for="${await campo.getAttribute("id")}"]`)
      .textContent();
    await campo.fill(grupos[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
  }
  await botao("Confirmar troca").click();
  await expect(pagina.getByText(/Senha e chave alteradas/)).toBeVisible();
  expect([...itens.values()][0]?.envelope).toBe(antes);
});

await provar("[defeito] releitura depois da troca incerta não apaga a repetição", async () => {
  const senhaAtual = "Outra senha sintética do Cofre ☆ 29";
  await botao("Desbloquear").first().click();
  await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(senhaAtual);
  await botao("Desbloquear").click();
  await expect(pagina.getByRole("heading", { name: "Itens privados" })).toBeVisible({
    timeout: 30_000,
  });
  await botao("Trocar senha e chave").click();
  await pagina.getByLabel("Senha atual do Cofre").fill(senhaAtual);
  await botao("Continuar").click();
  await pagina.getByLabel("Nova senha do Cofre").fill("Senha sintética da troca incerta ☆ 30");
  await botao("Gerar nova chave").click();
  const chave = pagina.getByLabel("Nova chave de recuperação");
  await expect(chave).toBeVisible({ timeout: 30_000 });
  const grupos = ((await chave.textContent()) ?? "").split("-");
  await pagina.getByRole("checkbox", { name: /Anotei a nova chave/ }).check();
  await botao("Continuar").click();
  for (const campo of await pagina.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
    const rotulo = await pagina
      .locator(`label[for="${await campo.getAttribute("id")}"]`)
      .textContent();
    await campo.fill(grupos[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
  }
  const antes = enviosDeTroca.length;
  perderRespostaDaTroca = true;
  await botao("Confirmar troca").click();
  await expect(botao("Tentar de novo")).toBeVisible();
  // A pessoa sai para ver a rede e volta: a situação relida já traz a geração nova.
  await relerSituacao();
  await pagina.waitForTimeout(1_000);
  await expect(pagina.getByText(/mudou em outro aparelho/)).toHaveCount(0);
  await botao("Tentar de novo").click({ timeout: 3_000 });
  await expect(pagina.getByText(/Senha e chave alteradas/)).toBeVisible();
  expect(enviosDeTroca.slice(antes)).toHaveLength(2);
  expect(enviosDeTroca.at(-1)).toBe(enviosDeTroca.at(-2));
});

await provar(
  "bloqueio por inatividade orienta tentar a senha nova após troca incerta",
  async () => {
    await botao("Desbloquear").first().click();
    await pagina
      .getByLabel("Senha do Cofre", { exact: true })
      .fill("Senha sintética da troca incerta ☆ 30");
    await botao("Desbloquear").click();
    await expect(pagina.getByRole("heading", { name: "Itens privados" })).toBeVisible({
      timeout: 30_000,
    });
    await botao("Trocar senha e chave").click();
    await pagina.getByLabel("Senha atual do Cofre").fill("Senha sintética da troca incerta ☆ 30");
    await botao("Continuar").click();
    await pagina.getByLabel("Nova senha do Cofre").fill("Senha sintética da troca seguinte ☆ 31");
    await botao("Gerar nova chave").click();
    const chave = pagina.getByLabel("Nova chave de recuperação");
    await expect(chave).toBeVisible({ timeout: 30_000 });
    const grupos = ((await chave.textContent()) ?? "").split("-");
    await pagina.getByRole("checkbox", { name: /Anotei a nova chave/ }).check();
    await botao("Continuar").click();
    for (const campo of await pagina.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
      const rotulo = await pagina
        .locator(`label[for="${await campo.getAttribute("id")}"]`)
        .textContent();
      await campo.fill(grupos[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
    }
    perderRespostaDaTroca = true;
    await botao("Confirmar troca").click();
    await expect(botao("Tentar de novo")).toBeVisible();
    await pagina.clock.fastForward(301_000);
    await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(pagina.getByText(/tente primeiro a senha nova/)).toBeVisible();
  },
);

/** Desbloqueia e leva a troca até o botão que envia, sem enviar. */
async function chegarAoEnvioDaTroca(senhaAtual: string) {
  await botao("Desbloquear").first().click();
  await pagina.getByLabel("Senha do Cofre", { exact: true }).fill(senhaAtual);
  await botao("Desbloquear").click();
  await expect(pagina.getByRole("heading", { name: "Itens privados" })).toBeVisible({
    timeout: 30_000,
  });
  await botao("Trocar senha e chave").click();
  await pagina.getByLabel("Senha atual do Cofre").fill(senhaAtual);
  await botao("Continuar").click();
  await pagina.getByLabel("Nova senha do Cofre").fill("Senha sintética da troca recusada ☆ 32");
  await botao("Gerar nova chave").click();
  const chave = pagina.getByLabel("Nova chave de recuperação");
  await expect(chave).toBeVisible({ timeout: 30_000 });
  const grupos = ((await chave.textContent()) ?? "").split("-");
  await pagina.getByRole("checkbox", { name: /Anotei a nova chave/ }).check();
  await botao("Continuar").click();
  for (const campo of await pagina.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
    const rotulo = await pagina
      .locator(`label[for="${await campo.getAttribute("id")}"]`)
      .textContent();
    await campo.fill(grupos[Number(rotulo?.split(" ").at(-1)) - 1] ?? "");
  }
}

await provar("a cota na troca mostra horas sem deixar incerteza", async () => {
  await chegarAoEnvioDaTroca("Senha sintética da troca seguinte ☆ 31");
  const recusarCota = async (rota: Route) => {
    if (!String(rota.request().postDataJSON().command).startsWith("trocarCofre"))
      return rota.fallback();
    return rota.fulfill({
      status: 429,
      json: {
        error: {
          code: "limite_gravacoes_conta_nova",
          message: "texto não exibido em até 61 minutos.",
        },
      },
    });
  };
  await pagina.context().route("**/api/v1/comandos", recusarCota);
  try {
    await botao("Confirmar troca").click();
    await expect(pagina.getByRole("alert")).toContainText("em até 2 horas");
    await expect(pagina.getByRole("alert")).not.toContainText("texto não exibido");
    await expect(botao("Confirmar troca")).toBeEnabled();
    await botao("Cancelar").click();
    await expect(
      pagina.getByRole("heading", { name: /A troca pode ter sido concluída/ }),
    ).toHaveCount(0);
    await botao("Bloquear").click();
  } finally {
    await pagina.context().unroute("**/api/v1/comandos", recusarCota);
  }
});

await provar("[defeito] primeiro envio recusado não deixa a troca como incerta", async () => {
  await chegarAoEnvioDaTroca("Senha sintética da troca seguinte ☆ 31");
  recusarTroca = true;
  await botao("Confirmar troca").click();
  await expect(pagina.getByText(/Não foi possível conferir/)).toBeVisible();
  await expect(botao("Confirmar troca")).toBeEnabled();
  await expect(botao("Voltar")).toBeEnabled();
  await pagina.clock.fastForward(301_000);
  await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await expect(
    pagina.getByText("Esta troca não foi feita. Se você trocou em outra aba, vale a chave de lá."),
  ).toBeVisible();
  await expect(pagina.getByText(/tente primeiro a senha nova/)).toHaveCount(0);
});

await provar("recusa depois de um envio sem resposta mantém a troca incerta", async () => {
  await chegarAoEnvioDaTroca("Senha sintética da troca seguinte ☆ 31");
  falharAntesDaTroca = true;
  await botao("Confirmar troca").click();
  await expect(botao("Tentar de novo")).toBeVisible();
  recusarTroca = true;
  await botao("Tentar de novo").click();
  await expect(pagina.getByText(/Não foi possível conferir/)).toBeVisible();
  await expect(botao("Tentar de novo")).toBeEnabled();
  await botao("Cancelar").click();
  await expect(
    pagina.getByRole("heading", { name: /A troca pode ter sido concluída/ }),
  ).toBeVisible();
  await botao("Sair").click();
  await botao("Bloquear").click();
});

// No app do Mac a recusa pode ser de outro pedido, e chegar no lugar do recibo da troca gravada.
await provar("[defeito] sem sessão depois de gravar a troca mantém a marca", async () => {
  const gravarERecusar = async (rota: Route) => {
    const { command, changes } = rota.request().postDataJSON();
    if (!String(command).startsWith("trocarCofre")) return rota.fallback();
    for (const nome of [
      "password_salt",
      "password_envelope",
      "password_verifier_hash",
      "recovery_envelope",
      "recovery_verifier_hash",
    ])
      configuracao[nome] = changes[nome].next;
    situacao = {
      ...situacao,
      password_salt: configuracao.password_salt,
      generation: Number(situacao.generation) + 1,
      revision: Number(situacao.revision) + 1,
    };
    passeVale = false;
    return rota.fulfill({
      status: 401,
      json: { error: { code: "sem_sessao", message: "Entre de novo." } },
    });
  };
  await chegarAoEnvioDaTroca("Senha sintética da troca seguinte ☆ 31");
  await pagina.context().route("**/api/v1/comandos", gravarERecusar);
  try {
    await botao("Confirmar troca").click();
    await expect(botao("Tentar de novo")).toBeVisible();
    await pagina.clock.fastForward(301_000);
    await expect(pagina.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
    await expect(pagina.getByText(/tente primeiro a senha nova/)).toBeVisible();
  } finally {
    await pagina.context().unroute("**/api/v1/comandos", gravarERecusar);
  }
});

await provar("recomeço pede senha da conta e avisa sobre a perda definitiva", async () => {
  await botao("Desbloquear").first().click();
  await botao("Perdi a senha e a chave").click();
  await expect(pagina.getByText(/apagados definitivamente/)).toBeVisible();
  const recusarCota = async (rota: Route) => {
    if (rota.request().postDataJSON().command !== "recomecarCofre") return rota.fallback();
    return rota.fulfill({
      status: 429,
      json: { error: { code: "limite_gravacoes_conta_nova", message: "em até 61 minutos." } },
    });
  };
  await pagina.context().route("**/api/v1/comandos", recusarCota);
  try {
    await pagina.getByLabel("Senha da conta").fill("senha sintética da conta");
    await pagina.getByRole("checkbox", { name: /itens serão apagados/ }).check();
    await botao("Apagar o Cofre").click();
    await expect(pagina.getByRole("alert")).toContainText("em até 2 horas");
    await expect(botao("Tentar de novo")).toHaveCount(0);
    await expect(pagina.getByLabel("Senha da conta")).toBeEnabled();
  } finally {
    await pagina.context().unroute("**/api/v1/comandos", recusarCota);
  }
  await pagina.getByLabel("Senha da conta").fill("incorreta");
  await pagina.getByRole("checkbox", { name: /itens serão apagados/ }).check();
  await botao("Apagar o Cofre").click();
  await expect(pagina.getByRole("alert")).toContainText("Confira a senha da conta");
  await pagina.getByLabel("Senha da conta").fill("senha sintética da conta");
  perderRespostaDoRecomeco = true;
  await botao("Apagar o Cofre").click();
  await expect(botao("Tentar de novo")).toBeVisible();
  await botao("Voltar").click();
  await expect(
    pagina.getByRole("heading", {
      name: "A exclusão pode ter sido concluída. Sair sem confirmar o resultado?",
    }),
  ).toBeVisible();
  await botao("Continuar").click();
  await botao("Tentar de novo").click();
  await expect(pagina.getByText(/Cofre foi apagado/)).toBeVisible();
  await expect(botao("Configurar Cofre").first()).toBeVisible();
  expect(itens.size).toBe(0);
});

await navegador.close();
servidor.close();
process.exitCode = errados ? 1 : 0;
