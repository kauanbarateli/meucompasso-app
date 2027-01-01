import { fileURLToPath } from "node:url";
import { esperarAcoesRecuadas } from "./botoes-livres.ts";
import { expect, test } from "./casca.ts";

const imagem = fileURLToPath(new URL("../tests/fixtures/imagem-valida.png", import.meta.url));

test("edita o perfil e só mostra no Painel atalhos HTTPS configurados", async ({
  app,
  page,
  casca,
}) => {
  await app.abrir();
  await expect(page.getByRole("navigation", { name: "Atalhos pessoais" })).toHaveCount(0);
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/perfil"]').click();
  await page.getByRole("button", { name: "Editar perfil e foto" }).click();
  const perfil = page.getByRole("dialog", { name: "Editar perfil" });
  await expect(perfil.getByRole("button", { name: "Alterar foto" })).toBeVisible();
  await expect(perfil.getByRole("button", { name: "Cancelar" })).toBeVisible();
  // Quadro 21-6646: 484 × 383, com um nome só. O nome para a saudação soma um campo e a explicação
  // dele, sem a altura de um formulário de janela inteira. Onde o aparelho não troca foto, a janela
  // ganha a linha que diz isso, e a medida é outra.
  if (casca === "next") expect((await perfil.boundingBox())?.height ?? 0).toBeLessThanOrEqual(500);
  const tela = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 640 });
  await esperarAcoesRecuadas(perfil);
  if (tela) await page.setViewportSize(tela);
  await perfil.getByLabel("Nome de exibição").fill("Lia Sintética");
  await perfil.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(perfil).toBeHidden();
  await expect(page.getByRole("link", { name: /Lia Sintética — Minha conta/ })).toBeVisible();

  await page.getByRole("button", { name: "Portfólio", exact: true }).click();
  const dialogo = page.getByRole("dialog", { name: "Portfólio" });
  await dialogo.getByLabel("Endereço do link").fill("javascript:alert(1)");
  await dialogo.getByRole("button", { name: "Guardar link" }).click();
  await expect(dialogo.getByText(/endereço HTTPS válido/)).toBeVisible();
  await dialogo.getByLabel("Endereço do link").fill("exemplo.invalid/portfolio");
  await expect(dialogo.getByText("Será salvo: https://exemplo.invalid/portfolio")).toBeVisible();
  await dialogo.getByRole("button", { name: "Guardar link" }).click();
  await expect(dialogo).toBeHidden();
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  const rodape = page.getByRole("navigation", { name: "Atalhos pessoais" });
  const link = rodape.getByRole("link", { name: "Portfólio" });
  await expect(link).toHaveAttribute("href", "https://exemplo.invalid/portfolio");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByRole("heading", { name: /Lia/ })).toBeVisible();
});

