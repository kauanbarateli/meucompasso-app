/** Prepara uma vez o servidor de desenvolvimento antes dos roteiros com banco descartável. */
import { origemDoRoteiro } from "@app/testes/portas";
import { chromium, type FullConfig, firefox, webkit } from "@playwright/test";
import { criarConta } from "./casca.ts";

const ESPERA = 120_000;

export default async function aquecer(config: FullConfig) {
  const origem = origemDoRoteiro();
  const projeto = config.filteredProjects[0] ?? config.projects[0];
  const navegador = projeto?.use.browserName ?? projeto?.use.defaultBrowserType ?? "chromium";
  const motor = navegador === "webkit" ? webkit : navegador === "firefox" ? firefox : chromium;
  const browser = await motor.launch();
  try {
    const pagina = await browser.newPage({ baseURL: origem, locale: "pt-BR" });
    pagina.setDefaultTimeout(ESPERA);
    pagina.setDefaultNavigationTimeout(ESPERA);
    const visitar = async (caminho: string) => {
      const resposta = await pagina.goto(caminho, { waitUntil: "networkidle" });
      if (!resposta?.ok())
        throw new Error(
          `Aquecimento: ${caminho} não respondeu com sucesso (${resposta?.status() ?? "sem resposta"}).`,
        );
    };

    // A conta é nova, isolada e existe apenas no banco descartável do roteiro.
    await visitar("/criar-conta");
    const pessoa = await criarConta();
    await visitar("/entrar");
    await pagina.getByLabel("E-mail").fill(pessoa.email);
    await pagina.getByLabel("Senha").fill(pessoa.senha);
    await pagina.getByRole("button", { name: "Entrar" }).click();
    await pagina.getByRole("heading", { name: "Tarefas de hoje" }).waitFor();
    await pagina.waitForLoadState("networkidle");

    const principais = ["/", "/tarefas", "/agenda", "/ajustes", "/ajustes/conexoes", "/drive"];
    const percurso = config.configFile?.endsWith("playwright.percurso.config.ts") === true;
    const outras = percurso
      ? [
          "/primeiro-acesso",
          "/habitos",
          "/projetos",
          "/biblioteca",
          "/notas",
          "/financas",
          "/estudos",
          "/capturas",
          "/ajustes/perfil",
          "/ajustes/timbro",
          "/cofre",
        ]
      : [];
    for (const caminho of [...principais, ...outras]) await visitar(caminho);

    // As leituras das páginas já foram aguardadas pelo networkidle. Os pedidos inválidos abaixo
    // compilam as rotas de escrita sem criar registros, conceder acesso ou acionar a fila.
    const cabecalhos = { origin: origem, "x-app-account": pessoa.titular };
    const sondas = [
      { caminho: "/api/conta", metodo: "POST" },
      { caminho: "/api/v1/comandos", metodo: "POST" },
      { caminho: "/api/v1/lote-de-consultas", metodo: "POST" },
      { caminho: "/api/conexoes/google/autorizar", metodo: "POST" },
      { caminho: "/api/conexoes/google/seletor/autorizar", metodo: "POST" },
      { caminho: "/api/conexoes/google/retorno", metodo: "OPTIONS" },
      { caminho: "/api/conexoes/google/seletor/retorno", metodo: "OPTIONS" },
      { caminho: "/api/v1/arquivos/pedir", metodo: "OPTIONS" },
      { caminho: "/api/v1/sync/recebimento", metodo: "OPTIONS" },
      { caminho: "/oauth/aceite", metodo: "GET" },
      { caminho: "/simulacao-conexoes/google", metodo: "GET" },
      ...(percurso
        ? [
            { caminho: "/api/trabalhos", metodo: "OPTIONS" },
            {
              caminho: "/api/v1/timbro/publications/00000000-0000-7000-8000-000000000000",
              metodo: "OPTIONS",
            },
          ]
        : []),
    ];
    for (const { caminho, metodo } of sondas) {
      const resposta = await pagina.request.fetch(caminho, {
        method: metodo,
        headers: cabecalhos,
        ...(metodo === "POST" && {
          data: "null",
          headers: { ...cabecalhos, "content-type": "application/json" },
        }),
        timeout: ESPERA,
      });
      await resposta.body();
      if (resposta.status() >= 500)
        throw new Error(`Aquecimento: ${caminho} respondeu ${resposta.status()}.`);
    }

    // A primeira entrada dos casos deve ser uma das últimas páginas aquecidas.
    await visitar("/criar-conta");
    await visitar("/entrar");
    await visitar("/");
  } finally {
    await browser.close();
  }
}
