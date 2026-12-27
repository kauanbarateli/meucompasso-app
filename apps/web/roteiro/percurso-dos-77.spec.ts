// capturas: MC30-01 --project=next
/** Conta nova e dados sintéticos percorrem os caminhos preparados da matriz. */
import { randomBytes } from "node:crypto";
import type { Page, Route } from "@playwright/test";
import { capturarVariantes } from "./capturas.ts";
import { expect, notaSalva, test } from "./casca.ts";
import { QUADROS, type QuadroDoPercurso } from "./percurso-dos-quadros.ts";
import {
  chegarIntegracao,
  conectarSimuladores,
  parearEPublicar,
  prepararBuscaEReuniao,
  prepararCofre,
} from "./percurso-integracoes.ts";

const TITULO = "Tarefa sintética do percurso";
const botao = (page: Page, nome: string) => page.getByRole("button", { name: nome, exact: true });
const janela = (page: Page, nome: string) => page.getByRole("dialog", { name: nome, exact: true });

async function fotografar(page: Page, quadro: QuadroDoPercurso) {
  await capturarVariantes(
    page,
    {
      ticket: quadro.ticket,
      titulo: quadro.nome,
      tela: `quadro-${quadro.no}`,
      estado: "percurso",
    },
    [1440, 320],
  );
}

