/** Preparação de dados reais sintéticos usando só serviços locais e simuladores. */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { instante } from "@app/base/tempo";
import { criarBanco } from "@app/servidor/banco";
import { criarIdentidade } from "@app/servidor/identidade";
import { exigirBancoLocal } from "@app/testes/banco-local";
import { type APIResponse, type Page, request } from "@playwright/test";
import { OPCOES_DOS_CLIENTES } from "../servidor/aplicativos.ts";
import { expect } from "./casca.ts";
import { corpoSintetico } from "./percurso-rodar.ts";

const SENHA = "Percurso sintético protegido ☆ 2027";
const retorno = "http://127.0.0.1:43111/retorno";
const botao = (page: Page, nome: string) => page.getByRole("button", { name: nome, exact: true });
const janela = (page: Page, nome: string) => page.getByRole("dialog", { name: nome, exact: true });

/** A mensagem preserva etapa, status e resposta sintética para a próxima rodada. */
async function conferirResposta(resposta: APIResponse, esperado: number, etapa: string) {
  const corpo = corpoSintetico(await resposta.text().catch(() => "[corpo indisponível]"));
  console.info(`preparação · ${etapa} · HTTP ${resposta.status()} · corpo: ${corpo}`);
  if (resposta.status() !== esperado)
    throw new Error(`${etapa}: HTTP ${resposta.status()}, esperado ${esperado}; corpo: ${corpo}`);
}

/** A conta e suas conexões são gravadas no serviço; os provedores são os simuladores locais. */
export async function conectarSimuladores(page: Page) {
  await page.goto("/ajustes/conexoes");
  for (const numero of ["1", "2"]) {
    await botao(page, "Conectar serviço").click();
    await janela(page, "Conectar serviço")
      .getByRole("button", { name: "Google", exact: true })
      .click();
    await page.getByLabel("Conta de teste").selectOption(numero);
    await botao(page, "Conceder tudo").click();
    await expect(page).toHaveURL((url) => url.pathname === "/ajustes/conexoes");
    await expect(
      page.getByRole("button", { name: new RegExp(`Google · Conta ${numero}`) }),
    ).toBeVisible();
  }
  await botao(page, "Conectar serviço").click();
  await janela(page, "Conectar serviço")
    .getByRole("button", { name: "ClickUp", exact: true })
    .click();
  const chave = page.getByLabel("Chave do ClickUp", { exact: true });
  await chave.fill("pk_1_SINTETICAFALSA");
  await chave.press("Enter");
  // A janela passa a mostrar a conta ligada.
  await expect(botao(page, "Trocar chave")).toBeVisible();
  const clickup = janela(page, "ClickUp");
  await clickup.getByRole("button", { name: "Atualizar espaços" }).click();
  const espaco = clickup.getByRole("checkbox", { name: "Espaço de exemplo" });
  await expect(espaco).toBeVisible();
  await espaco.focus();
  await espaco.press("Space");
  await expect(clickup.getByRole("checkbox", { name: "Lista de exemplo" })).toBeChecked();
  await clickup.getByRole("button", { name: "Trazer minhas tarefas" }).click();
  await expect(clickup.getByRole("button", { name: "Atualizar agora" })).toBeVisible();
  await clickup.getByRole("button", { name: "Voltar", exact: true }).click();
  await page.goto("/tarefas");
  await expect(page.getByText("Tarefa de exemplo", { exact: true }).first()).toBeVisible();
}