test("remover a foto pede confirmação e não tem desfazer", async ({ app, page, casca }) => {
  test.skip(casca !== "next", "A casca web envia e apaga o arquivo.");
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/perfil"]').click();
  await page.getByRole("button", { name: "Editar perfil e foto" }).click();
  const perfil = page.getByRole("dialog", { name: "Editar perfil" });
  await perfil.getByRole("button", { name: "Alterar foto" }).click();
  await perfil.getByLabel("Escolher uma imagem JPEG ou PNG").setInputFiles(imagem);
  await perfil.getByRole("button", { name: "Usar esta foto" }).click();
  const foto = perfil.locator(".conta-avatar img");
  await expect(foto).toHaveAttribute("src", /^data:image\//);

  const remover = perfil.getByRole("button", { name: "Remover foto" });
  const pergunta = perfil.getByRole("heading", { name: "Remover a foto?" });
  const voltar = perfil.getByRole("button", { name: "Voltar" });
  await remover.click();
  await expect(voltar).toBeFocused();
  // Sem o rodapé, os botões não podem encostar na borda de baixo da janela.
  const respiro = () =>
    voltar.evaluate(
      (botao) =>
        (botao.closest("dialog") as HTMLElement).getBoundingClientRect().bottom -
        botao.getBoundingClientRect().bottom,
    );
  await expect.poll(respiro).toBeGreaterThanOrEqual(20);
  await page.keyboard.press("Escape");
  await expect(pergunta).toBeHidden();
  await expect(remover).toBeFocused();
  await remover.click();
  await voltar.click();
  await expect(pergunta).toBeHidden();
  await expect(foto).toBeVisible();

  await remover.click();
  await expect(pergunta).toBeVisible();
  // Com a pergunta aberta, o botão do formulário está escondido: este é o da confirmação.
  await remover.click();
  await expect(foto).toHaveCount(0);
  await expect(remover).toHaveCount(0);
  await expect(perfil.getByRole("button", { name: /Desfazer/ })).toHaveCount(0);
  await expect(perfil.getByRole("button", { name: "Alterar foto" })).toBeFocused();
});

test("protege os rascunhos do perfil e dos atalhos nas saídas", async ({ app, page }) => {
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/perfil"]').click();
  const abrirPerfil = page.getByRole("button", { name: "Editar perfil e foto" });
  await abrirPerfil.click();
  const perfil = page.getByRole("dialog", { name: "Editar perfil" });
  await perfil.getByRole("button", { name: "Cancelar" }).click();
  await expect(perfil).toBeHidden();
  await abrirPerfil.click();
  const nome = perfil.getByLabel("Nome de exibição");
  await nome.fill("Nome sintético por salvar");
  for (const sair of [
    async () => {
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    },
    () => perfil.getByRole("button", { name: "Fechar", exact: true }).click(),
    () => perfil.getByRole("button", { name: "Cancelar" }).click(),
    () => page.evaluate(() => history.back()),
  ]) {
    await sair();
    await expect(perfil.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
    await perfil.getByRole("button", { name: "Continuar editando" }).click();
    await expect(nome).toHaveValue("Nome sintético por salvar");
  }
  await perfil.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(perfil).toBeHidden();
  await page.getByRole("button", { name: "Portfólio", exact: true }).click();
  const atalho = page.getByRole("dialog", { name: "Portfólio" });
  await atalho.getByLabel("Endereço do link").fill("https://exemplo.invalid/");
  await page.keyboard.press("Escape");
  await expect(atalho.getByRole("heading", { name: "Descartar alterações?" })).toBeVisible();
  await atalho.getByRole("button", { name: "Continuar editando" }).click();
  await expect(atalho.getByLabel("Endereço do link")).toHaveValue("https://exemplo.invalid/");
  await atalho.getByRole("button", { name: "Guardar link" }).click();
  await expect(atalho).toBeHidden();
});

test("conserva o código de suporte ao voltar à seção", async ({ app, page }) => {
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/suporte"]').click();
  const codigo = page.getByLabel("Código do pedido (se apareceu)");
  await codigo.fill("codigo-sintetico");
  await page.getByRole("link", { name: "Painel", exact: true }).click();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/suporte"]').click();
  await expect(codigo).toHaveValue("codigo-sintetico");
});

test("o nome para a saudação muda em Ajustes, e apagado volta a valer o nome", async ({
  app,
  page,
}) => {
  await app.abrir();
  const perfil = page.getByRole("dialog", { name: "Editar perfil" });
  const chamado = perfil.getByLabel("Nome para a saudação");
  const gravar = async (nome: string, saudacao: string) => {
    await page.getByRole("link", { name: /minha conta/i }).click();
    await page.locator('a[href="/ajustes/perfil"]').click();
    await page.getByRole("button", { name: "Editar perfil e foto" }).click();
    await perfil.getByLabel("Nome de exibição").fill(nome);
    await chamado.fill(saudacao);
    await perfil.getByRole("button", { name: "Salvar alterações" }).click();
    await expect(perfil).toBeHidden();
    await page.getByRole("link", { name: "Painel", exact: true }).click();
  };
  await gravar("Lia Sintética", "Liazinha");
  await expect(page.getByRole("heading", { name: /Liazinha/ })).toBeVisible();
  await gravar("Lia Sintética", "");
  await expect(page.getByRole("heading", { name: /Liazinha/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Lia/ })).toBeVisible();
});

/** Fora do ambiente de uso, o serviço do roteiro não tem por onde mandar e-mail. */
test("Meu perfil só oferece trocar o e-mail quando há envio", async ({ app, page, casca }) => {
  test.skip(casca !== "next", "Quem diz se há envio é o servidor.");
  const comEnvio = process.env.ROTEIRO_USO === "1";
  await app.abrir();
  await page.getByRole("link", { name: /minha conta/i }).click();
  await page.locator('a[href="/ajustes/perfil"]').click();
  await expect(page.getByRole("button", { name: "Trocar a senha" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Trocar e-mail" })).toHaveCount(comEnvio ? 1 : 0);
  // O bloco de avisos diz a mesma frase na mesma tela: aqui vale a de Meu perfil, em `.entrada-dica`.
  await expect(
    page.locator(".entrada-dica", { hasText: "O envio de e-mail ainda não está disponível." }),
  ).toHaveCount(comEnvio ? 0 : 1);
});
