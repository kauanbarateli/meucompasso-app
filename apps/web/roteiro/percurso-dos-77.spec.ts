// capturas: MC30-01 --project=next
/** Conta nova e dados sintéticos percorrem os caminhos preparados da matriz. */
import { randomBytes } from "node:crypto";
import type { BrowserContext, Page, Response, Route } from "@playwright/test";
import { esperarAcoesRecuadas } from "./botoes-livres.ts";
import { capturarParaAprovacao } from "./capturas.ts";
import { cartaoDaNota, expect, notaSalva, test } from "./casca.ts";
import { QUADROS, type QuadroDoPercurso } from "./percurso-dos-quadros.ts";
import {
  chegarIntegracao,
  conectarSimuladores,
  conferirAparelho,
  conferirTitulares,
  executarFila,
  parearEPublicar,
  prepararBuscaEReuniao,
  prepararCofre,
} from "./percurso-integracoes.ts";
import { observarPagina } from "./percurso-observacao.ts";
import {
  corpoSintetico,
  dependenciasDoQuadro,
  diaDoServico,
  executarQuadro,
  motivoDaFalha,
  referenciaDoQuadro,
  tentarFotografia,
} from "./percurso-rodar.ts";

const TITULO = "Enviar proposta de identidade visual";
const botao = (page: Page, nome: string) => page.getByRole("button", { name: nome, exact: true });
const janela = (page: Page, nome: string) => page.getByRole("dialog", { name: nome, exact: true });

/** Cada imagem tem sua própria tentativa; as demais continuam mesmo se ela falhar. */
async function fotografar(
  page: Page,
  quadro: QuadroDoPercurso,
  observacao: ReturnType<typeof observarPagina>,
  registrar: (motivo: string) => void,
) {
  if (process.env.CAPTURAS !== "1") return;
  await observacao.aguardarPronta();
  await observacao.lerPainelDoNext();
  let anterior: { tema: string | null; escuro: boolean; movimento: boolean } | undefined;
  const tamanho = page.viewportSize();
  try {
    anterior = await test.step(
      "Ler estado para fotografar",
      () =>
        page.evaluate(() => ({
          tema: document.documentElement.getAttribute("data-mc-theme"),
          escuro: matchMedia("(prefers-color-scheme: dark)").matches,
          movimento: matchMedia("(prefers-reduced-motion: reduce)").matches,
        })),
      { timeout: 10_000 },
    );
  } catch (erro) {
    registrar(`foto · preparar · ${motivoDaFalha(erro)}`);
    return;
  }
  const estado = anterior;
  try {
    // Compare os temas na mesma largura antes de mudar a disposição responsiva.
    for (const largura of [1440, 320]) {
      for (const tema of ["claro", "grafite"] as const) {
        await tentarFotografia(
          async () => {
            await page.emulateMedia({
              colorScheme: tema === "claro" ? "light" : "dark",
              reducedMotion: "reduce",
            });
            await page.evaluate(
              (valor) => document.documentElement.setAttribute("data-mc-theme", valor),
              tema,
            );
            await page.setViewportSize({ width: largura, height: 900 });
            if (quadro.no === "21-6607")
              await page
                .locator("#ajustes-timbro")
                .getByRole("heading", { name: "Timbro", exact: true })
                .evaluate((titulo) => titulo.scrollIntoView({ block: "start" }));
            if (["21-2447", "21-5788"].includes(quadro.no))
              await page
                .getByRole("heading", { name: "Gastos acumulados" })
                .scrollIntoViewIfNeeded();
            await observacao.aguardarPronta();
            if (quadro.acao === "nova-nota") {
              await expect(page.getByRole("textbox", { name: "Texto da nota" })).toBeVisible();
              await expect(notaSalva(page)).toBeVisible();
            }
            if (quadro.acao === "nota-com-tarefa") {
              const texto = page.getByRole("textbox", { name: "Texto da nota" });
              await expect(texto.locator("blockquote")).toBeVisible();
              await expect(
                texto.getByRole("link", { name: "Revisar os custos da campanha" }),
              ).toBeVisible();
            }
            if (quadro.acao === "nota-rapida")
              await expect(janela(page, "Nova nota")).toBeVisible();
            await test.step(
              `Foto ${tema} ${largura}`,
              async () => {
                await capturarParaAprovacao(
                  page,
                  {
                    ticket: quadro.ticket,
                    ...referenciaDoQuadro(quadro.no),
                    titulo: quadro.nome,
                    tela: `quadro-${quadro.no}`,
                    estado: "percurso",
                    tema,
                    largura,
                  },
                  { timeout: 4_500, style: "nextjs-portal { display: none !important; }" },
                );
              },
              { timeout: 5_000 },
            );
          },
          (motivo) => registrar(`foto ${tema} ${largura} · ${motivo}`),
        );
        if (
          (tema === "claro" &&
            largura === 1440 &&
            ["/", "/financas", "/projetos", "/estudos"].includes(quadro.endereco)) ||
          (tema === "claro" && largura === 1440 && quadro.endereco.startsWith("/ajustes"))
        ) {
          await tentarFotografia(
            () =>
              test.step(
                "Foto da página inteira",
                () =>
                  capturarParaAprovacao(
                    page,
                    {
                      ticket: quadro.ticket,
                      ...referenciaDoQuadro(quadro.no),
                      titulo: quadro.nome,
                      tela: `quadro-${quadro.no}`,
                      estado: "percurso-pagina-inteira",
                      tema,
                      largura,
                    },
                    {
                      fullPage: true,
                      timeout: 4_500,
                      style: "nextjs-portal { display: none !important; }",
                    },
                  ),
                { timeout: 5_000 },
              ),
            (motivo) => registrar(`foto página inteira · ${motivo}`),
          );
        }
      }
    }
  } finally {
    try {
      await test.step(
        "Restaurar estado da fotografia",
        async () => {
          if (tamanho) await page.setViewportSize(tamanho);
          await page.evaluate((tema) => {
            if (tema === null) document.documentElement.removeAttribute("data-mc-theme");
            else document.documentElement.setAttribute("data-mc-theme", tema);
          }, estado.tema);
          await page.emulateMedia({
            colorScheme: estado.escuro ? "dark" : "light",
            reducedMotion: estado.movimento ? "reduce" : "no-preference",
          });
        },
        { timeout: 10_000 },
      );
    } catch (erro) {
      registrar(`foto · restaurar · ${motivoDaFalha(erro)}`);
    }
  }
}

type Preparar = (nome: string, executar: () => Promise<void>) => Promise<void>;

const contasDoPercurso = new WeakMap<BrowserContext, string>();