async function prepararDados(page: Page) {
  await page.goto("/tarefas");
  await botao(page, "Adicionar tarefa").click();
  const tarefa = janela(page, "Nova tarefa");
  await tarefa.getByLabel("O que você precisa fazer?").fill("Tarefa concluída sintética");
  await tarefa.getByRole("button", { name: "Salvar tarefa" }).click();
  await janela(page, "Tarefa salva").getByRole("button", { name: "Voltar às tarefas" }).click();
  await page.getByRole("checkbox", { name: "Concluir Tarefa concluída sintética" }).click();
  await expect(
    page.getByRole("checkbox", { name: "Reabrir Tarefa concluída sintética" }),
  ).toBeChecked();

  await page.goto("/projetos");
  await botao(page, "Novo projeto").click();
  const projeto = janela(page, "Novo projeto");
  await projeto.getByLabel("Nome do projeto").fill("Projeto sintético do percurso");
  const envioDoProjeto = page.waitForRequest(
    (pedido) =>
      pedido.url().endsWith("/api/v1/comandos") &&
      pedido.method() === "POST" &&
      pedido.postDataJSON()?.command === "criarProjeto",
  );
  await projeto.getByRole("button", { name: "Salvar", exact: true }).click();
  const projetoId = (await envioDoProjeto).postDataJSON().entity_id as string;
  await expect(page.getByRole("heading", { name: "Projeto sintético do percurso" })).toBeVisible();
  await botao(page, "Nova tarefa").click();
  const tarefaDoProjeto = janela(page, "Nova tarefa");
  await tarefaDoProjeto.getByLabel("Tarefa", { exact: true }).fill("Tarefa sintética do projeto");
  await tarefaDoProjeto.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(tarefaDoProjeto).toHaveCount(0);

  await page.goto("/habitos");
  await botao(page, "Novo hábito").click();
  const habito = janela(page, "Novo hábito");
  await habito.getByLabel("Nome do hábito").fill("Hábito sintético do percurso");
  await habito.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(habito).toHaveCount(0);

  await page.goto("/agenda");
  await botao(page, "Novo evento").click();
  const evento = janela(page, "Novo evento");
  await evento.getByLabel("Título", { exact: true }).fill("Evento sintético do percurso");
  await evento.getByLabel("Horário", { exact: true }).fill("12:00");
  await evento.getByRole("button", { name: "Salvar compromisso" }).click();
  await expect(evento).toBeHidden();

  await page.goto("/biblioteca");
  await botao(page, "Adicionar livro").click();
  const livro = janela(page, "Adicionar livro");
  await livro.getByLabel("Título").fill("Livro sintético do percurso");
  await livro.getByLabel("Autor", { exact: true }).fill("Autoria sintética");
  await livro.getByLabel("Página atual").fill("1");
  await livro.getByLabel("Total de páginas").fill("10");
  await livro.getByRole("button", { name: "Adicionar ao painel" }).click();
  await expect(livro).toHaveCount(0);
  await botao(page, "Adicionar filme ou série").click();
  const serie = janela(page, "Adicionar filme ou série");
  await serie.getByLabel("Título").fill("Série sintética do percurso");
  await serie.getByLabel("1ª temporada (opcional)").fill("3");
  await serie.getByRole("button", { name: "Adicionar", exact: true }).click();
  await expect(serie).toBeHidden();
  await botao(page, "Adicionar filme ou série").click();
  const filme = janela(page, "Adicionar filme ou série");
  await filme.getByLabel("Tipo").selectOption("film");
  await filme.getByLabel("Título").fill("Filme sintético do percurso");
  await filme.getByLabel("Duração em minutos").fill("10");
  await filme.getByLabel("Minuto atual (opcional)").fill("1");
  await filme.getByRole("button", { name: "Adicionar", exact: true }).click();
  await expect(filme).toBeHidden();

  await page.goto("/notas");
  await botao(page, "Nova nota").click();
  await page.getByRole("textbox", { name: "Título" }).fill("Nota sintética do percurso");
  await page.getByRole("textbox", { name: "Texto da nota" }).click();
  await page.keyboard.type("Texto sintético do percurso.");
  await expect(notaSalva(page)).toBeVisible({ timeout: 15_000 });

  await page.goto("/financas");
  await botao(page, "Adicionar conta bancária").click();
  const banco = janela(page, "Adicionar conta bancária");
  await banco.getByLabel("Nome da conta bancária").fill("Conta bancária sintética");
  await banco.getByLabel("Saldo inicial em R$").fill("0");
  await banco.getByRole("button", { name: "Salvar", exact: true }).click();
  await expect(banco).toHaveCount(0);
  await page.locator("summary", { hasText: "Criar" }).click();
  await botao(page, "Conta a pagar").click();
  const conta = janela(page, "Adicionar conta");
  await conta.getByLabel("Nome da conta").fill("Conta sintética do percurso");
  await conta.getByLabel("Valor em R$").fill("0,01");
  const hoje = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  await conta.getByLabel("Vencimento").fill(hoje);
  await conta.getByRole("button", { name: "Salvar conta" }).click();
  await expect(conta).toHaveCount(0);

  await page.goto("/estudos");
  await botao(page, "Novo curso").click();
  const curso = janela(page, "Novo curso");
  await curso.getByLabel("Nome do curso").fill("Curso sintético do percurso");
  await curso.getByLabel("Criar caderno").uncheck();
  await curso.getByRole("button", { name: "Criar", exact: true }).click();
  await expect(page.getByText("Sem aulas", { exact: true })).toBeVisible();
  await botao(page, "Nova matéria").click();
  const materia = janela(page, "Nova matéria");
  await materia.getByLabel("Nome da matéria").fill("Matéria sintética");
  await materia.getByRole("button", { name: "Salvar", exact: true }).click();
  await botao(page, "Adicionar aulas a Matéria sintética").click();
  const aulas = janela(page, "Adicionar aulas");
  await aulas.getByLabel("Quantidade").fill("2");
  await aulas.getByRole("button", { name: "Adicionar", exact: true }).click();
  await expect(page.getByText("0 de 2 aulas").first()).toBeVisible();

  for (const [projetoNome, tipo, titulo] of [
    ["Projeto sintético com nota", "nota", "Nota sintética do percurso"],
    ["Projeto sintético de estudos", "curso", "Curso sintético do percurso"],
  ] as const) {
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
  }

  // A pintura dos quadros parte do que foi gravado e relido, não só do estado da janela.
  for (const [endereco, nome] of [
    ["/tarefas", TITULO],
    ["/projetos", "Projeto sintético do percurso"],
    ["/habitos", "Hábito sintético do percurso"],
    ["/agenda", "Evento sintético do percurso"],
    ["/biblioteca", "Livro sintético do percurso"],
    ["/notas", "Nota sintética do percurso"],
    ["/financas", "Conta sintética do percurso"],
    ["/estudos", "Curso sintético do percurso"],
  ] as const) {
    await page.goto(endereco);
    await expect(
      page.getByText(nome, { exact: false }).first(),
      `Reabrir ${endereco}`,
    ).toBeVisible();
  }
  return projetoId;
}

