// @vitest-environment node
/** A Biblioteca como a janela do app local a monta: sem conta, sem rede e sem serviço. */
import { montarAreaDeAgenda } from "@app/agenda/local";
import { fuso } from "@app/base/tempo";
import type { Comando, PortaDeDados } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { areaDeAjustes } from "@app/conta/local";
import { montarAreaDeEstudos } from "@app/estudos/local";
import { areaDeHabitos, contribuicoesNoAparelho } from "@app/habitos/local";
import { montarAreaDeProjetos } from "@app/projetos/local";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  respostaBiblioteca,
  respostaDosExcluidos,
  respostaEstante,
  respostaHistorico,
  respostaLeituraAtual,
  respostaNotasDasObras,
  respostaSessaoDeLeitura,
} from "../../../modules/biblioteca/contrato.ts";
import { documentoDoTexto } from "../../../modules/notas/dominio.ts";
import type { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { ids, relogio } from "../local/pagina/dados.ts";
import { aparelho, enviar } from "./aparelho-de-teste.ts";

// O relógio fica parado numa segunda-feira de manhã no fuso dos testes.
const AGORA = "2026-03-15T20:00:00Z";
const HOJE = "2026-03-16";
const ESTE_MAC = "00000000-0000-7000-8000-000000000001";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(AGORA));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const passar = (milissegundos: number) => vi.setSystemTime(Date.now() + milissegundos);
const MINUTO = 60_000;

const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];
const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];
const excluir = visto("deleted", false, true);
const restaurar = visto("deleted", true, false);

/** Um comando que tem de valer. */
async function valer(
  dados: PortaDeDados,
  command: string,
  id: string,
  versao: number | null,
  changes: Comando["changes"] = {},
) {
  const recibo = await enviar(dados, command, id, versao, changes);
  expect({ command, result: recibo.result }).toEqual({ command, result: "applied" });
  return recibo;
}

/** O código da recusa de um comando que não valeu. */
async function recusa(...pedido: Parameters<typeof enviar>) {
  const { result, code } = await enviar(...pedido);
  return code ?? result;
}

async function criarLivro(dados: PortaDeDados, campos: Record<string, unknown> = {}) {
  const id = ids.novo();
  await valer(
    dados,
    "criarLivro",
    id,
    null,
    novos({
      title: "O farol inventado",
      author: "Autora inventada",
      edition: null,
      page_count: 200,
      initial_page: null,
      ...campos,
    }),
  );
  return id;
}

async function registrar(
  dados: PortaDeDados,
  livro: string,
  page: number | null,
  minutes: number | null,
) {
  const id = ids.novo();
  await valer(
    dados,
    "registrarLeitura",
    id,
    null,
    novos({ work_id: livro, page, minutes, confirmed_rewind: false }),
  );
  return id;
}

const criarNota = async (dados: PortaDeDados, title: string) => {
  const id = ids.novo();
  const content = documentoDoTexto("Texto inventado");
  await valer(dados, "criarNota", id, null, novos({ title, content, notebook_id: null }));
  return id;
};

const resumo = async (dados: PortaDeDados) =>
  respostaBiblioteca.parse(await dados.consultar("resumoDaBiblioteca"));
const estante = async (dados: PortaDeDados) =>
  respostaEstante.parse(await dados.consultar("estanteDaBiblioteca"));
const sessao = async (dados: PortaDeDados) =>
  respostaSessaoDeLeitura.parse(await dados.consultar("sessaoDeLeitura")).sessao;
const historico = async (dados: PortaDeDados, id: string) =>
  respostaHistorico.parse(await dados.consultar("historicoDeLeitura", { id }));
const excluidas = async (dados: PortaDeDados) =>
  respostaDosExcluidos.parse(await dados.consultar("obrasExcluidas")).obras;
const notasLigadas = async (dados: PortaDeDados) =>
  respostaNotasDasObras.parse(await dados.consultar("notasDasObras"));

const linhas = async (disco: ReturnType<typeof armazemDoMac>) =>
  (await disco.porta.carregar()).linhas;
/** A cópia de segurança é o banco inteiro: restaurada, vira o banco de outro aparelho. */
const copiaDe = async (disco: ReturnType<typeof armazemDoMac>) =>
  (await linhas(disco)).map(({ id, valor }) => [id, valor] as const);
/** As linhas da cópia que dizem respeito a um registro, sem os recibos dos comandos. */
const doRegistro = async (disco: ReturnType<typeof armazemDoMac>, id: string) =>
  (await linhas(disco)).filter(
    (linha) => !linha.id.startsWith("copia.recibo~") && JSON.stringify(linha).includes(id),
  );

