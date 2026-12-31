import { performance } from "node:perf_hooks";
import { identificador } from "@app/base/identificadores";
import { criarBanco } from "@app/servidor/banco";
import { exigirBancoLocal } from "@app/testes/banco-local";
import { sql } from "kysely";
import { auditarPagina } from "../e2e/auditoria.ts";
import { ENDERECOS } from "../telas/enderecos.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { criarConta, entrar, expect, test } from "./casca.ts";

test.skip(process.env.CAPTURAS !== "1", "Só quando as capturas são pedidas.");

test.beforeEach(async ({ page }) => {
  if (process.env.CAPTURAS === "1") await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
});

const tamanhos = [
  { width: 1440, height: 900 },
  { width: 768, height: 900 },
  { width: 320, height: 740 },
];

test("capturas da lista e folha e auditoria nos dois temas", async ({
  page,
  app,
  casca,
  browserName,
}, info) => {
  test.skip(
    process.env.CAPTURAS !== "1" || casca !== "next" || browserName !== "chromium",
    "Capturas da casca web para revisão visual.",
  );
  await page.clock.setFixedTime(new Date("2026-03-18T15:00:00Z"));
  test.setTimeout(60_000);
  await app.abrir();
  const nomes = ["Revisar os custos da campanha", "Enviar proposta de identidade visual"] as const;
  for (const nome of nomes) await app.tarefaDeOntem(nome);
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  await page.getByRole("button", { name: "Adicionar tarefa", exact: true }).click();
  const nova = page.getByRole("dialog", { name: "Nova tarefa" });
  await nova.getByLabel("O que você precisa fazer?").fill("Conferir os textos da campanha");
  await nova.getByRole("button", { name: "Salvar tarefa" }).click();
  await page.getByRole("button", { name: "Voltar às tarefas" }).click();
  const item = page.getByRole("button", { name: nomes[1], exact: true });
  const detalhe = page.getByRole("dialog", { name: "Detalhes da tarefa" });
  await expect(item).toBeVisible();
  await page.getByRole("checkbox", { name: `Concluir ${nomes[0]}` }).click();
  await expect(page.getByRole("checkbox", { name: `Reabrir ${nomes[0]}` })).toBeChecked();

  const achados: {
    tema: string;
    tela: string;
    problemas: Awaited<ReturnType<typeof auditarPagina>>;
  }[] = [];
  for (const [tema, cor] of [
    ["claro", "light"],
    ["grafite", "dark"],
  ] as const) {
    await page.emulateMedia({ colorScheme: cor, reducedMotion: "reduce" });
    for (const tamanho of tamanhos) {
      await page.setViewportSize(tamanho);
      await page.evaluate(
        () => document.activeElement instanceof HTMLElement && document.activeElement.blur(),
      );
      await capturarParaAprovacao(page, {
        ticket: "MC06-01",
        titulo: "Lista de tarefas",
        tela: "lista",
        estado: "preenchida",
        tema,
        largura: tamanho.width,
      });
      const semTransbordo = await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      );
      expect(semTransbordo).toBe(true);
      if (tamanho.width === 1440) {
        const medidas = await page.locator(".tarefas-painel").evaluate((painel) => {
          // A lista deixou a grade fixa de 87 px. O prazo alinha com o menu,
          // e o círculo e o título riscado identificam a conclusão sem a etiqueta larga.
          const linhas = [...painel.querySelectorAll(".tarefas-linha")];
          const medidas = linhas.map((linha) => {
            const prazo = linha.querySelector(".tarefas-prazo")?.getBoundingClientRect();
            const menu = linha
              .querySelector(".menu-contexto > .botao-icone")
              ?.getBoundingClientRect();
            return {
              altura: linha.getBoundingClientRect().height,
              alinha: prazo?.right === menu?.left && !!menu,
            };
          });
          const terminada = painel.querySelector('[data-situacao="done"] .tarefas-abrir');
          return {
            linhas: medidas,
            riscada: terminada && getComputedStyle(terminada).textDecorationLine,
          };
        });
        expect(medidas.linhas.length).toBeGreaterThan(1);
        for (const linha of medidas.linhas) expect(linha).toEqual({ altura: 54, alinha: true });
        expect(medidas.riscada).toBe("line-through");
        await expect(
          page.locator('.tarefas-linha[data-situacao="open"] .tarefas-etiqueta').first(),
        ).toHaveText("A fazer");
        await info.attach(`medidas-${tema}`, {
          body: JSON.stringify(medidas),
          contentType: "application/json",
        });
        await page.keyboard.press("Tab");
        achados.push({
          tema,
          tela: "lista",
          problemas: await auditarPagina(page, ".tarefas-lista"),
        });
      }

      await item.click();
      await expect(detalhe.getByLabel("Título", { exact: true })).toHaveValue(nomes[1] ?? "");
      const caixa = await detalhe.boundingBox();
      expect(caixa?.width).toBeCloseTo(tamanho.width < 720 ? tamanho.width : 512, 0);
      expect(caixa?.x).toBeCloseTo(tamanho.width - (caixa?.width ?? 0), 0);
      if (tamanho.width === 320) {
        const titulo = detalhe.getByLabel("Título", { exact: true });
        expect((await titulo.boundingBox())?.height).toBeGreaterThan(44);
        await expect(detalhe.locator(".dialogo-corpo")).toHaveCSS("padding-bottom", "16px");
      }
      await capturarParaAprovacao(page, {
        ticket: "MC06-01",
        titulo: "Detalhe da tarefa",
        tela: "detalhe",
        estado: "edicao",
        tema,
        largura: tamanho.width,
      });
      if (tamanho.width === 1440) {
        await page.keyboard.press("Tab");
        achados.push({
          tema,
          tela: "detalhe",
          problemas: await auditarPagina(page, "dialog[open]"),
        });
      }
      await detalhe.getByRole("button", { name: "Fechar", exact: true }).click();
      await expect(item).toBeFocused();

      await page.getByRole("button", { name: nomes[0], exact: true }).click();
      await expect(detalhe.getByRole("button", { name: "Reabrir", exact: true })).toBeVisible();
      const cores = await detalhe.getByText("Concluída", { exact: true }).evaluate((estado) => {
        const amostra = document.createElement("span");
        amostra.style.color = "var(--mc-estado-confirmado)";
        estado.append(amostra);
        const resultado = {
          texto: getComputedStyle(estado).color,
          token: getComputedStyle(amostra).color,
        };
        amostra.remove();
        return resultado;
      });
      expect(cores.texto).toBe(cores.token);
      await capturarParaAprovacao(page, {
        ticket: "MC06-01",
        titulo: "Detalhe da tarefa",
        tela: "detalhe",
        estado: "concluida",
        tema,
        largura: tamanho.width,
      });
      await detalhe.getByRole("button", { name: "Fechar", exact: true }).click();
    }
  }
  expect(achados.filter(({ problemas }) => problemas.length)).toEqual([]);
});