/** Lê o dia da conta no serviço, mesmo se o relógio do navegador estiver diferente. */
async function diaDoPercurso(page: Page, deslocamento = 0): Promise<string> {
  const conta = contasDoPercurso.get(page.context());
  if (!conta) throw new Error("A conta sintética ainda não foi identificada na página.");
  const resposta = await page.request.get("/api/v1/consultas/tarefasDeHoje", {
    headers: { "x-app-account": conta },
    timeout: 10_000,
  });
  if (!resposta.ok()) throw new Error(`Consultar dia do serviço: HTTP ${resposta.status()}.`);
  return diaDoServico(await resposta.json(), deslocamento);
}

async function prepararDados(page: Page, executar: Preparar) {
  let projetoId: string | undefined;
  let tarefaParaNota: string | undefined;
  await executar("tarefas", async () => {
    await page.goto("/tarefas");
    await botao(page, "Adicionar tarefa").click();
    const tarefa = janela(page, "Nova tarefa");
    await tarefa.getByLabel("O que você precisa fazer?").fill("Separar referências de marca");
    await tarefa.getByRole("button", { name: "Salvar tarefa" }).click();
    await janela(page, "Tarefa salva").getByRole("button", { name: "Voltar às tarefas" }).click();
    await page.getByRole("checkbox", { name: "Concluir Separar referências de marca" }).click();
    await expect(
      page.getByRole("checkbox", { name: "Reabrir Separar referências de marca" }),
    ).toBeChecked();
    for (const titulo of ["Revisar os custos da campanha", "Revisar o capítulo de tipografia"]) {
      await botao(page, "Adicionar tarefa").click();
      const nova = janela(page, "Nova tarefa");
      await nova.getByLabel("O que você precisa fazer?").fill(titulo);
      const [pedido] = await Promise.all([
        page.waitForRequest(
          (requisicao) =>
            requisicao.url().endsWith("/api/v1/comandos") &&
            requisicao.method() === "POST" &&
            requisicao.postDataJSON()?.command === "criarTarefa",
        ),
        nova.getByRole("button", { name: "Salvar tarefa" }).click(),
      ]);
      if (titulo === "Revisar os custos da campanha")
        tarefaParaNota = pedido.postDataJSON().entity_id as string;
      await janela(page, "Tarefa salva").getByRole("button", { name: "Voltar às tarefas" }).click();
    }
  });
  await executar("projetos", async () => {
    await page.goto("/projetos");
    await botao(page, "Novo projeto").click();
    const projeto = janela(page, "Novo projeto");
    await projeto.getByLabel("Nome do projeto").fill("Aurora");
    const [envioDoProjeto] = await Promise.all([
      page.waitForRequest(
        (pedido) =>
          pedido.url().endsWith("/api/v1/comandos") &&
          pedido.method() === "POST" &&
          pedido.postDataJSON()?.command === "criarProjeto",
      ),
      projeto.getByRole("button", { name: "Salvar", exact: true }).click(),
    ]);
    projetoId = envioDoProjeto.postDataJSON().entity_id as string;
    await expect(page.getByRole("heading", { name: "Aurora" })).toBeVisible();
    await botao(page, "Nova tarefa").click();
    const tarefaDoProjeto = janela(page, "Nova tarefa");
    await tarefaDoProjeto
      .getByLabel("Tarefa", { exact: true })
      .fill("Conferir os textos da campanha");
    await tarefaDoProjeto.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(tarefaDoProjeto).toHaveCount(0);
    await page.goto("/tarefas");
    await botao(page, "Separar referências de marca").click();
    const concluida = janela(page, "Detalhes da tarefa");
    const escolha = concluida.getByLabel("Projeto", { exact: true });
    await escolha.selectOption({ label: "Aurora" });
    await expect(escolha).toHaveValue(projetoId ?? "");
    await concluida.getByRole("button", { name: "Fechar", exact: true }).click();
    await expect(concluida).toBeHidden();
  });
  await executar("hábitos", async () => {
    await page.goto("/habitos");
    await botao(page, "Novo hábito").click();
    const habito = janela(page, "Novo hábito");
    await habito.getByLabel("Nome do hábito").fill("Hábito sintético do percurso");
    await habito.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(habito).toHaveCount(0);
  });
  await executar("agenda", async () => {
    await page.goto("/agenda");
    await botao(page, "Novo evento").click();
    const evento = janela(page, "Novo evento");
    await evento.getByLabel("Título", { exact: true }).fill("Evento sintético do percurso");
    await evento.getByLabel("Horário", { exact: true }).fill("12:00");
    await evento.getByRole("button", { name: "Salvar compromisso" }).click();
    await expect(evento).toBeHidden();
  });
  await executar("biblioteca", async () => {
    await page.goto("/biblioteca");
    await botao(page, "Adicionar livro").click();
    const livro = janela(page, "Adicionar livro");
    await livro.getByLabel("Título").fill("Design para todos");
    await livro.getByLabel("Autor", { exact: true }).fill("Autoria sintética");
    await livro.getByLabel("Página atual").fill("84");
    await livro.getByLabel("Total de páginas").fill("240");
    await livro.getByRole("button", { name: "Adicionar ao painel" }).click();
    await expect(livro).toHaveCount(0);
    await botao(page, "Adicionar filme ou série").click();
    const serie = janela(page, "Adicionar filme ou série");
    await serie.getByLabel("Título").fill("Entre margens");
    await serie.getByLabel("1ª temporada (opcional)").fill("8");
    await serie.getByRole("button", { name: "Adicionar temporada" }).click();
    await serie.getByLabel("2ª temporada (opcional)").fill("8");
    await serie.getByLabel("Temporada em que você está").fill("2");
    await serie.getByLabel("Episódios já vistos dela").fill("3");
    await serie.getByRole("button", { name: "Adicionar", exact: true }).click();
    await expect(serie).toBeHidden();
    await expect(
      page
        .getByRole("list", { name: "Filmes e séries" })
        .getByRole("heading", { name: "Entre margens", exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await botao(page, "Adicionar filme ou série").click();
    const filme = janela(page, "Adicionar filme ou série");
    await filme.getByLabel("Tipo").selectOption("film");
    await filme.getByLabel("Título").fill("Luz de julho");
    await filme.getByLabel("Duração em minutos").fill("108");
    await filme.getByLabel("Minuto atual (opcional)").fill("42");
    await filme.getByRole("button", { name: "Adicionar", exact: true }).click();
    await expect(filme).toBeHidden();
    await expect(
      page
        .getByRole("list", { name: "Filmes e séries" })
        .getByRole("heading", { name: "Luz de julho", exact: true }),
    ).toBeVisible({ timeout: 10_000 });
  });
  await executar("notas", async () => {
    if (!tarefaParaNota) throw new Error("Tarefa sintética para a nota não foi preparada.");
    await page.goto("/notas");
    await botao(page, "Nova nota").click();
    await page.getByRole("textbox", { name: "Título" }).fill("Nota sintética do percurso");
    await page.getByRole("textbox", { name: "Texto da nota" }).click();
    await page
      .getByRole("toolbar", { name: "Formatação" })
      .getByRole("button", { name: "Citação", exact: true })
      .click();
    await page.keyboard.type("Texto sintético do percurso.");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Revisar os custos da campanha");
    await page.keyboard.press("Shift+Home");
    await page
      .getByRole("toolbar", { name: "Formatação" })
      .getByRole("button", { name: "Link", exact: true })
      .click();
    const enderecoDaTarefa = new URL(`/tarefas?tarefa=${tarefaParaNota}`, page.url()).href;
    await page.getByLabel("Endereço do link").fill(enderecoDaTarefa);
    await page.getByRole("button", { name: "Aplicar", exact: true }).click();
    await expect(
      page.getByRole("textbox", { name: "Texto da nota" }).locator("blockquote"),
    ).toContainText("Texto sintético");
    await expect(
      page
        .getByRole("textbox", { name: "Texto da nota" })
        .getByRole("link", { name: "Revisar os custos da campanha" }),
    ).toHaveAttribute("href", enderecoDaTarefa);
    await expect(notaSalva(page)).toBeVisible({ timeout: 10_000 });
  });
  await executar("finanças", async () => {
    await page.goto("/financas");
    await botao(page, "Adicionar conta bancária").click();
    const banco = janela(page, "Adicionar conta bancária");
    await banco.getByLabel("Nome da conta bancária").fill("Conta bancária sintética");
    await banco.getByLabel("Saldo inicial em R$").fill("0");
    await banco.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(banco).toHaveCount(0);
    for (const [descricao, valor, deslocamento] of [
      ["Gasto sintético desta semana", "75,00", 0],
      ["Gasto sintético da semana anterior", "45,00", -7],
    ] as const) {
      await botao(page, "Novo lançamento").click();
      const lancamento = janela(page, "Novo lançamento");
      await lancamento.getByLabel("Descrição").fill(descricao);
      await lancamento.getByLabel("Valor em R$").fill(valor);
      await lancamento
        .getByLabel("Dia", { exact: true })
        .fill(await diaDoPercurso(page, deslocamento));
      await lancamento
        .getByLabel("Conta bancária")
        .selectOption({ label: "Conta bancária sintética" });
      await lancamento.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(lancamento).toHaveCount(0);
    }
    await botao(page, "Nova conta").click();
    const conta = janela(page, "Adicionar conta");
    await conta.getByLabel("Nome da conta").fill("Energia elétrica");
    await conta.getByLabel("Valor em R$").fill("148,00");
    const hoje = await diaDoPercurso(page);
    await conta.getByLabel("Vencimento").fill(hoje);
    await conta.getByRole("button", { name: "Salvar conta" }).click();
    await expect(conta).toHaveCount(0);
    await botao(page, "Nova conta").click();
    const internet = janela(page, "Adicionar conta");
    await internet.getByLabel("Nome da conta").fill("Internet");
    await internet.getByLabel("Valor em R$").fill("119,90");
    await internet.getByLabel("Vencimento").fill(await diaDoPercurso(page, 2));
    await internet.getByRole("button", { name: "Salvar conta" }).click();
    await expect(internet).toHaveCount(0);
    await botao(page, "Nova conta").click();
    const aviso = janela(page, "Adicionar conta");
    await aviso.getByLabel("Nome da conta").fill("Conta sintética de aviso");
    await aviso.getByLabel("Valor em R$").fill("10,00");
    const futuro = await diaDoPercurso(page, 2);
    await aviso.getByLabel("Vencimento").fill(futuro);
    await aviso.getByLabel("Horário do aviso").fill("17:00");
    await aviso.getByRole("button", { name: "Salvar conta", exact: true }).click();
    await expect(aviso).toHaveCount(0);
    await executarFila(page);
  });
  await executar("estudos", async () => {
    await page.goto("/estudos");
    await botao(page, "Novo curso").click();
    const curso = janela(page, "Novo curso");
    await curso.getByLabel("Nome do curso").fill("Pós em Design");
    await curso.getByLabel("Criar caderno").uncheck();
    await curso.getByRole("button", { name: "Criar", exact: true }).click();
    await expect(page.getByText("Sem aulas", { exact: true })).toBeVisible();
    await botao(page, "Nova matéria").click();
    const materia = janela(page, "Nova matéria");
    await materia.getByLabel("Nome da matéria").fill("Tipografia");
    await materia.getByRole("button", { name: "Salvar", exact: true }).click();
    await botao(page, "Adicionar aulas a Tipografia").click();
    const aulas = janela(page, "Adicionar aulas");
    await aulas.getByLabel("Quantidade").fill("6");
    await aulas.getByRole("button", { name: "Adicionar", exact: true }).click();
    await expect(page.getByText("0 de 6 aulas").first()).toBeVisible();
  });
  for (const [projetoNome, tipo, titulo] of [
    ["Estúdio Norte", "nota", "Nota sintética do percurso"],
    ["Pós em Design", "curso", "Pós em Design"],
  ] as const) {
    await executar(tipo === "nota" ? "vínculo com nota" : "vínculo com curso", async () => {
      await page.goto("/projetos");
      await botao(page, "Novo projeto").click();
      const novoProjeto = janela(page, "Novo projeto");
      await novoProjeto.getByLabel("Nome do projeto").fill(projetoNome);
      await novoProjeto.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(page.getByRole("heading", { name: projetoNome })).toBeVisible();
      await botao(page, "Vincular").click();
      const vinculo = janela(page, "Vincular ao projeto");
      await vinculo.getByLabel("Tipo").selectOption(tipo);
      const opcao = vinculo.getByRole("option", { name: new RegExp(titulo) });
      await expect(opcao).toBeAttached();
      const valor = await opcao.getAttribute("value");
      if (!valor) throw new Error(`Registro sem identificador: ${titulo}`);
      await vinculo.getByLabel("Registro").selectOption(valor);
      await vinculo.getByRole("button", { name: "Vincular", exact: true }).click();
      await expect(vinculo).toHaveCount(0);
      await expect(page.getByText(titulo).first()).toBeVisible();
    });
  }

  return projetoId;
}

/** A mesma origem sintética de Estudos do roteiro de detalhe, com projeto gravado. */
async function prepararTarefaDeEstudo(page: Page, projeto: string) {
  const sessao = "00000000-0000-4000-8000-000000000101";
  const curso = "00000000-0000-4000-8000-000000000201";
  const materia = "00000000-0000-4000-8000-000000000301";
  const hoje = await diaDoPercurso(page);
  const prova = await diaDoPercurso(page, 34);
  const plano = {
    course_id: curso,
    subject_id: materia,
    exam_on: prova,
    minutes_per_day: 60,
    weekdays: [1, 2, 3, 4, 5],
    from: 480,
    to: 1320,
    removed: [],
    sessions: [
      {
        id: sessao,
        date: hoje,
        start: 600,
        minutes: 30,
        kind: "revisao_fim",
        lesson_id: null,
        part: 1,
        parts: 1,
        fixed: false,
      },
    ],
  };
  const estadoDoCurso = {
    name: "Pós em Design",
    project_id: projeto,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Tipografia",
        subject: "Revisão sintética",
        status: "a_comecar",
        icon: "book",
        exam_name: null,
        exam_on: null,
        lessons: [],
      },
    ],
  };
  const rotas: [string, (rota: Route) => Promise<void>][] = [
    [
      "**/api/v1/consultas/planoDeEstudos**",
      (rota) => rota.fulfill({ json: { data: { version: 1, sessions: plano.sessions } } }),
    ],
    [
      "**/api/v1/consultas/planos**",
      (rota) =>
        rota.fulfill({
          json: {
            data: {
              items: [
                {
                  id: "00000000-0000-4000-8000-000000000501",
                  version: 1,
                  state: JSON.stringify(plano),
                },
              ],
            },
          },
        }),
    ],
    [
      "**/api/v1/consultas/cursos**",
      (rota) =>
        rota.fulfill({
          json: {
            data: {
              items: [
                { id: curso, version: 1, state: JSON.stringify(estadoDoCurso), deleted: false },
              ],
            },
          },
        }),
    ],
    [
      "**/api/v1/consultas/listaDeTarefas**",
      (rota) =>
        rota.fulfill({
          json: {
            data: {
              tarefas: [
                {
                  id: sessao,
                  version: 1,
                  title: "Revisar o capítulo de tipografia",
                  description: "",
                  due_on: null,
                  status: "open",
                  source: { id: "estudos", name: "Estudos", original_status: "A fazer" },
                },
              ],
              sources: [{ id: "estudos", name: "Estudos" }],
            },
          },
        }),
    ],
  ];
  for (const [padrao, tratar] of rotas) await page.route(padrao, tratar);
  return async () => {
    for (const [padrao, tratar] of rotas) await page.unroute(padrao, tratar);
  };
}

/** Eventos e consulta de vínculo seguem os simuladores do roteiro da Agenda. */
async function prepararEventosConectados(page: Page, documento: string) {
  const semana = "**/api/v1/consultas/semanaDaAgenda*";
  const vinculo = "**/api/v1/consultas/transcricaoDaOcorrencia*";
  const conta = "00000000-0000-4000-8000-00000000a001";
  const calendario = "00000000-0000-4000-8000-00000000ca01";
  const tratarSemana = async (rota: Route) => {
    const resposta = await rota.fetch({ timeout: 10_000 });
    const corpo = await resposta.json();
    const dia: string = corpo.data.starts_on;
    corpo.data.google = {
      version: 1,
      filter: { own_visible: true, hidden_connections: [] },
      retention_start: "2000-01-01T00:00:00.000Z",
      accounts: [
        {
          id: conta,
          label: "Conta sintética",
          status: "active",
          reason: null,
          updated_at: `${dia}T11:00:00.000Z`,
          delayed_since: null,
        },
      ],
    };
    for (const [hora, titulo] of [
      [10, "Alinhamento com a equipe"],
      [15, "Apresentação de custos"],
      [18, "Aula de tipografia"],
    ] as const) {
      const id = `00000000-0000-4000-8000-0000000000${hora}`;
      corpo.data.occurrences.push({
        event_id: id,
        original_date: dia,
        title: titulo,
        category: "meetings",
        external: {
          original: null,
          category_key: `chave-${hora}`,
          category_override: null,
          response: "aceito",
          sources: [
            {
              connection_id: conta,
              connection_label: "Conta sintética",
              event_id: id,
              calendar_id: calendario,
              occurrence_key: JSON.stringify([`evento-${hora}`, "unico"]),
              title: titulo,
              location: hora === 10 ? "Aurora" : hora === 15 ? "Estúdio Norte" : "Pós em Design",
              meeting_url: null,
              self_response: "accepted",
              attendees_incomplete: false,
              attendees: [],
            },
          ],
        },
        starts_at: `${dia}T${String(hora + 3).padStart(2, "0")}:00:00.000Z`,
        ends_at:
          hora === 10
            ? `${dia}T13:45:00.000Z`
            : `${dia}T${String(hora + 4).padStart(2, "0")}:00:00.000Z`,
        schedule: {
          date: dia,
          time_zone: "America/Sao_Paulo",
          time: `${String(hora).padStart(2, "0")}:00`,
          duration_minutes: hora === 10 ? 45 : 60,
        },
      });
    }
    await rota.fulfill({ response: resposta, json: corpo });
  };
  const tratarVinculo = (rota: Route) => {
    const pedido = rota.request().postDataJSON() as { ocorrencia: string };
    return rota.fulfill({
      json: {
        data: {
          document_id:
            pedido.ocorrencia === JSON.stringify(["evento-10", "unico"]) ? documento : null,
        },
      },
    });
  };
  await page.route(semana, tratarSemana);
  await page.route(vinculo, tratarVinculo);
  return async () => {
    await page.unroute(semana, tratarSemana);
    await page.unroute(vinculo, tratarVinculo);
  };
}

async function chegar(page: Page, quadro: QuadroDoPercurso) {
  await page.goto(quadro.endereco);
  switch (quadro.acao) {
    case "estudo-projeto": {
      await botao(page, "Revisar o capítulo de tipografia").click();
      await expect(
        janela(page, "Detalhes da tarefa").getByRole("button", { name: "Ver projeto" }),
      ).toBeVisible();
      break;
    }
    case "sessao-estudo": {
      await botao(page, "Criar plano").click();
      const criarPlano = janela(page, "Criar plano de estudos");
      const dataDaProva = await diaDoPercurso(page, 20);
      await criarPlano.getByLabel("Data da prova").fill(dataDaProva);
      await criarPlano.getByLabel("Minutos por dia").fill("60");
      await criarPlano.getByText("Ajustar dias e aulas", { exact: true }).click();
      const dias = criarPlano.getByRole("group", { name: "Dias da semana" });
      await dias.getByRole("checkbox", { name: "Dom", exact: true }).check();
      await dias.getByRole("checkbox", { name: "Sáb", exact: true }).check();
      await criarPlano.getByRole("button", { name: "Ver prévia" }).click();
      const previa = janela(page, "Prévia do plano");
      const aceitar = previa.getByRole("button", {
        name: /^(Adicionar à Agenda|Aceitar incompleto)$/,
      });
      try {
        await aceitar.click({ timeout: 10_000 });
      } catch (erro) {
        const detalhe = await aceitar
          .evaluate((botao) => {
            const caixa = botao.getBoundingClientRect();
            const centro = document.elementFromPoint(
              caixa.x + caixa.width / 2,
              caixa.y + caixa.height / 2,
            );
            return {
              disabled: (botao as HTMLButtonElement).disabled,
              ariaBusy: botao.getAttribute("aria-busy"),
              visivel: caixa.width > 0 && caixa.height > 0,
              noViewport: caixa.top >= 0 && caixa.bottom <= innerHeight,
              alvo: centro?.tagName ?? null,
              proprio: centro === botao || Boolean(centro && botao.contains(centro)),
            };
          })
          .catch(() => null);
        throw new Error(
          `Prévia do plano: botão não respondeu.\nReceived: ${JSON.stringify(detalhe)}\nError: ${motivoDaFalha(erro)}`,
        );
      }
      await botao(page, "Ver plano").click();
      const plano = janela(page, "Plano de Tipografia");
      await plano
        .locator("li[data-dia]")
        .first()
        .getByRole("button", { name: "Ver sessão" })
        .click();
      await expect(
        page
          .locator("dialog.estudos-janela-sessao")
          .getByRole("button", { name: "Concluir sessão" }),
      ).toBeVisible();
      break;
    }
    case "evento-reuniao":
    case "evento-apresentacao":
    case "evento-aula": {
      const nome =
        quadro.acao === "evento-reuniao"
          ? "Alinhamento com a equipe"
          : quadro.acao === "evento-apresentacao"
            ? "Apresentação de custos"
            : "Aula de tipografia";
      await page.getByRole("button", { name: new RegExp(`${nome}.*Conta sintética`) }).click();
      await expect(
        janela(page, nome).getByRole("button", {
          name: quadro.acao === "evento-reuniao" ? "Ver transcrição" : "Criar nota",
        }),
      ).toBeVisible();
      break;
    }
    case "painel":
      await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
      break;
    case "resumo-tarefas":
      await botao(page, "Tarefas de hoje").click();
      await expect(janela(page, "Tarefas")).toBeVisible();
      await expect(
        janela(page, "Tarefas").getByRole("button", { name: "Nova tarefa" }),
      ).toBeVisible();
      break;
    case "busca": {
      await botao(page, "Buscar").click();
      const busca = page.getByRole("dialog", { name: /^Buscar no / });
      await busca.getByRole("combobox", { name: "Buscar no aplicativo" }).fill("sintet");
      await expect(
        busca.getByRole("option", { name: /arquivo-sintetico-do-percurso/i }),
      ).toBeVisible();
      const reuniao = busca.getByRole("option", { name: /Reunião sintética do percurso/i }).first();
      await expect(reuniao).toBeVisible();
      const registro = page.waitForResponse(
        (resposta) =>
          resposta.url().endsWith("/api/v1/comandos") &&
          resposta.request().postDataJSON()?.command === "registrarAbertura",
      );
      await reuniao.click();
      expect((await registro).ok()).toBe(true);
      await expect(busca).toBeHidden();
      await expect(page).toHaveURL(/\/drive/);
      await expect(
        page.getByRole("heading", { name: "Reunião sintética do percurso", exact: true }),
      ).toBeVisible();
      await botao(page, "Buscar").click();
      const recentes = page.getByRole("dialog", { name: /^Buscar no / });
      await expect(recentes.getByText("Acessados recentemente", { exact: true })).toBeVisible();
      await expect(
        recentes.getByRole("option", { name: /Reunião sintética do percurso/i }).first(),
      ).toBeVisible();
      await expect(recentes.getByRole("combobox", { name: "Buscar no aplicativo" })).toHaveValue(
        "",
      );
      break;
    }
    case "assistente":
    case "resposta-assistente": {
      await botao(page, "Perguntar ao Timbro").click();
      const assistente = janela(page, "Timbro");
      await expect(assistente.getByText("O que você quer fazer agora?")).toBeVisible();
      if (quadro.acao === "resposta-assistente") {
        await assistente.getByRole("button", { name: "O que falta fazer hoje?" }).click();
        await expect(assistente.getByRole("heading", { name: /Você tem .*tarefa/ })).toBeVisible();
        await expect(assistente.getByRole("button", { name: "Abrir tarefas" })).toBeVisible();
      }
      break;
    }
    case "perfis":
      await page.getByRole("button", { name: /Escolher perfil/ }).click();
      await expect(janela(page, "Perfis do painel")).toBeVisible();
      break;
    case "recibo-captura": {
      await botao(page, "Capturar").click();
      const captura = janela(page, "Capturar");
      await captura.getByLabel("O que você quer guardar?").fill("Captura sintética do percurso");
      await captura.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(page.locator(".captura-aviso")).toContainText("Captura salva.");
      break;
    }
    case "capturar":
      await botao(page, "Capturar").click();
      await janela(page, "Capturar").getByRole("button", { name: "Escolher destino" }).click();
      await expect(
        janela(page, "Capturar").getByRole("button", { name: "Conta a pagar" }),
      ).toBeVisible();
      break;
    case "nova-tarefa":
    case "tarefa-salva": {
      await botao(page, "Adicionar tarefa").first().click();
      const nova = janela(page, "Nova tarefa");
      await nova.getByLabel("O que você precisa fazer?").fill("Outra tarefa sintética");
      if (quadro.no === "11-59") {
        await expect(nova.getByLabel("Prazo")).toHaveValue("hoje");
        await nova.getByLabel("Prazo").selectOption("amanha");
        await expect(nova.getByLabel("Prazo")).toHaveValue("amanha");
      }
      if (quadro.acao === "tarefa-salva") {
        await nova.getByRole("button", { name: "Salvar tarefa" }).click();
        await expect(janela(page, "Tarefa salva")).toBeVisible();
      }
      break;
    }
    case "tarefa-concluida":
      await botao(page, "Separar referências de marca").click();
      await expect(
        janela(page, "Detalhes da tarefa").getByRole("button", { name: "Reabrir", exact: true }),
      ).toBeVisible();
      await expect(
        janela(page, "Detalhes da tarefa").getByRole("button", {
          name: "Ver projeto",
          exact: true,
        }),
      ).toBeVisible();
      break;
    case "detalhe-tarefa":
    case "reservar": {
      await botao(page, TITULO).click();
      const detalhe = janela(page, "Detalhes da tarefa");
      await expect(detalhe).toBeVisible();
      if (quadro.acao === "reservar") {
        await detalhe.getByRole("button", { name: "Reservar tempo" }).click();
        await expect(janela(page, "Reservar tempo")).toBeVisible();
      }
      break;
    }
    case "quadro":
      await botao(page, "Quadro").click();
      await expect(botao(page, "Quadro")).toHaveAttribute("aria-pressed", "true");
      if (quadro.no === "21-1424") {
        const cartao = page.locator(".quadro-cartao").filter({
          has: botao(page, "Conferir os textos da campanha"),
        });
        await expect(cartao).toContainText("Aurora");
        await expect(cartao).toContainText("Pessoal");
      }
      break;
    case "novo-evento":
      await botao(page, "Novo evento").click();
      await expect(janela(page, "Novo evento")).toBeVisible();
      break;
    case "avisos": {
      await page.getByRole("button", { name: /^Avisos/ }).click();
      const central = janela(page, "Central de avisos");
      await central.getByRole("button", { name: "Próximos", exact: true }).click();
      await central.getByRole("button", { name: /Conta sintética de aviso/ }).click();
      await expect(central.getByRole("button", { name: "Abrir conta", exact: true })).toBeVisible();
      break;
    }
    case "projeto-aberto": {
      const nome =
        quadro.no === "21-1825"
          ? "Estúdio Norte"
          : quadro.no === "21-2138"
            ? "Pós em Design"
            : "Aurora";
      await page.getByRole("button", { name: `Pasta ${nome}` }).click();
      await botao(page, `Abrir projeto ${nome}`).click();
      await expect(page.getByRole("heading", { name: nome, exact: true })).toBeVisible();
      if (quadro.no === "21-1825")
        await expect(page.getByText("Nota sintética do percurso").first()).toBeVisible();
      if (quadro.no === "21-2138")
        await expect(page.getByText("Pós em Design").first()).toBeVisible();
      break;
    }
    case "novo-projeto":
      await botao(page, "Novo projeto").click();
      await expect(janela(page, "Novo projeto")).toBeVisible();
      break;
    case "semana-financas":
      await botao(page, "Semana").click();
      await expect(botao(page, "Semana")).toHaveAttribute("aria-pressed", "true");
      await expect(
        page.locator(".gastos-grafico--semana .gastos-barras .gastos-atual").first(),
      ).toBeVisible();
      await expect(
        page.locator(".gastos-grafico--semana .gastos-barras .gastos-anterior").first(),
      ).toBeVisible();
      break;
    case "financas":
      await expect(
        page.locator(".gastos-grafico--mes .gastos-barras .gastos-atual").first(),
      ).toBeVisible();
      break;
    case "valores-ocultos":
      await botao(page, "Ocultar valores").click();
      await expect(botao(page, "Mostrar valores")).toBeVisible();
      break;
    case "detalhe-conta":
      await page
        .getByRole("button", { name: /Energia elétrica/ })
        .first()
        .click();
      await expect(janela(page, "Energia elétrica")).toBeVisible();
      break;
    case "nova-conta":
      await page.locator('summary[aria-label="Outras opções de criação"]').click();
      await botao(page, "Conta a pagar").click();
      await expect(janela(page, "Adicionar conta")).toBeVisible();
      break;
    case "extrato": {
      await botao(page, "Importar extrato").click();
      const extrato = janela(page, "Importar extrato");
      const dataDoExtrato = (await diaDoPercurso(page)).split("-").reverse().join("/");
      await extrato.getByLabel("Arquivo do extrato").setInputFiles({
        name: "extrato-sintetico.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(`Data;Descrição;Valor\n${dataDoExtrato};Lançamento sintético;-0,01\n`),
      });
      await extrato.getByRole("button", { name: "Ver prévia" }).click();
      await expect(extrato.getByText("Lançamento sintético")).toBeVisible();
      break;
    }
    case "novo-habito":
      await botao(page, "Novo hábito").click();
      await expect(janela(page, "Novo hábito")).toBeVisible();
      break;
    case "serie":
    case "filme": {
      const nome = quadro.acao === "serie" ? "Entre margens" : "Luz de julho";
      const lista = page.getByRole("list", { name: "Filmes e séries" });
      await expect(lista.getByRole("heading", { name: nome, exact: true })).toBeVisible({
        timeout: 10_000,
      });
      await lista.getByRole("button", { name: `Atualizar progresso de ${nome}` }).click();
      const progresso = janela(page, "Atualizar progresso");
      await expect(progresso.getByRole("heading", { name: nome, exact: true })).toBeVisible();
      await expect(
        progresso.getByLabel(quadro.acao === "serie" ? "Próximo episódio" : "Minuto atual"),
      ).toHaveValue(quadro.acao === "serie" ? "4" : "42");
      break;
    }
    case "novo-plano":
      await botao(page, "Criar plano").click();
      await expect(janela(page, "Criar plano de estudos")).toBeVisible();
      break;
    case "registrar-leitura":
      await botao(page, "Registrar leitura").click();
      await expect(janela(page, "Registrar leitura")).toBeVisible();
      break;
    case "novo-livro":
      await botao(page, "Adicionar livro").click();
      await expect(janela(page, "Adicionar livro")).toBeVisible();
      break;
    case "nova-nota":
      await cartaoDaNota(page, "Nota sintética do percurso").click();
      await expect(page.getByRole("textbox", { name: "Texto da nota" })).toContainText(
        "Texto sintético",
      );
      break;
    case "nota-com-tarefa": {
      await cartaoDaNota(page, "Nota sintética do percurso").click();
      const texto = page.getByRole("textbox", { name: "Texto da nota" });
      await expect(texto.locator("blockquote")).toContainText("Texto sintético");
      await expect(
        texto.getByRole("link", { name: "Revisar os custos da campanha" }),
      ).toBeVisible();
      break;
    }
    case "nota-rapida":
      await botao(page, "Nova nota rápida").click();
      await expect(janela(page, "Nova nota").getByLabel("Anotação")).toBeVisible();
      break;
    case "drive-reuniao":
      await page.getByRole("link", { name: "Reuniões", exact: true }).click();
      await expect(botao(page, "Reunião sintética do percurso")).toBeVisible();
      break;
    case "link-perfil":
      await botao(page, quadro.nome).click();
      await expect(janela(page, quadro.nome)).toBeVisible();
      break;
    case "estudos":
      await expect(page.getByRole("heading", { name: "Estudos", exact: true })).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByText("Pós em Design", { exact: true }).first()).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByRole("heading", { name: "Meta semanal", exact: true })).toBeVisible({
        timeout: 10_000,
      });
      await expect(
        page.getByRole("heading", { name: "Aulas e revisões", exact: true }),
      ).toBeVisible({ timeout: 10_000 });
      await botao(page, "Ver plano").click();
      await expect(
        janela(page, "Plano de Tipografia").getByRole("button", { name: "Iniciar sessão" }),
      ).toBeVisible();
      break;
    case "perfil":
      await botao(page, "Editar perfil e foto").click();
      await expect(janela(page, "Editar perfil")).toBeVisible();
      break;
    case "projetos": {
      const cartao = page.locator(".projetos-cartoes > li").filter({
        has: page.getByRole("button", { name: /^Pasta Aurora/ }),
      });
      const etiqueta = cartao.locator(".projetos-pasta-folha").first();
      await expect(etiqueta).toBeVisible();
      const folha = await etiqueta.boundingBox();
      const caixa = await cartao.getByRole("checkbox", { name: "Selecionar Aurora" }).boundingBox();
      const menu = await cartao
        .getByRole("button", { name: "Menu do projeto Aurora" })
        .boundingBox();
      if (!folha || !caixa || !menu) throw new Error("Cartão sem etiqueta ou controles visíveis.");
      expect(folha.x).toBeGreaterThanOrEqual(caixa.x + caixa.width);
      expect(folha.x + folha.width).toBeLessThanOrEqual(menu.x);
      break;
    }
    case "tarefas":
    case "agenda":
    case "habitos":
    case "biblioteca":
    case "notas":
    case "drive":
    case "ajustes":
      await expect(page.locator("main")).toBeVisible();
      break;
    default:
      throw new Error(`Ação sem executor: ${quadro.no} ${quadro.acao}`);
  }
}