/** O mesmo pareamento e publicação usados pelo cliente de transcrição, com conteúdo sintético. */
export async function parearEPublicar(page: Page) {
  const origem = new URL(page.url()).origin;
  const verificador = randomBytes(48).toString("base64url");
  const consulta = new URLSearchParams({
    response_type: "code",
    client_id: "timbro",
    redirect_uri: retorno,
    scope: "openid offline_access",
    state: "estado-sintetico",
    code_challenge: createHash("sha256").update(verificador).digest("base64url"),
    code_challenge_method: "S256",
  });
  const inicio = await page.request.get(`/oauth/oauth2/authorize?${consulta}`, {
    maxRedirects: 0,
    timeout: 10_000,
  });
  await conferirResposta(inicio, 302, "autorizar pareamento");
  const local = inicio.headers().location;
  if (!local) throw new Error("O pareamento não ofereceu o aceite.");
  const aceiteUrl = new URL(local, origem).href;
  const formulario = await page.request.get(aceiteUrl, { timeout: 10_000 });
  await conferirResposta(formulario, 200, "abrir aceite");
  const html = await formulario.text();
  const assinatura = html.match(/name="permissoes_assinatura" value="([a-f0-9]+)"/)?.[1];
  if (!assinatura) throw new Error("O aceite do pareamento não foi apresentado.");
  const aceite = await page.request.post(aceiteUrl, {
    timeout: 10_000,
    headers: { origin: origem },
    form: { aceitar: "sim", permissoes_assinatura: assinatura },
    maxRedirects: 0,
  });
  await conferirResposta(aceite, 303, "aceitar pareamento");
  const volta = new URL(aceite.headers().location ?? "");
  const contextoDoAceite = `retorno do pareamento: HTTP ${aceite.status()}; corpo: ${corpoSintetico(await aceite.text())}`;
  expect(`${volta.origin}${volta.pathname}`, contextoDoAceite).toBe(retorno);
  expect(volta.searchParams.get("state"), contextoDoAceite).toBe("estado-sintetico");
  const codigo = volta.searchParams.get("code");
  if (!codigo) throw new Error("O pareamento não devolveu o código.");
  const timbro = await request.newContext({ baseURL: origem });
  let documentId: string | undefined;
  let token: string | undefined;
  try {
    const troca = await timbro.post("/oauth/oauth2/token", {
      timeout: 10_000,
      form: {
        client_id: "timbro",
        grant_type: "authorization_code",
        code: codigo,
        redirect_uri: retorno,
        code_verifier: verificador,
        installation_id: randomBytes(32).toString("base64url"),
        device_name: "Aparelho sintético do percurso",
        app_version: "0.1.0",
      },
    });
    await conferirResposta(troca, 200, "trocar código");
    token = ((await troca.json()) as { access_token?: string }).access_token;
    if (!token) throw new Error("O pareamento não concedeu acesso ao simulador.");
    const sessionId = randomUUID();
    const publicationId = randomUUID();
    const cabecalhos = { authorization: `Bearer ${token}` };
    await timbro.clearCookies();
    const autorizada = await timbro.put(`/api/v1/timbro/publications/${publicationId}`, {
      timeout: 10_000,
      headers: cabecalhos,
      data: { mode: "manual", sessionId, noticeVersion: "1" },
    });
    await conferirResposta(autorizada, 200, "autorizar publicação");
    await timbro.clearCookies();
    const publicada = await timbro.put(`/api/v1/timbro/transcripts/${sessionId}`, {
      timeout: 10_000,
      headers: { ...cabecalhos, "idempotency-key": randomUUID() },
      data: {
        schemaVersion: 1,
        sessionId,
        publicationId,
        revision: 1,
        title: "Reunião sintética do percurso",
        startedAt: new Date().toISOString(),
        durationMs: 15000,
        speakers: [{ id: "s1", label: "Pessoa sintética", labelStatus: "confirmed" }],
        utterances: [
          {
            id: randomUUID(),
            speakerId: "s1",
            startMs: 300,
            endMs: 4200,
            text: "Vou revisar a proposta sintética amanhã.",
            flags: [],
          },
          {
            id: randomUUID(),
            speakerId: "s1",
            startMs: 5100,
            endMs: 9000,
            text: "Vou organizar os registros sintéticos.",
            flags: [],
          },
        ],
        gaps: [],
      },
    });
    await conferirResposta(publicada, 200, "publicar transcrição");
    ({ documentId } = (await publicada.json()) as { documentId?: string });
    if (!documentId) throw new Error("A transcrição sintética não apareceu no Drive.");
    // A publicação retorna antes do trabalho que torna as falas pesquisáveis.
    await expect
      .poll(
        async () => {
          await executarFila(page);
          const estado = await timbro.get(`/api/v1/timbro/publications/${publicationId}`, {
            headers: cabecalhos,
            timeout: 10_000,
          });
          if (!estado.ok()) throw new Error(`Consultar publicação: HTTP ${estado.status()}.`);
          return ((await estado.json()) as { status: string }).status;
        },
        { timeout: 30_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe("searchable");
  } finally {
    await timbro.dispose();
  }
  if (!documentId || !token) throw new Error("Publicação sintética incompleta.");
  return { documentId, token };
}

/** Compara as identidades reconhecidas pelo serviço sem registrar titulares ou credenciais. */
export async function conferirTitulares(page: Page, token: string) {
  const endereco = process.env.BANCO_SERVICO_URL;
  const segredo = process.env.SESSAO_SEGREDO;
  const origem = process.env.APP_ORIGEM;
  if (!endereco || !segredo || !origem)
    throw new Error("Configuração local de identidade ausente.");
  exigirBancoLocal(endereco);
  const banco = criarBanco({ connectionString: endereco });
  try {
    const identidade = criarIdentidade({
      conexoes: banco.conexoes,
      segredo,
      origem,
      ...OPCOES_DOS_CLIENTES,
    });
    const cookies = await page.context().cookies(origem);
    const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
    const agora = instante(new Date().toISOString());
    const web = await identidade.sessaoDe(new Request(origem, { headers: { cookie } }), agora, {
      renovar: false,
    });
    const timbro = await identidade.sessaoDe(
      new Request(origem, { headers: { authorization: `Bearer ${token}` } }),
      agora,
      { renovar: false },
    );
    if (!web || !timbro)
      throw new Error(`Sessões reconhecidas: página=${Boolean(web)}, Timbro=${Boolean(timbro)}.`);
    const iguais = web.titular === timbro.titular;
    console.info(`preparação · titulares do cookie e Timbro coincidem: ${iguais}`);
    if (!iguais) throw new Error("O cookie e o Timbro pertencem a contas diferentes.");
    const [pedidoDaPagina] = await Promise.all([
      page.waitForRequest(
        (pedido) =>
          new URL(pedido.url()).pathname.startsWith("/api/") &&
          Boolean(pedido.headers()["x-app-account"]),
        { timeout: 10_000 },
      ),
      page.goto("/ajustes/dispositivos"),
    ]);
    const paginaNaMesmaConta = pedidoDaPagina.headers()["x-app-account"] === web.titular;
    console.info(
      `preparação · titular enviado pela página coincide com o cookie: ${paginaNaMesmaConta}`,
    );
    if (!paginaNaMesmaConta) throw new Error("A página envia outra conta que não a do cookie.");
  } finally {
    await banco.fechar();
  }
}

/** A leitura do aparelho é independente da publicação já concluída. */
export async function conferirAparelho(page: Page) {
  await page.goto("/ajustes/dispositivos");
  const dispositivos = page.locator("#ajustes-dispositivos");
  await expect(
    dispositivos.getByRole("heading", { name: "Dispositivos", exact: true }),
  ).toBeVisible();
  await expect(
    dispositivos.getByText("Aparelho sintético do percurso", { exact: true }),
  ).toBeVisible({
    timeout: 30_000,
  });
}

/** Configura o Cofre de teste pela interface e guarda um item sintético. */
export async function prepararCofre(page: Page) {
  await page.goto("/cofre");
  await expect(page.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
  await botao(page, "Configurar Cofre").first().click();
  await page.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
  await page.getByRole("checkbox", { name: /ninguém recupera/ }).check();
  await botao(page, "Gerar chave").click();
  const chave = page.getByLabel("Chave de recuperação", { exact: true });
  await expect(chave).toBeVisible({ timeout: 10_000 });
  const grupos = ((await chave.textContent()) ?? "").split("-");
  await page.getByRole("checkbox", { name: /Anotei a chave/ }).check();
  await botao(page, "Continuar").click();
  for (const campo of await page.getByRole("textbox", { name: /^Grupo \d+$/ }).all()) {
    const id = await campo.getAttribute("id");
    const rotulo = await page.locator(`label[for="${id}"]`).textContent();
    const grupo = grupos[Number(rotulo?.split(" ").at(-1)) - 1];
    if (!grupo) throw new Error("Grupo da chave sintética ausente.");
    await campo.fill(grupo);
  }
  await botao(page, "Confirmar chave").click();
  await expect(page.getByText("Chave confirmada", { exact: false })).toBeVisible();
  await abrirCofre(page);
  await botao(page, "Novo item").click();
  await page.getByLabel("Título").fill("Item sintético do percurso");
  await page.getByLabel("Usuário").fill("pessoa-sintetica");
  await page.getByLabel("Senha", { exact: true }).fill("segredo-sintetico-do-item");
  await botao(page, "Guardar").click();
  await expect(botao(page, "Item sintético do percurso, Login")).toBeVisible();
  await botao(page, "Bloquear").click();
  await expect(page.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
}

export async function abrirCofre(page: Page) {
  await botao(page, "Desbloquear").first().click();
  await page.getByLabel("Senha do Cofre", { exact: true }).fill(SENHA);
  await botao(page, "Desbloquear").click();
  await expect(page.getByRole("heading", { name: "Itens privados" })).toBeVisible({
    timeout: 10_000,
  });
}

/** Executa a fila local, sem agendador externo nem dados de outra conta. */
export async function executarFila(page: Page) {
  const resposta = await page.request.post("/api/trabalhos", {
    timeout: 10_000,
    headers: { authorization: "Bearer segredo-sintetico-do-agendador" },
  });
  await conferirResposta(resposta, 204, "executar fila");
}

export async function prepararBuscaEReuniao(page: Page) {
  await page.goto("/drive");
  await page.locator('input[aria-label="Adicionar arquivo"]').setInputFiles({
    name: "arquivo-sintetico-do-percurso.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% arquivo sintético\n%%EOF\n"),
  });
  await expect(
    page.locator('summary[aria-label="Ações de arquivo-sintetico-do-percurso.pdf"]'),
  ).toBeVisible();
  await executarFila(page);
  await page.goto("/ajustes/inteligencia-artificial");
  const fonte = page.getByRole("switch", { name: "Drive", exact: true });
  await expect(fonte).toBeVisible();
  if ((await fonte.getAttribute("aria-checked")) !== "true") await fonte.click();
  await expect(fonte).toHaveAttribute("aria-checked", "true");
  await abrirReuniao(page);
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().endsWith("/api/v1/comandos") && r.request().method() === "POST",
    ),
    botao(page, "Procurar tarefas").click(),
  ]);
  await executarFila(page);
  await botao(page, "Revisar tarefas").click();
  const revisao = janela(page, "Tarefas da reunião");
  await expect(
    revisao.getByRole("checkbox", { name: /Vou revisar a proposta sintética/ }),
  ).toBeVisible();
  await expect(
    revisao.getByRole("checkbox", { name: /Vou organizar os registros sintéticos/ }),
  ).toBeVisible();
  await revisao.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(revisao).toBeHidden();
}