test("mede a lista com 2 mil tarefas sintéticas", async ({ page, casca }, info) => {
  test.skip(casca !== "next", "Mede a consulta real no Postgres local e a pintura do Next.");
  const acesso = await criarConta();
  const endereco = process.env.BANCO_SERVICO_URL;
  if (!endereco) throw new Error("Falta o banco local do roteiro.");
  exigirBancoLocal(endereco);
  const banco = criarBanco({ connectionString: endereco });
  try {
    await banco.comoPessoa(identificador(acesso.titular), (tx) =>
      sql`
      INSERT INTO tasks (owner_id, id, title, due_on, due_time, created_at, changed_at, changed_channel)
      SELECT ${acesso.titular}, gen_random_uuid(), 'Tarefa sintética ' || n,
        (NOW() AT TIME ZONE 'America/Sao_Paulo')::date + 1, CASE WHEN n % 2 = 0 THEN TIME '08:30' END, NOW(), NOW(), 'web'
      FROM generate_series(1, 2000) AS n
    `.execute(tx),
    );
  } finally {
    await banco.fechar();
  }

  await entrar(page, acesso);
  const inicio = performance.now();
  const resposta = page.waitForResponse("**/api/v1/consultas/listaDeTarefas**");
  await page.locator(`a[href="${ENDERECOS.tarefas}"]`).first().click();
  const pagina = await resposta;
  const corpo = await pagina.json();
  const consultaMs = Math.round(performance.now() - inicio);
  expect(corpo.data.tarefas).toHaveLength(2000);
  await expect(page.getByRole("heading", { name: "Próximas 2000 tarefas" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Tarefa sintética" })).toHaveCount(100);
  const primeiraPaginaMs = Math.round(performance.now() - inicio);
  await page.getByRole("button", { name: "Mostrar mais Próximas" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Tarefa sintética" })).toHaveCount(200);
  const amostra = { registros: 2000, consultaMs, primeiraPaginaMs };
  await info.attach("medicao-lista", {
    body: JSON.stringify(amostra),
    contentType: "application/json",
  });
  console.log(JSON.stringify(amostra));
});