test("percorre os 77 quadros preparados", async ({ page, casca }, info) => {
  test.skip(
    casca !== "next" || process.env.MC30_PERCURSO !== "1",
    "O percurso usa a configuração local com simuladores.",
  );
  test.setTimeout(45 * 60_000);
  page.setDefaultTimeout(10_000);
  page.setDefaultNavigationTimeout(10_000);
  page.context().on("request", (pedido) => {
    const conta = pedido.headers()["x-app-account"];
    if (conta) contasDoPercurso.set(page.context(), conta);
  });
  const falhas: string[] = [];
  const diagnosticos: string[] = [];
  const mensagens = new Set<string>();
  const registrarDiagnostico = (linha: string) => {
    const mensagem = linha.split(" · ").slice(2).join(" · ");
    if (mensagens.has(mensagem)) return;
    mensagens.add(mensagem);
    diagnosticos.push(linha);
    console.info(`diagnóstico · ${linha}`);
  };
  const observacaoInicial = observarPagina(page, registrarDiagnostico);
  const preparacoes = new Map<string, string>();
  const respostasDaPreparacao: Response[] = [];
  page.on("response", (resposta) => {
    if (new URL(resposta.url()).pathname.startsWith("/api/")) respostasDaPreparacao.push(resposta);
  });
  const falha = (onde: string, erro: unknown) => {
    const linha = `${onde} · ${motivoDaFalha(erro)}`;
    falhas.push(linha);
    console.info(linha);
  };
  const recuperar = async () => {
    try {
      await test.step(
        "Limpar página após falha",
        async () => {
          await page.unrouteAll({ behavior: "ignoreErrors" });
          if (!page.isClosed())
            await page.goto("/", { waitUntil: "domcontentloaded", timeout: 9_000 });
        },
        { timeout: 10_000 },
      );
    } catch (erro) {
      falha("preparação · limpar página", erro);
    }
  };
  const preparar: Preparar = async (nome, acao) => {
    respostasDaPreparacao.length = 0;
    try {
      await test.step(`Preparar ${nome}`, acao);
    } catch (erro) {
      const motivo = motivoDaFalha(erro);
      preparacoes.set(nome, motivo);
      falha(`preparação · ${nome}`, erro);
      const relevantes = respostasDaPreparacao.filter((resposta) =>
        /\/api\/v1\/consultas\/(conexoesDeTranscricao|drive)(?:\?|$)/.test(resposta.url()),
      );
      for (const resposta of new Set([
        ...relevantes.slice(-2),
        ...respostasDaPreparacao.slice(-3),
      ])) {
        try {
          await test.step(
            `Diagnóstico HTTP ${nome}`,
            async () => {
              const tipo = resposta.headers()["content-type"] ?? "";
              const corpo = /json|text\/plain/i.test(tipo)
                ? corpoSintetico(await resposta.text())
                : "[corpo não textual omitido]";
              falha(
                `preparação · ${nome} · resposta`,
                `HTTP ${resposta.status()} ${new URL(resposta.url()).pathname} · corpo: ${corpo}`,
              );
            },
            { timeout: 3_000 },
          );
        } catch (erroDaResposta) {
          falha(`preparação · ${nome} · resposta`, erroDaResposta);
        }
      }
      await recuperar();
    }
  };
  const primeiro = QUADROS.find((quadro) => quadro.no === "5-18");
  const painel = QUADROS.find((quadro) => quadro.no === "5-241");
  if (!primeiro || !painel) throw new Error("Quadros do primeiro acesso ausentes.");
  if (QUADROS.some((quadro) => quadro.situacao === "pendente"))
    falha("matriz", "Há quadros pendentes na lista.");

  await preparar("conta", async () => {
    await page.goto("/criar-conta");
    await page.getByLabel("Nome", { exact: true }).fill("Pessoa Sintética");
    await page
      .getByLabel("E-mail", { exact: true })
      .fill(`${randomBytes(6).toString("hex")}@exemplo.invalid`);
    await page
      .getByLabel("Senha", { exact: true })
      .fill(`sintetica-${randomBytes(8).toString("hex")}`);
    await page.getByRole("checkbox", { name: /li e aceito/i }).check();
    await botao(page, "Criar conta").click();
    const tipos = page.getByRole("group", { name: "Tipo de registro" });
    for (const nome of ["Tarefa", "Leitura", "Conta", "Nota", "Hábito"]) {
      await expect(tipos.getByRole("button", { name: nome, exact: true })).toBeVisible();
    }
    await expect(tipos.getByRole("button", { name: "Tarefa", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByLabel("Título da tarefa")).toBeVisible();
    await page.getByLabel("Título da tarefa").fill(TITULO);
  });
  if (!preparacoes.has("conta")) {
    await fotografar(page, primeiro, observacaoInicial, (motivo) =>
      falha(`${primeiro.no} · ${primeiro.nome}`, motivo),
    );
  } else {
    falha(`${primeiro.no} · ${primeiro.nome}`, "A preparação da conta falhou.");
  }
  await preparar("primeira tarefa", async () => {
    await page.getByLabel("Título da tarefa").fill(TITULO);
    await botao(page, "Salvar no painel").click();
    await page.waitForURL((url) => url.pathname === "/", { waitUntil: "load" });
    await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
    await expect(page.locator(".tarefas-de-hoje li").filter({ hasText: TITULO })).toContainText(
      "Hoje",
    );
  });
  if (!preparacoes.has("primeira tarefa")) {
    await fotografar(page, painel, observacaoInicial, (motivo) =>
      falha(`${painel.no} · ${painel.nome}`, motivo),
    );
  } else {
    falha(`${painel.no} · ${painel.nome}`, "A preparação da primeira tarefa falhou.");
  }
  const projeto = await prepararDados(page, preparar);
  await preparar("fonte de tarefas para IA", async () => {
    await page.goto("/ajustes");
    const fonte = page.locator("#ajustes-inteligencia-artificial").getByRole("switch", {
      name: "Tarefas",
      exact: true,
    });
    await expect(fonte).toBeVisible();
    if (!(await fonte.isChecked())) await fonte.click();
    await expect(fonte).toBeChecked();
    await page.reload();
    await expect(fonte).toBeChecked();
  });
  await preparar("conexões", () => conectarSimuladores(page));
  let documento: string | undefined;
  let tokenDoTimbro: string | undefined;
  await preparar("pareamento e transcrição", async () => {
    const publicacao = await parearEPublicar(page);
    documento = publicacao.documentId;
    tokenDoTimbro = publicacao.token;
  });
  await preparar("comparação dos titulares", async () => {
    if (!tokenDoTimbro) throw new Error("Acesso do Timbro não preparado.");
    await conferirTitulares(page, tokenDoTimbro);
  });
  await preparar("aparelho em Ajustes", () => conferirAparelho(page));
  await preparar("reunião e busca", () => prepararBuscaEReuniao(page));
  await preparar("Cofre", () => prepararCofre(page));

  for (const quadro of QUADROS) {
    if (["5-18", "5-241"].includes(quadro.no)) continue;
    const descricao = `${quadro.no} · ${quadro.nome}`;
    for (const dependencia of dependenciasDoQuadro(quadro)) {
      const motivo = preparacoes.get(dependencia);
      if (motivo) falha(descricao, `preparação ${dependencia}: ${motivo}`);
    }
    let pagina: Page | undefined;
    let observacao: ReturnType<typeof observarPagina> | undefined;
    let fotografou = false;
    let limpar = async () => {};
    await executarQuadro(
      async () => {
        pagina = await test.step(`Abrir página ${descricao}`, () => page.context().newPage(), {
          timeout: 10_000,
        });
        const atual = pagina;
        observacao = observarPagina(atual, registrarDiagnostico);
        atual.setDefaultTimeout(10_000);
        atual.setDefaultNavigationTimeout(10_000);
        if (process.env.CAPTURAS === "1") {
          await test.step(
            `Preparar capturas ${descricao}`,
            async () => {
              await atual.addInitScript(() => sessionStorage.setItem("capturas-sinteticas", "1"));
            },
            { timeout: 10_000 },
          );
        }
        await test.step(
          descricao,
          async () => {
            if (quadro.acao === "estudo-projeto" || quadro.acao === "estudos") {
              if (!projeto) throw new Error("Projeto sintético não preparado.");
              limpar = await prepararTarefaDeEstudo(atual, projeto);
            }
            if (["evento-reuniao", "evento-apresentacao", "evento-aula"].includes(quadro.acao)) {
              if (quadro.acao === "evento-reuniao" && !documento)
                throw new Error("Transcrição sintética não preparada.");
              limpar = await prepararEventosConectados(atual, documento ?? "");
            }
            if (quadro.acao === "integracao") limpar = await chegarIntegracao(atual, quadro.no);
            else await chegar(atual, quadro);
          },
          { timeout: 60_000 },
        );
        await fotografar(atual, quadro, observacao, (motivo) => falha(descricao, motivo));
        fotografou = true;
        await test.step(
          `Medir o pé em 320 ${descricao}`,
          async () => {
            const tela = atual.viewportSize();
            await atual.setViewportSize({ width: 320, height: 900 });
            try {
              for (const aberta of await atual.locator("dialog[open]").all())
                await esperarAcoesRecuadas(aberta);
            } catch (erro) {
              falha(descricao, `pé em 320 · ${motivoDaFalha(erro)}`);
            }
            if (tela) await atual.setViewportSize(tela);
          },
          { timeout: 30_000 },
        );
        await test.step(
          `Conferir ação ${descricao}`,
          async () => {
            if (quadro.acao === "estudo-projeto") {
              await janela(atual, "Detalhes da tarefa")
                .getByRole("button", { name: "Ver projeto" })
                .click();
              await expect(
                atual.getByRole("heading", { name: "Aurora", exact: true }),
              ).toBeVisible();
            }
            if (quadro.acao === "evento-reuniao") {
              await janela(atual, "Alinhamento com a equipe")
                .getByRole("button", { name: "Ver transcrição" })
                .click();
              await expect(
                atual.getByRole("heading", { name: "Reunião sintética do percurso" }),
              ).toBeVisible();
            }
            if (quadro.acao === "evento-apresentacao" || quadro.acao === "evento-aula") {
              const nome =
                quadro.acao === "evento-apresentacao"
                  ? "Apresentação de custos"
                  : "Aula de tipografia";
              await janela(atual, nome).getByRole("button", { name: "Criar nota" }).click();
              await expect(atual.getByRole("textbox", { name: "Título" })).toHaveValue(nome);
            }
            if (quadro.acao === "resposta-assistente") {
              const assistente = janela(atual, "Timbro");
              await assistente.getByRole("button", { name: "Outra pergunta" }).click();
              await assistente.getByLabel("Sua pergunta").fill("Quais tarefas preciso fazer?");
              await assistente.getByRole("button", { name: "Perguntar", exact: true }).click();
              const resposta = assistente.locator(".assistente-resposta");
              const preparando = assistente.getByText("A resposta ainda está sendo preparada.", {
                exact: true,
              });
              await expect
                .poll(
                  async () => {
                    if (await resposta.isVisible()) return "resposta visível";
                    if (await preparando.isVisible()) {
                      await assistente
                        .getByRole("button", { name: "Tentar de novo", exact: true })
                        .click();
                    }
                    const mensagens = await assistente.getByRole("status").allTextContents();
                    const alertas = await assistente.getByRole("alert").allTextContents();
                    return (
                      [...mensagens, ...alertas].join(" | ") || "Nenhuma resposta, estado ou alerta"
                    );
                  },
                  { timeout: 30_000, intervals: [1_000, 2_000, 3_000] },
                )
                .toBe("resposta visível");
            }
            if (quadro.acao === "valores-ocultos") {
              await botao(atual, "Mostrar valores").click();
              await expect(botao(atual, "Ocultar valores")).toBeVisible();
            }
          },
          { timeout: 60_000 },
        );
      },
      async () => {
        try {
          await test.step(
            `Limpar ${descricao}`,
            async () => {
              try {
                if (observacao && !fotografou && pagina && !pagina.isClosed())
                  await observacao.lerPainelDoNext();
                if (pagina && !pagina.isClosed() && quadro.acao === "valores-ocultos") {
                  const mostrar = botao(pagina, "Mostrar valores");
                  if (await mostrar.isVisible()) await mostrar.click({ timeout: 3_000 });
                }
              } finally {
                try {
                  await limpar();
                } finally {
                  if (pagina && !pagina.isClosed()) await pagina.close();
                }
              }
            },
            { timeout: 10_000 },
          );
        } catch (erro) {
          if (pagina && !pagina.isClosed()) void pagina.close().catch(() => {});
          throw erro;
        }
      },
      (fase, motivo) => falha(fase === "limpeza" ? `${descricao} · limpeza` : descricao, motivo),
    );
  }
  await info.attach("diagnosticos-das-capturas.txt", {
    body: Buffer.from(
      diagnosticos.length ? diagnosticos.join("\n") : "Nenhum diagnóstico registrado.",
    ),
    contentType: "text/plain",
  });
  await info.attach("falhas-do-percurso.txt", {
    body: Buffer.from(falhas.length ? falhas.join("\n") : "Nenhuma falha registrada."),
    contentType: "text/plain",
  });
  expect(falhas, `Falhas do percurso:\n${falhas.join("\n")}`).toEqual([]);
});
