/** A primeira ação continua sob o ponteiro enquanto o código e as leituras chegam. */
import { ENDERECOS } from "../telas/enderecos.ts";
import { expect, test } from "./casca.ts";

const telas = [
  ...Object.entries(ENDERECOS).map(([nome, endereco]) => ({
    nome,
    endereco,
    seletor: nome === "painel" ? ".tarefas-de-hoje .bloco-acao button" : "main button",
  })),
  // O texto do uso do Drive precede este controle enquanto a leitura chega.
  { nome: "Drive no Painel", endereco: "/", seletor: '.bloco-registrado a[href="/drive"]' },
];

const pendencias: Record<string, Partial<Record<number, string>>> = {
  financas: { 320: "Desloca 20 px.", 375: "Desloca 20 px." },
  agenda: { 320: "Desloca 12 px.", 375: "Desloca 12 px.", 1440: "Desloca 177 px." },
  habitos: { 375: "Desloca 142 px.", 1440: "Desloca 142 px." },
  ajustes: { 320: "Desloca 67 px.", 375: "Desloca 122 px.", 1440: "Desloca 151 px." },
  notas: { 1440: "Desloca 132 px." },
  "Drive no Painel": {
    320: "Desloca de 108 a 128 px.",
    375: "Desloca de 44 a 64 px.",
    1440: "Desloca 40 px.",
  },
  projetos: {
    320: "Botão não encontrado em 5 s.",
    375: "Botão não encontrado em 5 s.",
    1440: "Botão não encontrado em 5 s.",
  },
  drive: {
    320: "Botão não encontrado em 5 s.",
    375: "Botão não encontrado em 5 s.",
    1440: "Botão não encontrado em 5 s.",
  },
};

for (const tema of ["light", "dark"] as const) {
  for (const largura of [320, 375, 1440]) {
    for (const { nome, endereco, seletor } of telas) {
      test(`o primeiro botão de ${nome} fica no lugar · ${tema} · ${largura}`, async ({
        page,
        app,
        casca,
      }) => {
        const pendencia = pendencias[nome]?.[largura];
        test.fixme(Boolean(pendencia), pendencia);
        await page.emulateMedia({ colorScheme: tema });
        await page.setViewportSize({ width: largura, height: 900 });
        await app.abrir();
        if (endereco !== "/") await page.goto(endereco);
        if (casca === "memoria") {
          await page.evaluate(() => {
            sessionStorage.setItem("segurar_perfis", "sim");
            sessionStorage.setItem("atraso", "250");
          });
        }
        let liberarCodigo = () => {};
        let liberarLeituras = () => {};
        let perfisPedidos = 0;
        let drivePedidos = 0;
        const codigo = new Promise<void>((resolver) => {
          liberarCodigo = resolver;
        });
        const leituras = new Promise<void>((resolver) => {
          liberarLeituras = resolver;
        });
        if (casca === "next") {
          await page.route("**/_next/static/**/*.js", async (rota) => {
            await codigo;
            await rota.continue().catch(() => {});
          });
          await page.route(
            (url) => {
              const nome = url.pathname.split("/").at(-1);
              return (
                url.pathname.startsWith("/api/v1/consultas/") &&
                [
                  "perfisDoPainel",
                  "minhaConta",
                  "centralDeAvisos",
                  "tarefasDoSeuDia",
                  "drive",
                ].includes(nome ?? "")
              );
            },
            async (rota) => {
              if (new URL(rota.request().url()).pathname.endsWith("/perfisDoPainel"))
                perfisPedidos += 1;
              if (new URL(rota.request().url()).pathname.endsWith("/drive")) drivePedidos += 1;
              await leituras;
              await rota.continue().catch(() => {});
            },
          );
        }
        try {
          await page.reload({ waitUntil: "commit" });
          const botao = page.locator(seletor).first();
          await expect(botao).toBeVisible();
          const antes = await botao.boundingBox();
          if (!antes) throw new Error("O primeiro botão ainda não tem medida.");
          liberarCodigo();
          if (nome === "Drive no Painel" && casca === "next") {
            await expect.poll(() => drivePedidos).toBeGreaterThan(0);
          }
          if (nome === "painel") {
            if (casca === "next") await expect.poll(() => perfisPedidos).toBeGreaterThan(0);
            else
              await expect
                .poll(() =>
                  page.evaluate(() => window.memoria.consultasPorNome.perfisDoPainel ?? 0),
                )
                .toBeGreaterThan(0);
            await expect(
              page.locator('[role="status"]').filter({ hasText: "Carregando perfis…" }),
            ).toBeAttached();
          }
          const quadros = page.evaluate(
            ({ seletor, x, y }) =>
              new Promise<number>((resolver, rejeitar) => {
                let inicio: number | undefined;
                let maximo = 0;
                const medir = (agora: number) => {
                  const botao = document.querySelector(seletor);
                  if (!botao) return rejeitar(new Error("O primeiro botão saiu da tela."));
                  const atual = botao.getBoundingClientRect();
                  maximo = Math.max(maximo, Math.abs(atual.x - x), Math.abs(atual.y - y));
                  inicio ??= agora;
                  if (agora - inicio >= 1_500) resolver(maximo);
                  else requestAnimationFrame(medir);
                };
                requestAnimationFrame(medir);
              }),
            { seletor, x: antes.x, y: antes.y },
          );
          liberarLeituras();
          if (casca === "memoria") await page.evaluate(() => window.memoria.soltarPerfis());
          if (nome === "painel")
            await expect(
              page.locator('[role="status"]').filter({ hasText: "Carregando perfis…" }),
            ).toHaveCount(0);
          expect(
            await quadros,
            "O primeiro botão mudou de lugar enquanto a tela abria.",
          ).toBeLessThanOrEqual(1);
        } finally {
          liberarCodigo();
          liberarLeituras();
          if (casca === "memoria") {
            await page.evaluate(() => {
              window.memoria?.soltarPerfis();
              sessionStorage.removeItem("atraso");
            });
          }
          await page.unrouteAll({ behavior: "wait" });
        }
      });
    }
  }
}