export async function abrirReuniao(page: Page) {
  await page.goto("/drive");
  await page.getByRole("link", { name: "Reuniões", exact: true }).click();
  await botao(page, "Reunião sintética do percurso").click();
  await expect(page.getByRole("heading", { name: "Reunião sintética do percurso" })).toBeVisible();
}

/** O Drive de fora é uma porta de ensaio: as duas conexões foram gravadas no serviço local. */
async function simularArquivoGoogle(page: Page) {
  const contas = "**/api/v1/consultas/contasConectadas";
  const arquivos = "**/api/v1/consultas/arquivosGoogle?*";
  const metadados = "**/api/v1/consultas/metadadosDaCopiaDoGoogle";
  const copias = "**/api/v1/consultas/copiasDoGoogle*";
  const comandos = "**/api/v1/comandos";
  let copia: Record<string, unknown> | null = null;
  await page.route(contas, async (rota) => {
    const resposta = await rota.fetch({ timeout: 10_000 });
    const corpo = (await resposta.json()) as {
      data: {
        conexoes: {
          servico: string;
          permissoes: { id: string; nome: string; concedida: boolean }[];
        }[];
      };
    };
    for (const conta of corpo.data.conexoes) {
      if (conta.servico !== "google") continue;
      const permissao = conta.permissoes.find((item) => item.id === "consultar_drive");
      if (permissao) permissao.concedida = true;
      else
        conta.permissoes.push({
          id: "consultar_drive",
          nome: "Arquivos escolhidos",
          concedida: true,
        });
    }
    await rota.fulfill({ response: resposta, json: corpo });
  });
  await page.route(arquivos, (rota) =>
    rota.fulfill({
      json: {
        data: {
          conta: "Conta sintética",
          mais: false,
          itens: [
            {
              id: "00000000-0000-4000-8000-000000000102",
              nome: "Documento sintético",
              destino: "https://drive.google.com/open?id=sintetico",
              disponivel: true,
            },
          ],
        },
      },
    }),
  );
  await page.route(metadados, (rota) =>
    rota.fulfill({
      json: {
        data: {
          disponivel: true,
          nome: "Documento sintético",
          tipo: "application/vnd.google-apps.document",
          nativo: true,
          tamanho: null,
          versao: "1",
          pode_baixar: true,
          organizacao: "desconhecida",
        },
      },
    }),
  );
  await page.route(copias, (rota) =>
    rota.fulfill({ json: { data: { copias: copia ? [copia] : [] } } }),
  );
  await page.route(comandos, async (rota) => {
    const op = rota.request().postDataJSON();
    if (op.command !== "copiarDoGoogle") return rota.fallback();
    copia = {
      id: op.entity_id,
      estado: "pronta",
      versao: 1,
      motivo: null,
      formato: op.changes.formato.next,
      arquivo: "00000000-0000-4000-8000-000000000103",
      criada_em: new Date().toISOString(),
      conexao: op.changes.connection_id.next,
      item: op.changes.item_id.next,
      nome: "Documento sintético",
      destino: op.changes.destino.next,
    };
    await rota.fulfill({
      json: {
        receipt: {
          result: "applied",
          operation_id: op.operation_id,
          entity_id: op.entity_id,
          code: null,
          message: null,
          version: 1,
        },
      },
    });
  });
  return async () => {
    await page.unroute(copias);
    await page.unroute(comandos);
    await page.unroute(contas);
    await page.unroute(arquivos);
    await page.unroute(metadados);
  };
}

