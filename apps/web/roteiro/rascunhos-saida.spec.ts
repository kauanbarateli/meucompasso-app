import { criarConta, entrar, expect, test } from "./casca.ts";

test.skip(({ casca }) => casca !== "next", "Precisa do serviço web.");

for (const mesmaChave of [true, false]) {
  test(`entrada ${mesmaChave ? "preserva o texto recuperável" : "limpa restos de outra chave"}`, async ({
    page,
  }) => {
    const pessoa = await criarConta();
    await page.goto("/entrar");
    const anterior = await page.evaluate(async () => {
      const chave = await crypto.subtle.importKey(
        "raw",
        new Uint8Array(32).fill(1),
        "AES-GCM",
        false,
        ["encrypt"],
      );
      const iv = new Uint8Array(12).fill(2);
      const dados = new TextEncoder().encode(
        JSON.stringify([
          {
            tela: "nova-tarefa",
            registro: null,
            revisao: "sintetica",
            rascunho: {
              tela: "nova-tarefa",
              registro: null,
              versao: null,
              titulo: "Texto sintético",
              descricao: "",
              prazo: null,
              hora: null,
            },
            vence: Date.now() + 60000,
          },
        ]),
      );
      const cifrado = new Uint8Array(
        await crypto.subtle.encrypt({ name: "AES-GCM", iv }, chave, dados),
      );
      const base64 = (bytes: Uint8Array) =>
        btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
      const envelope = JSON.stringify({ versao: 2, iv: base64(iv), dados: base64(cifrado) });
      localStorage.setItem("rascunhos", envelope);
      localStorage.setItem("rascunhos-geracao", "geracao-anterior");
      localStorage.setItem("rascunhos-autorizados", "sim");
      return envelope;
    });
    await page.route("**/api/v1/rascunhos/chave", (rota) =>
      rota.fulfill({
        json: {
          data: {
            autorizado: true,
            chave: Buffer.alloc(32, mesmaChave ? 1 : 3).toString("base64"),
          },
        },
      }),
    );
    await entrar(page, pessoa);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("rascunhos")))
      .toBe(mesmaChave ? anterior : null);
  });
}

test("saída confirmada limpa os restos; falha preserva", async ({ page }) => {
  const pessoa = await criarConta(undefined, { semAceite: true });
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(pessoa.email);
  await page.getByLabel("Senha").fill(pessoa.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/aceite$/);
  await page.evaluate(() => {
    localStorage.setItem("rascunhos", "resto sintético");
    localStorage.setItem("rascunhos-geracao", "geracao-sintetica");
    localStorage.setItem("rascunhos-autorizados", "sim");
  });
  await page.route("**/api/sair", (rota) => rota.fulfill({ status: 503 }), { times: 1 });
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Não foi possível sair");
  expect(await page.evaluate(() => localStorage.getItem("rascunhos"))).toBe("resto sintético");
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => localStorage.getItem("rascunhos"))).toBeNull();
});

test("trava ocupada não segura a saída", async ({ page }) => {
  const pessoa = await criarConta(undefined, { semAceite: true });
  await page.goto("/entrar");
  await page.getByLabel("E-mail").fill(pessoa.email);
  await page.getByLabel("Senha").fill(pessoa.senha);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/aceite$/);
  await page.evaluate(() => {
    void navigator.locks.request("rascunhos", () => new Promise<void>(() => {}));
  });
  await page.getByRole("button", { name: "Sair" }).click();
  await expect(page).toHaveURL(/\/$/, { timeout: 4000 });
});
