// Capturas sintéticas da busca, sem contato com o provedor.
import { capturarVariantes } from "./capturas.ts";
import { expect, test } from "./casca.ts";

const dados = { ticket: "MC12-02", titulo: "Buscar no ClickUp", tela: "busca-clickup" } as const;
const tarefa = {
  conexao: "00000000-0000-4000-8000-000000000001",
  conta: "Conta sintética",
  workspace: "espaco-sintetico",
  id: "sintetica-1",
  titulo: "Tarefa sintética",
  espaco: "Espaço sintético",
  lista: "Lista sintética",
  responsaveis: ["Pessoa sintética"],
  situacao: "Aberta",
  prazo: "2026-03-20",
  url: "https://exemplo.invalid/tarefa-sintetica",
};
const vazio = {
  tarefas: [],
  continuar: null,
  parcial: false,
  esperarSegundos: null,
  paginas: 1,
  semEspacos: false,
  falhas: [],
};

test("apresenta a busca e as situações do serviço", async ({ page, app, casca }) => {
  test.skip(process.env.CAPTURAS !== "1" || casca !== "next", "Capturas pedidas na casca web.");
  await app.abrir();
  await page.route("**/api/v1/consultas/tarefasClickUp**", (rota) =>
    rota.fulfill({ json: { data: { conectado: true, tarefas: [] } } }),
  );
  let resultado: object = vazio;
  let liberar = () => {};
  let espera: Promise<void> | undefined;
  let erro = false;
  let semRede = false;
  await page.route("**/api/v1/consultas/procurarNoClickUp**", async (rota) => {
    await espera;
    if (semRede) return rota.abort("internetdisconnected");
    if (erro)
      return rota.fulfill({
        status: 503,
        json: { error: { code: "indisponivel", message: "Falha sintética." } },
      });
    return rota.fulfill({ json: { data: resultado } });
  });
  await page.route("**/api/v1/consultas/tarefaNoClickUp**", (rota) =>
    rota.fulfill({ json: { data: { tarefa, esperarSegundos: null, falhas: [] } } }),
  );
  await page.goto("/tarefas");
  await page.getByRole("button", { name: "Buscar no ClickUp" }).click();
  const janela = page.getByRole("dialog", { name: "Buscar no ClickUp" });
  await capturarVariantes(page, { ...dados, estado: "inicial" }, [1440, 768, 320]);
  await janela.getByLabel("Título ou identificador").fill("sintética");
  espera = new Promise<void>((resolver) => {
    liberar = resolver;
  });
  await janela.getByRole("button", { name: "Buscar pelo título" }).click();
  await expect(janela.getByText("Buscando no ClickUp…")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "buscando" }, [1440, 768, 320]);
  liberar();
  await expect(
    janela.getByText("Nenhuma tarefa com esse título nos espaços escolhidos."),
  ).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "vazio" }, [1440, 768, 320]);
  espera = undefined;
  resultado = {
    ...vazio,
    tarefas: [tarefa],
    parcial: true,
    continuar: "continuacao-sintetica",
    esperarSegundos: 60,
  };
  await janela.getByRole("button", { name: "Buscar pelo título" }).click();
  await expect(janela.getByText("Resultado parcial: falta tarefa por olhar.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "parcial-e-espera" }, [1440, 768, 320]);
  await janela.getByRole("button", { name: /Tarefa sintética/ }).click();
  await expect(janela.getByRole("link", { name: "Abrir no ClickUp" })).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "detalhe" }, [1440, 768, 320]);
  await janela.getByRole("button", { name: "Voltar" }).click();
  resultado = { ...vazio, semEspacos: true };
  await janela.getByRole("button", { name: "Buscar pelo título" }).click();
  await expect(janela.getByText(/escolha espaços ou listas/)).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-espaco" }, [1440, 768, 320]);
  resultado = { ...vazio, falhas: [{ conta: "Conta sintética", motivo: "reconectar" }] };
  await janela.getByRole("button", { name: "Buscar pelo título" }).click();
  await expect(janela.getByText(/reconecte em Ajustes/)).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "reconectar" }, [1440, 768, 320]);
  erro = true;
  await janela.getByRole("button", { name: "Buscar pelo título" }).click();
  await expect(janela.getByText("Falha sintética.")).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "falha" }, [1440, 768, 320]);
  semRede = true;
  await page.context().setOffline(true);
  await janela.getByRole("button", { name: "Buscar pelo título" }).click();
  await expect(janela.getByText(/Sem internet/)).toBeVisible();
  await capturarVariantes(page, { ...dados, estado: "sem-internet" }, [1440, 768, 320]);
  await page.context().setOffline(false);
});
