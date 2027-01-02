/**
 * O mesmo envelope no serviço e no app local, com o mesmo relógio: o recibo, ou a recusa, e as
 * leituras da Biblioteca, com o que ela mexe em Projetos, têm de sair iguais. Só dados inventados.
 */

import { fuso } from "@app/base/tempo";
import {
  filmeVinculavelNoApp,
  livroVinculavelNoApp,
  montarAreaDeBiblioteca,
  serieVinculavelNoApp,
} from "@app/biblioteca/local";
import type { Comando, Operacao } from "@app/cliente/dados";
import { abrirDadosLocais } from "@app/cliente/local";
import { aceitar } from "@app/conta/servidor";
import { montarAreaDeNotas, notaVinculavelNoApp } from "@app/notas/local";
import { montarAreaDeProjetos } from "@app/projetos/local";
import type { Recibo } from "@app/sync/protocolo";
import { montarAreaDeTarefas } from "@app/tarefas/local";
import { type Ambiente, abrirAmbiente, type Pessoa } from "@app/testes/ambiente";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentoDoTexto } from "../../../modules/notas/dominio.ts";
import { pastaEmMemoria } from "../../../modules/notas/tests/pasta-em-memoria.ts";
import { armazemDoMac } from "../../../packages/sync/tests/armazem-do-mac.ts";
import { textosAtuais } from "../../web/legal/textos.ts";
import { CONTA, MODULOS } from "../../web/servidor/montagem.ts";

const ZONA = "America/Sao_Paulo";
const MINUTO = 60_000;

let ambiente: Ambiente;
beforeAll(async () => {
  ambiente = await abrirAmbiente({ modulos: MODULOS, conta: CONTA });
});
afterAll(() => ambiente?.fechar());

/** O número da mudança e o canal são de cada lado; o resto do recibo é o mesmo. */
const comparavel = ({ change_number, last_change, ...recibo }: Recibo) => ({
  ...recibo,
  gravou: change_number !== null,
  last_change: last_change && { at: last_change.at },
});

const visto = (campo: string, seen: unknown, next: unknown) =>
  ({ [campo]: { seen, next } }) as Comando["changes"];
const novos = (campos: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(campos).map(([nome, next]) => [nome, { next }]),
  ) as Comando["changes"];
const excluir = visto("deleted", false, true);
const restaurar = visto("deleted", true, false);

const TIPOS = ["livro", "serie", "filme", "nota"];

