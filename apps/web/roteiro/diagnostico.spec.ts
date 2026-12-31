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
  test.setTimeout(240_000);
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
    let rascunhosEspontaneos = 0;
    const conferir = async (endereco: string): Promise<string> => {
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        const marcador = `MARCADOR-OP02-${crypto.randomUUID()}`;
        const falhasEspontaneas: unknown[] = [];
        let marcadorDisparado = false;
        const entrega = Promise.withResolvers<{
          status: number;
          dados: unknown;
          request_id: string | null;
        }>();
        const rotaDiagnostico = "**/api/operacao/diagnostico";
        await page.route(rotaDiagnostico, async (rota) => {
          const dados = rota.request().postDataJSON() as { code?: unknown };
          const espontaneo = !marcadorDisparado;
          try {
            const resposta = await rota.fetch();
            if (espontaneo) {
              if (dados.code === "falha_interface") falhasEspontaneas.push(dados);
              if (typeof dados.code === "string" && dados.code.startsWith("rascunho_"))
                rascunhosEspontaneos++;
              await rota.fulfill({ response: resposta });
              return;
            }
            const status = resposta.status();
            const request_id =
              status === 202
                ? ((await resposta.json()) as { request_id: string }).request_id
                : null;
            await rota.fulfill({ response: resposta });
            entrega.resolve({ status, dados, request_id });
          } catch (erro) {
            entrega.reject(erro);
            await rota.abort().catch(() => {});
          }
        });
        let resposta: Awaited<typeof entrega.promise>;
        try {
          await page.goto(endereco, { waitUntil: "networkidle" });
          expect(new URL(page.url()).pathname).toBe(endereco);
          expect(falhasEspontaneas, `falha de interface espontânea em ${endereco}`).toEqual([]);
          marcadorDisparado = true;
          await page.evaluate((texto) => {
            window.dispatchEvent(
              new ErrorEvent("error", {
                message: texto,
                filename: `/${texto}?valor=${texto}`,
                error: new Error(texto),
              }),
            );
          }, marcador);
          resposta = await entrega.promise;
        } finally {
          await page.unroute(rotaDiagnostico);
        }
        if (resposta.status === 429 && tentativa < 2) {
          const ateProximoMinuto = 60_000 - (Date.now() % 60_000) + 100;
          await new Promise((resolve) => setTimeout(resolve, ateProximoMinuto));
          continue;
        }
        expect(resposta.status, `diagnóstico em ${endereco}: resposta ${resposta.status}`).toBe(
          202,
        );
        expect(resposta.dados).toEqual({
          code: "falha_interface",
          screen: telaDoDiagnostico(new URL(page.url()).pathname),
        });
        const { request_id } = resposta;
        if (!request_id) throw new Error(`Resposta sem código do pedido em ${endereco}.`);
        const localizar = () => guarda.localizar(request_id, instante(new Date().toISOString()));
        await expect.poll(async () => (await localizar()).length, { message: endereco }).toBe(1);
        expect(JSON.stringify(await localizar()), endereco).not.toContain(marcador);
        return request_id;
      }
      throw new Error(`Não foi possível registrar o diagnóstico em ${endereco}.`);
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
    test.info().annotations.push({
      type: "rascunhos espontâneos",
      description: String(rascunhosEspontaneos),
    });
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
