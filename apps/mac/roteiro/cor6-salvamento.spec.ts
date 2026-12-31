import { expect, test } from "@playwright/test";

for (const codigo of ["aceite_pendente", "sem_sessao"]) {
  test(`a recusa ${codigo} preserva o envelope antigo e salva a correção na fila`, async ({
    page,
  }) => {
    await page.goto("/?cor6=sim");
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    const titulo = janela.getByLabel("O que você precisa fazer?");
    await titulo.fill("Texto A");
    await page.evaluate((recusa) => {
      window.cor6.falhas.push(recusa, "indisponivel");
    }, codigo);
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await expect(janela.getByRole("alert")).toContainText("Falha sintética");
    await titulo.fill("Texto A corrigido");
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toContainText(
      "Texto A corrigido",
    );
    const envios = await page.evaluate(() => window.cor6.envios);
    expect(envios).toHaveLength(2);
    expect(envios[1]).toEqual(envios[0]);
    expect(envios[1]?.changes.title?.next).toBe("Texto A");
    await page.evaluate(() => window.cor6.confirmar());
    await expect
      .poll(() => page.evaluate(() => window.cor6.registros().map((r) => r.fields.title)))
      .toEqual(["Texto A corrigido"]);
  });
}

test("resposta perdida guarda o envelope original e depois a correção da pessoa", async ({
  page,
}) => {
  await page.goto("/?cor6=sim");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const titulo = janela.getByLabel("O que você precisa fazer?");
  await titulo.fill("Texto A");
  await page.evaluate(() => {
    window.cor6.falhas.push("resposta_perdida", "indisponivel");
    window.cor6.falharGravacao = true;
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toContainText("Falha sintética no disco");
  await titulo.fill("Texto A corrigido");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toContainText(
    "Texto A corrigido",
  );
  const envios = await page.evaluate(() => window.cor6.envios);
  expect(envios).toHaveLength(2);
  expect(envios[1]).toEqual(envios[0]);
  await expect
    .poll(() => page.evaluate(() => window.cor6.fila()))
    .toMatchObject([
      {
        pendencia: {
          comando: {
            operation_id: envios[0]?.operation_id,
            changes: { title: { next: "Texto A" } },
          },
        },
      },
      {
        pendencia: {
          comando: {
            command: "editarTarefa",
            after: envios[0]?.operation_id,
            changes: { title: { next: "Texto A corrigido" } },
          },
        },
      },
    ]);
  await page.evaluate(() => window.cor6.confirmar());
  await expect
    .poll(() => page.evaluate(() => window.cor6.registros().map((r) => r.fields.title)))
    .toEqual(["Texto A corrigido"]);
});

test("resposta perdida do disco aceita o mesmo envelope com chaves reordenadas", async ({
  page,
}) => {
  await page.goto("/?cor6=sim");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  await janela.getByLabel("O que você precisa fazer?").fill("Mesmo texto");
  await page.evaluate(() => {
    window.cor6.falhas.push("indisponivel", "indisponivel");
    window.cor6.trocarOrdem = true;
    window.cor6.perderRespostaDaGravacao = true;
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toBeVisible();
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toContainText(
    "Mesmo texto",
  );
  expect(await page.evaluate(() => window.cor6.fila())).toHaveLength(1);
  const envios = await page.evaluate(() => window.cor6.envios);
  expect(envios).toHaveLength(2);
  expect(envios[1]).toEqual(envios[0]);
  await page.evaluate(() => window.cor6.confirmar());
  await expect
    .poll(() => page.evaluate(() => window.cor6.registros().map((r) => r.fields.title)))
    .toEqual(["Mesmo texto"]);
});

test("troca de conta durante o envio não guarda a tarefa na outra conta", async ({ page }) => {
  await page.goto("/?cor6=sim");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const titulo = janela.getByLabel("O que você precisa fazer?");
  await titulo.fill("Texto da conta A");
  await page.evaluate(() => {
    window.cor6.falhas.push("troca");
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toBeVisible();
  await expect(titulo).toHaveValue("Texto da conta A");
  expect(await page.evaluate(() => window.cor6.fila())).toEqual([]);
  await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toHaveCount(0);
});

test("janela não confirma se o disco falha ao guardar a edição corrigida", async ({ page }) => {
  await page.goto("/?cor6=sim");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const titulo = janela.getByLabel("O que você precisa fazer?");
  await titulo.fill("Texto A");
  await page.evaluate(() => {
    window.cor6.falhas.push("resposta_perdida", "indisponivel", "indisponivel");
    window.cor6.falharGravacao = true;
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toContainText("Falha sintética no disco");
  await titulo.fill("Texto A corrigido");
  await page.evaluate(() => {
    window.cor6.falharNaGravacao = window.cor6.gravacoes + 2;
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toContainText("Falha sintética no disco");
  await expect(titulo).toHaveValue("Texto A corrigido");
  await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toHaveCount(0);
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toContainText(
    "Texto A corrigido",
  );
  await page.evaluate(() => window.cor6.confirmar());
  await expect
    .poll(() => page.evaluate(() => window.cor6.registros().map((r) => r.fields.title)))
    .toEqual(["Texto A corrigido"]);
});

test("recusa posterior não apaga a dúvida de uma resposta perdida", async ({ page }) => {
  await page.goto("/?cor6=sim");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const titulo = janela.getByLabel("O que você precisa fazer?");
  await titulo.fill("Texto A");
  await page.evaluate(() => {
    window.cor6.falhas.push("resposta_perdida", "sem_sessao", "indisponivel");
    window.cor6.falharGravacao = true;
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toContainText("Falha sintética no disco");
  await titulo.fill("Texto A corrigido");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toContainText("Falha sintética");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toContainText(
    "Texto A corrigido",
  );
  const envios = await page.evaluate(() => window.cor6.envios);
  expect(envios).toHaveLength(3);
  expect(envios[1]).toEqual(envios[0]);
  expect(envios[2]).toEqual(envios[0]);
  await page.evaluate(() => window.cor6.confirmar());
  await expect
    .poll(() => page.evaluate(() => window.cor6.registros().map((r) => r.fields.title)))
    .toEqual(["Texto A corrigido"]);
});

test("após recusa da casca com serviço de volta, a correção vira uma única tarefa", async ({
  page,
}) => {
  await page.goto("/?cor6=sim");
  await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
  const janela = page.getByRole("dialog", { name: "Nova tarefa" });
  const titulo = janela.getByLabel("O que você precisa fazer?");
  await titulo.fill("Texto A");
  await page.evaluate(() => {
    window.cor6.falhas.push("aceite_pendente");
  });
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(janela.getByRole("alert")).toContainText("Falha sintética");
  await titulo.fill("Texto A corrigido");
  await janela.getByRole("button", { name: "Salvar tarefa" }).click();
  await expect(page.getByRole("dialog", { name: "Tarefa salva", exact: true })).toContainText(
    "Texto A corrigido",
  );
  const envios = await page.evaluate(() => window.cor6.envios);
  expect(envios).toHaveLength(3);
  expect(envios[1]).toEqual(envios[0]);
  expect(envios[2]?.command).toBe("editarTarefa");
  expect(envios[2]?.changes.title?.next).toBe("Texto A corrigido");
  expect(await page.evaluate(() => window.cor6.registros().map((r) => r.fields.title))).toEqual([
    "Texto A corrigido",
  ]);
});

// Cenário D da sonda COR7: a janela ficou aberta enquanto outro aparelho editou.
for (const tituloFinal of ["Texto A", "Texto A corrigido"]) {
  test(`preserva descrição e prazo remotos ao salvar ${tituloFinal}`, async ({ page }) => {
    await page.goto("/?cor6=sim");
    await page.getByRole("button", { name: "Adicionar tarefa" }).first().click();
    const janela = page.getByRole("dialog", { name: "Nova tarefa" });
    const titulo = janela.getByLabel("O que você precisa fazer?");
    await titulo.fill("Texto A");
    await page.evaluate(() => {
      window.cor6.falhas.push("resposta_perdida", "indisponivel");
      window.cor6.falharGravacao = true;
    });
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await expect(janela.getByRole("alert")).toBeVisible();
    await page.evaluate(() => {
      window.cor6.redeBoa = true;
      window.cor6.retomar();
    });
    await expect.poll(() => page.evaluate(() => window.cor6.copia().length)).toBeGreaterThan(0);
    await page.evaluate(() => {
      window.cor6.outroAparelho();
      window.cor6.retomar();
    });
    await expect
      .poll(() => page.evaluate(() => JSON.stringify(window.cor6.copia())))
      .toContain("nota do telefone");
    await page.evaluate(() => {
      window.cor6.redeBoa = false;
    });
    await titulo.fill(tituloFinal);
    await janela.getByRole("button", { name: "Salvar tarefa" }).click();
    await expect(page.getByRole("dialog", { name: "Tarefa salva neste Mac" })).toBeVisible();
    await page.evaluate(() => window.cor6.confirmar());
    await expect
      .poll(() => page.evaluate(() => window.cor6.registros().map((r) => r.fields)))
      .toMatchObject([
        { title: tituloFinal, description: "nota do telefone", due_on: "2026-12-31" },
      ]);
  });
}