async function doisLados() {
  const pessoa: Pessoa = await ambiente.pessoa({ fuso: ZONA });
  await aceitar(ambiente.banco, pessoa.titular, textosAtuais());
  const local = abrirDadosLocais({
    conta: pessoa.titular,
    armazem: armazemDoMac().porta,
    areas: [
      montarAreaDeTarefas({ excluidasVencem: false }),
      montarAreaDeBiblioteca({ notas: notaVinculavelNoApp }),
      montarAreaDeProjetos([
        livroVinculavelNoApp,
        serieVinculavelNoApp,
        filmeVinculavelNoApp,
        notaVinculavelNoApp,
      ]),
    ],
    deFora: [montarAreaDeNotas(pastaEmMemoria().porta)],
    relogio: ambiente.relogio,
    fuso: () => fuso(ZONA),
  });
  const obras = new Set<string>();
  const livros = new Set<string>();
  const projetos = new Set<string>();
  /** Os registros que o teste pediu: os outros nasceram com a obra. */
  const registros = new Set<string>();
  const resultados: string[] = [];

  async function noAparelho(pedido: () => Promise<unknown>) {
    try {
      return { resposta: await pedido(), codigo: null };
    } catch (erro) {
      return { resposta: null, codigo: (erro as { codigo: string }).codigo };
    }
  }

  async function mesmaConsulta<T>(
    nome: string,
    parametros: Record<string, string> = {},
    preparar: (lido: T) => unknown = (lido) => lido,
  ) {
    const servidor = await pessoa.consulta(nome, parametros);
    const aqui = await noAparelho(() => local.consultar(nome, parametros));
    if (servidor.status === 200) {
      expect(aqui.codigo, nome).toBeNull();
      expect({ nome, parametros, dados: preparar(aqui.resposta as T) }).toEqual({
        nome,
        parametros,
        dados: preparar(servidor.corpo.data as T),
      });
    } else {
      expect({ nome, parametros, codigo: aqui.codigo }).toEqual({
        nome,
        parametros,
        codigo: servidor.corpo.error.code,
      });
    }
  }

  /**
   * O registro que nasce com o livro tem identificador próprio no serviço e o do livro no aparelho:
   * só ele fica de fora da comparação.
   */
  const semIdDoInicial = (lido: { registros: { id: string }[] }) => ({
    ...lido,
    registros: lido.registros.map((registro) =>
      registros.has(registro.id) ? registro : { ...registro, id: "inicial" },
    ),
  });
  const soOsDaqui = (lido: { tipos: { tipo: string }[] }) => ({
    ...lido,
    tipos: lido.tipos.filter(({ tipo }) => TIPOS.includes(tipo)),
  });

  async function mesmasConsultas() {
    for (const nome of [
      "resumoDaBiblioteca",
      "leituraAtual",
      "estanteDaBiblioteca",
      "sessaoDeLeitura",
      "notasDasObras",
      "projetos",
    ])
      await mesmaConsulta(nome);
    for (const id of livros) await mesmaConsulta("historicoDeLeitura", { id }, semIdDoInicial);
    for (const id of projetos) {
      await mesmaConsulta("detalheDoProjeto", { id });
      await mesmaConsulta("itensDoProjeto", { id });
      for (const tipo of TIPOS)
        await mesmaConsulta("registrosVinculaveis", { id, tipo }, soOsDaqui);
    }
    for (const alvo of obras)
      for (const tipo of ["livro", "serie", "filme"])
        await mesmaConsulta("projetosDoRegistro", { tipo, alvo });
  }

  async function enviar(envelope: Record<string, unknown>) {
    const servidor = await pessoa.enviar(envelope);
    const aqui = await noAparelho(() => local.enviar(envelope as unknown as Operacao));
    const { command } = envelope;
    if (servidor.corpo.receipt) {
      expect({ command, codigo: aqui.codigo }).toEqual({ command, codigo: null });
      expect({ command, ...comparavel(aqui.resposta as Recibo) }).toEqual({
        command,
        ...comparavel(servidor.corpo.receipt),
      });
    } else {
      expect({ command, codigo: aqui.codigo }).toEqual({
        command,
        codigo: servidor.corpo.error.code,
      });
    }
    const { result, code } = servidor.corpo.receipt ?? {};
    resultados.push(result === "applied" ? result : (code ?? result ?? servidor.corpo.error.code));
    await mesmasConsultas();
    ambiente.relogio.avancar(1000);
  }

  async function passo(
    command: string,
    entity_id: string,
    observed_version: number | null,
    changes: Comando["changes"] = {},
  ) {
    const envelope = pessoa.envelope(command, { entity_id, observed_version, changes });
    await enviar(envelope);
    return envelope;
  }

  async function obra(command: string, campos: Record<string, unknown>) {
    const id = ambiente.novoId();
    obras.add(id);
    if (command === "criarLivro") livros.add(id);
    const envelope = await passo(command, id, null, novos(campos));
    return { id, envelope };
  }

  const livro = (campos: Record<string, unknown> = {}) =>
    obra("criarLivro", {
      title: "O farol inventado",
      author: "Autora inventada",
      edition: null,
      page_count: 200,
      initial_page: null,
      ...campos,
    });
  const serie = (campos: Record<string, unknown> = {}) =>
    obra("criarSerie", {
      title: "Série inventada",
      release_year: 2020,
      season_episodes: [8, 10],
      season: 1,
      episode: 3,
      ...campos,
    });
  const filme = (campos: Record<string, unknown> = {}) =>
    obra("criarFilme", {
      title: "Filme inventado",
      release_year: null,
      duration_minutes: 100,
      initial_minute: null,
      ...campos,
    });

  async function registrar(
    work_id: string,
    page: number | null,
    minutes: number | null,
    confirmed_rewind = false,
  ) {
    const id = ambiente.novoId();
    registros.add(id);
    await passo(
      "registrarLeitura",
      id,
      null,
      novos({ work_id, page, minutes, confirmed_rewind }),
    );
    return id;
  }

  async function assistir(work_id: string, campos: Record<string, unknown>) {
    const id = ambiente.novoId();
    await passo(
      "registrarAssistido",
      id,
      null,
      novos({
        work_id,
        season: null,
        episode: null,
        minute: null,
        confirmed_rewind: false,
        ...campos,
      }),
    );
    return id;
  }

  async function projeto() {
    const id = ambiente.novoId();
    projetos.add(id);
    await passo("criarProjeto", id, null, novos({ name: "Projeto inventado" }));
    return id;
  }

  /** O recibo das notas é coberto pelos testes de Notas: aqui elas só precisam existir. */
  async function nota(title: string) {
    const id = ambiente.novoId();
    const envelope = pessoa.envelope("criarNota", {
      entity_id: id,
      observed_version: null,
      changes: novos({ title, content: documentoDoTexto("Texto inventado"), notebook_id: null }),
    });
    expect((await pessoa.enviar(envelope)).corpo.receipt?.result).toBe("applied");
    await local.enviar(envelope as unknown as Operacao);
    ambiente.relogio.avancar(1000);
    return id;
  }

  function sessao() {
    const id = ambiente.novoId();
    registros.add(id);
    return id;
  }

  /** Igualdade entre duas recusas não prova nada: cada cenário diz quantos envios valeram. */
  const aplicados = () => resultados.filter((resultado) => resultado === "applied").length;
  const recusas = () => resultados.filter((resultado) => resultado !== "applied");

  return {
    enviar,
    passo,
    livro,
    serie,
    filme,
    registrar,
    assistir,
    projeto,
    nota,
    sessao,
    aplicados,
    recusas,
  };
}

