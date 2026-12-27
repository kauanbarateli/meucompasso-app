import { instante } from "@app/base/tempo";
import { criarBanco } from "@app/servidor/banco";
import { criarGuardaDiagnostica } from "@app/servidor/diagnostico";
import { exigirBancoLocal } from "@app/testes/banco-local";
import { ENDERECOS_DAS_SECOES, ENDERECOS_REGISTRADOS } from "../telas/enderecos.ts";
import { telaDoDiagnostico } from "../telas/telas-do-diagnostico.ts";
import { criarConta, expect, test } from "./casca.ts";

test("os marcadores das telas registradas ficam fora do diagnóstico armazenado", async ({
  app,
  baseURL,
  page,
}) => {
  test.setTimeout(60_000);
  const connectionString = process.env.BANCO_SERVICO_URL;
  if (!connectionString) throw new Error("Use a base sintética do roteiro.");
  exigirBancoLocal(connectionString);
  const banco = criarBanco({ connectionString });
  const guarda = criarGuardaDiagnostica({ banco, catalogo: {} });
  try {
    const publicas = [
      "/entrar",
      "/criar-conta",
      "/conheca",
      "/contato",
      "/privacidade",
      "/termos/1",
    ];
    const privadas = [
      ...ENDERECOS_REGISTRADOS,
      ...Object.values(ENDERECOS_DAS_SECOES),
      "/primeiro-acesso",
    ];
    const conferir = async (endereco: string) => {
      const marcador = `MARCADOR-OP02-${crypto.randomUUID()}`;
      await page.goto(endereco, { waitUntil: "networkidle" });
      expect(new URL(page.url()).pathname).toBe(endereco);
      const entrega = Promise.withResolvers<{
        status: number;
        dados: unknown;
        request_id: string;
      }>();
      await page.route("**/api/operacao/diagnostico", async (rota) => {
        const resposta = await rota.fetch();
        const { request_id } = (await resposta.json()) as { request_id: string };
        const dados = rota.request().postDataJSON() as unknown;
        await rota.fulfill({ response: resposta });
        entrega.resolve({ status: resposta.status(), dados, request_id });
      });
      await page.evaluate((texto) => {
        window.dispatchEvent(
          new ErrorEvent("error", {
            message: texto,
            filename: `/${texto}?valor=${texto}`,
            error: new Error(texto),
          }),
        );
      }, marcador);
      const resposta = await entrega.promise;
      await page.unroute("**/api/operacao/diagnostico");
      expect(resposta.status, endereco).toBe(202);
      expect(resposta.dados).toEqual({
        code: "falha_interface",
        screen: telaDoDiagnostico(new URL(page.url()).pathname),
      });
      const { request_id } = resposta;
      const localizar = () => guarda.localizar(request_id, instante(new Date().toISOString()));
      await expect.poll(async () => (await localizar()).length, { message: endereco }).toBe(1);
      expect(JSON.stringify(await localizar()), endereco).not.toContain(marcador);
      return request_id;
    };
    for (const endereco of [...publicas, "/privacidade/1", "/nao-encontrada"])
      await conferir(endereco);
    const pendente = await criarConta(undefined, { semAceite: true });
    if (!baseURL) throw new Error("Falta a origem do roteiro.");
    const sessao = await page.request.post("/api/entrar", {
      headers: { origin: baseURL },
      data: { email: pendente.email, senha: pendente.senha },
    });
    expect(sessao.ok()).toBe(true);
    await conferir("/aceite");
    await page.context().clearCookies();
    await app.abrir();
    let pedidoDaTela: string | undefined;
    for (const endereco of privadas) {
      const codigo = await conferir(endereco);
      if (endereco === "/tarefas") pedidoDaTela = codigo;
    }
    expect(pedidoDaTela).toBeDefined();
    await page.route("**/api/v1/consultas/listaDeTarefas*", (rota) =>
      rota.fulfill({
        status: 503,
        json: {
          request_id: pedidoDaTela,
          error: { code: "indisponivel", message: "Não foi possível carregar as tarefas." },
        },
      }),
    );
    await page.goto("/tarefas");
    await expect(
      page.getByText(`Código do pedido: ${pedidoDaTela}.`, { exact: false }),
    ).toBeVisible();
  } finally {
    await banco.fechar();
  }
});
