import { expect, test } from "./casca.ts";

test("o bloco real avisa após três segundos e aceita a resposta tardia", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "memoria", "A leitura lenta é programada na porta sintética.");
  const mac = test.info().project.name.startsWith("mac-");
  // O prazo começa na leitura, antes de abrir() devolver o controle ao roteiro.
  // Pause antes de dispará-la para que a carga do executor não afete a medida.
  await page.clock.install();
  if (!mac) {
    await page.clock.pauseAt(Date.now() + 60_000);
    await page.addInitScript(() => sessionStorage.setItem("atraso", "5500"));
  }
  await app.abrir();
  const bloco = (nome: string) =>
    page.locator(".bloco-registrado").filter({
      has: page.getByRole("heading", { name: nome, exact: true }),
    });
  const avisoDoBloco = (nome: string) =>
    bloco(nome).getByRole("status").filter({ hasText: "Ainda carregando." });
  const tarefas = bloco("Tarefas de hoje");
  let antes = 0;
  if (mac) {
    // No Mac o perfil e Tarefas chegam juntos. Para medir os três blocos desde o início
    // da mesma leitura, atrase a volta do foco com o perfil já conhecido.
    await expect(tarefas.getByText("Nenhuma tarefa para hoje.")).toBeVisible();
    await expect(bloco("Drive")).toContainText("bytes usados");
    await expect(bloco("Leitura atual")).toContainText("Qual livro você está lendo?");
    await page.clock.pauseAt(Date.now() + 60_000);
    antes = await page.evaluate(() => {
      const total = window.memoria.consultasPorNome.tarefasDeHoje ?? 0;
      window.memoria.tarefaDeOntem("Conferir a entrega");
      window.memoria.atrasoDasConsultas = 5500;
      window.dispatchEvent(new Event("focus"));
      return total;
    });
  }
  await page.clock.runFor(100);
  await expect
    .poll(() => page.evaluate(() => window.memoria.consultasPorNome.tarefasDeHoje ?? 0))
    .toBeGreaterThan(antes);
  const aviso = avisoDoBloco("Tarefas de hoje");
  await expect(aviso).toHaveCount(0);
  // 2.999 ms desde o disparo. A próxima janela inclui os 3 s e a pintura do aviso.
  await page.clock.runFor(2_899);
  await expect(aviso).toHaveCount(0);
  await page.clock.runFor(201);
  await expect(aviso).toBeVisible({ timeout: 4500 });
  await expect(aviso.getByRole("button", { name: "Tentar novamente" })).toBeVisible();
  for (const nome of ["Tarefas de hoje", "Drive", "Leitura atual"])
    await expect(avisoDoBloco(nome)).toHaveCount(1);
  await page.clock.resume();
  const resposta = mac ? "Conferir a entrega" : "Nenhuma tarefa para hoje.";
  await expect(tarefas.getByText(resposta, { exact: true })).toBeVisible({ timeout: 5000 });
  await expect(aviso).toHaveCount(0);
  await expect(tarefas.getByText(/^(Atualizado às|Dados de) /)).toHaveCount(0);
  await expect(page.locator(".bloco-atualizacao")).toHaveCount(0);
});