/** A mesma origem sintética de Estudos do roteiro de detalhe, com projeto gravado. */
async function prepararTarefaDeEstudo(page: Page, projeto: string) {
  const sessao = "00000000-0000-4000-8000-000000000101";
  const curso = "00000000-0000-4000-8000-000000000201";
  const materia = "00000000-0000-4000-8000-000000000301";
  const plano = {
    course_id: curso,
    subject_id: materia,
    exam_on: "2027-01-30",
    minutes_per_day: 60,
    weekdays: [1, 2, 3, 4, 5],
    from: 480,
    to: 1320,
    removed: [],
    sessions: [
      {
        id: sessao,
        date: "2026-12-27",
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
    name: "Curso sintético do percurso",
    project_id: projeto,
    notebook_id: null,
    subjects: [
      {
        id: materia,
        name: "Matéria sintética",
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
                  title: "Sessão sintética do percurso",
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
    const resposta = await rota.fetch();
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
      [10, "Reunião sintética da Agenda"],
      [14, "Apresentação sintética"],
      [18, "Aula sintética"],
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
              location: "Sala sintética",
              meeting_url: null,
              self_response: "accepted",
              attendees_incomplete: false,
              attendees: [],
            },
          ],
        },
        starts_at: `${dia}T${String(hora + 3).padStart(2, "0")}:00:00.000Z`,
        ends_at: `${dia}T${String(hora + 4).padStart(2, "0")}:00:00.000Z`,
        schedule: {
          date: dia,
          time_zone: "America/Sao_Paulo",
          time: `${String(hora).padStart(2, "0")}:00`,
          duration_minutes: 60,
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
      await botao(page, "Sessão sintética do percurso").click();
      await expect(
        janela(page, "Tarefa de Estudos").getByRole("button", { name: "Ver projeto" }),
      ).toBeVisible();
      break;
    }
    case "sessao-estudo": {
      await botao(page, "Criar plano").click();
      const criarPlano = janela(page, "Criar plano");
      const dataDaProva = await page.evaluate(() =>
        new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
      );
      await criarPlano.getByLabel("Data da prova").fill(dataDaProva);
      await criarPlano.getByLabel("Minutos por dia").fill("60");
      await criarPlano.getByRole("button", { name: "Ver prévia" }).click();
      await janela(page, "Prévia do plano")
        .getByRole("button", { name: "Adicionar à Agenda" })
        .click();
      await botao(page, "Ver plano").click();
      const plano = janela(page, "Plano de Matéria sintética");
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
          ? "Reunião sintética da Agenda"
          : quadro.acao === "evento-apresentacao"
            ? "Apresentação sintética"
            : "Aula sintética";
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
    case "busca": {
      await botao(page, "Buscar").click();
      const busca = page.getByRole("dialog", { name: /^Buscar no / });
      await busca.getByRole("combobox", { name: "Buscar no aplicativo" }).fill("sintet");
      await expect(
        busca.getByRole("option", { name: /arquivo-sintetico-do-percurso/i }),
      ).toBeVisible();
      await expect(
        busca.getByRole("option", { name: /Reunião sintética do percurso/i }),
      ).toBeVisible();
      break;
    }
    case "assistente":
    case "resposta-assistente": {
      await botao(page, "Perguntar ao Timbro").click();
      const assistente = janela(page, "Timbro");
      await expect(assistente.getByText("O que você quer fazer agora?")).toBeVisible();
      if (quadro.acao === "resposta-assistente") {
        await assistente.getByLabel("Sua pergunta").fill("O que consta na reunião sintética?");
        await assistente.getByRole("button", { name: "Perguntar", exact: true }).click();
        await expect(assistente.locator(".assistente-resposta")).toBeVisible();
        await assistente.getByRole("button", { name: "Outra pergunta" }).click();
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
      if (quadro.acao === "tarefa-salva") {
        await nova.getByRole("button", { name: "Salvar tarefa" }).click();
        await expect(janela(page, "Tarefa salva")).toBeVisible();
      }
      break;
    }
    case "tarefa-concluida":
      await botao(page, "Tarefa concluída sintética").click();
      await expect(
        janela(page, "Detalhes da tarefa").getByRole("button", { name: "Reabrir", exact: true }),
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
      break;
    case "novo-evento":
      await botao(page, "Novo evento").click();
      await expect(janela(page, "Novo evento")).toBeVisible();
      break;
    case "avisos":
      await page.getByRole("button", { name: /^Avisos/ }).click();
      await expect(janela(page, "Central de avisos")).toBeVisible();
      break;
    case "projeto-aberto": {
      const nome =
        quadro.no === "21-1825"
          ? "Projeto sintético com nota"
          : quadro.no === "21-2138"
            ? "Projeto sintético de estudos"
            : "Projeto sintético do percurso";
      await page.getByRole("button", { name: `Pasta ${nome}` }).click();
      await botao(page, `Abrir projeto ${nome}`).click();
      await expect(page.getByRole("heading", { name: nome, exact: true })).toBeVisible();
      if (quadro.no === "21-1825")
        await expect(page.getByText("Nota sintética do percurso").first()).toBeVisible();
      if (quadro.no === "21-2138")
        await expect(page.getByText("Curso sintético do percurso").first()).toBeVisible();
      break;
    }
    case "novo-projeto":
      await botao(page, "Novo projeto").click();
      await expect(janela(page, "Novo projeto")).toBeVisible();
      break;
    case "semana-financas":
      await botao(page, "Semana").click();
      await expect(botao(page, "Semana")).toHaveAttribute("aria-pressed", "true");
      break;
    case "valores-ocultos":
      await botao(page, "Ocultar valores").click();
      await expect(botao(page, "Mostrar valores")).toBeVisible();
      break;
    case "detalhe-conta":
      await page
        .getByRole("button", { name: /Conta sintética do percurso/ })
        .first()
        .click();
      await expect(janela(page, "Conta sintética do percurso")).toBeVisible();
      break;
    case "nova-conta":
      await page.locator("summary", { hasText: "Criar" }).click();
      await botao(page, "Conta a pagar").click();
      await expect(janela(page, "Adicionar conta")).toBeVisible();
      break;
    case "extrato": {
      await botao(page, "Importar extrato").click();
      const extrato = janela(page, "Importar extrato");
      await extrato.getByLabel("Arquivo do extrato").setInputFiles({
        name: "extrato-sintetico.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("Data;Descrição;Valor\n18/03/2026;Lançamento sintético;-0,01\n"),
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
    case "filme":
      await expect(
        page
          .getByRole("list", { name: "Filmes e séries" })
          .getByText(
            quadro.acao === "serie" ? "Série sintética do percurso" : "Filme sintético do percurso",
          ),
      ).toBeVisible();
      break;
    case "novo-plano":
      await botao(page, "Criar plano").click();
      await expect(janela(page, "Criar plano")).toBeVisible();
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
      await page.getByRole("button", { name: /Nota sintética do percurso/ }).click();
      await expect(page.getByRole("textbox", { name: "Texto da nota" })).toContainText(
        "Texto sintético",
      );
      break;
    case "link-perfil":
      await botao(page, quadro.nome).click();
      await expect(janela(page, quadro.nome)).toBeVisible();
      break;
    case "tarefas":
    case "agenda":
    case "projetos":
    case "financas":
    case "habitos":
    case "estudos":
    case "biblioteca":
    case "notas":
    case "drive":
    case "ajustes":
    case "perfil":
      await expect(page.locator("main")).toBeVisible();
      break;
    default:
      throw new Error(`Ação sem executor: ${quadro.no} ${quadro.acao}`);
  }
}

test("percorre os 77 quadros preparados", async ({ page, casca }) => {
  test.skip(
    casca !== "next" || process.env.MC30_PERCURSO !== "1",
    "O percurso usa a configuração local com simuladores.",
  );
  test.setTimeout(600_000);
  expect(QUADROS.filter((quadro) => quadro.situacao === "pendente")).toHaveLength(0);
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
  await expect(page.getByLabel("Título da tarefa")).toBeVisible();
  const primeiro = QUADROS.find((quadro) => quadro.no === "5-18");
  const painel = QUADROS.find((quadro) => quadro.no === "5-241");
  if (!primeiro || !painel) throw new Error("Quadros do primeiro acesso ausentes.");
  await fotografar(page, primeiro);
  await page.getByLabel("Título da tarefa").fill(TITULO);
  await botao(page, "Salvar no painel").click();
  await expect(page.getByRole("heading", { name: "Tarefas de hoje" })).toBeVisible();
  await fotografar(page, painel);
  const projeto = await prepararDados(page);
  await conectarSimuladores(page);
  const documento = await parearEPublicar(page);
  await prepararBuscaEReuniao(page);
  await prepararCofre(page);
  for (const quadro of QUADROS) {
    if (["5-18", "5-241"].includes(quadro.no)) continue;
    await test.step(`${quadro.no} · ${quadro.nome}`, async () => {
      let limpar = async () => {};
      try {
        if (quadro.acao === "estudo-projeto") limpar = await prepararTarefaDeEstudo(page, projeto);
        if (["evento-reuniao", "evento-apresentacao", "evento-aula"].includes(quadro.acao))
          limpar = await prepararEventosConectados(page, documento);
        if (quadro.acao === "integracao") limpar = await chegarIntegracao(page, quadro.no);
        else await chegar(page, quadro);
        await fotografar(page, quadro);
        if (quadro.acao === "estudo-projeto") {
          await janela(page, "Tarefa de Estudos")
            .getByRole("button", { name: "Ver projeto" })
            .click();
          await expect(
            page.getByRole("heading", { name: "Projeto sintético do percurso", exact: true }),
          ).toBeVisible();
        }
        if (quadro.acao === "evento-reuniao") {
          await janela(page, "Reunião sintética da Agenda")
            .getByRole("button", { name: "Ver transcrição" })
            .click();
          await expect(
            page.getByRole("heading", { name: "Reunião sintética do percurso" }),
          ).toBeVisible();
        }
        if (quadro.acao === "evento-apresentacao" || quadro.acao === "evento-aula") {
          const nome =
            quadro.acao === "evento-apresentacao" ? "Apresentação sintética" : "Aula sintética";
          await janela(page, nome).getByRole("button", { name: "Criar nota" }).click();
          await expect(page.getByRole("textbox", { name: "Título" })).toHaveValue(nome);
        }
      } finally {
        await limpar();
      }
      if (quadro.acao === "nova-tarefa") {
        const nova = janela(page, "Nova tarefa");
        await nova.getByLabel("O que você precisa fazer?").clear();
        await nova.getByRole("button", { name: "Fechar", exact: true }).click();
        await expect(nova).toHaveCount(0);
      }
      if (quadro.acao === "valores-ocultos") {
        await botao(page, "Mostrar valores").click();
        await expect(botao(page, "Ocultar valores")).toBeVisible();
      }
    });
  }
});