test("a falha dos perfis não desloca a ação e oferece tentar de novo", async ({
  page,
  app,
  casca,
}) => {
  test.skip(casca !== "next", "A falha HTTP é simulada na casca web.");
  await page.setViewportSize({ width: 320, height: 900 });
  await app.abrir();
  let liberar = () => {};
  let pedidos = 0;
  const espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await page.route("**/api/v1/consultas/perfisDoPainel**", async (rota) => {
    pedidos += 1;
    if (pedidos === 1) {
      await espera;
      await rota.fulfill({
        status: 503,
        json: { error: { code: "indisponivel", message: "Falha sintética." } },
      });
    } else await rota.continue();
  });
  try {
    await page.reload({ waitUntil: "commit" });
    const acao = page.locator(".tarefas-de-hoje .bloco-acao button");
    await expect(acao).toBeVisible();
    await expect.poll(() => pedidos).toBe(1);
    const antes = await acao.boundingBox();
    if (!antes) throw new Error("A ação de Tarefas ainda não tem medida.");
    liberar();
    const tentar = page.getByRole("button", {
      name: /Não foi possível carregar os perfis\. Tentar novamente/,
    });
    await expect(tentar).toBeVisible();
    await expect(
      page.getByRole("alert").filter({ hasText: "Não foi possível carregar os perfis." }),
    ).toBeAttached();
    const depois = await acao.boundingBox();
    if (!depois) throw new Error("A ação de Tarefas saiu da tela.");
    expect(Math.abs(depois.y - antes.y)).toBeLessThanOrEqual(1);
    await tentar.click();
    await expect(page.getByRole("button", { name: /Escolher perfil:/ })).toBeEnabled();
    expect(pedidos).toBeGreaterThanOrEqual(2);
  } finally {
    liberar();
    await page.unrouteAll({ behavior: "wait" });
  }
});