describe("Biblioteca no app local e no serviço", () => {
  it("cadastram, registram, corrigem, excluem e restauram a leitura igual", async () => {
    const um = await doisLados();
    await um.livro({ title: "" });
    await um.livro({ initial_page: 300 });
    const a = await um.livro({ initial_page: 12 });
    await um.enviar(a.envelope);
    await um.passo("criarLivro", a.id, null, a.envelope.changes as Comando["changes"]);
    const b = await um.livro({ title: "Sem total", page_count: null });

    const primeiro = await um.registrar(a.id, 40, 25);
    await um.registrar(a.id, 300, null);
    await um.registrar(a.id, 10, null);
    await um.registrar(a.id, null, null);
    await um.registrar(a.id, null, 15);
    await um.registrar(b.id, 30, null);
    const volta = await um.registrar(a.id, 20, null, true);
    await um.registrar(ambiente.novoId(), 5, null);

    await um.passo("corrigirRegistroDeLeitura", primeiro, 1, visto("page", 40, 60));
    await um.passo("corrigirRegistroDeLeitura", primeiro, 1, visto("page", 40, 70));
    await um.passo("corrigirRegistroDeLeitura", primeiro, 1, visto("minutes", 25, 30));
    await um.passo("corrigirRegistroDeLeitura", volta, 1, visto("page", 20, 999));
    await um.passo("corrigirRegistroDeLeitura", ambiente.novoId(), 1, visto("page", 1, 2));
    await um.passo("excluirRegistroDeLeitura", volta, 1, {
      ...excluir,
      ...visto("page", 21, 21),
      ...visto("minutes", null, null),
    });
    await um.passo("excluirRegistroDeLeitura", volta, 1, {
      ...excluir,
      ...visto("page", 20, 20),
      ...visto("minutes", null, null),
    });
    await um.passo("corrigirRegistroDeLeitura", volta, 2, visto("page", 20, 25));
    await um.passo("desfazerExclusaoDeLeitura", volta, 2, restaurar);
    await um.passo("desfazerExclusaoDeLeitura", volta, 2, {
      ...restaurar,
      ...visto("confirmed_rewind", false, true),
    });

    await um.passo("desfazerCadastroDeLivro", a.id, 1);
    const engano = await um.livro({ title: "Engano", initial_page: 3 });
    await um.passo("desfazerCadastroDeLivro", engano.id, 1);
    await um.passo("desfazerCadastroDeLivro", engano.id, 1);
    expect(um.aplicados()).toBeGreaterThanOrEqual(11);
    expect(um.recusas().length).toBeGreaterThanOrEqual(8);
  });

  it("acompanham série, filme e as mudanças na obra igual", async () => {
    const um = await doisLados();
    await um.serie({ episode: 99 });
    await um.filme({ initial_minute: 101 });
    const s = await um.serie();
    await um.serie({ title: "Não começada", episode: 0 });
    const f = await um.filme({ initial_minute: 30 });
    const l = await um.livro();

    const visto1 = await um.assistir(s.id, { season: 2, episode: 4 });
    await um.assistir(s.id, { season: 1, episode: 2 });
    await um.assistir(s.id, { season: 3, episode: 1 });
    await um.assistir(s.id, { minute: 5 });
    await um.assistir(f.id, { minute: 100 });
    await um.assistir(f.id, { minute: 10 });
    await um.assistir(f.id, { season: 1, episode: 1 });
    await um.assistir(l.id, { minute: 10 });

    await um.passo("alterarObra", s.id, 1, visto("season_episodes", [8, 10], [8, 2]));
    await um.passo("alterarObra", s.id, 1, visto("season_episodes", [8, 10], [8, 12]));
    await um.passo("alterarObra", s.id, 2, visto("duration_minutes", null, 50));
    await um.passo("alterarObra", s.id, 2, visto("cover_id", null, 12));
    await um.passo("alterarObra", f.id, 1, visto("duration_minutes", 100, 50));
    await um.passo("alterarObra", f.id, 1, visto("status", null, "concluido"));
    await um.passo("alterarObra", f.id, 2, visto("status", "concluido", null));
    await um.passo("alterarObra", l.id, 1, visto("title", "O farol inventado", "Outro farol"));
    await um.passo("alterarObra", l.id, 1, visto("title", "O farol inventado", "Terceiro"));
    await um.passo("alterarObra", l.id, 2, visto("cover_id", null, 12));
    await um.passo("alterarObra", l.id, 2, visto("cover_id", null, 13));

    await um.passo("desfazerAssistido", visto1, 1, excluir);
    await um.passo("desfazerAssistido", visto1, 1, excluir);
    await um.passo("desfazerAssistido", ambiente.novoId(), 1, excluir);

    await um.passo("excluirObra", s.id, 2, excluir);
    await um.passo("excluirObra", s.id, 3, excluir);
    await um.assistir(s.id, { season: 2, episode: 5 });
    await um.passo("alterarObra", s.id, 3, visto("title", "Série inventada", "Excluída"));
    await um.passo("desfazerExclusaoDeObra", s.id, 3, restaurar);
    await um.passo("desfazerExclusaoDeObra", s.id, 3, restaurar);
    await um.passo("excluirObra", ambiente.novoId(), 1, excluir);
    await um.passo("excluirObra", l.id, 3, excluir);
    await um.passo("desfazerExclusaoDeObra", l.id, 4, restaurar);
    expect(um.aplicados()).toBeGreaterThanOrEqual(13);
    expect(um.recusas().length).toBeGreaterThanOrEqual(10);
  });

  it("cronometram a leitura igual", async () => {
    const um = await doisLados();
    const a = await um.livro({ initial_page: 10 });
    const b = await um.livro({ title: "Outro livro" });
    const ha = (minutos: number) =>
      new Date(Date.parse(ambiente.relogio.agora()) - minutos * MINUTO).toISOString();
    const comecar = (work_id: string, extra: object = {}) => novos({ work_id, ...extra });
    const de = (antes: string, depois: string) => visto("status", antes, depois);
    const pausar = de("andando", "pausada");
    const retomar = de("pausada", "andando");
    const descartar = de("andando", "descartada");
    /** No fim e na pausa, o que não é situação vai sem valor visto. */
    const informado = (campos: Record<string, unknown>) =>
      Object.assign({}, ...Object.entries(campos).map(([nome, next]) => visto(nome, null, next)));
    const fim = (page: number | null, extra: object = {}, antes = "andando") =>
      ({
        ...de(antes, "concluida"),
        ...informado({ page, confirmed_rewind: false, ...extra }),
      }) as Comando["changes"];

    const primeira = um.sessao();
    await um.passo("iniciarSessaoDeLeitura", primeira, null, comecar(a.id));
    await um.passo("iniciarSessaoDeLeitura", um.sessao(), null, comecar(b.id));
    await um.passo("retomarSessaoDeLeitura", primeira, 1, retomar);
    ambiente.relogio.avancar(10 * MINUTO);
    await um.passo("pausarSessaoDeLeitura", primeira, 1, pausar);
    await um.passo("pausarSessaoDeLeitura", primeira, 2, pausar);
    ambiente.relogio.avancar(60 * MINUTO);
    // A versão antiga não se junta por campo.
    await um.passo("retomarSessaoDeLeitura", primeira, 1, retomar);
    await um.passo("retomarSessaoDeLeitura", primeira, 2, retomar);
    ambiente.relogio.avancar(5 * MINUTO);
    await um.passo("encerrarSessaoDeLeitura", primeira, 3, fim(400));
    await um.passo("encerrarSessaoDeLeitura", primeira, 3, fim(5));
    await um.passo("encerrarSessaoDeLeitura", primeira, 3, fim(30));
    await um.passo("encerrarSessaoDeLeitura", primeira, 4, fim(40));

    // A hora do toque informada depois, e o total corrigido pela pessoa.
    const segunda = um.sessao();
    await um.passo("iniciarSessaoDeLeitura", segunda, null, comecar(a.id, { at: ha(20) }));
    await um.passo("pausarSessaoDeLeitura", segunda, 1, {
      ...pausar,
      ...informado({ at: ha(5) }),
    });
    await um.passo("encerrarSessaoDeLeitura", segunda, 2, fim(null, { minutes: 7 }, "pausada"));

    const terceira = um.sessao();
    await um.passo("iniciarSessaoDeLeitura", terceira, null, comecar(b.id));
    await um.passo("descartarSessaoDeLeitura", terceira, 1, descartar);
    await um.passo("iniciarSessaoDeLeitura", terceira, null, comecar(b.id));

    const quarta = um.sessao();
    await um.passo("iniciarSessaoDeLeitura", quarta, null, comecar(b.id));
    await um.passo("excluirObra", b.id, 1, excluir);
    await um.passo("pausarSessaoDeLeitura", quarta, 1, pausar);
    await um.passo("iniciarSessaoDeLeitura", um.sessao(), null, comecar(b.id));
    expect(um.aplicados()).toBeGreaterThanOrEqual(13);
    expect(um.recusas().length).toBeGreaterThanOrEqual(8);
  });

  it("ligam notas e projetos às obras igual", async () => {
    const um = await doisLados();
    const l = await um.livro();
    const s = await um.serie();
    const f = await um.filme();
    const medidas = await um.nota("Notas do farol");
    const outra = await um.nota("Notas da série");
    const referencia = (
      work_id: string,
      note_id: string,
      extra: Record<string, number> = {},
    ) =>
      novos({
        work_id,
        note_id,
        chapter: null,
        page: null,
        season: null,
        episode: null,
        ...extra,
      });

    const primeira = ambiente.novoId();
    await um.passo("ligarNotaAObra", primeira, null, referencia(l.id, medidas, { chapter: 2 }));
    await um.passo("ligarNotaAObra", ambiente.novoId(), null, referencia(l.id, medidas));
    await um.passo("ligarNotaAObra", ambiente.novoId(), null, referencia(l.id, ambiente.novoId()));
    await um.passo("ligarNotaAObra", ambiente.novoId(), null, referencia(ambiente.novoId(), outra));
    await um.passo(
      "ligarNotaAObra",
      ambiente.novoId(),
      null,
      referencia(f.id, outra, { season: 1 }),
    );
    await um.passo(
      "ligarNotaAObra",
      ambiente.novoId(),
      null,
      referencia(s.id, outra, { season: 2, episode: 3 }),
    );
    await um.passo("desligarNotaDaObra", primeira, 1);
    await um.passo("desligarNotaDaObra", primeira, 2);
    await um.passo("religarNotaAObra", primeira, 2, visto("removed", true, false));
    await um.passo("desligarNotaDaObra", primeira, 3);
    await um.passo("ligarNotaAObra", ambiente.novoId(), null, referencia(l.id, medidas));
    await um.passo("religarNotaAObra", primeira, 4, visto("removed", true, false));

    const projeto = await um.projeto();
    const vinculo = (kind: string, target: string) => novos({ project: projeto, kind, target });
    const doLivro = ambiente.novoId();
    await um.passo("vincularRegistro", doLivro, null, vinculo("livro", l.id));
    await um.passo("vincularRegistro", ambiente.novoId(), null, vinculo("serie", s.id));
    await um.passo("vincularRegistro", ambiente.novoId(), null, vinculo("filme", f.id));
    await um.passo("vincularRegistro", ambiente.novoId(), null, vinculo("filme", l.id));

    await um.passo("excluirObra", s.id, 1, excluir);
    await um.passo("excluirObra", l.id, 1, excluir);
    await um.passo("religarNotaAObra", primeira, 4, visto("removed", true, false));
    await um.passo("desfazerExclusaoDeObra", l.id, 2, restaurar);
    await um.passo("desfazerExclusaoDeObra", s.id, 2, restaurar);
    await um.passo("desvincularRegistro", doLivro, 1);
    expect(um.aplicados()).toBeGreaterThanOrEqual(15);
    expect(um.recusas().length).toBeGreaterThanOrEqual(5);
  });
});