/** Abre o estado do quadro. A limpeza de uma porta simulada acontece depois da fotografia. */
export async function chegarIntegracao(page: Page, no: string): Promise<() => Promise<void>> {
  const nenhuma = async () => {};
  switch (no) {
    case "21-6565":
    case "21-6579": {
      await page.goto("/ajustes/conexoes");
      const numero = no === "21-6565" ? 1 : 2;
      await page.getByRole("button", { name: new RegExp(`Google · Conta ${numero}`) }).click();
      await expect(janela(page, "Google")).toBeVisible();
      return nenhuma;
    }
    case "6-165": {
      await page.goto("/ajustes/conexoes");
      await page.getByRole("button", { name: /ClickUp · Conta sintética 1/ }).click();
      const clickup = janela(page, "ClickUp");
      await expect(clickup.getByRole("checkbox", { name: "Espaço de exemplo" })).toBeChecked();
      await expect(clickup.getByRole("checkbox", { name: "Lista de exemplo" })).toBeChecked();
      await expect(clickup.getByRole("button", { name: "Atualizar agora" })).toBeVisible();
      return nenhuma;
    }
    case "21-6593":
    case "22-2528":
      await page.goto("/ajustes/conexoes");
      await page.getByRole("button", { name: /ClickUp · Conta sintética 1/ }).click();
      await expect(
        janela(page, "ClickUp").getByRole("button", { name: "Atualizar agora" }),
      ).toBeVisible();
      return nenhuma;
    case "6-53":
    case "6-229":
    case "12-32": {
      await page.goto("/tarefas");
      await page.getByText("Tarefa de exemplo", { exact: true }).first().click();
      const tarefa = janela(page, "Tarefa de ClickUp");
      await expect(tarefa).toBeVisible();
      await tarefa.getByRole("button", { name: "Alterar no ClickUp", exact: true }).click();
      const alteracao = janela(page, "Alterar no ClickUp");
      await alteracao.getByLabel("Situação no ClickUp", { exact: true }).selectOption("complete");
      const revisar = alteracao.getByRole("button", { name: "Revisar mudança", exact: true });
      await revisar.click();
      const confirmacao = janela(page, "Tarefa do ClickUp");
      const concluir = confirmacao.getByRole("button", { name: "Concluir nos dois", exact: true });
      // Propor, reler a tarefa e ler a operação são três pedidos: o roteiro diz em qual parou.
      await expect
        .poll(
          async () => {
            if (await concluir.isVisible()) return "proposta visível";
            const avisos = await page.getByRole("dialog").getByRole("alert").allTextContents();
            // A carga periódica pode trocar a cópia com a janela aberta: a tela pede outra revisão.
            if (
              avisos.some((aviso) => aviso.includes("revise a mudança de novo")) &&
              (await revisar.isVisible())
            )
              await revisar.click();
            const botoes = await confirmacao.getByRole("button").allTextContents();
            return [...avisos, ...botoes].join(" | ") || "Nenhuma proposta, aviso ou botão";
          },
          { timeout: 20_000 },
        )
        .toBe("proposta visível");
      return async () => {
        if (await confirmacao.isVisible())
          await confirmacao.getByRole("button", { name: "Cancelar", exact: true }).click();
      };
    }
    case "21-6501":
      await page.goto("/drive");
      await botao(page, "Ver permissões").click();
      await expect(janela(page, "Permissões do Google Drive")).toContainText("Conta 1");
      await expect(janela(page, "Permissões do Google Drive")).toContainText("Conta 2");
      return nenhuma;
    case "21-6681":
    case "21-6965": {
      const limpar = await simularArquivoGoogle(page);
      await page.goto("/drive");
      const conta = page.getByLabel("Conta Google");
      const valor = await conta
        .getByRole("option", { name: "Conta 1", exact: true })
        .getAttribute("value");
      if (!valor) throw new Error("Conta Google sintética ausente.");
      await conta.selectOption(valor);
      await botao(page, "Copiar ou vincular").click();
      const escolha = janela(page, "Adicionar arquivo");
      await expect(escolha.getByRole("button", { name: "Guardar uma cópia" })).toBeVisible();
      await expect(
        escolha.getByRole("button", { name: "Vincular o arquivo original" }),
      ).toBeVisible();
      if (no === "21-6965") return limpar;
      await escolha.getByRole("button", { name: "Guardar uma cópia" }).click();
      const detalhe = janela(page, "Guardar arquivo do Google Drive");
      await detalhe.getByRole("checkbox", { name: /Confirmo que posso guardar/ }).check();
      await detalhe.getByRole("button", { name: "Guardar cópia" }).click();
      await expect(detalhe).toContainText("Cópia pronta no seu Drive.");
      await expect(detalhe.getByRole("button", { name: "Ver pasta" })).toBeVisible();
      await expect(detalhe).toContainText("A cópia preserva a versão escolhida.");
      return limpar;
    }
    case "21-6607": {
      await page.goto("/ajustes/timbro");
      const timbro = page
        .locator("#ajustes-timbro")
        .getByRole("heading", { name: "Timbro", exact: true });
      await expect(timbro).toBeVisible();
      await timbro.evaluate((titulo) => titulo.scrollIntoView({ block: "start" }));
      return nenhuma;
    }
    case "21-4896":
      await abrirReuniao(page);
      await expect(page.getByText("Vou revisar a proposta sintética amanhã.")).toBeVisible();
      return nenhuma;
    case "21-6893":
      await abrirReuniao(page);
      await botao(page, "Revisar tarefas").click();
      await page.getByRole("checkbox", { name: /Vou revisar a proposta sintética/ }).check();
      await expect(botao(page, "Cadastrar tarefas")).toBeEnabled();
      return nenhuma;
    case "21-6918":
      await abrirReuniao(page);
      await botao(page, "Revisar tarefas").click();
      await page.getByRole("checkbox", { name: /Vou revisar a proposta sintética/ }).check();
      await botao(page, "Cadastrar tarefas").click();
      await expect(janela(page, "Tarefas cadastradas")).toBeVisible();
      return nenhuma;
    case "21-5575":
      await page.goto("/cofre");
      await expect(page.getByRole("heading", { name: "Cofre bloqueado" })).toBeVisible();
      return nenhuma;
    case "21-6939":
      await page.goto("/cofre");
      await botao(page, "Ver proteção").click();
      await expect(janela(page, "Proteção do Cofre")).toBeVisible();
      return nenhuma;
    case "21-5250":
    case "21-6621":
      await page.goto("/cofre");
      await abrirCofre(page);
      await botao(page, "Item sintético do percurso, Login").click();
      await expect(page.getByRole("heading", { name: "Item sintético do percurso" })).toBeVisible();
      if (no === "21-6621") {
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await botao(page, "Copiar senha").click();
        await expect(page.getByText("Senha copiada. Some em 30 segundos.")).toBeVisible();
      }
      return nenhuma;
    default:
      throw new Error(`Integração sem percurso: ${no}`);
  }
}