describe("Biblioteca no app local", () => {
  it("cadastra, registra, corrige e recusa como a tela espera", async () => {
    const um = aparelho();
    const dados = um.abrir();
    expect(await resumo(dados)).toMatchObject({ livros: [], leituraAtual: null });

    const livro = await criarLivro(dados, { initial_page: 12 });
    passar(MINUTO);
    const leitura = await registrar(dados, livro, 40, 25);
    const lido = await resumo(dados);
    expect(lido).not.toHaveProperty("busca_de_capas");
    expect(lido.livros).toMatchObject([
      { id: livro, photo_id: null, progresso: { pagina: 40, percentual: 20, minutos: 25 } },
    ]);
    expect(lido.semana).toMatchObject({ hoje: HOJE, minutos: 25, diasDeLeitura: 1 });
    expect(respostaLeituraAtual.parse(await dados.consultar("leituraAtual")).livro?.id).toBe(livro);

    const pedido = (page: number, confirmed_rewind = false) =>
      novos({ work_id: livro, page, minutes: null, confirmed_rewind });
    expect(await recusa(dados, "registrarLeitura", ids.novo(), null, pedido(300))).toBe(
      "pagina_acima_do_total",
    );
    expect(await recusa(dados, "registrarLeitura", ids.novo(), null, pedido(10))).toBe(
      "confirmar_volta_de_paginas",
    );
    expect((await historico(dados, livro)).registros).toHaveLength(2);

    await valer(dados, "corrigirRegistroDeLeitura", leitura, 1, visto("page", 40, 50));
    expect((await resumo(dados)).livros[0]?.progresso.pagina).toBe(50);
    await valer(dados, "excluirRegistroDeLeitura", leitura, 2, {
      ...excluir,
      ...visto("page", 50, 50),
      ...visto("minutes", 25, 25),
      // Sem o registro, o livro volta para a página anterior.
      ...visto("confirmed_rewind", false, true),
    });
    expect((await resumo(dados)).livros[0]?.progresso.pagina).toBe(12);
    await valer(dados, "desfazerExclusaoDeLeitura", leitura, 3, restaurar);
    expect((await resumo(dados)).livros[0]?.progresso.pagina).toBe(50);

    // O cadastro com leitura não se desfaz; o recém-feito some sem deixar nada.
    expect(await recusa(dados, "desfazerCadastroDeLivro", livro, 1, {})).toBe(
      "livro_com_registros",
    );
    const engano = await criarLivro(dados, { title: "Engano", initial_page: 3 });
    await valer(dados, "desfazerCadastroDeLivro", engano, 1);
    expect((await resumo(dados)).livros.map(({ id }) => id)).toEqual([livro]);
    expect(await excluidas(dados)).toEqual([]);
    expect(await doRegistro(um.disco, engano)).toEqual([]);

    expect(await um.abrir().consultar("resumoDaBiblioteca")).toEqual(
      await dados.consultar("resumoDaBiblioteca"),
    );
  });

  it("acompanha série e filme", async () => {
    const dados = aparelho().abrir();
    const [serie, filme] = [ids.novo(), ids.novo()] as const;
    await valer(
      dados,
      "criarSerie",
      serie,
      null,
      novos({
        title: "Série inventada",
        release_year: 2020,
        season_episodes: [8, 10],
        season: 1,
        episode: 3,
      }),
    );
    passar(MINUTO);
    await valer(
      dados,
      "criarFilme",
      filme,
      null,
      novos({
        title: "Filme inventado",
        release_year: null,
        duration_minutes: 100,
        initial_minute: null,
      }),
    );
    passar(MINUTO);
    const visto1 = ids.novo();
    await valer(
      dados,
      "registrarAssistido",
      visto1,
      null,
      novos({ work_id: serie, season: 2, episode: 4, minute: null, confirmed_rewind: false }),
    );
    expect((await estante(dados)).obras).toMatchObject([
      { id: serie, situacao: "em_andamento", temporada: 2, vistos: 4 },
      { id: filme, situacao: "quero_ver", minuto: null },
    ]);
    await valer(dados, "desfazerAssistido", visto1, 1, excluir);
    expect((await estante(dados)).obras.find(({ id }) => id === serie)).toMatchObject({
      temporada: 1,
      vistos: 3,
    });
    await valer(dados, "alterarObra", filme, 1, visto("status", null, "concluido"));
    expect((await estante(dados)).obras.find(({ id }) => id === filme)).toMatchObject({
      situacao: "concluido",
    });
  });

  it("guarda a leitura cronometrada, andando ou pausada, depois de fechar o app", async () => {
    const um = aparelho();
    let dados = um.abrir();
    const livro = await criarLivro(dados, { initial_page: 10 });
    const leitura = ids.novo();
    await valer(dados, "iniciarSessaoDeLeitura", leitura, null, novos({ work_id: livro }));

    passar(3 * MINUTO);
    dados = um.abrir();
    expect(await sessao(dados)).toMatchObject({
      id: leitura,
      status: "andando",
      accumulated_ms: 0,
      started_at: new Date(AGORA).toISOString(),
      page: 10,
    });

    passar(7 * MINUTO);
    await valer(dados, "pausarSessaoDeLeitura", leitura, 1, visto("status", "andando", "pausada"));
    passar(48 * 60 * MINUTO);
    dados = um.abrir();
    expect(await sessao(dados)).toMatchObject({
      status: "pausada",
      accumulated_ms: 10 * MINUTO,
      started_at: null,
      version: 2,
    });
    expect(
      await recusa(dados, "iniciarSessaoDeLeitura", ids.novo(), null, novos({ work_id: livro })),
    ).toBe("leitura_em_andamento");

    await valer(dados, "retomarSessaoDeLeitura", leitura, 2, visto("status", "pausada", "andando"));
    passar(5 * MINUTO);
    dados = um.abrir();
    const fim = (page: number) =>
      ({
        ...visto("status", "andando", "concluida"),
        ...visto("page", null, page),
        ...visto("confirmed_rewind", null, false),
      }) as Comando["changes"];
    // Recusada a página, a leitura continua aberta e nada é registrado.
    expect(await recusa(dados, "encerrarSessaoDeLeitura", leitura, 3, fim(400))).toBe(
      "pagina_acima_do_total",
    );
    expect(await sessao(dados)).toMatchObject({ id: leitura, version: 3 });
    expect((await historico(dados, livro)).registros).toHaveLength(1);

    await valer(dados, "encerrarSessaoDeLeitura", leitura, 3, fim(30));
    expect(await sessao(um.abrir())).toBeNull();
    expect((await historico(um.abrir(), livro)).registros).toMatchObject([
      { id: leitura, page: 30, minutes: 15 },
      { page: 10, minutes: null },
    ]);
  });

  it("guarda as excluídas sem prazo e só esvazia a pedido", async () => {
    const um = aparelho();
    let dados = um.abrir();
    const nota = await criarNota(dados, "Nota inventada");
    const fica = await criarLivro(dados, { title: "Fica", initial_page: 1 });
    const sai = await criarLivro(dados, { title: "Sai", initial_page: 5 });
    const ligacao = ids.novo();
    await valer(
      dados,
      "ligarNotaAObra",
      ligacao,
      null,
      novos({ work_id: sai, note_id: nota, chapter: 2, page: null, season: null, episode: null }),
    );
    await valer(dados, "iniciarSessaoDeLeitura", ids.novo(), null, novos({ work_id: sai }));
    expect((await notasLigadas(dados)).ligacoes).toMatchObject([
      { id: ligacao, obra: { id: sai }, nota: { id: nota, titulo: "Nota inventada" } },
    ]);

    passar(MINUTO);
    await valer(dados, "excluirObra", sai, 1, excluir);
    expect(await sessao(dados)).toBeNull();
    expect((await notasLigadas(dados)).ligacoes).toEqual([]);
    expect((await resumo(dados)).livros.map(({ id }) => id)).toEqual([fica]);

    // Mais de um ano depois, e com o app reaberto, ela continua lá.
    passar(400 * 24 * 60 * MINUTO);
    dados = um.abrir();
    expect(await excluidas(dados)).toMatchObject([{ id: sai, tipo: "book", titulo: "Sai" }]);
    const [guardada] = await excluidas(dados);
    await valer(dados, "desfazerExclusaoDeObra", sai, guardada?.version ?? 0, restaurar);
    expect(await excluidas(dados)).toEqual([]);
    expect((await historico(dados, sai)).registros).toMatchObject([{ page: 5 }]);
    expect((await notasLigadas(dados)).ligacoes).toHaveLength(1);

    await valer(dados, "excluirObra", sai, 3, excluir);
    passar(MINUTO);
    expect(await excluidas(um.abrir())).toHaveLength(1);
    await valer(dados, "esvaziarObrasExcluidas", ids.novo(), null);
    dados = um.abrir();
    expect(await excluidas(dados)).toEqual([]);
    expect(await doRegistro(um.disco, sai)).toEqual([]);
    expect((await historico(dados, fica)).registros).toHaveLength(1);
    // A nota ligada não é tocada.
    expect((await notasLigadas(dados)).disponiveis).toEqual([
      { id: nota, titulo: "Nota inventada" },
    ]);
  });

  it("aparece na busca e nos projetos", async () => {
    const dados = aparelho().abrir();
    const livro = await criarLivro(dados);
    const projeto = ids.novo();
    await valer(dados, "criarProjeto", projeto, null, novos({ name: "Projeto inventado" }));
    await valer(
      dados,
      "vincularRegistro",
      ids.novo(),
      null,
      novos({ project: projeto, kind: "livro", target: livro }),
    );
    expect(await dados.consultar("buscar", { termo: "farol" })).toMatchObject({
      grupos: [
        {
          tipo: "obra",
          itens: [
            {
              id: livro,
              titulo: [
                { texto: "O " },
                { texto: "farol", destaque: true },
                { texto: " inventado" },
              ],
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(await dados.consultar("itensDoProjeto", { id: projeto }))).toContain(
      "O farol inventado",
    );
  });

  it("responde que a procura de capa está indisponível e segue funcionando", async () => {
    const dados = aparelho().abrir();
    expect(await dados.consultar("procurarCapas", { title: "O farol inventado" })).toEqual({
      situacao: "indisponivel",
      capas: [],
    });
    expect(await resumo(dados)).not.toHaveProperty("busca_de_capas");
    const livro = await criarLivro(dados);
    expect((await resumo(dados)).livros.map(({ id }) => id)).toEqual([livro]);
  });

  it("abre os dados e a cópia de segurança de antes da Biblioteca sem mudar nada", async () => {
    const um = aparelho();
    // As áreas de quando o app ainda não tinha Biblioteca, sobre o mesmo banco.
    const antigo = abrirDadosLocais({
      conta: ESTE_MAC,
      armazem: um.disco.porta,
      areas: [
        montarAreaDeTarefas({ excluidasVencem: false }),
        montarAreaDeAgenda(),
        areaDeAjustes(ESTE_MAC),
        areaDeHabitos(ESTE_MAC),
        montarAreaDeEstudos({ habitos: contribuicoesNoAparelho }),
        montarAreaDeProjetos([]),
      ],
      relogio,
      fuso: () => fuso(Intl.DateTimeFormat().resolvedOptions().timeZone),
    });
    const [tarefa, projeto, habito] = [ids.novo(), ids.novo(), ids.novo()] as const;
    await valer(
      antigo,
      "criarTarefa",
      tarefa,
      null,
      novos({ title: "Regar", description: "", due_on: HOJE }),
    );
    await valer(antigo, "criarProjeto", projeto, null, novos({ name: "Varanda" }));
    await valer(
      antigo,
      "criarHabito",
      habito,
      null,
      novos({ name: "Caminhar", weekly_target: 3, icon: "target" }),
    );

    const antes = await linhas(um.disco);
    const feitas = um.disco.gravacoes.length;
    const restaurado = aparelho(await copiaDe(um.disco));
    for (const { abrir, disco } of [um, restaurado]) {
      const dados = abrir();
      expect(await dados.consultar("listaDeTarefas")).toMatchObject({
        tarefas: [{ id: tarefa }],
      });
      expect(await dados.consultar("projetos")).toMatchObject({ projetos: [{ id: projeto }] });
      expect(await dados.consultar("rotinaDeHabitos")).toMatchObject({
        habitos: [{ id: habito }],
      });
      expect(await resumo(dados)).toMatchObject({ livros: [], leituraAtual: null });
      expect(await estante(dados)).toEqual({ obras: [], livros: [] });
      expect(await sessao(dados)).toBeNull();
      expect(await excluidas(dados)).toEqual([]);
      expect(await linhas(disco)).toEqual(antes);
    }
    expect(um.disco.gravacoes).toHaveLength(feitas);

    // E a cópia feita com a Biblioteca traz tudo de volta.
    const livro = await criarLivro(restaurado.abrir(), { initial_page: 7 });
    const outro = aparelho(await copiaDe(restaurado.disco));
    expect((await resumo(outro.abrir())).livros).toMatchObject([
      { id: livro, progresso: { pagina: 7 } },
    ]);
  });
});
